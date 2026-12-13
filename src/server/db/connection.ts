import { Pool, type PoolClient } from "pg";

export function endpoint(raw: string | undefined, pooled: boolean) {
  if (!raw) throw Error("Missing Neon connection");
  const url = new URL(raw);
  const [host, ...suffix] = url.hostname.split(".");
  const id = host.replace(/-pooler$/, "");
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !/^ep-[a-z0-9-]+$/.test(id) ||
    host.endsWith("-pooler") !== pooled ||
    !/^[a-z0-9.-]+\.neon\.tech$/.test(suffix.join(".")) ||
    !url.username ||
    !url.password ||
    !/^\/[\w-]+$/.test(url.pathname) ||
    (url.port && url.port !== "5432") ||
    url.hash ||
    [...url.searchParams.keys()].some(
      (k) => !["sslmode", "channel_binding"].includes(k),
    ) ||
    !["require", "verify-full"].includes(url.searchParams.get("sslmode") ?? "")
  ) {
    throw Error("Invalid Neon identity");
  }
  return {
    id,
    host: id + "." + suffix.join("."),
    database: url.pathname.slice(1),
    url,
  };
}

export function guarded(
  target: "dev" | "test",
  env: NodeJS.ProcessEnv = process.env,
) {
  if (
    (env.NODE_ENV && !["test", "development"].includes(env.NODE_ENV)) ||
    env.VERCEL_ENV === "production" ||
    env.APP_ENV === "production"
  )
    throw Error("Production prohibited");
  const dev = endpoint(env.DATABASE_URL, true);
  const direct = endpoint(env.DATABASE_URL_DIRECT, false);
  if (
    dev.host !== direct.host ||
    dev.database !== direct.database ||
    dev.id !== env.NEON_DEV_ENDPOINT ||
    /(^|[-_])prod(uction)?([-_]|$)/i.test(dev.id + "-" + dev.database) ||
    dev.id === env.NEON_TEST_ENDPOINT
  )
    throw Error("Unconfirmed dev branch");
  if (env.TEST_DATABASE_URL || env.NEON_TEST_ENDPOINT || target === "test") {
    const test = endpoint(env.TEST_DATABASE_URL, false);
    if (
      test.id !== env.NEON_TEST_ENDPOINT ||
      test.id === dev.id ||
      /(^|[-_])prod(uction)?([-_]|$)/i.test(test.id + "-" + test.database)
    )
      throw Error("Unconfirmed test branch");
    if (target === "test") return test;
  }
  return direct;
}

export function poolFor({ url, database }: ReturnType<typeof endpoint>) {
  const pool = new Pool({
    host: url.hostname,
    port: 5432,
    database,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true },
    enableChannelBinding: true,
    max: 6,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  pool.on("error", () => console.error("Database connection interrupted"));
  return pool;
}

export async function transaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
  snapshot = false,
) {
  const c = await pool.connect();
  let discard = false;
  try {
    await c.query(
      snapshot ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
    );
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await c.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    c.release(discard);
  }
}
