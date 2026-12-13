import { handle } from "@/server/api";

export function POST(request: Request) {
  return handle(request, "session");
}
