import { marketApi } from "@/server/market-api";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  return marketApi(req, "cancel", (await context.params).id);
}
