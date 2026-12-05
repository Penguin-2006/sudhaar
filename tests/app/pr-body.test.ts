import { describe, expect, it } from "vitest";
import { pullRequestBody, type Run } from "@/lib/runs";
import type { RunResult } from "@/lib/result-schema";

const run = { id: "abcdefgh12345678", issueNumber: 12 } as Run;
const result: RunResult = {
  outcome: "changes",
  summary: "Fixed the bug.",
  changes: [{ path: "src/a.js", content: "x" }],
  diff: "",
  policyProblems: [],
  install: null,
  baselineTests: null,
  finalTests: { passed: true, exitCode: 0, timedOut: false, summary: "ok ```weird```" },
  review: { verdict: "approve", feedback: "Looks right.", rounds: 1, submitted: true },
  usage: { inputTokens: 1000, outputTokens: 200, steps: 9, costUsd: 0.00027, testRuns: 2, fallbackCalls: 0 },
  models: { coder: "groq:openai/gpt-oss-120b", reviewer: "groq:openai/gpt-oss-120b" },
  durationMs: 1000,
};

describe("pull request body", () => {
  it("links the issue, includes tests and review, and neutralises code fences", () => {
    const body = pullRequestBody(run, result, "alice");
    expect(body.startsWith("Closes #12")).toBe(true);
    expect(body).toContain("The test suite passed");
    expect(body).toContain("Verdict: **approve**");
    expect(body).toContain("Approved by @alice");
    expect(body).toContain("'''weird'''");
    expect(body.match(/```/g)).toHaveLength(2);
  });
  it("does not call a missing review an approval", () => {
    const body = pullRequestBody(run, { ...result, review: { verdict: "approve", feedback: "The reviewer did not submit a verdict.", rounds: 1, submitted: false } }, "alice");
    expect(body).toContain("The reviewer did not give a verdict after 1 round(s).");
    expect(body).not.toContain("Verdict: **approve**");
  });
});
