import type { ModelMessage } from "ai";

const BULKY_INPUT_TOOLS = new Set(["write_file", "edit_file"]);
const TRIMMED_CHARS = 200;

type Part = { type: string; [key: string]: unknown };

function size(messages: ModelMessage[]) {
  let total = 0;
  for (const message of messages) total += typeof message.content === "string" ? message.content.length : JSON.stringify(message.content).length;
  return total;
}

function trimText(value: string) {
  if (value.length <= TRIMMED_CHARS) return value;
  return `${value.slice(0, TRIMMED_CHARS)}\n[older output trimmed to save context: ${value.length - TRIMMED_CHARS} more characters. Call the tool again if you still need it.]`;
}

function trimInput(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    out[key] = typeof value === "string" && value.length > TRIMMED_CHARS ? `[${value.length} characters omitted]` : value;
  }
  return out;
}

export function compactMessages(messages: ModelMessage[], budgetChars = 16_000, keepRecent = 2): ModelMessage[] {
  if (size(messages) <= budgetChars) return messages;
  const copy = messages.map((message) =>
    Array.isArray(message.content) ? ({ ...message, content: message.content.map((part) => ({ ...part })) } as ModelMessage) : message,
  );
  const parts = (role: string) =>
    copy.flatMap((message, index) => (message.role === role && Array.isArray(message.content) ? (message.content as Part[]).map((part) => ({ part, index })) : []));

  const lastAssistant = copy.map((m) => m.role).lastIndexOf("assistant");
  for (let i = 0; i < copy.length; i += 1) {
    const message = copy[i];
    if (message.role === "assistant" && Array.isArray(message.content) && i !== lastAssistant) {
      (message as { content: Part[] }).content = (message.content as Part[]).filter((part) => part.type !== "reasoning");
    }
  }
  if (size(copy) <= budgetChars) return copy;

  const results = parts("tool").filter(({ part }) => part.type === "tool-result");
  for (const { part } of results.slice(0, Math.max(0, results.length - keepRecent))) {
    const output = part.output as { type: string; value: unknown };
    if ((output.type === "text" || output.type === "error-text") && typeof output.value === "string" && output.value.length > TRIMMED_CHARS) {
      part.output = { ...output, value: trimText(output.value) };
      if (size(copy) <= budgetChars) return copy;
    }
  }

  const calls = parts("assistant").filter(({ part }) => part.type === "tool-call" && BULKY_INPUT_TOOLS.has(String(part.toolName)));
  for (const { part } of calls.slice(0, Math.max(0, calls.length - keepRecent))) {
    part.input = trimInput(part.input);
    if (size(copy) <= budgetChars) return copy;
  }
  return copy;
}
