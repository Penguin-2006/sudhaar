import type { ModelMessage } from "ai";
import { addUsage, emptyUsage, runCoder, runReviewer, type AgentContext, type Budget, type Usage } from "./agents.js";
import type { EventSink } from "./events.js";
import { estimateCostUsd, providerOptionsFor, type ModelHandle } from "./models.js";
import { validatePatch } from "./policy.js";
import { issuePrompt, revisionPrompt, type IssueInput } from "./prompts.js";
import { summarizeExec, type ExecResult, type Sandbox } from "./sandbox.js";
import type { ToolState, ReviewDecision } from "./tools.js";
import type { FileChange, Workspace } from "./workspace.js";

export type Mode = "single" | "reviewer";

export type SolveOptions = {
  issue: IssueInput;
  workspace: Workspace;
  sandbox: Sandbox;
  coder: ModelHandle;
  reviewer?: ModelHandle;
  mode: Mode;
  maxSteps: number;
  maxReviewRounds?: number;
  reasoning?: "low" | "medium" | "high";
  budget?: Budget;
  sink: EventSink;
  abortSignal?: AbortSignal;
  maxRetries?: number;
  runBaseline?: boolean;
};

export type TestSnapshot = { passed: boolean; exitCode: number | null; timedOut: boolean; summary: string };

export type SolveResult = {
  outcome: "changes" | "no_changes" | "rejected_by_policy";
  summary: string;
  changes: FileChange[];
  diff: string;
  policyProblems: string[];
  install: TestSnapshot | null;
  baselineTests: TestSnapshot | null;
  finalTests: TestSnapshot | null;
  review: (ReviewDecision & { rounds: number; submitted: boolean }) | null;
  usage: Usage & { costUsd: number; testRuns: number; fallbackCalls: number };
  models: { coder: string; reviewer: string | null };
  durationMs: number;
};

function snapshot(result: ExecResult | null, chars = 6_000): TestSnapshot | null {
  if (!result) return null;
  return {
    passed: result.exitCode === 0,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    summary: summarizeExec(result, chars),
  };
}

export async function solveIssue(options: SolveOptions): Promise<SolveResult> {
  const started = Date.now();
  const sink = options.sink;
  const reasoning = options.reasoning ?? "medium";
  const usage = emptyUsage();
  let costUsd = 0;
  const reviewerHandle = options.mode === "reviewer" ? (options.reviewer ?? options.coder) : null;
  const coderCtx: AgentContext = {
    handle: options.coder,
    providerOptions: providerOptionsFor(options.coder.spec, reasoning),
    budget: options.budget,
    sink,
    abortSignal: options.abortSignal,
    maxRetries: options.maxRetries,
  };
  const track = (handle: ModelHandle, used: { inputTokens?: number; outputTokens?: number }, steps: number) => {
    addUsage(usage, used, steps);
    costUsd += estimateCostUsd(handle.spec.modelId, used.inputTokens ?? 0, used.outputTokens ?? 0);
  };

  sink({ agent: "harness", kind: "status", message: `Preparing ${options.sandbox.kind} sandbox (${options.sandbox.commands.image})` });
  const install = await options.sandbox.prepare();
  if (install) {
    sink({
      agent: "harness",
      kind: "status",
      message: install.exitCode === 0 ? "Dependencies installed" : "Dependency install failed; continuing",
      detail: summarizeExec(install, 1_500),
    });
  }
  await options.workspace.reconcile();

  let baseline: ExecResult | null = null;
  if (options.runBaseline !== false) {
    baseline = await options.sandbox.test();
    sink({
      agent: "harness",
      kind: "test",
      message: baseline.exitCode === 0 ? "Baseline tests pass before any change" : "Baseline tests fail before any change",
      detail: summarizeExec(baseline, 1_500),
    });
  }

  const state: ToolState = { testRuns: 0, lastTest: null, finished: false, summary: "" };
  let messages: ModelMessage[] = [{ role: "user", content: issuePrompt(options.issue) }];
  sink({ agent: "coder", kind: "status", message: `Coder started with ${options.coder.spec.raw}` });
  let coderRun = await runCoder(coderCtx, { workspace: options.workspace, sandbox: options.sandbox, state, messages, maxSteps: options.maxSteps });
  track(options.coder, coderRun.usage, coderRun.steps);
  messages = coderRun.messages;

  let final = await finalTests(options, state);
  let review: SolveResult["review"] = null;

  if (reviewerHandle && options.workspace.changes().length > 0) {
    const reviewerCtx: AgentContext = {
      handle: reviewerHandle,
      providerOptions: providerOptionsFor(reviewerHandle.spec, reasoning),
      budget: options.budget,
      sink,
      abortSignal: options.abortSignal,
      maxRetries: options.maxRetries,
    };
    const maxRounds = options.maxReviewRounds ?? 2;
    for (let round = 1; round <= maxRounds; round += 1) {
      sink({ agent: "reviewer", kind: "status", message: `Reviewer started (round ${round})` });
      let reviewed: Awaited<ReturnType<typeof runReviewer>>;
      try {
        reviewed = await runReviewer(reviewerCtx, {
          workspace: options.workspace,
          issue: options.issue,
          diff: options.workspace.diff(),
          testSummary: summarizeExec(final, 2_000),
          authorSummary: state.summary,
          maxSteps: 8,
        });
      } catch (error) {
        if (options.abortSignal?.aborted) throw error;
        sink({ agent: "reviewer", kind: "error", message: "Reviewer failed; keeping the coder's patch", detail: (error as Error).message });
        if (review) {
          review = {
            ...review,
            feedback: `The reviewer failed in round ${round}, after the coder revised the patch, so this feedback is from round ${review.rounds} and may already be addressed.\n\n${review.feedback}`,
          };
        }
        break;
      }
      track(reviewerHandle, reviewed.usage, reviewed.steps);
      review = { ...reviewed.decision, rounds: round, submitted: reviewed.submitted };
      if (reviewed.decision.verdict === "approve" || round === maxRounds) break;
      messages = [...messages, { role: "user", content: revisionPrompt(reviewed.decision.feedback, summarizeExec(final, 2_000)) }];
      sink({ agent: "coder", kind: "status", message: "Coder revising after review" });
      coderRun = await runCoder(coderCtx, {
        workspace: options.workspace,
        sandbox: options.sandbox,
        state,
        messages,
        maxSteps: Math.max(6, Math.floor(options.maxSteps / 2)),
      });
      track(options.coder, coderRun.usage, coderRun.steps);
      messages = coderRun.messages;
      final = await finalTests(options, state);
    }
  }

  const changes = options.workspace.changes();
  const policyProblems = changes.length > 0 ? validatePatch(changes) : [];
  const outcome: SolveResult["outcome"] = changes.length === 0 ? "no_changes" : policyProblems.length > 0 ? "rejected_by_policy" : "changes";
  sink({
    agent: "harness",
    kind: "status",
    message:
      outcome === "changes"
        ? `Done: ${changes.length} file(s) changed, final tests ${final?.exitCode === 0 ? "pass" : "fail"}`
        : outcome === "no_changes"
          ? "Done: the agent made no changes"
          : "Done: the patch broke a safety rule and was discarded",
  });
  const fallbackCalls = options.coder.state.fallbackCalls + (reviewerHandle && reviewerHandle !== options.coder ? reviewerHandle.state.fallbackCalls : 0);
  return {
    outcome,
    summary: state.summary,
    changes: outcome === "changes" ? changes : [],
    diff: outcome === "changes" ? options.workspace.diff() : "",
    policyProblems,
    install: snapshot(install, 2_000),
    baselineTests: snapshot(baseline),
    finalTests: snapshot(final),
    review,
    usage: { ...usage, costUsd, testRuns: state.testRuns, fallbackCalls },
    models: { coder: options.coder.spec.raw, reviewer: reviewerHandle?.spec.raw ?? null },
    durationMs: Date.now() - started,
  };
}

async function finalTests(options: SolveOptions, state: ToolState) {
  if (options.workspace.changes().length === 0) return state.lastTest;
  const result = await options.sandbox.test();
  await options.workspace.reconcile();
  options.sink({
    agent: "harness",
    kind: "test",
    message: result.exitCode === 0 ? "Harness test run: pass" : "Harness test run: fail",
    detail: summarizeExec(result, 1_500),
  });
  return result;
}