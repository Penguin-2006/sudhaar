import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, lt, or } from "drizzle-orm";
import { validatePatch } from "@sudhaar/agent/policy";
import { db } from "./db";
import { account, runEvents, runs, type RunStatus } from "./db/schema";
import { APP_URL, env } from "./env";
import {
  canRead,
  canWrite,
  commentOnIssue,
  dispatchWorker,
  installationOctokit,
  loginForGithubId,
  mintReadOnlyToken,
  repoPermission,
  type Permission,
} from "./github";
import { publishPullRequest } from "./publish";
import type { RunResult } from "./result-schema";

export type Run = typeof runs.$inferSelect;

export class RunError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function newRunId() {
  return randomBytes(12).toString("base64url");
}

export function hashLease(lease: string) {
  return createHash("sha256").update(lease).digest("hex");
}

export function runUrl(id: string) {
  return `${APP_URL}/runs/${id}`;
}

function isUniqueViolation(error: unknown) {
  const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === "23505";
}

export type NewRun = {
  installationId: number;
  repoId: number;
  owner: string;
  repo: string;
  issueNumber: number;
  issueTitle: string;
  mode: "single" | "reviewer";
  trigger: "label" | "comment" | "retry";
  triggeredBy: string;
};

export async function createRun(input: NewRun): Promise<{ run: Run; created: boolean }> {
  try {
    const [run] = await db
      .insert(runs)
      .values({ id: newRunId(), ...input, issueTitle: input.issueTitle.slice(0, 300), status: "queued" })
      .returning();
    return { run, created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const [existing] = await db
      .select()
      .from(runs)
      .where(and(eq(runs.repoId, input.repoId), eq(runs.issueNumber, input.issueNumber), inArray(runs.status, ["queued", "running", "awaiting_approval", "approved"])))
      .limit(1);
    if (!existing) throw error;
    return { run: existing, created: false };
  }
}

export async function addEvent(runId: string, event: { agent: string; kind: string; message: string; detail?: string | null }) {
  await db.insert(runEvents).values({ runId, at: new Date(), agent: event.agent, kind: event.kind, message: event.message, detail: event.detail ?? null });
}

export async function startRun(run: Run) {
  await addEvent(run.id, { agent: "harness", kind: "status", message: `Run queued by @${run.triggeredBy} (${run.mode} mode)` });
  await commentOnIssue(
    run.installationId,
    run.owner,
    run.repo,
    run.issueNumber,
    `Sudhaar is working on this issue (${run.mode === "reviewer" ? "coder + reviewer" : "single agent"}). Follow along here: ${runUrl(run.id)}\n\nNothing is pushed to this repository until a maintainer approves the change.`,
  );
  try {
    const result = await dispatchWorker(run.id);
    await addEvent(run.id, {
      agent: "harness",
      kind: "status",
      message: result.dispatched ? "Worker requested on GitHub Actions" : "Waiting for a worker (DISPATCH_MODE=none: start one with npm run worker)",
    });
  } catch (error) {
    await failRun(run.id, `Could not start the worker: ${(error as Error).message}`);
  }
}

export async function failRun(runId: string, message: string) {
  const [run] = await db
    .update(runs)
    .set({ status: "failed", error: message.slice(0, 2_000), finishedAt: new Date(), leaseHash: null })
    .where(and(eq(runs.id, runId), inArray(runs.status, ["queued", "running"])))
    .returning();
  if (!run) return null;
  await addEvent(runId, { agent: "harness", kind: "error", message: "Run failed", detail: message.slice(0, 2_000) });
  await commentOnIssue(run.installationId, run.owner, run.repo, run.issueNumber, `Sudhaar could not finish this run: ${message.slice(0, 500)}\n\nDetails: ${runUrl(run.id)}`);
  return run;
}

export async function sweepStaleRuns() {
  const queuedCutoff = new Date(Date.now() - 20 * 60_000);
  const runningCutoff = new Date(Date.now() - 75 * 60_000);
  const stale = await db
    .select({ id: runs.id, status: runs.status })
    .from(runs)
    .where(or(and(eq(runs.status, "queued"), lt(runs.createdAt, queuedCutoff)), and(eq(runs.status, "running"), lt(runs.claimedAt, runningCutoff))));
  for (const run of stale) {
    await failRun(run.id, run.status === "queued" ? "No worker picked up this run within 20 minutes." : "The worker did not finish within 75 minutes.");
  }
  return stale.length;
}

export async function claimRun(runId: string) {
  const lease = randomBytes(32).toString("base64url");
  const [run] = await db
    .update(runs)
    .set({ status: "running", leaseHash: hashLease(lease), claimedAt: new Date() })
    .where(and(eq(runs.id, runId), eq(runs.status, "queued")))
    .returning();
  if (!run) throw new RunError("This run is not waiting for a worker.", 409);
  try {
    const octokit = installationOctokit(run.installationId);
    const [{ data: repo }, { data: issue }] = await Promise.all([
      octokit.rest.repos.get({ owner: run.owner, repo: run.repo }),
      octokit.rest.issues.get({ owner: run.owner, repo: run.repo, issue_number: run.issueNumber }),
    ]);
    const { data: ref } = await octokit.rest.git.getRef({ owner: run.owner, repo: run.repo, ref: `heads/${repo.default_branch}` });
    const { token } = await mintReadOnlyToken(run.installationId, run.repoId);
    await db.update(runs).set({ baseBranch: repo.default_branch, baseSha: ref.object.sha, issueTitle: issue.title.slice(0, 300) }).where(eq(runs.id, run.id));
    await addEvent(run.id, { agent: "harness", kind: "status", message: `Worker started on ${repo.default_branch} at ${ref.object.sha.slice(0, 7)}` });
    return {
      lease,
      run: { id: run.id, mode: run.mode, maxSteps: env().MAX_STEPS },
      repo: { owner: run.owner, name: run.repo, sha: ref.object.sha, fullName: `${run.owner}/${run.repo}` },
      issue: { number: run.issueNumber, title: issue.title, body: (issue.body ?? "").slice(0, 20_000) },
      token,
    };
  } catch (error) {
    await failRun(run.id, `Preparing the worker failed: ${(error as Error).message}`);
    throw new RunError("Preparing the worker failed.", 502);
  }
}

export async function runForLease(runId: string, lease: string | null) {
  if (!lease) return null;
  const [run] = await db.select().from(runs).where(and(eq(runs.id, runId), eq(runs.status, "running"), eq(runs.leaseHash, hashLease(lease)))).limit(1);
  return run ?? null;
}

export async function appendEvents(runId: string, events: { at: string; agent: string; kind: string; message: string; detail?: string }[]) {
  if (events.length === 0) return;
  await db.insert(runEvents).values(
    events.map((event) => ({ runId, at: new Date(event.at), agent: event.agent, kind: event.kind, message: event.message, detail: event.detail ?? null })),
  );
}

export async function completeRun(run: Run, result: RunResult) {
  let status: RunStatus;
  let error: string | null = null;
  if (result.outcome === "changes") {
    const problems = validatePatch(result.changes);
    if (problems.length > 0) {
      status = "failed";
      error = `The patch broke a safety rule: ${problems.join(" ")}`;
    } else {
      status = "awaiting_approval";
    }
  } else if (result.outcome === "no_changes") {
    status = "no_changes";
  } else {
    status = "failed";
    error = `The patch broke a safety rule: ${result.policyProblems.join(" ")}`;
  }
  const [updated] = await db
    .update(runs)
    .set({ status, result, error, leaseHash: null, finishedAt: status === "awaiting_approval" ? null : new Date() })
    .where(and(eq(runs.id, run.id), eq(runs.status, "running")))
    .returning();
  if (!updated) throw new RunError("This run is no longer running.", 409);
  const tests = result.finalTests ? (result.finalTests.passed ? "tests pass" : "tests fail") : "tests were not run";
  const message =
    status === "awaiting_approval"
      ? `A fix is ready for review: ${result.changes.length} file(s) changed, ${tests}${result.review ? (result.review.submitted ? `, reviewer: ${result.review.verdict.replace("_", " ")}` : ", reviewer gave no verdict") : ""}. A maintainer can approve it to open a pull request: ${runUrl(run.id)}`
      : status === "no_changes"
        ? `Sudhaar did not make any changes.\n\n> ${result.summary.slice(0, 1_000).replace(/\n/g, "\n> ")}\n\nDetails: ${runUrl(run.id)}`
        : `Sudhaar's change was discarded: ${error}\n\nDetails: ${runUrl(run.id)}`;
  await addEvent(run.id, { agent: "harness", kind: "status", message: status === "awaiting_approval" ? "Waiting for a maintainer to approve" : `Finished: ${status.replace("_", " ")}` });
  await commentOnIssue(run.installationId, run.owner, run.repo, run.issueNumber, message);
  return updated;
}

export async function getRun(runId: string) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  return run ?? null;
}

export async function eventsAfter(runId: string, afterId: number) {
  return db
    .select()
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), gt(runEvents.id, afterId)))
    .orderBy(runEvents.id)
    .limit(500);
}

export async function githubIdForUser(userId: string) {
  const [row] = await db
    .select({ accountId: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "github")))
    .limit(1);
  return row?.accountId ?? null;
}

const permissionCache = new Map<string, { value: { login: string; permission: Permission }; expires: number }>();

export async function permissionFor(run: Pick<Run, "installationId" | "owner" | "repo" | "repoId">, githubId: string, fresh = false) {
  const key = `${run.repoId}:${githubId}`;
  const cached = permissionCache.get(key);
  if (!fresh && cached && cached.expires > Date.now()) return cached.value;
  const octokit = installationOctokit(run.installationId);
  const login = await loginForGithubId(octokit, githubId);
  const permission = await repoPermission(octokit, run.owner, run.repo, login);
  const value = { login, permission };
  permissionCache.set(key, { value, expires: Date.now() + 60_000 });
  return value;
}

export async function accessFor(run: Run, userId: string, fresh = false) {
  const githubId = await githubIdForUser(userId);
  if (!githubId) return { githubId: null, login: null, permission: "none" as Permission, canView: false, canDecide: false };
  try {
    const { login, permission } = await permissionFor(run, githubId, fresh);
    return { githubId, login, permission, canView: canRead(permission), canDecide: canWrite(permission) };
  } catch {
    return { githubId, login: null, permission: "none" as Permission, canView: false, canDecide: false };
  }
}

export async function visibleRuns(userId: string, limit = 100) {
  await sweepStaleRuns();
  const recent = await db.select().from(runs).orderBy(desc(runs.createdAt)).limit(limit);
  const githubId = await githubIdForUser(userId);
  if (!githubId) return [];
  const repos = new Map<number, boolean>();
  for (const run of recent) {
    if (repos.has(run.repoId)) continue;
    try {
      repos.set(run.repoId, canRead((await permissionFor(run, githubId)).permission));
    } catch {
      repos.set(run.repoId, false);
    }
  }
  return recent.filter((run) => repos.get(run.repoId));
}

function fence(text: string) {
  return text.replace(/```/g, "'''");
}

export function pullRequestBody(run: Run, result: RunResult, approver: string) {
  const lines = [`Closes #${run.issueNumber}`, "", "## What changed", "", result.summary || "(no summary)", "", "## Tests", ""];
  if (result.finalTests) {
    lines.push(result.finalTests.passed ? "The test suite passed in Sudhaar's sandbox after this change." : "**The test suite failed in Sudhaar's sandbox after this change.** Please check before merging.");
    lines.push("", "<details><summary>Test output</summary>", "", "```text", fence(result.finalTests.summary.slice(-3_000)), "```", "", "</details>");
  } else {
    lines.push("Tests were not run.");
  }
  if (result.review) {
    const verdict = result.review.submitted ? `Verdict: **${result.review.verdict.replace("_", " ")}**` : "The reviewer did not give a verdict";
    lines.push("", "## Automated review", "", `${verdict} after ${result.review.rounds} round(s).`, "", result.review.feedback);
  }
  lines.push(
    "",
    "---",
    `Generated by [Sudhaar](${runUrl(run.id)}) with \`${result.models.coder}\`${result.models.reviewer ? ` and reviewer \`${result.models.reviewer}\`` : ""} in ${result.usage.steps} steps (about $${result.usage.costUsd.toFixed(4)} at paid API rates). Approved by @${approver}.`,
  );
  return lines.join("\n");
}

export async function approveRun(runId: string, userId: string) {
  const run = await getRun(runId);
  if (!run) throw new RunError("Run not found.", 404);
  const access = await accessFor(run, userId, true);
  if (!access.canDecide || !access.login || !access.githubId) throw new RunError("You need write access to this repository to approve.", 403);
  if (run.status !== "awaiting_approval") throw new RunError(`This run is ${run.status.replace("_", " ")}, not waiting for approval.`, 409);
  const [locked] = await db
    .update(runs)
    .set({ status: "approved", decidedBy: access.login, error: null })
    .where(and(eq(runs.id, run.id), eq(runs.status, "awaiting_approval")))
    .returning();
  if (!locked) throw new RunError("Someone else already decided on this run.", 409);
  const result = locked.result as RunResult;
  await addEvent(run.id, { agent: "harness", kind: "status", message: `Approved by @${access.login}; opening a pull request` });
  try {
    if (!locked.baseSha || !locked.baseBranch) throw new Error("The run has no base commit.");
    const pr = await publishPullRequest({
      octokit: installationOctokit(locked.installationId),
      owner: locked.owner,
      repo: locked.repo,
      runId: locked.id,
      issueNumber: locked.issueNumber,
      issueTitle: locked.issueTitle,
      baseBranch: locked.baseBranch,
      baseSha: locked.baseSha,
      files: result.changes,
      body: pullRequestBody(locked, result, access.login),
      coAuthor: { login: access.login, githubId: access.githubId },
    });
    const [done] = await db
      .update(runs)
      .set({ status: "pr_opened", prUrl: pr.url, prNumber: pr.number, finishedAt: new Date() })
      .where(eq(runs.id, run.id))
      .returning();
    await addEvent(run.id, { agent: "harness", kind: "status", message: `Opened pull request #${pr.number}`, detail: pr.url });
    return done;
  } catch (error) {
    const message = `Opening the pull request failed: ${(error as Error).message}`;
    await db.update(runs).set({ status: "awaiting_approval", decidedBy: null, error: message.slice(0, 2_000) }).where(eq(runs.id, run.id));
    await addEvent(run.id, { agent: "harness", kind: "error", message: "Opening the pull request failed", detail: message });
    throw new RunError(message, 502);
  }
}

export async function rejectRun(runId: string, userId: string) {
  const run = await getRun(runId);
  if (!run) throw new RunError("Run not found.", 404);
  const access = await accessFor(run, userId, true);
  if (!access.canDecide || !access.login) throw new RunError("You need write access to this repository to reject.", 403);
  const [updated] = await db
    .update(runs)
    .set({ status: "rejected", decidedBy: access.login, finishedAt: new Date() })
    .where(and(eq(runs.id, run.id), eq(runs.status, "awaiting_approval")))
    .returning();
  if (!updated) throw new RunError("This run is not waiting for approval.", 409);
  await addEvent(run.id, { agent: "harness", kind: "status", message: `Rejected by @${access.login}` });
  await commentOnIssue(run.installationId, run.owner, run.repo, run.issueNumber, `@${access.login} rejected Sudhaar's proposed change. Nothing was pushed. Details: ${runUrl(run.id)}`);
  return updated;
}

export async function retryRun(runId: string, userId: string, mode?: "single" | "reviewer") {
  const run = await getRun(runId);
  if (!run) throw new RunError("Run not found.", 404);
  const access = await accessFor(run, userId, true);
  if (!access.canDecide || !access.login) throw new RunError("You need write access to this repository to retry.", 403);
  if (!["failed", "no_changes", "rejected"].includes(run.status)) throw new RunError("Only failed, rejected or empty runs can be retried.", 409);
  const { run: next, created } = await createRun({
    installationId: run.installationId,
    repoId: run.repoId,
    owner: run.owner,
    repo: run.repo,
    issueNumber: run.issueNumber,
    issueTitle: run.issueTitle,
    mode: mode ?? run.mode,
    trigger: "retry",
    triggeredBy: access.login,
  });
  if (!created) throw new RunError("Another run for this issue is already in progress.", 409);
  await startRun(next);
  return next;
}
