import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import type { ModelHandle } from "../../packages/agent/src/models";

export async function makeRepo(files: Record<string, string>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sudhaar-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
  return root;
}

export const calculatorRepo = {
  "package.json": JSON.stringify({ name: "calc", type: "module", scripts: { test: "node --test" } }),
  "src/math.js": "export function add(a, b) {\n  return a - b;\n}\n",
  "test/math.test.js":
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/math.js";\n\ntest("add", () => {\n  assert.equal(add(2, 3), 5);\n});\n',
};

let callCounter = 0;

export function toolCall(toolName: string, input: Record<string, unknown>) {
  callCounter += 1;
  return {
    content: [{ type: "tool-call" as const, toolCallId: `call_${callCounter}`, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
    usage: {
      inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 20, text: 20, reasoning: 0 },
    },
    warnings: [],
  };
}

export function scriptedModel(script: ReturnType<typeof toolCall>[]) {
  const model = new MockLanguageModelV4({ provider: "mock", modelId: "openai/gpt-oss-120b", doGenerate: script });
  return model;
}

export function handleFor(model: MockLanguageModelV4, raw = "groq:openai/gpt-oss-120b"): ModelHandle {
  return {
    model,
    spec: { provider: "groq", modelId: raw.split(":")[1], raw },
    fallback: null,
    state: { fallbackCalls: 0 },
  };
}
