import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { compactMessages } from "../../packages/agent/src/compact";

function round(i: number, chars = 1000): ModelMessage[] {
  return [
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "thinking ".repeat(50) },
        { type: "tool-call", toolCallId: `c${i}`, toolName: "write_file", input: { path: "a", content: "y".repeat(chars) } },
      ],
    },
    { role: "tool", content: [{ type: "tool-result", toolCallId: `c${i}`, toolName: "write_file", output: { type: "text", value: "x".repeat(chars) } }] },
  ];
}

const sizeOf = (messages: ModelMessage[]) => messages.reduce((n, m) => n + JSON.stringify(m.content).length, 0);

describe("compaction", () => {
  it("leaves conversations under budget alone", () => {
    const messages = [round(1), round(2)].flat();
    expect(compactMessages(messages, 100_000)).toBe(messages);
  });

  it("drops old reasoning, then trims old outputs until under budget, keeping recent ones", () => {
    const messages: ModelMessage[] = [{ role: "user", content: "fix it" }, ...Array.from({ length: 10 }, (_, i) => round(i)).flat()];
    const compacted = compactMessages(messages, 10_000);
    expect(sizeOf(compacted)).toBeLessThanOrEqual(10_000);
    const first = (compacted[2] as { content: { output: { value: string } }[] }).content[0].output.value;
    const last = (compacted[compacted.length - 1] as { content: { output: { value: string } }[] }).content[0].output.value;
    expect(first).toContain("trimmed");
    expect(last.length).toBe(1000);
    expect((compacted[1] as { content: { type: string }[] }).content.some((p) => p.type === "reasoning")).toBe(false);
    expect((compacted[compacted.length - 2] as { content: { type: string }[] }).content.some((p) => p.type === "reasoning")).toBe(true);
    expect(compacted[0]).toEqual({ role: "user", content: "fix it" });
    expect((messages[2] as { content: { output: { value: string } }[] }).content[0].output.value.length).toBe(1000);
  });

  it("trims bulky tool inputs when outputs are not enough", () => {
    const messages: ModelMessage[] = Array.from({ length: 6 }, (_, i) => round(i, 3000)).flat();
    const compacted = compactMessages(messages, 14_000);
    const firstCall = (compacted[0] as { content: { type: string; input?: { content: string } }[] }).content.find((p) => p.type === "tool-call");
    expect(firstCall?.input?.content).toContain("omitted");
  });
});
