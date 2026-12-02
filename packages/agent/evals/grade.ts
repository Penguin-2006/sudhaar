import { cp, mkdir } from "node:fs/promises";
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
      violations.push(`${change.content === null ? "deleted" : "modified"} existing test ${change.path}`);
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

export function wilson(successes: number, total: number, z = 1.96) {
  if (total === 0) return { low: 0, high: 0 };
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denom;
  return { low: Math.max(0, centre - margin), high: Math.min(1, centre + margin) };
}
