import { NextResponse } from "next/server";
import { RunError } from "./runs";

export function bearer(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorResponse(error: unknown) {
  if (error instanceof RunError) return json({ error: error.message }, error.status);
  console.error(error);
  return json({ error: "Internal error" }, 500);
}
