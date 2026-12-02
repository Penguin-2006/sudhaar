"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export type TimelineEvent = { id: number; at: string; agent: string; kind: string; message: string; detail: string | null };

const LIVE = new Set(["queued", "running", "approved"]);

const AGENT_STYLE: Record<string, string> = {
  harness: "text-neutral-500",
  coder: "text-blue-700",
  reviewer: "text-purple-700",
};

export function Timeline({ runId, status, initial }: { runId: string; status: string; initial: TimelineEvent[] }) {
  const [events, setEvents] = useState(initial);
  const [current, setCurrent] = useState(status);
  const lastId = useRef(initial.at(-1)?.id ?? 0);
  const router = useRouter();
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!LIVE.has(current)) return;
    let stopped = false;
    const tick = async () => {
      try {
        const response = await fetch(`/api/runs/${runId}?after=${lastId.current}`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { status: string; events: TimelineEvent[] };
        if (stopped) return;
        if (data.events.length) {
          lastId.current = data.events[data.events.length - 1].id;
          setEvents((previous) => [...previous, ...data.events]);
        }
        if (data.status !== current) {
          setCurrent(data.status);
          router.refresh();
        }
      } catch {}
    };
    const timer = setInterval(tick, 3_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [current, runId, router]);

  useEffect(() => {
    if (LIVE.has(current)) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [events.length, current]);

  return (
    <div className="max-h-[480px] overflow-y-auto rounded-lg border border-neutral-200 bg-white">
      <ol className="divide-y divide-neutral-100 text-sm">
        {events.map((event) => (
          <li key={event.id} className="px-3 py-2">
            <div className="flex gap-3">
              <span className="shrink-0 font-mono text-xs leading-5 text-neutral-400">{new Date(event.at).toLocaleTimeString()}</span>
              <span className={`w-16 shrink-0 text-xs font-medium leading-5 ${AGENT_STYLE[event.agent] ?? ""}`}>{event.agent}</span>
              <span className={event.kind === "error" ? "text-red-700" : ""}>{event.message}</span>
            </div>
            {event.detail ? (
              <details className="ml-[8.5rem] mt-1">
                <summary className="cursor-pointer text-xs text-neutral-500">details</summary>
                <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-neutral-50 p-2 text-xs">{event.detail}</pre>
              </details>
            ) : null}
          </li>
        ))}
        {LIVE.has(current) ? <li className="px-3 py-2 text-xs text-neutral-400">Live: refreshing every few seconds...</li> : null}
      </ol>
      <div ref={bottom} />
    </div>
  );
}
