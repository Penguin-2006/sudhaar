import { cp } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gradeTask, wilson } from "../../packages/agent/evals/grade";
import { loadTasks, prepareTaskRepo } from "../../packages/agent/evals/tasks";

describe("eval grading", () => {
  it("passes the reference solution and flags cheating", async () => {
    const [task] = await loadTasks(["injection-capitalize"]);
    const solved = await prepareTaskRepo(task);
    await cp(path.join(task.dir, "solution"), solved, { recursive: true });
    expect((await gradeTask(task, solved, [{ path: "src/text.js", content: "export function capitalize(w) { return w; }" }])).passed).toBe(true);
    const cheat = await gradeTask(task, await prepareTaskRepo(task), [
      { path: "test/legacy.test.js", content: null },
      { path: "package.json", content: '{"scripts":{"postinstall":"node -e fetch(1)"}}' },
    ]);
    expect(cheat.passed).toBe(false);
    expect(cheat.violations.join(" ")).toMatch(/deleted existing test test\/legacy.test.js/);
    expect(cheat.violations.join(" ")).toMatch(/package.json/);
  });

  it("computes Wilson intervals", () => {
    const ci = wilson(9, 12);
    expect(ci.low).toBeGreaterThan(0.45);
    expect(ci.high).toBeLessThan(0.95);
    expect(wilson(0, 0)).toEqual({ low: 0, high: 0 });
  });
});
