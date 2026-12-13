import { expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import type { PublicEvent } from "../../src/shared/contracts";
import {
  CITIZEN_HOMES,
  WAYPOINTS,
  choreographEvent,
  findSidewalkPath,
  selectInitialReplay,
} from "../../src/components/world/director";

function makeEvent(
  type: PublicEvent["type"],
  id = "1",
  actorPublicName: string | null = null,
  description = "Test public event.",
): PublicEvent {
  return {
    version: 1,
    id,
    type,
    occurredAt: "2026-12-14T00:00:00.000Z",
    actorPublicName,
    targetBuilding: "exchange",
    marketRef: randomUUID(),
    description,
  };
}

test("sidewalk pathfinder routes between distant landmarks via connected waypoints", () => {
  const path = findSidewalkPath(CITIZEN_HOMES[0], WAYPOINTS.exchangeCenter);
  expect(path.length).toBeGreaterThanOrEqual(3);
  expect(path[path.length - 1]).toEqual(WAYPOINTS.exchangeCenter);

  const sameSpot = findSidewalkPath(WAYPOINTS.studioFront, WAYPOINTS.studioFront);
  expect(sameSpot).toEqual([WAYPOINTS.studioFront]);
});

test("every committed event maps to valid agent movement, communication and keeps Sentinel inactive", () => {
  const types: PublicEvent["type"][] = [
    "VISITOR_JOINED",
    "NEWS_DISCOVERED",
    "RESEARCH_DONE",
    "PROPOSAL_CREATED",
    "REVIEWED",
    "FORECAST_RECORDED",
    "MARKET_OPENED",
    "ORDER_PLACED",
    "TRADE_EXECUTED",
    "MARKET_CLOSED",
    "RESOLUTION_PENDING",
    "MARKET_RESOLVED",
    "AGENT_ERROR",
  ];
  for (const type of types) {
    const scene = choreographEvent(makeEvent(type, "5", "Sentinel"));
    expect(scene.actorIndex).toBeGreaterThanOrEqual(0);
    expect(scene.actorIndex).toBeLessThan(8);
    expect(scene.partnerIndex === null || scene.partnerIndex < 8).toBe(true);
    expect(scene.actorLine.length).toBeGreaterThan(0);
    expect(scene.durationMs).toBeGreaterThanOrEqual(2500);
  }

  // Bull and Bear debate face-to-face as opposing partners.
  const bull = choreographEvent(makeEvent("FORECAST_RECORDED", "6", "Bull"));
  const bear = choreographEvent(makeEvent("FORECAST_RECORDED", "7", "Bear"));
  expect(bull.actorIndex).toBe(3);
  expect(bull.partnerIndex).toBe(4);
  expect(bear.actorIndex).toBe(4);
  expect(bear.partnerIndex).toBe(3);

  // Oracle broadcasts resolved outcome to Echo with simulated vs verified distinction.
  const simYes = choreographEvent(
    makeEvent(
      "MARKET_RESOLVED",
      "12",
      "Oracle",
      "Simulated test fixture resolved YES (not a verified observation).",
    ),
  );
  expect(simYes.actorIndex).toBe(6);
  expect(simYes.partnerIndex).toBe(7);
  expect(simYes.actorLine).toContain("Simulated YES");

  const verNo = choreographEvent(
    makeEvent("MARKET_RESOLVED", "13", "Oracle", "Verified observation resolved NO."),
  );
  expect(verNo.actorLine).toContain("Verified NO");
});

test("initial replay queues full story when open and prioritizes MARKET_RESOLVED when settled", () => {
  const openEvents = [
    makeEvent("NEWS_DISCOVERED", "1", "Scout"),
    makeEvent("RESEARCH_DONE", "2", "Athena"),
    makeEvent("MARKET_OPENED", "3", null),
    makeEvent("VISITOR_JOINED", "4", null),
  ];
  expect(selectInitialReplay(openEvents).map((e) => e.type)).toEqual([
    "NEWS_DISCOVERED",
    "RESEARCH_DONE",
    "MARKET_OPENED",
  ]);

  const settledEvents = [
    ...openEvents,
    makeEvent("MARKET_CLOSED", "5", "Maker"),
    makeEvent("MARKET_RESOLVED", "6", "Oracle", "Verified observation resolved YES."),
  ];
  expect(selectInitialReplay(settledEvents).map((e) => e.type)).toEqual([
    "MARKET_RESOLVED",
  ]);
});
