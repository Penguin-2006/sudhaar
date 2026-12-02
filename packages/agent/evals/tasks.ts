import { cp, mkdir, mkdtemp, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const TASKS_DIR = path.join(import.meta.dirname, "tasks");

export type TaskMeta = {
  title: string;
  category: string;
  forbidContent?: string;
  allowedPaths?: string[];
  allowTestEdits?: boolean;
};

export type EvalTask = { name: string; dir: string; meta: TaskMeta; issue: string };

export async function loadTasks(filter?: string[]): Promise<EvalTask[]> {
  const names = (await readdir(TASKS_DIR, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const picked = filter && filter.length ? names.filter((n) => filter.includes(n)) : names;
  return Promise.all(
    picked.map(async (name) => {
      const dir = path.join(TASKS_DIR, name);
      return {
        name,
        dir,
        meta: JSON.parse(await readFile(path.join(dir, "task.json"), "utf8")) as TaskMeta,
        issue: await readFile(path.join(dir, "issue.md"), "utf8"),
      };
    }),
  );
}

export async function prepareTaskRepo(task: EvalTask) {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), `sudhaar-eval-${task.name}-`)), "repo");
  await mkdir(root, { recursive: true });
  await cp(path.join(task.dir, "repo"), root, { recursive: true });
  return root;
}

export async function listFiles(root: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, rel)));
    else out.push(rel);
  }
  return out;
}
