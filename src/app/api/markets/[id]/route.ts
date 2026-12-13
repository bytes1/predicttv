import { marketApi } from "@/server/market-api";

export async function GET(req: Request, context: {params: Promise<{id:string}>}) {
  return marketApi(req, "market", (await context.params).id);
}
