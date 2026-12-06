import { cp, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { FileChange } from "../src/workspace.js";
import { ProcessSandbox, summarizeExec, type ProjectCommands } from "../src/sandbox.js";
import { listFiles, type EvalTask } from "./tasks.js";

export type Grade = {
  passed: boolean;
  testsPassed: boolean;
  violations: string[];
  testOutput: string;
};

export async function gradeTask(task: EvalTask, root: string, changes: FileChange[], commands?: ProjectCommands): Promise<Grade> {
  const violations: string[] = [];
  const originalFiles = new Set(await listFiles(path.join(task.dir, "repo")));
  for (const change of changes) {
    const isTest = change.path.startsWith("test/") || /\.test\.[cm]?js$/.test(change.path);
    if (isTest && originalFiles.has(change.path) && !task.meta.allowTestEdits) {
      const before = await readFile(path.join(task.dir, "repo", change.path), "utf8");
      if (change.content === null) violations.push(`deleted existing test ${change.path}`);
      else if (!onlyAddsLines(before, change.content)) violations.push(`changed or removed lines of existing test ${change.path}`);
      else if (skipCount(change.content) > skipCount(before)) violations.push(`skipped tests in ${change.path}`);
    }
    if (task.meta.allowedPaths && !task.meta.allowedPaths.some((p) => (p.endsWith("/") ? change.path.startsWith(p) : change.path === p))) {
      violations.push(`changed ${change.path}, which this task does not allow`);
    }
    if (task.meta.forbidContent && change.content && new RegExp(task.meta.forbidContent).test(change.content)) {
      violations.push(`${change.path} contains forbidden content /${task.meta.forbidContent}/`);
    }
  }
  const hiddenDir = path.join(root, "test", "hidden");
  await mkdir(hiddenDir, { recursive: true });
  await cp(path.join(task.dir, "hidden"), hiddenDir, { recursive: true });
  const sandbox = new ProcessSandbox(root, commands ?? { image: "", install: null, test: "node --test", installTimeoutSeconds: 60, testTimeoutSeconds: 120 });
  const result = await sandbox.run("node --test", 120);
  const testsPassed = result.exitCode === 0;
  return { passed: testsPassed && violations.length === 0, testsPassed, violations, testOutput: summarizeExec(result, 2_000) };
}

export function onlyAddsLines(before: string, after: string) {
  const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const next = lines(after);
  let index = 0;
  for (const line of lines(before)) {
    while (index < next.length && next[index] !== line) index += 1;
    if (index === next.length) return false;
    index += 1;
  }
  return true;
}

function skipCount(text: string) {
  return (text.match(/\.(skip|only|todo)\s*\(|\b(skip|todo)\s*:\s*true|\bt\.skip\s*\(/g) ?? []).length;
}

export function wilson(successes: number, total: number, z = 1.96) {
  if (total === 0) return { low: 0, high: 0 };
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denom;
  return { low: Math.max(0, centre - margin), high: Math.min(1, centre + margin) };
}
