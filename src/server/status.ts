import "server-only";
import { statusFor } from "@/shared/status";
import { connection } from "next/server";
import { runtime } from "./runtime";

export async function probe(kind: Parameters<typeof statusFor>[0]) {
  await connection();
  const body = statusFor(kind, process.env.APP_MODE);
  if (kind !== "health" && (body.mode === "live" || kind === "shell")) {
    try {
      body.status = (await runtime().store.ready()) ? "ready" : "unavailable";
    } catch {
      body.status = "unavailable";
    }
  }
  return Response.json(body, {
    status: body.status === "unavailable" ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
