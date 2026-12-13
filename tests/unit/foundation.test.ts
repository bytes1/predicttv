import { expect, test, vi } from "vitest";
import type { Pool } from "pg";
import { Sessions, originFor } from "../../src/server/auth";
import { guarded, transaction } from "../../src/server/db/connection";
import { Fixture, joined, publicEvent, snapshot } from "../../src/server/store";
import { Hub, cursorFor } from "../../src/server/stream";

const origin = "http://localhost:3000";
test("signup checks browser proof, re-entry, lost response and expiry", async () => {
  const store = new Fixture();
  const sessions = new Sessions(store, origin, "test");
  const response = sessions.csrf(new Request(origin));
  const { token } = await response.json();
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  const headers = {
    origin,
    cookie,
    "x-csrf-token": token,
    "idempotency-key": crypto.randomUUID(),
  };
  const post = (extra: Record<string, string> = {}) =>
    sessions.signup(
      new Request(origin, {
        method: "POST",
        headers: { ...headers, ...extra },
      }),
    );
  expect((await post({ origin: "https://bad.example" })).status).toBe(403);
  expect((await post({ "x-csrf-token": "bad" })).status).toBe(403);
  expect((await post({ "idempotency-key": "" })).status).toBe(400);
  expect(
    (
      await sessions.signup(
        new Request(origin, {
          method: "POST",
          headers,
          body: '{"actor_id":"other"}',
        }),
      )
    ).status,
  ).toBe(400);
  const first = await sessions.signup(
    new Request(origin, { method: "POST", headers, body: new Blob([]) }),
  );
  const account = await first.json();
  expect(account.availableTicks).toBe("100000");
  expect(await (await post()).json()).toEqual(account);
  const session = first.headers.get("set-cookie")!.split(";")[0];
  expect(
    await (
      await post({
        cookie: cookie + "; " + session,
        "idempotency-key": crypto.randomUUID(),
      })
    ).json(),
  ).toEqual(account);
  expect((await snapshot(store)).cursor).toBe("1");
  const req = new Request(origin, { headers: { cookie: session } });
  expect((await sessions.me(req)).status).toBe(200);
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(8 * 86400000);
    expect((await sessions.me(req)).status).toBe(401);
    expect((await post()).status).toBe(409);
  } finally {
    vi.useRealTimers();
  }
});
test("signup throttles repeated requests from a browser", async () => {
  const sessions = new Sessions(new Fixture(), origin, "test");
  const csrf = sessions.csrf(new Request(origin));
  const headers = {
    origin,
    cookie: csrf.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": (await csrf.json()).token,
    "idempotency-key": crypto.randomUUID(),
  };
  const post = () =>
    sessions.signup(new Request(origin, { method: "POST", headers }));
  for (let i = 0; i < 12; i++) expect((await post()).status).toBe(200);
  expect((await post()).status).toBe(429);
});
test("configuration and branch checks fail closed", () => {
  for (const bad of [
    "http://example.com",
    "https://x.example/path",
    "null",
    "",
  ])
    expect(() => originFor(bad, false)).toThrow();
  const url = (id: string) =>
    "postgres://user:example@" + id + ".region.neon.tech/demo?sslmode=require";
  const env = {
    NODE_ENV: "test" as const,
    DATABASE_URL: url("ep-dev-pooler"),
    DATABASE_URL_DIRECT: url("ep-dev"),
    NEON_DEV_ENDPOINT: "ep-dev",
    TEST_DATABASE_URL: url("ep-test"),
    NEON_TEST_ENDPOINT: "ep-test",
  };
  expect(guarded("test", env).id).toBe("ep-test");
  for (const patch of [
    { NODE_ENV: "production" as const },
    { NEON_TEST_ENDPOINT: "ep-dev" },
    { DATABASE_URL_DIRECT: url("ep-other") },
    { TEST_DATABASE_URL: url("ep-dev") },
    { NEON_DEV_ENDPOINT: "" },
    { TEST_DATABASE_URL: url("ep-test-pooler") },
  ]) {
    expect(() => guarded("test", { ...env, ...patch })).toThrow();
  }
});
test("rollback and release on error", async () => {
  const query = vi.fn(),
    release = vi.fn();
  const pool = { connect: async () => ({ query, release }) } as unknown as Pool;
  await expect(
    transaction(pool, async () => {
      throw Error("fail");
    }),
  ).rejects.toThrow("fail");
  expect(query.mock.calls.flat()).toEqual(["BEGIN", "ROLLBACK"]);
  expect(release).toHaveBeenCalledOnce();
});
test("public projection and cursor validation", () => {
  const raw = {
    ...joined("9007199254740993"),
    prompt: "private",
    description: "private",
    actorPublicName: "private",
  };
  expect(JSON.stringify(publicEvent(raw))).not.toContain("private");
  expect(publicEvent(raw).id).toBe("9007199254740993");
  for (const after of ["-1", "00", "1.5", "9223372036854775808", "1&after=2"])
    expect(cursorFor(new Request(origin + "?after=" + after))).toBeUndefined();
  expect(
    cursorFor(
      new Request(origin + "?after=0", { headers: { "Last-Event-ID": "42" } }),
    ),
  ).toBe("42");
});
test("two readers share ordered events, reconnect exactly once, reset and release", async () => {
  const store = new Fixture();
  const hub = new Hub(store);
  const signal = new AbortController();
  const open = (id: string) => hub.subscribe(id, signal.signal).getReader();
  const a = open("0"),
    b = open("0");
  const read = async (r: typeof a) =>
    new TextDecoder().decode((await r.read()).value);
  await Promise.all([read(a), read(b)]);
  const join = async (i: string) => store.join(i, i, Date.now() + 60000);
  await join("1");
  await hub.poll();
  expect(await read(a)).toBe(await read(b));
  await b.cancel();
  await join("2");
  await join("3");
  await hub.poll();
  const c = open("1");
  await read(c);
  await hub.poll();
  for (const id of ["2", "3"]) {
    const message = await read(a);
    expect(message).toContain("id: " + id + "\n");
    expect(await read(c)).toBe(message);
  }
  await hub.poll();
  await join("4");
  await hub.poll();
  expect(await read(c)).toContain("id: 4\n");
  const ahead = open("99");
  await read(ahead);
  await hub.poll();
  expect(await read(ahead)).toContain("event: reset");
  signal.abort();
  expect(hub.size).toBe(0);
  expect(hub.running).toBe(false);
});
