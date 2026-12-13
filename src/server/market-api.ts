import "server-only";
import { connection } from "next/server";
import { z } from "zod";
import { runtime } from "./runtime";
import { failure, privateHeaders } from "./auth";
import { Rejected } from "./exchange";
import { orderSchema } from "../shared/market";

async function body(req: Request) {
  if (
    req.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    !req.body
  )
    return;
  const reader = req.body.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2048) {
      void reader.cancel().catch(() => {});
      return;
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return orderSchema.safeParse(JSON.parse(text + decoder.decode())).data;
  } catch {
    return;
  }
}

export async function marketApi(
  req: Request,
  action: "list" | "market" | "book" | "positions" | "buy" | "cancel",
  id?: string,
) {
  await connection();
  try {
    const { store, exchange, sessions } = runtime();
    if (store.mode === "live" && !(await store.ready()))
      return failure(503, "NOT_READY");
    const send = (data: unknown) =>
      Response.json(data, { headers: privateHeaders });
    if (action === "buy") {
      const auth = sessions.authorize(req);
      if (auth instanceof Response) return auth;
      const account = await sessions.account(req);
      if (!account) return failure(401, "SESSION_REQUIRED");
      const input = await body(req);
      if (!input) return failure(400, "INVALID_ORDER");
      return send(
        await exchange.placeOrder(account.participantId, auth.key, input),
      );
    }
    if (action === "cancel") {
      const auth = sessions.authorize(req);
      if (auth instanceof Response) return auth;
      const account = await sessions.account(req);
      if (!account) return failure(401, "SESSION_REQUIRED");
      if (!z.uuid().safeParse(id).success)
        return failure(400, "INVALID_ORDER");
      return send(
        await exchange.cancelOrder(account.participantId, auth.key, id!),
      );
    }
    if (action !== "list" && !z.uuid().safeParse(id).success)
      return failure(400, "INVALID_MARKET");
    const m = await exchange.market(action === "list" ? undefined : id);
    if (action === "list") return send(m ? [m] : []);
    if (!m || id !== m.id) return failure(404, "UNKNOWN_MARKET");
    if (action === "positions") {
      const account = await sessions.account(req);
      if (!account) return failure(401, "SESSION_REQUIRED");
      return send(await exchange.position(account.participantId, m.id));
    }
    return send(
      action === "book"
        ? {
            YES: m.YES,
            NO: m.NO,
            book: m.book,
            recentTrades: m.recentTrades ?? [],
          }
        : m,
    );
  } catch (error) {
    return error instanceof Rejected
      ? failure(409, error.message)
      : failure(503, "UNAVAILABLE");
  }
}
