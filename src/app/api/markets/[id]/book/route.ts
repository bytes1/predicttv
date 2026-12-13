import { marketApi } from "@/server/market-api";

export async function GET(req: Request, context: {params: Promise<{id:string}>}) {
  return marketApi(req, "book", (await context.params).id);
}
