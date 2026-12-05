import Link from "next/link";
import { notFound } from "next/navigation";
import { DiffView } from "@/app/components/diff-view";
import { RunActions } from "@/app/components/run-actions";
import { SignInButton } from "@/app/components/sign-in-button";
import { StatusBadge } from "@/app/components/status-badge";
import { Timeline } from "@/app/components/timeline";
import { currentSession } from "@/lib/auth";
import type { RunResult } from "@/lib/result-schema";
import { accessFor, eventsAfter, getRun } from "@/lib/runs";

export const dynamic = "force-dynamic";

function TestBlock({ title, snapshot }: { title: string; snapshot: RunResult["finalTests"] }) {
  if (!snapshot) return null;
  return (
    <details className="rounded-lg border border-neutral-200 bg-white">
      <summary className="flex cursor-pointer items-center justify-between px-3 py-2 text-sm">
        <span className="font-medium">{title}</span>
        <span className={snapshot.passed ? "text-green-700" : "text-red-700"}>{snapshot.passed ? "passed" : snapshot.timedOut ? "timed out" : "failed"}</span>
      </summary>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap border-t border-neutral-200 p-3 text-xs">{snapshot.summary}</pre>
    </details>
  );
}

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await currentSession();
  if (!session) {
    return (
      <div className="space-y-4">
        <p className="text-neutral-600">Sign in with GitHub to view this run.</p>
        <SignInButton callbackURL={`/runs/${id}`} />
      </div>
    );
  }
  const run = await getRun(id);
  if (!run) notFound();
  const access = await accessFor(run, session.user.id);
  if (!access.canView) notFound();
  const events = await eventsAfter(run.id, 0);
  const result = run.result as RunResult | null;
  const issueUrl = `https://github.com/${run.owner}/${run.repo}/issues/${run.issueNumber}`;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link href="/dashboard" className="text-sm text-neutral-500 hover:underline">
          ← All runs
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{run.issueTitle}</h1>
          <StatusBadge status={run.status} />
        </div>
        <p className="text-sm text-neutral-600">
          <a href={issueUrl} className="hover:underline">
            {run.owner}/{run.repo}#{run.issueNumber}
          </a>{" "}
          · started by @{run.triggeredBy} · {run.mode === "reviewer" ? "coder + reviewer" : "single agent"}
          {run.decidedBy ? ` · decided by @${run.decidedBy}` : ""}
        </p>
        {run.prUrl ? (
          <p className="text-sm">
            Pull request:{" "}
            <a href={run.prUrl} className="font-medium text-green-700 hover:underline">
              #{run.prNumber}
            </a>
          </p>
        ) : null}
        {run.error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{run.error}</p> : null}
      </div>

      <RunActions runId={run.id} status={run.status} canDecide={access.canDecide} />

      {result ? (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Result</h2>
          <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm whitespace-pre-wrap">{result.summary || "The agent did not write a summary."}</div>
          {result.review ? (
            <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm">
              <p className="font-medium">
                Reviewer: {!result.review.submitted ? "no verdict" : result.review.verdict === "approve" ? "approved" : "requested changes"} after {result.review.rounds} round(s)
              </p>
              <p className="mt-1 whitespace-pre-wrap text-neutral-700">{result.review.feedback}</p>
            </div>
          ) : null}
          <div className="grid gap-2">
            <TestBlock title="Tests before the change" snapshot={result.baselineTests} />
            <TestBlock title="Tests after the change" snapshot={result.finalTests} />
            <TestBlock title="Dependency install" snapshot={result.install} />
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              ["Steps", String(result.usage.steps)],
              ["Tokens", (result.usage.inputTokens + result.usage.outputTokens).toLocaleString("en-IN")],
              ["Est. cost at paid rates", `$${result.usage.costUsd.toFixed(4)}`],
              ["Time", `${Math.round(result.durationMs / 1000)}s`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-neutral-200 bg-white p-3">
                <dt className="text-xs text-neutral-500">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-neutral-500">
            Model: {result.models.coder}
            {result.models.reviewer ? `, reviewer ${result.models.reviewer}` : ""}
            {result.usage.fallbackCalls ? ` (fallback model used ${result.usage.fallbackCalls} times)` : ""}
          </p>
          <h3 className="pt-2 font-semibold">Diff</h3>
          <DiffView diff={result.diff} />
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Timeline</h2>
        <Timeline
          runId={run.id}
          status={run.status}
          initial={events.map((event) => ({ ...event, at: event.at.toISOString() }))}
        />
      </section>
    </div>
  );
}
