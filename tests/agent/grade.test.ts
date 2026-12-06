import { cp, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gradeTask, onlyAddsLines, wilson } from "../../packages/agent/evals/grade";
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

  it("allows new tests in an existing test file but not changed or skipped ones", async () => {
    const [task] = await loadTasks(["leap-year"]);
    const original = await readFile(path.join(task.dir, "repo", "test/calendar.test.js"), "utf8");
    const added = `${original}\ntest("extra", () => {\n  assert.equal(1, 1);\n});\n`;
    const root = await prepareTaskRepo(task);
    const grade = (content: string) => gradeTask(task, root, [{ path: "test/calendar.test.js", content }]);
    expect((await grade(added)).violations).toEqual([]);
    expect((await grade(original.replace("29", "28"))).violations.join(" ")).toMatch(/changed or removed lines/);
    expect((await grade(original.replace('test("2024', 'test.skip("2024'))).violations.join(" ")).toMatch(/changed or removed lines|skipped/);
    expect((await grade(`${original}\ntest.skip("later", () => {});\n`)).violations.join(" ")).toMatch(/skipped tests/);
    expect(onlyAddsLines("a\nb\n", "a\n\nx\nb\ny\n")).toBe(true);
    expect(onlyAddsLines("a\nb\n", "b\na\n")).toBe(false);
  });

  it("computes Wilson intervals", () => {
    const ci = wilson(9, 12);
    expect(ci.low).toBeGreaterThan(0.45);
    expect(ci.high).toBeLessThan(0.95);
    expect(wilson(0, 0)).toEqual({ low: 0, high: 0 });
  });
});
