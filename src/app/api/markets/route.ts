import { marketApi } from "@/server/market-api";

export async function GET(req: Request) {
  return marketApi(req, "list");
}
