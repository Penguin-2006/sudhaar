import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, lchown as lchownPath, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export type ExecResult = {
  command: string;
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
};

export type ProjectCommands = {
  image: string;
  install: string | null;
  test: string;
  installTimeoutSeconds: number;
  testTimeoutSeconds: number;
};

export interface Sandbox {
  readonly kind: "docker" | "process";
  readonly commands: ProjectCommands;
  prepare(): Promise<ExecResult | null>;
  test(): Promise<ExecResult>;
  run(command: string, timeoutSeconds: number): Promise<ExecResult>;
}

const OUTPUT_LIMIT = 64_000;

const repoConfigSchema = z.object({
  image: z.string().regex(/^[a-z0-9][a-z0-9._\/:@-]{0,200}$/i).optional(),
  install: z.string().max(500).nullable().optional(),
  test: z.string().min(1).max(500).optional(),
  installTimeoutSeconds: z.number().int().min(10).max(1800).optional(),
  testTimeoutSeconds: z.number().int().min(5).max(1800).optional(),
});

async function exists(file: string) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function detectCommands(root: string): Promise<ProjectCommands> {
  const base: ProjectCommands = {
    image: "node:24-bookworm-slim",
    install: null,
    test: "npm test",
    installTimeoutSeconds: 600,
    testTimeoutSeconds: 300,
  };
  if (await exists(path.join(root, "package.json"))) {
    const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as Record<string, unknown>;
    const hasDeps = ["dependencies", "devDependencies"].some(
      (key) => pkg[key] && Object.keys(pkg[key] as object).length > 0,
    );
    if (await exists(path.join(root, "package-lock.json"))) base.install = "npm ci --no-audit --no-fund";
    else if (hasDeps) base.install = "npm install --no-audit --no-fund";
  } else if (await exists(path.join(root, "requirements.txt")) || await exists(path.join(root, "pyproject.toml"))) {
    base.image = "python:3.13-slim";
    base.install = (await exists(path.join(root, "requirements.txt")))
      ? "python -m venv .sudhaar-venv && .sudhaar-venv/bin/pip install -q -r requirements.txt pytest"
      : "python -m venv .sudhaar-venv && .sudhaar-venv/bin/pip install -q -e . pytest";
    base.test = ".sudhaar-venv/bin/python -m pytest -q";
  }
  const configFile = path.join(root, ".sudhaar.json");
  if (await exists(configFile)) {
    const parsed = repoConfigSchema.safeParse(JSON.parse(await readFile(configFile, "utf8")));
    if (!parsed.success) throw new Error(`.sudhaar.json is invalid: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
    const config = parsed.data;
    if (config.image) base.image = config.image;
    if (config.install !== undefined) base.install = config.install;
    if (config.test) base.test = config.test;
    if (config.installTimeoutSeconds) base.installTimeoutSeconds = config.installTimeoutSeconds;
    if (config.testTimeoutSeconds) base.testTimeoutSeconds = config.testTimeoutSeconds;
  }
  return base;
}

function capture(limit: number) {
  let text = "";
  let dropped = 0;
  return {
    push(chunk: Buffer) {
      text += chunk.toString("utf8");
      if (text.length > limit) {
        dropped += text.length - limit;
        text = text.slice(text.length - limit);
      }
    },
    value() {
      return dropped > 0 ? `[${dropped} earlier characters omitted]\n${text}` : text;
    },
  };
}

function exec(
  file: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; timeoutSeconds: number; label: string; onTimeout?: () => void },
): Promise<ExecResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const output = capture(OUTPUT_LIMIT);
    const child = spawn(file, args, { cwd: options.cwd, env: options.env as NodeJS.ProcessEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      options.onTimeout?.();
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, options.timeoutSeconds * 1000);
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => output.push(chunk));
    child.on("error", (error) => output.push(Buffer.from(`\n${error.message}\n`)));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        command: options.label,
        exitCode: timedOut ? null : code,
        output: output.value() + (timedOut ? `\n[killed after ${options.timeoutSeconds}s timeout]` : ""),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
  });
}

async function chown(root: string, uid: number, gid: number) {
  const walk = async (dir: string) => {
    await lchownPath(dir, uid, gid);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(child);
      else await lchownPath(child, uid, gid);
    }
  };
  await walk(root);
}

export class DockerSandbox implements Sandbox {
  readonly kind = "docker" as const;

  constructor(
    readonly root: string,
    readonly commands: ProjectCommands,
    private readonly limits = { memory: "2g", cpus: "2", pids: 512 },
  ) {}

  private user() {
    const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
    const gid = typeof process.getgid === "function" ? process.getgid() : 1000;
    return uid === 0 ? { uid: 1000, gid: 1000, chown: true } : { uid, gid, chown: false };
  }

  private args(command: string, network: boolean, name: string) {
    const { uid, gid } = this.user();
    return [
      "run",
      "--rm",
      "--name",
      name,
      "--network",
      network ? "bridge" : "none",
      "--memory",
      this.limits.memory,
      "--memory-swap",
      this.limits.memory,
      "--cpus",
      this.limits.cpus,
      "--pids-limit",
      String(this.limits.pids),
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--read-only",
      "--tmpfs",
      "/tmp:rw,exec,size=1g",
      "--user",
      `${uid}:${gid}`,
      "--env",
      "HOME=/tmp",
      "--env",
      "CI=true",
      "--env",
      "npm_config_cache=/tmp/.npm",
      "--volume",
      `${this.root}:/workspace`,
      "--workdir",
      "/workspace",
      this.commands.image,
      "sh",
      "-c",
      command,
    ];
  }

  async run(command: string, timeoutSeconds: number, network = false): Promise<ExecResult> {
    const name = `sudhaar-${randomBytes(6).toString("hex")}`;
    const result = await exec("docker", this.args(command, network, name), {
      cwd: this.root,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      timeoutSeconds,
      label: command,
      onTimeout: () => {
        spawn("docker", ["kill", name], { stdio: "ignore" }).on("error", () => {});
      },
    });
    return result;
  }

  async prepare() {
    const pull = await exec("docker", ["pull", "--quiet", this.commands.image], {
      cwd: this.root,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      timeoutSeconds: 300,
      label: `docker pull ${this.commands.image}`,
    });
    if (pull.exitCode !== 0) return pull;
    const user = this.user();
    if (user.chown) await chown(this.root, user.uid, user.gid);
    if (!this.commands.install) return null;
    return this.run(this.commands.install, this.commands.installTimeoutSeconds, true);
  }

  test() {
    return this.run(this.commands.test, this.commands.testTimeoutSeconds, false);
  }
}

export class ProcessSandbox implements Sandbox {
  readonly kind = "process" as const;

  constructor(
    readonly root: string,
    readonly commands: ProjectCommands,
  ) {}

  run(command: string, timeoutSeconds: number) {
    return exec("sh", ["-c", command], {
      cwd: this.root,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: os.tmpdir(), CI: "true", NODE_OPTIONS: "" },
      timeoutSeconds,
      label: command,
    });
  }

  async prepare() {
    if (!this.commands.install) return null;
    return this.run(this.commands.install, this.commands.installTimeoutSeconds);
  }

  test() {
    return this.run(this.commands.test, this.commands.testTimeoutSeconds);
  }
}

export function createSandbox(kind: string | undefined, root: string, commands: ProjectCommands): Sandbox {
  if (kind === "process") return new ProcessSandbox(root, commands);
  return new DockerSandbox(root, commands);
}

export function summarizeExec(result: ExecResult | null, maxChars = 4_000) {
  if (!result) return "No command was run.";
  const status = result.timedOut ? "TIMED OUT" : result.exitCode === 0 ? "PASSED" : `FAILED (exit code ${result.exitCode})`;
  const output = result.output.length > maxChars ? `[...]\n${result.output.slice(-maxChars)}` : result.output;
  return `$ ${result.command}\n${status} in ${(result.durationMs / 1000).toFixed(1)}s\n${output.trim()}`;
}
