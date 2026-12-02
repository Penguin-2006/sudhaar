import { z } from "zod";
import { env } from "@/lib/env";
import { secretsMatch } from "@/lib/github";
import { bearer, errorResponse, json } from "@/lib/http";
import { claimRun } from "@/lib/runs";

const bodySchema = z.object({ runId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) });

export async function POST(request: Request) {
  if (!secretsMatch(env().WORKER_SECRET, bearer(request))) return json({ error: "Unauthorized" }, 401);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "runId is required" }, 400);
  try {
    return json(await claimRun(parsed.data.runId));
  } catch (error) {
    return errorResponse(error);
  }
}
