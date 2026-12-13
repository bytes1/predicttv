import { connection } from "next/server";
import { runtime } from "@/server/runtime";
import { streamRuleSchema } from "@/shared/streams";
import {
  evaluateStreamRule,
  fetchLiveNewTvStreams,
  fixtureStreams,
} from "@/server/broadcast/streams";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  await connection();
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(
      { error: "INVALID_RULE" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const parsed = streamRuleSchema.safeParse(body);
  if (!parsed.success || parsed.data.streamId !== id) {
    return Response.json(
      { error: "INVALID_RULE" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const { store } = runtime();
    const list =
      store.mode === "fixture"
        ? fixtureStreams()
        : await fetchLiveNewTvStreams({ bypassCache: true });
    const match = list.streams.find((s) => s.id === id) ?? null;
    const verification = evaluateStreamRule(
      parsed.data,
      match
        ? {
            checksPassed: match.checksPassed,
            checksFailed: match.checksFailed,
            stepCount: match.stepCount,
          }
        : null,
      Date.now(),
    );
    return Response.json(verification, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "VERIFY_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
