import { tool } from "ai";
import { z } from "zod";
import type { EventSink } from "./events.js";
import { LIMITS } from "./policy.js";
import { summarizeExec, type ExecResult, type Sandbox } from "./sandbox.js";
import type { Workspace } from "./workspace.js";

export type ToolState = {
  testRuns: number;
  lastTest: ExecResult | null;
  finished: boolean;
  summary: string;
};

export function outputLimit(contextChars: number) {
  return Math.min(LIMITS.maxToolOutputChars, Math.floor(contextChars / 3));
}

function clip(text: string, limit: number) {
  return text.length > limit ? `${text.slice(0, limit)}\n[output clipped at ${limit} characters]` : text;
}

async function guarded(sink: EventSink, agent: "coder" | "reviewer", label: string, limit: number, action: () => Promise<string>) {
  try {
    const result = await action();
    sink({ agent, kind: "tool", message: label });
    return clip(result, limit);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sink({ agent, kind: "tool", message: `${label} failed`, detail: message });
    return `Error: ${message}`;
  }
}

export function readOnlyTools(workspace: Workspace, sink: EventSink, agent: "coder" | "reviewer", contextChars: number) {
  const limit = outputLimit(contextChars);
  return {
    list_files: tool({
      description: "List files and folders in the repository. Ignores node_modules, .git and build output.",
      inputSchema: z.object({
        path: z.string().nullish().describe("Folder relative to the repository root. Omit for the root."),
        depth: z.number().int().min(1).max(6).nullish().describe("How many levels deep to list. Default 3."),
      }),
      execute: ({ path, depth }) =>
        guarded(sink, agent, `list_files ${path || "."}`, limit, () => workspace.list(path ?? "", depth ?? 3)),
    }),
    read_file: tool({
      description: "Read a text file with line numbers. Long files are returned in pages of up to 400 lines.",
      inputSchema: z.object({
        path: z.string().describe("File path relative to the repository root."),
        startLine: z.number().int().min(1).nullish(),
        endLine: z.number().int().min(1).nullish(),
      }),
      execute: ({ path, startLine, endLine }) =>
        guarded(sink, agent, `read_file ${path}`, limit, () => workspace.read(path, startLine, endLine, limit - 200)),
    }),
    search_code: tool({
      description: "Search all text files for a string (case-insensitive) or a regular expression. Returns file:line matches.",
      inputSchema: z.object({
        query: z.string().min(1),
        path: z.string().nullish().describe("Limit the search to this folder or file."),
        regex: z.boolean().nullish().describe("Treat the query as a JavaScript regular expression."),
      }),
      execute: ({ query, path, regex }) =>
        guarded(sink, agent, `search_code "${query.slice(0, 60)}"`, limit, () => workspace.search(query, { dir: path, regex })),
    }),
  };
}

export function coderTools(workspace: Workspace, sandbox: Sandbox, state: ToolState, sink: EventSink, contextChars: number) {
  const limit = outputLimit(contextChars);
  return {
    ...readOnlyTools(workspace, sink, "coder", contextChars),
    edit_file: tool({
      description:
        "Replace one exact occurrence of oldText with newText in an existing file. oldText must match exactly once, including whitespace.",
      inputSchema: z.object({
        path: z.string(),
        oldText: z.string().min(1),
        newText: z.string(),
      }),
      execute: ({ path, oldText, newText }) =>
        guarded(sink, "coder", `edit_file ${path}`, limit, async () => {
          const result = await workspace.edit(path, oldText, newText);
          return `Edited ${result.path} near line ${result.line}.`;
        }),
    }),
    write_file: tool({
      description: "Create a new file, or replace the whole content of a small existing file.",
      inputSchema: z.object({
        path: z.string(),
        content: z.string(),
      }),
      execute: ({ path, content }) =>
        guarded(sink, "coder", `write_file ${path}`, limit, async () => {
          const result = await workspace.write(path, content);
          return `${result.created ? "Created" : "Replaced"} ${result.path}.`;
        }),
    }),
    delete_file: tool({
      description: "Delete a file that the fix makes obsolete. Never delete tests to make them pass.",
      inputSchema: z.object({ path: z.string() }),
      execute: ({ path }) =>
        guarded(sink, "coder", `delete_file ${path}`, limit, async () => {
          const result = await workspace.remove(path);
          return `Deleted ${result.path}.`;
        }),
    }),
    run_tests: tool({
      description: "Run the project's test suite in an isolated sandbox with no network. Returns pass or fail and the end of the output.",
      inputSchema: z.object({}),
      execute: async () => {
        state.testRuns += 1;
        const result = await sandbox.test();
        await workspace.reconcile();
        state.lastTest = result;
        const passed = result.exitCode === 0;
        sink({
          agent: "coder",
          kind: "test",
          message: passed ? "Tests passed" : result.timedOut ? "Tests timed out" : "Tests failed",
          detail: summarizeExec(result, 1_500),
        });
        return summarizeExec(result, Math.max(1_000, limit - 500));
      },
    }),
    finish: tool({
      description: "Call this once when you are done. Summarize what you changed and why, and anything the reviewer should check.",
      inputSchema: z.object({
        summary: z.string().describe("A few sentences for the human reviewer."),
      }),
      execute: async ({ summary }) => {
        state.finished = true;
        state.summary = summary.trim();
        sink({ agent: "coder", kind: "status", message: "Coder finished", detail: state.summary });
        return "Recorded. Stop now.";
      },
    }),
  };
}

export type ReviewDecision = { verdict: "approve" | "request_changes"; feedback: string };

export function reviewerTools(workspace: Workspace, decision: { value: ReviewDecision | null }, sink: EventSink, contextChars: number) {
  return {
    ...readOnlyTools(workspace, sink, "reviewer", contextChars),
    submit_review: tool({
      description: "Submit your review. Call exactly once.",
      inputSchema: z.object({
        verdict: z.enum(["approve", "request_changes"]),
        feedback: z.string().describe("For request_changes: a numbered list of concrete problems. For approve: one or two sentences."),
      }),
      execute: async ({ verdict, feedback }) => {
        decision.value = { verdict, feedback: feedback.trim() };
        sink({ agent: "reviewer", kind: "review", message: verdict === "approve" ? "Reviewer approved" : "Reviewer requested changes", detail: feedback.trim() });
        return "Review recorded.";
      },
    }),
  };
}
