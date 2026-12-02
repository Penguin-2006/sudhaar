import { currentSession } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { retryRun } from "@/lib/runs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return json({ error: "Sign in first" }, 401);
  const { id } = await params;
  try {
    const body = (await request.json().catch(() => ({}))) as { mode?: unknown };
    const mode = body.mode === "single" || body.mode === "reviewer" ? body.mode : undefined;
    const run = await retryRun(id, session.user.id, mode);
    return json({ ok: true, id: run.id, status: run.status, prUrl: run.prUrl });
  } catch (error) {
    return errorResponse(error);
  }
}
