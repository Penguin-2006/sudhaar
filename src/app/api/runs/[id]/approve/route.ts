import { currentSession } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { approveRun } from "@/lib/runs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return json({ error: "Sign in first" }, 401);
  const { id } = await params;
  try {
    const run = await approveRun(id, session.user.id);
    return json({ ok: true, id: run.id, status: run.status, prUrl: run.prUrl });
  } catch (error) {
    return errorResponse(error);
  }
}
