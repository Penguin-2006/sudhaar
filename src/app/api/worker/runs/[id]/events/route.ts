import { z } from "zod";
import { bearer, errorResponse, json } from "@/lib/http";
import { eventSchema } from "@/lib/result-schema";
import { appendEvents, runForLease } from "@/lib/runs";

const bodySchema = z.object({ events: z.array(eventSchema).max(100) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await runForLease(id, bearer(request));
  if (!run) return json({ error: "Unauthorized" }, 401);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid events" }, 400);
  try {
    await appendEvents(run.id, parsed.data.events);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
