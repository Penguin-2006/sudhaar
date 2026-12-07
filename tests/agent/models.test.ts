import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { isToolCallFormatError, parseModelSpec, withFallback } from "../../packages/agent/src/models";
import { solveIssue } from "../../packages/agent/src/pipeline";
import { ProcessSandbox, detectCommands } from "../../packages/agent/src/sandbox";
import { Workspace } from "../../packages/agent/src/workspace";
import { calculatorRepo, makeRepo, toolCall } from "./helpers";

function groqToolError() {
  return new APICallError({
    message: "Failed to parse tool call arguments as JSON",
    url: "https://api.groq.com/openai/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 400,
    responseBody: '{"error":{"message":"Failed to parse tool call arguments as JSON","type":"invalid_request_error","code":"tool_use_failed"}}',
    isRetryable: false,
  });
}

function scripted(steps: (ReturnType<typeof toolCall> | Error)[]) {
  let i = 0;
  return new MockLanguageModelV4({
    provider: "mock",
    modelId: "openai/gpt-oss-120b",
    doGenerate: async () => {
      const next = steps[i++];
      if (!next) throw new Error("script exhausted");
      if (next instanceof Error) throw next;
      return next;
    },
  });
}

type Provider = Parameters<typeof withFallback>[0];

describe("model helpers", () => {
  it("parses model specs", () => {
    expect(parseModelSpec("groq:openai/gpt-oss-120b")).toMatchObject({ provider: "groq", modelId: "openai/gpt-oss-120b" });
    expect(() => parseModelSpec("openai/gpt-oss-120b")).toThrow();
  });

  it("recognises Groq's malformed tool call error", () => {
    expect(isToolCallFormatError(groqToolError())).toBe(true);
    expect(isToolCallFormatError(new Error("rate limit"))).toBe(false);
    expect(isToolCallFormatError(new Error("Failed after 2 attempts with non-retryable error: 'Tool choice is required, but model did not call a tool'"))).toBe(true);
    expect(isToolCallFormatError(new Error("Tool call validation failed: attempted to call tool 'json' which was not in request.tools"))).toBe(true);
  });

  it("retries a malformed tool call before giving up", async () => {
    const state = { fallbackCalls: 0, formatRetries: 0 };
    const mock = scripted([groqToolError(), toolCall("finish", { summary: "ok" })]);
    const model = withFallback(mock as unknown as Provider, null, state);
    const result = await (model as MockLanguageModelV4).doGenerate({ prompt: [] } as never);
    expect(result.content[0]).toMatchObject({ type: "tool-call", toolName: "finish" });
    expect(state.formatRetries).toBe(1);
  });

  it("keeps the coder going when the model keeps sending malformed calls", async () => {
    const workspace = await Workspace.open(await makeRepo(calculatorRepo));
    const sandbox = new ProcessSandbox(workspace.root, await detectCommands(workspace.root));
    const state = { fallbackCalls: 0, formatRetries: 0 };
    const mock = scripted([
      toolCall("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }),
      groqToolError(),
      groqToolError(),
      groqToolError(),
      toolCall("finish", { summary: "Fixed add." }),
    ]);
    const events: string[] = [];
    const result = await solveIssue({
      issue: { number: 1, title: "add subtracts", body: "fix add", repo: "me/calc" },
      workspace,
      sandbox,
      coder: { model: withFallback(mock as unknown as Provider, null, state), spec: parseModelSpec("groq:openai/gpt-oss-120b"), fallback: null, state },
      mode: "single",
      maxSteps: 10,
      sink: (e) => events.push(e.message),
      runBaseline: false,
    });
    expect(result.outcome).toBe("changes");
    expect(result.summary).toBe("Fixed add.");
    expect(result.finalTests?.passed).toBe(true);
    expect(events.some((m) => m.includes("malformed tool call"))).toBe(true);
    const lastPrompt = JSON.stringify(mock.doGenerateCalls.at(-1)?.prompt);
    expect(lastPrompt).toContain("not valid JSON");
    expect(lastPrompt).toContain("Edited src/math.js");
  });
});