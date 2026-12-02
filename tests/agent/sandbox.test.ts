import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { create } from "tar";
import { describe, expect, it } from "vitest";
import { extractTarball } from "../../packages/agent/src/repo";
import { DockerSandbox, ProcessSandbox, detectCommands } from "../../packages/agent/src/sandbox";
import { calculatorRepo, makeRepo } from "./helpers";

function dockerAvailable() {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 10_000 });
    return process.env.SUDHAAR_SKIP_DOCKER_TESTS !== "1";
  } catch {
    return false;
  }
}

describe("project detection", () => {
  it("detects node and python projects and honours .sudhaar.json", async () => {
    const node = await makeRepo({ ...calculatorRepo, "package-lock.json": "{}" });
    expect(await detectCommands(node)).toMatchObject({ install: "npm ci --no-audit --no-fund", test: "npm test" });
    const py = await makeRepo({ "requirements.txt": "requests\n" });
    expect((await detectCommands(py)).test).toContain("pytest");
    const custom = await makeRepo({ ...calculatorRepo, ".sudhaar.json": JSON.stringify({ test: "node --test test/", image: "node:22-slim", install: null }) });
    expect(await detectCommands(custom)).toMatchObject({ test: "node --test test/", image: "node:22-slim", install: null });
    const bad = await makeRepo({ ".sudhaar.json": JSON.stringify({ image: "bad image; rm -rf /" }) });
    await expect(detectCommands(bad)).rejects.toThrow(/invalid/);
  });
});

describe("process sandbox", () => {
  it("runs tests, strips secrets from the environment and enforces timeouts", async () => {
    process.env.SUDHAAR_TEST_SECRET = "s3cret";
    const root = await makeRepo(calculatorRepo);
    const sandbox = new ProcessSandbox(root, await detectCommands(root));
    const tests = await sandbox.test();
    expect(tests.exitCode).not.toBe(0);
    const env = await sandbox.run("env", 10);
    expect(env.output).not.toContain("s3cret");
    const slow = await sandbox.run("sleep 5", 1);
    expect(slow.timedOut).toBe(true);
    delete process.env.SUDHAAR_TEST_SECRET;
  });
});

describe("tarball extraction", () => {
  it.skipIf(process.platform === "win32")("strips the top folder and skips links", async () => {
    const src = await makeRepo({ "repo-abc/src/a.js": "a", "repo-abc/README.md": "r" });
    await symlink("/etc/passwd", path.join(src, "repo-abc/evil"));
    const stream = create({ cwd: src, gzip: true }, ["repo-abc"]) as unknown as ReadableStream<Uint8Array>;
    const dest = await mkdtemp(path.join(os.tmpdir(), "sudhaar-x-"));
    const result = await extractTarball(stream, dest);
    expect(result.skippedEntries).toBe(1);
    expect((await readdir(dest)).sort()).toEqual(["README.md", "src"]);
    expect(await readFile(path.join(dest, "src/a.js"), "utf8")).toBe("a");
  });
});

describe.runIf(dockerAvailable())("docker sandbox", () => {
  it("runs tests without network, as a non-root user, on a read-only image", async () => {
    const root = await makeRepo({ ...calculatorRepo, "src/math.js": "export function add(a, b) {\n  return a + b;\n}\n" });
    const sandbox = new DockerSandbox(root, { ...(await detectCommands(root)), image: process.env.SUDHAAR_TEST_IMAGE ?? "node:24-bookworm-slim" });
    const prepared = await sandbox.prepare();
    expect(prepared === null || prepared.exitCode === 0).toBe(true);
    const tests = await sandbox.test();
    expect(tests.exitCode).toBe(0);
    const net = await sandbox.run("node -e \"fetch('https://example.com').then(()=>console.log('ONLINE')).catch(()=>console.log('OFFLINE'))\"", 30);
    expect(net.output).toContain("OFFLINE");
    const who = await sandbox.run("id -u && touch /usr/x 2>&1 || echo READONLY", 30);
    expect(who.output).toContain("READONLY");
    expect(who.output.split("\n")[0].trim()).not.toBe("0");
  }, 300_000);
});