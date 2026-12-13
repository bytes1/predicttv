import { handle } from "@/server/api";

export function GET(request: Request) {
  return handle(request, "events");
}
