import { probe } from "@/server/status";

export function GET() {
  return probe("database");
}

