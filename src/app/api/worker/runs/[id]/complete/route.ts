import { z } from "zod";
import { bearer, errorResponse, json } from "@/lib/http";
import { resultSchema } from "@/lib/result-schema";
import { completeRun, runForLease } from "@/lib/runs";

const bodySchema = z.object({ result: resultSchema });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await runForLease(id, bearer(request));
  if (!run) return json({ error: "Unauthorized" }, 401);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: `Invalid result: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` }, 400);
  }
  try {
    const updated = await completeRun(run, parsed.data.result);
    return json({ ok: true, status: updated.status });
  } catch (error) {
    return errorResponse(error);
  }
}
