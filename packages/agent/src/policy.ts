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
