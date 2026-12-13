import { expect, test } from "vitest";
import { accountSchema, eventSchema, ticks, utc } from "../../src/shared/contracts";
import { statusFor } from "../../src/shared/status";

test("accounts use exact nonnegative decimal strings", () => {
  const account = { participantId: "b5f620a4-0155-4c89-ab04-2b86df0a5977", availableTicks: "9007199254740993", reservedTicks: "0" };
  expect(accountSchema.parse(account)).toEqual(account);
  for (const value of [12, "01", "-1", "1.1", "", "9223372036854775808"])
    expect(ticks.safeParse(value).success).toBe(false);
});

test("public events reject extra data and local timestamps", () => {
  const event = { version: 1, id: "1", type: "REVIEWED", occurredAt: "2026-12-13T10:00:00Z",
    actorPublicName: "Athena", targetBuilding: "council", marketRef: null, description: "Review complete" };
  expect(eventSchema.parse(event)).toEqual(event);
  expect(eventSchema.safeParse({ ...event, prompt: "private" }).success).toBe(false);
  expect(utc.safeParse("2026-12-13T10:00:00").success).toBe(false);
});

test("only fixture shell readiness succeeds and unknown settings stay private", () => {
  expect(statusFor("shell").status).toBe("ready");
  expect(statusFor("shell", "live").status).toBe("unavailable");
  expect(statusFor("shell", "private")).toEqual({ mode: "unconfigured", status: "unavailable" });
  for (const mode of ["fixture", "live"]) {
    expect(statusFor("health", mode).status).toBe("ok");
    expect(statusFor("database", mode).status).toBe("unavailable");
  }
});
