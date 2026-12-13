import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import type { Store } from "./store";

const token = /^[a-f0-9]{64}$/;
const ttl = 7 * 86400;
const secure = process.env.NODE_ENV === "production";
const prefix = secure ? "__Host-ptv-" : "ptv-";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function cookie(req: Request, name: string) {
  const value = req.headers
    .get("cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(prefix + name + "="))
    ?.split("=")[1];
  return value && token.test(value) ? value : undefined;
}
function setCookie(name: string, value: string) {
  return (
    prefix +
    name +
    "=" +
    value +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    ttl +
    (secure ? "; Secure" : "")
  );
}
export function originFor(value: string | undefined, fixture: boolean) {
  const origin = value ?? (fixture ? "http://localhost:3000" : "");
  const u = new URL(origin);
  if (
    u.origin !== origin ||
    (u.protocol !== "https:" &&
      !(
        u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
      ))
  )
    throw Error("Invalid origin");
  return origin;
}
export const privateHeaders = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
};
export function failure(status: number, code: string) {
  return Response.json(
    { code, message: "Request unavailable", requestId: randomUUID() },
    { status, headers: privateHeaders },
  );
}
export class Sessions {
  private buckets = new Map<string, { until: number; count: number }>();
  constructor(
    private store: Store,
    private origin: string,
    private secret: string,
  ) {}
  private allow(key: string, max: number) {
    const now = Date.now();
    for (const [k, v] of this.buckets)
      if (v.until <= now) this.buckets.delete(k);
    const b = this.buckets.get(key) ?? { until: now + 60000, count: 0 };
    this.buckets.set(key, b);
    return ++b.count <= max;
  }
  csrf(req: Request) {
    if (!this.allow("csrf", 240)) return failure(429, "RATE_LIMIT");
    const value = cookie(req, "csrf") ?? randomBytes(32).toString("hex");
    return Response.json(
      { token: value },
      {
        headers: { ...privateHeaders, "Set-Cookie": setCookie("csrf", value) },
      },
    );
  }
  async account(req: Request) {
    const raw = cookie(req, "session");
    return raw ? this.store.me(hash(raw)) : undefined;
  }
  async me(req: Request) {
    const account = await this.account(req);
    return account
      ? Response.json(account, { headers: privateHeaders })
      : failure(401, "SESSION_REQUIRED");
  }
  authorize(req: Request) {
    if (req.headers.get("origin") !== this.origin)
      return failure(403, "ORIGIN");
    const csrf = cookie(req, "csrf");
    const proof = req.headers.get("x-csrf-token") ?? "";
    if (
      !csrf ||
      !token.test(proof) ||
      !timingSafeEqual(Buffer.from(csrf), Buffer.from(proof))
    )
      return failure(403, "CSRF");
    const key = z.uuid().safeParse(req.headers.get("idempotency-key"));
    if (!key.success) return failure(400, "INVALID_REQUEST");
    if (!this.allow("requests", 180) || !this.allow(hash(csrf), 12))
      return failure(429, "RATE_LIMIT");
    return {csrf,key:key.data};
  }
  async signup(req: Request) {
    const proof=this.authorize(req);
    if(proof instanceof Response) return proof;
    const {csrf,key}=proof;
    if (req.body) {
      const reader = req.body.getReader();
      if (!(await reader.read()).done) {
        void reader.cancel().catch(() => {});
        return failure(400, "INVALID_REQUEST");
      }
    }
    const existing = await this.account(req);
    if (existing) return Response.json(existing, { headers: privateHeaders });
    if (!this.allow("signup", 60)) return failure(429, "RATE_LIMIT");
    // Reproduce a lost Set-Cookie only with both the same browser proof and request key.
    const raw = createHmac("sha256", this.secret)
      .update(csrf + ":" + key)
      .digest("hex");
    const account = await this.store.join(
      hash(raw),
      hash(key),
      Date.now() + ttl * 1000,
    );
    if (!account) return failure(409, "SIGNUP_CONFLICT");
    return Response.json(account, {
      headers: { ...privateHeaders, "Set-Cookie": setCookie("session", raw) },
    });
  }
}
