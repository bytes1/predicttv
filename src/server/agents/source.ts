import { createHash } from "node:crypto";
import { z } from "zod";
import { feed, history, sourceSchema, type Source } from "../../shared/episode";

export function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export async function readJson(response: Response, max: number) {
  if (!response.ok || !response.body) throw Error("Provider unavailable");
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw Error("Oversize response");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
const row = z.object({
  time_tag: z.iso.datetime(),
  satellite: z.int().positive(),
  flux: z.number().positive().max(0.01),
  energy: z.literal("0.1-0.8nm"),
  electron_contaminaton: z.literal(false),
});
export function readings(data: unknown, now: number) {
  const rows = new Map<number, { satellite: number; flux: number }>();
  for (const item of z.array(z.unknown()).max(4000).parse(data)) {
    const r = row.safeParse(item);
    if (!r.success) continue;
    const t = Date.parse(r.data.time_tag);
    if (t % 60000 || t + 60000 > now) continue;
    if (rows.has(t)) throw Error("Duplicate timestamp");
    rows.set(t, { satellite: r.data.satellite, flux: r.data.flux });
  }
  return rows;
}
export function sourceAt(
  time: number,
  retrieved: number,
  satellite: number,
  samples: Source["samples"],
  fixture = false,
) {
  const data = {
    url: fixture ? null : feed,
    publishedAt: new Date(time).toISOString(),
    retrievedAt: new Date(retrieved).toISOString(),
    satellite,
    samples,
  };
  return sourceSchema.parse({
    ...data,
    hash: digest({ url: data.url, satellite, time }),
    excerpt:
      "Three consecutive one-minute GOES readings: " +
      samples.join(", ") +
      " nW/m².",
  });
}
export function checkSource(input: Source, now: number) {
  const s = sourceSchema.parse(input),
    t = Date.parse(s.publishedAt),
    seen = Date.parse(s.retrievedAt);
  if (
    t % 60000 ||
    seen < t + 60000 ||
    seen > now ||
    now - t > 15 * 60000 ||
    JSON.stringify(s) !==
      JSON.stringify(sourceAt(t, seen, s.satellite, s.samples, !s.url))
  )
    throw Error("Invalid or stale evidence");
  return s;
}
export async function discover() {
  const [raw, archive] = await Promise.all(
    [feed, history].map(async (url) =>
      readJson(
        await fetch(url, {
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        }),
        1200000,
      ),
    ),
  );
  const now = Date.now(),
    recent = readings(raw, now),
    prior = readings(archive, now);
  const time = Math.max(...recent.keys()),
    last = recent.get(time);
  if (!last) throw Error("No observations");
  const samples = [2, 1, 0].map((i) => {
    const t = time - i * 60000,
      a = recent.get(t),
      b = prior.get(t);
    if (
      !a ||
      !b ||
      a.satellite !== last.satellite ||
      b.satellite !== a.satellite ||
      a.flux !== b.flux
    )
      throw Error("Unverified history");
    return Math.round(a.flux * 1e9);
  }) as Source["samples"];
  return checkSource(sourceAt(time, now, last.satellite, samples), now);
}
