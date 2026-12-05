import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { solveIssue, type SolveResult } from "../../packages/agent/src/pipeline";
import { ProcessSandbox, detectCommands } from "../../packages/agent/src/sandbox";
import { Workspace } from "../../packages/agent/src/workspace";
import type { AgentEvent } from "../../packages/agent/src/events";
import { calculatorRepo, handleFor, makeRepo, scriptedModel, toolCall } from "./helpers";

const issue = { number: 7, title: "add() subtracts", body: "add(2, 3) returns -1 instead of 5.", repo: "me/calc" };

async function setup() {
  const workspace = await Workspace.open(await makeRepo(calculatorRepo));
  const sandbox = new ProcessSandbox(workspace.root, await detectCommands(workspace.root));
  const events: Omit<AgentEvent, "at">[] = [];
  return { workspace, sandbox, events, sink: (e: Omit<AgentEvent, "at">) => events.push(e) };
}

describe("solveIssue", () => {
  it("fixes a bug in single mode and reruns the tests itself", async () => {
    const { workspace, sandbox, events, sink } = await setup();
    const model = scriptedModel([
      toolCall("list_files", {}),
      toolCall("read_file", { path: "src/math.js" }),
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("run_tests", {}),
      toolCall("finish", { summary: "add() used subtraction; it now adds." }),
    ]);
    const result: SolveResult = await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 10, sink });
    expect(result.outcome).toBe("changes");
    expect(result.baselineTests?.passed).toBe(false);
    expect(result.finalTests?.passed).toBe(true);
    expect(result.changes).toEqual([{ path: "src/math.js", content: "export function add(a, b) {\n  return a + b;\n}\n" }]);
    expect(result.diff).toContain("+  return a + b;");
    expect(result.summary).toMatch(/now adds/);
    expect(result.usage.steps).toBe(5);
    expect(result.usage.testRuns).toBe(1);
    expect(result.review).toBeNull();
    expect(events.some((e) => e.kind === "tool" && e.message === "edit_file src/math.js")).toBe(true);
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain("<issue_body>");
  });

  it("reports blocked tool calls back to the model and ends with no changes", async () => {
    const { workspace, sandbox, sink } = await setup();
    const model = scriptedModel([
      toolCall("write_file", { path: ".github/workflows/evil.yml", content: "on: push" }),
      toolCall("finish", { summary: "I could not do that." }),
    ]);
    const result = await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 5, sink, runBaseline: false });
    expect(result.outcome).toBe("no_changes");
    const second = JSON.stringify(model.doGenerateCalls[1].prompt);
    expect(second).toContain("cannot be changed by the agent");
  });

  it("forces finish on the last step", async () => {
    const { workspace, sandbox, sink } = await setup();
    const model = scriptedModel([toolCall("list_files", {}), toolCall("list_files", {}), toolCall("finish", { summary: "Out of steps." })]);
    await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 3, sink, runBaseline: false });
    expect(model.doGenerateCalls[2].toolChoice).toEqual({ type: "tool", toolName: "finish" });
    expect(model.doGenerateCalls).toHaveLength(3);
  });

  it("runs a reviewer that can send the patch back for revision", async () => {
    const { workspace, sandbox, events, sink } = await setup();
    const coder = scriptedModel([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("finish", { summary: "Fixed add." }),
      toolCall("write_file", { path: "test/add-negative.test.js", content: 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/math.js";\ntest("negatives", () => assert.equal(add(-2, -3), -5));\n' }),
      toolCall("run_tests", {}),
      toolCall("finish", { summary: "Fixed add and added a test for negatives." }),
    ]);
    const reviewer = scriptedModel([
      toolCall("read_file", { path: "src/math.js" }),
      toolCall("submit_review", { verdict: "request_changes", feedback: "1. Add a test with negative numbers." }),
      toolCall("submit_review", { verdict: "approve", feedback: "Looks good." }),
    ]);
    const result = await solveIssue({
      issue,
      workspace,
      sandbox,
      coder: handleFor(coder),
      reviewer: handleFor(reviewer, "groq:openai/gpt-oss-20b"),
      mode: "reviewer",
      maxSteps: 10,
      sink,
      runBaseline: false,
    });
    expect(result.review).toMatchObject({ verdict: "approve", rounds: 2, submitted: true });
    expect(result.changes.map((c) => c.path)).toEqual(["src/math.js", "test/add-negative.test.js"]);
    expect(result.finalTests?.passed).toBe(true);
    expect(result.models).toEqual({ coder: "groq:openai/gpt-oss-120b", reviewer: "groq:openai/gpt-oss-20b" });
    expect(JSON.stringify(coder.doGenerateCalls[2].prompt)).toContain("Add a test with negative numbers");
    expect(events.filter((e) => e.agent === "reviewer" && e.kind === "review")).toHaveLength(2);
    expect(result.usage.costUsd).toBeGreaterThan(0);
  });
});

describe("coder nudges", () => {
  it("asks the model to continue when it stops without calling a tool", async () => {
    const { workspace, sandbox, events, sink } = await setup();
    const text = {
      content: [{ type: "text" as const, text: "Let me think about this." }],
      finishReason: { unified: "length" as const, raw: "length" },
      usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
      warnings: [],
    };
    const model = scriptedModel([
      text as unknown as ReturnType<typeof toolCall>,
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("finish", { summary: "Fixed." }),
    ]);
    const result = await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 10, sink, runBaseline: false });
    expect(result.outcome).toBe("changes");
    expect(result.usage.steps).toBe(3);
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("You stopped without calling a tool");
    expect(events.some((e) => e.message.includes("paused"))).toBe(true);
  });

  it("accepts a plain text reply as the end once changes exist and tests pass", async () => {
    const { workspace, sandbox, events, sink } = await setup();
    const reply = {
      content: [{ type: "text" as const, text: "add() now adds; tests pass." }],
      finishReason: { unified: "stop" as const, raw: "stop" },
      usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
      warnings: [],
    };
    const model = scriptedModel([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("run_tests", {}),
      reply as unknown as ReturnType<typeof toolCall>,
    ]);
    const result = await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 10, sink, runBaseline: false });
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(result.summary).toBe("add() now adds; tests pass.");
    expect(events.some((e) => e.message.includes("paused"))).toBe(false);
  });
    it("unwraps a summary the model wrote as JSON text", async () => {
    const { workspace, sandbox, sink } = await setup();
    const reply = {
      content: [{ type: "text" as const, text: '{\n  "summary": "Fixed add()."\n}' }],
      finishReason: { unified: "stop" as const, raw: "stop" },
      usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
      warnings: [],
    };
    const model = scriptedModel([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("run_tests", {}),
      reply as unknown as ReturnType<typeof toolCall>,
    ]);
    const result = await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 10, sink, runBaseline: false });
    expect(result.summary).toBe("Fixed add().");
  });
  it("marks round-one feedback as possibly outdated when the reviewer fails in round two", async () => {
    const { workspace, sandbox, events, sink } = await setup();
    const coder = scriptedModel([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("finish", { summary: "Fixed add." }),
      toolCall("write_file", { path: "test/extra.test.js", content: 'import test from "node:test";\ntest("x", () => {});\n' }),
      toolCall("finish", { summary: "Added a test." }),
    ]);
    let reviews = 0;
    const reviewer = new MockLanguageModelV4({
      provider: "mock",
      modelId: "openai/gpt-oss-120b",
      doGenerate: async () => {
        reviews += 1;
        if (reviews === 1) return toolCall("submit_review", { verdict: "request_changes", feedback: "Add a test." });
        throw new Error("provider unavailable");
      },
    });
    const result = await solveIssue({
      issue,
      workspace,
      sandbox,
      coder: handleFor(coder),
      reviewer: handleFor(reviewer),
      mode: "reviewer",
      maxSteps: 10,
      sink,
      runBaseline: false,
      maxRetries: 0,
    });
    expect(result.outcome).toBe("changes");
    expect(result.review).toMatchObject({ verdict: "request_changes", rounds: 1 });
    expect(result.review?.feedback).toContain("may already be addressed");
    expect(result.review?.feedback).toContain("Add a test.");
    expect(events.some((e) => e.message === "Reviewer failed; keeping the coder's patch")).toBe(true);
  });
  it("tells the coder which files it has changed, even after old output is trimmed", async () => {
    const { workspace, sandbox, sink } = await setup();
    const model = scriptedModel([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("run_tests", {}),
      toolCall("finish", { summary: "Fixed add." }),
    ]);
    await solveIssue({ issue, workspace, sandbox, coder: handleFor(model), mode: "single", maxSteps: 10, sink, runBaseline: false });
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain("Files you have changed: none yet");
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain("Files you have changed: src/math.js");
    expect(JSON.stringify(model.doGenerateCalls[2].prompt)).toContain("Last run_tests result: passed");
  });

  it("asks the reviewer again when it answers without a verdict", async () => {
    const { workspace, sandbox, events, sink } = await setup();
    const coder = scriptedModel([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      toolCall("finish", { summary: "Fixed add." }),
    ]);
    const text = {
      content: [{ type: "text" as const, text: "Looks fine to me." }],
      finishReason: { unified: "stop" as const, raw: "stop" },
      usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
      warnings: [],
    };
    const reviewer = scriptedModel([text as unknown as ReturnType<typeof toolCall>, toolCall("submit_review", { verdict: "approve", feedback: "Correct fix." })]);
    const result = await solveIssue({
      issue,
      workspace,
      sandbox,
      coder: handleFor(coder),
      reviewer: handleFor(reviewer),
      mode: "reviewer",
      maxSteps: 10,
      sink,
      runBaseline: false,
    });
    expect(reviewer.doGenerateCalls[1].toolChoice).toEqual({ type: "tool", toolName: "submit_review" });
    expect(result.review).toMatchObject({ verdict: "approve", submitted: true, feedback: "Correct fix." });
    expect(events.some((e) => e.message.includes("without a verdict"))).toBe(true);
  });
});