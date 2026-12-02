import { z } from "zod";

const snapshot = z
  .object({
    passed: z.boolean(),
    exitCode: z.number().int().nullable(),
    timedOut: z.boolean(),
    summary: z.string().max(20_000),
  })
  .nullable();

export const resultSchema = z.object({
  outcome: z.enum(["changes", "no_changes", "rejected_by_policy"]),
  summary: z.string().max(10_000),
  changes: z.array(z.object({ path: z.string().min(1).max(500), content: z.string().nullable() })).max(25),
  diff: z.string().max(2_000_000),
  policyProblems: z.array(z.string().max(1_000)).max(50),
  install: snapshot,
  baselineTests: snapshot,
  finalTests: snapshot,
  review: z
    .object({
      verdict: z.enum(["approve", "request_changes"]),
      feedback: z.string().max(10_000),
      rounds: z.number().int().min(1).max(10),
      submitted: z.boolean(),
    })
    .nullable(),
  usage: z.object({
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    steps: z.number().int().min(0),
    costUsd: z.number().min(0),
    testRuns: z.number().int().min(0),
    fallbackCalls: z.number().int().min(0),
  }),
  models: z.object({ coder: z.string().max(200), reviewer: z.string().max(200).nullable() }),
  durationMs: z.number().min(0),
});

export type RunResult = z.infer<typeof resultSchema>;

export const eventSchema = z.object({
  at: z.string().datetime(),
  agent: z.enum(["harness", "coder", "reviewer"]),
  kind: z.enum(["status", "tool", "test", "review", "error"]),
  message: z.string().max(500),
  detail: z.string().max(8_000).optional(),
});
