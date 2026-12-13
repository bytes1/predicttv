import { timingSafeEqual } from "node:crypto";
import { runtime } from "@/server/runtime";
import { failure, privateHeaders } from "@/server/auth";
import { connection } from "next/server";

async function control(req: Request, write: boolean) {
  await connection();
  const secret = process.env.ADMIN_SECRET;
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  if (
    !secret ||
    secret.length < 32 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return failure(403, "FORBIDDEN");
  try {
    const { pool } = runtime();
    if (!pool) return failure(409, "FIXTURE");
    const fields = "status,paused,updated_at";
    if (!write)
      return Response.json(
        (
          await pool.query(
            "SELECT " + fields + " FROM episode_job WHERE singleton",
          )
        ).rows[0],
        { headers: privateHeaders },
      );
    const action = req.headers.get("x-runtime-action");
    if (action !== "pause" && action !== "resume")
      return failure(400, "INVALID_ACTION");
    const result = await pool.query(
      "UPDATE episode_job SET paused=$1,updated_at=now(),lease_token=NULL,lease_until=NULL WHERE singleton AND paused<>$1",
      [action === "pause"],
    );
    return Response.json(
      { changed: !!result.rowCount },
      { headers: privateHeaders },
    );
  } catch {
    return failure(503, "UNAVAILABLE");
  }
}
export function GET(req: Request) {
  return control(req, false);
}
export function POST(req: Request) {
  return control(req, true);
}
