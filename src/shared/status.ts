import { statusSchema, type Status } from "./contracts";

export function statusFor(probe: "health" | "shell" | "database", setting?: string): Status {
  const mode = setting === undefined || setting === "fixture" ? "fixture"
    : setting === "live" ? "live" : "unconfigured";
  const status = probe === "health" ? "ok"
    : probe === "shell" && mode === "fixture" ? "ready" : "unavailable";
  return statusSchema.parse({ mode, status });
}
