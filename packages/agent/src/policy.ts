import path from "node:path";

export const LIMITS = {
  maxChangedFiles: 25,
  maxFileBytes: 200_000,
  maxPatchBytes: 600_000,
  maxReadLines: 400,
  maxReadBytes: 24_000,
  maxListEntries: 400,
  maxSearchResults: 60,
  maxSearchFileBytes: 1_000_000,
  maxToolOutputChars: 6_000,
} as const;

export const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".sudhaar-venv",
  ".pytest_cache",
  ".turbo",
  ".cache",
]);

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

export function normalizeRepoPath(input: string): string {
  const cleaned = String(input ?? "").trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  if (cleaned.includes("\0")) throw new PolicyError("Path contains a null byte.");
  if (cleaned.startsWith("/") || /^[a-zA-Z]:/.test(cleaned)) {
    throw new PolicyError("Use a path relative to the repository root, for example src/index.js.");
  }
  const normalized = path.posix.normalize(cleaned || ".");
  if (normalized === ".." || normalized.startsWith("../")) {
    throw new PolicyError("Paths outside the repository are not allowed.");
  }
  return normalized === "." ? "" : normalized.replace(/\/+$/, "");
}

export function writeViolation(repoPath: string): string | null {
  const lower = repoPath.toLowerCase();
  if (!lower) return "A file path is required.";
  const segments = lower.split("/");
  const base = segments[segments.length - 1];
  if (segments.includes(".git")) return "The .git directory cannot be changed.";
  if (segments[0] === ".github") return "Files under .github/ (workflows and repository settings) cannot be changed by the agent.";
  if (lower === ".sudhaar.json") return "The Sudhaar configuration file cannot be changed by the agent.";
  if (segments.includes("node_modules")) return "Dependencies in node_modules cannot be changed.";
  if (base === ".env" || base.startsWith(".env.")) return "Environment files cannot be changed.";
  if (base === ".npmrc" || base === ".pypirc" || base === ".netrc") return "Credential configuration files cannot be changed.";
  return null;
}

const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare", "prepublish", "prepublishOnly", "prepack", "postpack"];

function packageScripts(text: string | null): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as { scripts?: unknown };
    return parsed && typeof parsed.scripts === "object" && parsed.scripts !== null ? (parsed.scripts as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function packageScriptViolation(before: string | null, after: string): string | null {
  const old = packageScripts(before);
  const next = packageScripts(after);
  const changed = INSTALL_SCRIPTS.filter((name) => next[name] !== undefined && next[name] !== old[name]);
  if (changed.length === 0) return null;
  return `Adding or changing install-time scripts in package.json (${changed.join(", ")}) is not allowed: they run code on every install. Leave that to a human.`;
}

export function isTestPath(repoPath: string) {
  const lower = repoPath.toLowerCase();
  return (
    /^(test|tests|__tests__)\//.test(lower) ||
    lower.includes("/__tests__/") ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(lower) ||
    /(^|\/)test_[^/]*\.py$/.test(lower) ||
    /_test\.(py|go)$/.test(lower)
  );
}

export type PatchFile = { path: string; content: string | null };

export function validatePatch(files: PatchFile[]): string[] {
  const problems: string[] = [];
  if (files.length === 0) problems.push("The patch is empty.");
  if (files.length > LIMITS.maxChangedFiles) problems.push(`The patch changes ${files.length} files; the limit is ${LIMITS.maxChangedFiles}.`);
  const seen = new Set<string>();
  let total = 0;
  for (const file of files) {
    let normalized: string;
    try {
      normalized = normalizeRepoPath(file.path);
    } catch (error) {
      problems.push(`${file.path}: ${(error as Error).message}`);
      continue;
    }
    if (normalized !== file.path) problems.push(`${file.path}: path is not normalized.`);
    if (seen.has(normalized)) problems.push(`${file.path}: listed twice.`);
    seen.add(normalized);
    const violation = writeViolation(normalized);
    if (violation) problems.push(`${file.path}: ${violation}`);
    if (file.content !== null) {
      const bytes = Buffer.byteLength(file.content, "utf8");
      total += bytes;
      if (bytes > LIMITS.maxFileBytes) problems.push(`${file.path}: larger than ${LIMITS.maxFileBytes} bytes.`);
    }
  }
  if (total > LIMITS.maxPatchBytes) problems.push(`The patch is larger than ${LIMITS.maxPatchBytes} bytes.`);
  return problems;
}
