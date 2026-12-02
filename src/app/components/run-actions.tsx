"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function RunActions({ runId, status, canDecide }: { runId: string; status: string; canDecide: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canDecide) {
    return <p className="text-sm text-neutral-500">Only people with write access to this repository can approve, reject or retry.</p>;
  }

  async function act(action: "approve" | "reject" | "retry", body?: object) {
    if (action === "reject" && !window.confirm("Reject this change? Nothing will be pushed.")) return;
    setBusy(action);
    setError(null);
    const response = await fetch(`/api/runs/${runId}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string; id?: string };
    setBusy(null);
    if (!response.ok) {
      setError(data.error ?? "Something went wrong.");
      router.refresh();
      return;
    }
    if (action === "retry" && data.id) router.push(`/runs/${data.id}`);
    else router.refresh();
  }

  const button = "rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {status === "awaiting_approval" ? (
          <>
            <button type="button" disabled={busy !== null} onClick={() => act("approve")} className={`${button} bg-green-700 text-white hover:bg-green-800`}>
              {busy === "approve" ? "Opening pull request..." : "Approve and open pull request"}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => act("reject")} className={`${button} border border-neutral-300 bg-white hover:bg-neutral-100`}>
              Reject
            </button>
          </>
        ) : null}
        {["failed", "no_changes", "rejected"].includes(status) ? (
          <>
            <button type="button" disabled={busy !== null} onClick={() => act("retry")} className={`${button} bg-neutral-900 text-white hover:bg-neutral-700`}>
              {busy === "retry" ? "Starting..." : "Retry"}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => act("retry", { mode: "reviewer" })} className={`${button} border border-neutral-300 bg-white hover:bg-neutral-100`}>
              Retry with reviewer agent
            </button>
          </>
        ) : null}
      </div>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
