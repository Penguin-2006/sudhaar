import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WorkerApi, createEventBuffer } from "./api.js";
import type { AgentEvent } from "./events.js";
import { solveIssue } from "./pipeline.js";
import { downloadRepo } from "./repo.js";
import { createSandbox, detectCommands } from "./sandbox.js";
import { readSettings, timeLog } from "./settings.js";
import { Workspace } from "./workspace.js";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

async function main() {
  const runId = required("SUDHAAR_RUN_ID");
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(runId)) throw new Error("SUDHAAR_RUN_ID has an unexpected format.");
  const api = new WorkerApi(required("SUDHAAR_API_URL"), required("WORKER_SECRET"), runId);
  const log = timeLog("worker");
  const dir = await mkdtemp(path.join(os.tmpdir(), "sudhaar-"));
  const repoDir = path.join(dir, "repo");
  let buffer: ReturnType<typeof createEventBuffer> | null = null;
  try {
    const settings = readSettings();
    const claim = await api.claim();
    buffer = createEventBuffer(api);
    const events = buffer;
    const sink = (event: Omit<AgentEvent, "at">) => {
      log(event);
      events.push({ ...event, at: new Date().toISOString() });
    };
    sink({ agent: "harness", kind: "status", message: `Claimed run for ${claim.repo.fullName}#${claim.issue.number}` });
    const download = await downloadRepo(claim.repo, claim.token, repoDir, process.env.GITHUB_API_URL || undefined);
    sink({
      agent: "harness",
      kind: "status",
      message: `Downloaded ${claim.repo.fullName} at ${claim.repo.sha.slice(0, 7)}${download.skippedEntries ? ` (skipped ${download.skippedEntries} links)` : ""}`,
    });
    const workspace = await Workspace.open(repoDir);
    const commands = await detectCommands(repoDir);
    const sandbox = createSandbox(settings.sandbox, workspace.root, commands);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Run exceeded ${settings.maxMinutes} minutes.`)), settings.maxMinutes * 60_000);
    try {
      const result = await solveIssue({
        issue: { number: claim.issue.number, title: claim.issue.title, body: claim.issue.body, repo: claim.repo.fullName },
        workspace,
        sandbox,
        coder: settings.coder,
        reviewer: settings.reviewer,
        mode: claim.run.mode,
        maxSteps: claim.run.maxSteps,
        reasoning: settings.reasoning,
        budget: { contextChars: settings.contextChars, maxOutputTokens: settings.maxOutputTokens },
        sink,
        abortSignal: controller.signal,
      });
      await buffer.close();
      buffer = null;
      await api.complete(result);
      log({ agent: "harness", kind: "status", message: `Reported result: ${result.outcome}` });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[sudhaar] run failed: ${message}`);
    if (buffer) await buffer.close();
    await api.fail(message);
    process.exitCode = 1;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

void main();
