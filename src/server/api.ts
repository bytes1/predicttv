import "server-only";
import { connection } from "next/server";
import { failure } from "./auth";
import { runtime } from "./runtime";
import { cursorFor } from "./stream";
import { snapshot } from "./store";

export async function handle(
  req: Request,
  action: "me" | "session" | "csrf" | "events" | "world",
) {
  await connection();
  try {
    const { store, sessions, hub } = runtime();
    if (store.mode === "live" && !(await store.ready()))
      return failure(503, "NOT_READY");
    if (action === "csrf") return sessions.csrf(req);
    if (action === "session") return await sessions.signup(req);
    if (action === "me") return await sessions.me(req);
    if (action === "world")
      return Response.json(await snapshot(store, hub.size), {
        headers: { "Cache-Control": "no-store" },
      });
    const cursor = cursorFor(req);
    if (cursor === undefined) return failure(400, "INVALID_CURSOR");
    if (hub.size >= 250) return failure(429, "STREAM_LIMIT");
    return new Response(hub.subscribe(cursor, req.signal), {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return failure(503, "UNAVAILABLE");
  }
}
