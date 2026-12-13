import { marketApi } from "@/server/market-api";

export async function GET(req: Request) {
  return marketApi(req, "positions", new URL(req.url).searchParams.get("marketId") ?? undefined);
}
