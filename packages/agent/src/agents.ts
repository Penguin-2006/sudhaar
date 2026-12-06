import { generateText, hasToolCall, isStepCount, type ModelMessage } from "ai";
import { compactMessages } from "./compact.js";
import { isToolCallFormatError } from "./models.js";
import type { EventSink } from "./events.js";
import { coderInstructions, progressNote, reviewerInstructions, reviewPrompt, type IssueInput } from "./prompts.js";
import type { Sandbox } from "./sandbox.js";
import { coderTools, reviewerTools, type ReviewDecision, type ToolState } from "./tools.js";
import type { Workspace } from "./workspace.js";
import type { ModelHandle } from "./models.js";

export type Usage = { inputTokens: number; outputTokens: number; steps: number };

export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, steps: 0 };
}

export function addUsage(total: Usage, usage: { inputTokens?: number; outputTokens?: number }, steps: number) {
  total.inputTokens += usage.inputTokens ?? 0;
  total.outputTokens += usage.outputTokens ?? 0;
  total.steps += steps;
}

export type Budget = { contextChars: number; maxOutputTokens: number };

export const DEFAULT_BUDGET: Budget = { contextChars: 14_000, maxOutputTokens: 2_500 };

export type AgentContext = {
  handle: ModelHandle;
  budget?: Budget;
  providerOptions: Record<string, Record<string, string>>;
  sink: EventSink;
  abortSignal?: AbortSignal;
  maxRetries?: number;
};

export async function runCoder(
  ctx: AgentContext,
  options: { workspace: Workspace; sandbox: Sandbox; state: ToolState; messages: ModelMessage[]; maxSteps: number },
) {
  const budget = ctx.budget ?? DEFAULT_BUDGET;
  const tools = coderTools(options.workspace, options.sandbox, options.state, ctx.sink, budget.contextChars);
  options.state.finished = false;
  const instructions = coderInstructions({ testCommand: options.sandbox.commands.test, maxSteps: options.maxSteps });
  const progressText = () =>
    progressNote(
      options.workspace.changes().map((change) => (change.content === null ? `${change.path} (deleted)` : change.path)),
      options.state.lastTest ? options.state.lastTest.exitCode === 0 : null,
    );
  let messages = options.messages;
  let steps = 0;
  const usage = { inputTokens: 0, outputTokens: 0 };
  let lastText = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remaining = options.maxSteps - steps;
    if (remaining <= 0) break;
    let progress: ModelMessage[] = [];
    let partialSteps = 0;
    const partialUsage = { inputTokens: 0, outputTokens: 0 };
    let nudge = "You stopped without calling a tool. Keep working with the tools, and call finish when you are done.";
    try {
      const result = await generateText({
        model: ctx.handle.model,
        instructions,
        messages,
        tools,
        stopWhen: [hasToolCall("finish"), isStepCount(remaining)],
        toolCallConcurrency: 1,
        maxOutputTokens: budget.maxOutputTokens,
        maxRetries: ctx.maxRetries ?? 8,
        abortSignal: ctx.abortSignal,
        providerOptions: ctx.providerOptions,
        onStepEnd: (step) => {
          progress = step.response.messages as ModelMessage[];
          partialSteps += 1;
          partialUsage.inputTokens += step.usage.inputTokens ?? 0;
          partialUsage.outputTokens += step.usage.outputTokens ?? 0;
        },
        prepareStep: ({ stepNumber, messages: current }) => ({
          instructions: `${instructions}\n\n${progressText()}`,
          messages: compactMessages(current, budget.contextChars),
          ...(stepNumber >= remaining - 1 ? { toolChoice: { type: "tool" as const, toolName: "finish" as const } } : {}),
        }),
      });
      messages = [...messages, ...result.response.messages] as ModelMessage[];
      steps += result.steps.length;
      usage.inputTokens += result.totalUsage.inputTokens ?? 0;
      usage.outputTokens += result.totalUsage.outputTokens ?? 0;
      lastText = cleanSummary(result.text);
    } catch (error) {
      if (!isToolCallFormatError(error)) throw error;
      messages = [...messages, ...progress];
      steps += partialSteps + 1;
      usage.inputTokens += partialUsage.inputTokens;
      usage.outputTokens += partialUsage.outputTokens;
      nudge = "Your last tool call could not be read because its arguments were not valid JSON. Call the tool again with valid JSON arguments. Keep string arguments short; for large changes use several edit_file calls.";
      ctx.sink({ agent: "coder", kind: "status", message: "The model sent a malformed tool call; asking it to try again" });
    }
    if (options.state.finished || steps >= options.maxSteps) break;
    if (lastText && nudge.startsWith("You stopped") && options.workspace.changes().length > 0 && options.state.lastTest?.exitCode === 0) {
      options.state.finished = true;
      options.state.summary = lastText;
      ctx.sink({ agent: "coder", kind: "status", message: "Coder finished with a text reply after passing tests", detail: lastText });
      break;
    }
    if (nudge.startsWith("You stopped")) ctx.sink({ agent: "coder", kind: "status", message: "Coder paused without calling a tool; asking it to continue" });
    messages = [...messages, { role: "user", content: nudge }];
  }
  if (!options.state.finished && lastText) options.state.summary = lastText;
  return { messages, usage, steps };
}

export async function runReviewer(
  ctx: AgentContext,
  options: { workspace: Workspace; issue: IssueInput; diff: string; testSummary: string; authorSummary: string; maxSteps: number },
) {
  const budget = ctx.budget ?? DEFAULT_BUDGET;
  const decision: { value: ReviewDecision | null } = { value: null };
  const tools = reviewerTools(options.workspace, decision, ctx.sink, budget.contextChars);
  const prompt = reviewPrompt(options.issue, options.diff, options.testSummary, options.authorSummary, Math.floor(budget.contextChars / 2));
  const common = {
    model: ctx.handle.model,
    instructions: reviewerInstructions(),
    tools,
    toolCallConcurrency: 1,
    maxOutputTokens: budget.maxOutputTokens,
    maxRetries: ctx.maxRetries ?? 8,
    abortSignal: ctx.abortSignal,
    providerOptions: ctx.providerOptions,
  };
  const result = await generateText({
    ...common,
    prompt,
    stopWhen: [hasToolCall("submit_review"), isStepCount(options.maxSteps)],
    prepareStep: ({ stepNumber, messages }) => ({
      messages: compactMessages(messages, budget.contextChars),
      ...(stepNumber >= options.maxSteps - 1 ? { toolChoice: { type: "tool" as const, toolName: "submit_review" as const } } : {}),
    }),
  });
  let steps = result.steps.length;
  const usage = { inputTokens: result.totalUsage.inputTokens ?? 0, outputTokens: result.totalUsage.outputTokens ?? 0 };
  if (!decision.value) {
    ctx.sink({ agent: "reviewer", kind: "status", message: "Reviewer answered without a verdict; asking it to submit one" });
    try {
      const forced = await generateText({
        ...common,
        messages: compactMessages(
          [
            { role: "user", content: prompt },
            ...(result.response.messages as ModelMessage[]),
            { role: "user", content: "Submit your review now by calling submit_review." },
          ],
          budget.contextChars,
        ),
        toolChoice: { type: "tool", toolName: "submit_review" },
        stopWhen: isStepCount(1),
      });
      steps += forced.steps.length;
      usage.inputTokens += forced.totalUsage.inputTokens ?? 0;
      usage.outputTokens += forced.totalUsage.outputTokens ?? 0;
    } catch (error) {
      if (!isToolCallFormatError(error)) throw error;
      steps += 1;
    }
  }
  return {
    decision: decision.value ?? { verdict: "approve" as const, feedback: "The reviewer did not submit a verdict." },
    submitted: decision.value !== null,
    usage,
    steps,
  };
}


function cleanSummary(text: string) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(trimmed) as { summary?: unknown };
    if (parsed && typeof parsed === "object" && typeof parsed.summary === "string") return parsed.summary.trim();
  } catch {}
  return text.trim();
}