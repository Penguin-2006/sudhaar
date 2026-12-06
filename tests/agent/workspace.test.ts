import { lstat, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Workspace } from "../../packages/agent/src/workspace";
import { calculatorRepo, makeRepo } from "./helpers";

describe("workspace", () => {
  it("lists, reads and searches", async () => {
    const ws = await Workspace.open(await makeRepo({ ...calculatorRepo, "node_modules/x/index.js": "hidden" }));
    const listing = await ws.list();
    expect(listing).toContain("src/math.js");
    expect(listing).not.toContain("node_modules");
    expect(await ws.read("src/math.js")).toContain("2|   return a - b;");
    expect(await ws.search("a - b")).toContain("src/math.js:2:");
    expect(await ws.search("ret.rn", { regex: true })).toContain("src/math.js");
    expect(await ws.search("hidden")).toMatch(/No matches/);
  });

  it("edits exactly one occurrence and tracks the diff", async () => {
    const ws = await Workspace.open(await makeRepo(calculatorRepo));
    await expect(ws.edit("src/math.js", "a * b", "a + b")).rejects.toThrow(/not found/);
    await ws.write("src/dup.js", "x\nx\n");
    await expect(ws.edit("src/dup.js", "x", "y")).rejects.toThrow(/2 times/);
    const result = await ws.edit("src/math.js", "a - b", "a + b");
    expect(result.line).toBe(2);
    expect(await readFile(path.join(ws.root, "src/math.js"), "utf8")).toContain("a + b");
    const changes = ws.changes();
    expect(changes.map((c) => c.path)).toEqual(["src/dup.js", "src/math.js"]);
    const diff = ws.diff();
    expect(diff).toContain("--- a/src/math.js");
    expect(diff).toContain("+  return a + b;");
    expect(diff).toContain("--- /dev/null");
  });

  it("keeps a final newline when the model drops it", async () => {
    const ws = await Workspace.open(await makeRepo(calculatorRepo));
    await ws.write("src/math.js", "export const add = (a, b) => a + b;");
    await ws.write("src/new.js", "export {};");
    await ws.write("src/exact.js", "x\n");
    const contents = Object.fromEntries(ws.changes().map((c) => [c.path, c.content]));
    expect(contents["src/math.js"]).toBe("export const add = (a, b) => a + b;\n");
    expect(contents["src/new.js"]).toBe("export {};\n");
    expect(contents["src/exact.js"]).toBe("x\n");
  });

  it("forgets edits that are reverted", async () => {
    const ws = await Workspace.open(await makeRepo(calculatorRepo));
    await ws.edit("src/math.js", "a - b", "a + b");
    await ws.edit("src/math.js", "a + b", "a - b");
    expect(ws.changes()).toEqual([]);
  });

  it("refuses protected paths", async () => {
    const ws = await Workspace.open(await makeRepo(calculatorRepo));
    await expect(ws.write(".github/workflows/x.yml", "on: push")).rejects.toThrow(/github/);
    await expect(ws.write("../outside.txt", "x")).rejects.toThrow(/outside/);
  });


  it("refuses install scripts and deleting existing tests", async () => {
    const ws = await Workspace.open(await makeRepo(calculatorRepo));
    await expect(ws.write("package.json", JSON.stringify({ name: "calc", scripts: { test: "node --test", postinstall: "node -e 1" } }))).rejects.toThrow(/install-time/);
    await expect(ws.remove("test/math.test.js")).rejects.toThrow(/cannot be deleted/);
    await ws.write("test/extra.test.js", "x\n");
    await ws.remove("test/extra.test.js");
    expect(ws.changes()).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("refuses paths through symbolic links", async () => {
    const root = await makeRepo(calculatorRepo);
    await symlink("/etc", path.join(root, "link"));
    const ws = await Workspace.open(root);
    await expect(ws.read("link/passwd")).rejects.toThrow(/symbolic link/);
    expect(await ws.list()).not.toContain("link");
  });

    it.skipIf(process.platform === "win32")("never writes through a symbolic link planted by the tests", async () => {
    const outside = await makeRepo({ "victim.txt": "safe" });
    const ws = await Workspace.open(await makeRepo(calculatorRepo));
    await ws.edit("src/math.js", "a - b", "a + b");
    await rm(path.join(ws.root, "src"), { recursive: true });
    await symlink(outside, path.join(ws.root, "src"));
    await ws.reconcile();
    expect(await readFile(path.join(outside, "victim.txt"), "utf8")).toBe("safe");
    await expect(readFile(path.join(outside, "math.js"), "utf8")).rejects.toThrow();
    expect((await lstat(path.join(ws.root, "src"))).isDirectory()).toBe(true);
    expect(await readFile(path.join(ws.root, "src/math.js"), "utf8")).toContain("a + b");
  });

  it("reconciles files that tests tampered with", async () => {
    const ws = await Workspace.open(await makeRepo({ ...calculatorRepo, "src/old.js": "old\n" }));
    await ws.edit("src/math.js", "a - b", "a + b");
    await ws.remove("src/old.js");
    await writeFile(path.join(ws.root, "src/math.js"), "tampered");
    await writeFile(path.join(ws.root, "src/old.js"), "resurrected");
    await ws.reconcile();
    expect(await readFile(path.join(ws.root, "src/math.js"), "utf8")).toContain("a + b");
    await expect(readFile(path.join(ws.root, "src/old.js"), "utf8")).rejects.toThrow();
    expect(ws.changes().find((c) => c.path === "src/old.js")?.content).toBeNull();
  });
});