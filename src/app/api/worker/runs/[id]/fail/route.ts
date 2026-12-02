import { z } from "zod";
import { bearer, json } from "@/lib/http";
import { failRun, runForLease } from "@/lib/runs";

const bodySchema = z.object({ error: z.string().max(2_000) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await runForLease(id, bearer(request));
  if (!run) return json({ error: "Unauthorized" }, 401);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  await failRun(run.id, parsed.success ? parsed.data.error : "The worker reported an error.");
  return json({ ok: true });
}
