import { connection } from "next/server";
import { runtime } from "@/server/runtime";
import {
  fetchLiveNewTvStreams,
  fixtureStreams,
} from "@/server/broadcast/streams";

export async function GET() {
  await connection();
  try {
    const { store } = runtime();
    if (store.mode === "fixture") {
      return Response.json(fixtureStreams(), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    const data = await fetchLiveNewTvStreams();
    return Response.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "STREAMS_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
