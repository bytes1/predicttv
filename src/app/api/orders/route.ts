import { marketApi } from "@/server/market-api";

export async function POST(req: Request) {
  return marketApi(req, "buy");
}
