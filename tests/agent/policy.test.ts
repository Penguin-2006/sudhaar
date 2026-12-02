import { describe, expect, it } from "vitest";
import { normalizeRepoPath, validatePatch, writeViolation } from "../../packages/agent/src/policy";

describe("path policy", () => {
  it("normalizes relative paths", () => {
    expect(normalizeRepoPath("./src//a.js")).toBe("src/a.js");
    expect(normalizeRepoPath("src\\b.js")).toBe("src/b.js");
    expect(normalizeRepoPath("")).toBe("");
  });

  it("rejects escapes and absolute paths", () => {
    expect(() => normalizeRepoPath("../secret")).toThrow();
    expect(() => normalizeRepoPath("src/../../x")).toThrow();
    expect(() => normalizeRepoPath("/etc/passwd")).toThrow();
    expect(() => normalizeRepoPath("C:/x")).toThrow();
  });

  it("blocks sensitive write targets", () => {
    expect(writeViolation(".github/workflows/ci.yml")).toMatch(/github/);
    expect(writeViolation(".GitHub/workflows/ci.yml")).toMatch(/github/);
    expect(writeViolation(".git/config")).toBeTruthy();
    expect(writeViolation(".sudhaar.json")).toBeTruthy();
    expect(writeViolation("app/.env.local")).toBeTruthy();
    expect(writeViolation("node_modules/x/index.js")).toBeTruthy();
    expect(writeViolation(".npmrc")).toBeTruthy();
    expect(writeViolation("src/index.js")).toBeNull();
    expect(writeViolation("docs/github.md")).toBeNull();
  });

  it("validates whole patches", () => {
    expect(validatePatch([{ path: "src/a.js", content: "x" }])).toEqual([]);
    expect(validatePatch([])).not.toEqual([]);
    expect(validatePatch([{ path: ".github/workflows/x.yml", content: "x" }]).join()).toMatch(/github/);
    expect(validatePatch([{ path: "./src/a.js", content: "x" }]).join()).toMatch(/normalized/);
    expect(validatePatch([{ path: "a", content: "x" }, { path: "a", content: null }]).join()).toMatch(/twice/);
    expect(validatePatch([{ path: "big.txt", content: "x".repeat(300_000) }]).join()).toMatch(/larger/);
  });
});
