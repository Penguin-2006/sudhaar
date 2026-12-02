import { currentSession } from "@/lib/auth";
import { json } from "@/lib/http";
import { accessFor, eventsAfter, getRun } from "@/lib/runs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return json({ error: "Sign in first" }, 401);
  const { id } = await params;
  const run = await getRun(id);
  if (!run) return json({ error: "Not found" }, 404);
  const access = await accessFor(run, session.user.id);
  if (!access.canView) return json({ error: "Not found" }, 404);
  const after = Number(new URL(request.url).searchParams.get("after") ?? 0) || 0;
  const events = await eventsAfter(run.id, after);
  return json({ status: run.status, updatedAt: run.updatedAt, events });
}
