import { after } from "next/server";
import { env } from "@/lib/env";
import { verifyWebhookSignature } from "@/lib/github";
import { json } from "@/lib/http";
import { startRun } from "@/lib/runs";
import { handleWebhook } from "@/lib/webhook";

export async function POST(request: Request) {
  const body = await request.text();
  if (!verifyWebhookSignature(env().GITHUB_WEBHOOK_SECRET, body, request.headers.get("x-hub-signature-256"))) {
    return json({ error: "Invalid signature" }, 401);
  }
  const event = request.headers.get("x-github-event") ?? "";
  if (event === "ping") return json({ ok: true, pong: true });
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const outcome = await handleWebhook(event, payload);
  if (outcome.kind === "created") {
    const run = outcome.run;
    after(() => startRun(run));
    return json({ ok: true, runId: run.id }, 202);
  }
  if (outcome.kind === "duplicate") return json({ ok: true, duplicateOf: outcome.runId });
  if (outcome.kind === "installation") return json({ ok: true, installation: outcome.action });
  return json({ ok: true, ignored: outcome.reason });
}
