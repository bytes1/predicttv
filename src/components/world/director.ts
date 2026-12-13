import { citizens, type PublicEvent } from "../../shared/contracts";

export type Point2 = readonly [number, number];

export const CITIZEN_ROLES = [
  "Discover",
  "Research & Review",
  "Propose",
  "Bull Forecast",
  "Bear Forecast",
  "Market Maker",
  "Oracle Verifier",
  "Public Narrator",
  "Inactive",
] as const;

export const CITIZEN_COLORS = [
  "#eb5746",
  "#8e54cf",
  "#2e82c9",
  "#239a48",
  "#dc3e42",
  "#ea8c22",
  "#18a5df",
  "#d84b8a",
  "#6f7784",
] as const;

export const CITIZEN_HOMES: readonly Point2[] = [
  [-4.1, 1.3], // 0 Scout (Newsroom sidewalk)
  [-2.0, -5.0], // 1 Athena (Observatory sidewalk)
  [-4.1, -4.7], // 2 Forge (Council plaza)
  [2.6, -4.6], // 3 Bull (Exchange west plaza)
  [4.8, -4.5], // 4 Bear (Exchange east corner)
  [2.5, 2.0], // 5 Maker (Central intersection)
  [-1.2, -2.2], // 6 Oracle (Central plaza)
  [0.4, 2.5], // 7 Echo (Studio entrance)
  [-1.2, 6.4], // 8 Sentinel (Inactive at Community Hub)
];

// Sidewalk & crosswalk waypoint graph aligned to the isometric road network.
export const WAYPOINTS: Record<string, Point2> = {
  newsroom: [-4.1, -0.5],
  newsroomSouth: [-4.1, 1.4],
  parkGap: [-4.1, -3.5],
  council: [-4.1, -6.1],
  nwCross: [-2.8, -3.5],
  swCross: [-2.8, 3.6],
  centralNorth: [-1.0, -3.5],
  observatory: [-0.6, -4.6],
  observatoryWest: [-1.8, -4.8],
  studioNorth: [0.4, -2.5],
  studioFront: [0.4, 2.4],
  cafeCorner: [2.6, -2.5],
  neCross: [4.0, -3.5],
  seCross: [4.0, 3.6],
  exchangeWest: [2.7, -4.6],
  exchangeCenter: [3.6, -4.6],
  exchangeEast: [4.6, -4.6],
  exchangeTrade: [3.1, -4.2],
};

const EDGES: readonly (readonly [keyof typeof WAYPOINTS, keyof typeof WAYPOINTS])[] = [
  ["newsroomSouth", "newsroom"],
  ["newsroomSouth", "swCross"],
  ["newsroom", "parkGap"],
  ["parkGap", "council"],
  ["parkGap", "nwCross"],
  ["nwCross", "swCross"],
  ["nwCross", "centralNorth"],
  ["nwCross", "observatoryWest"],
  ["council", "observatoryWest"],
  ["observatoryWest", "observatory"],
  ["centralNorth", "observatory"],
  ["centralNorth", "studioNorth"],
  ["studioNorth", "cafeCorner"],
  ["studioNorth", "studioFront"],
  ["swCross", "studioFront"],
  ["studioFront", "seCross"],
  ["cafeCorner", "neCross"],
  ["cafeCorner", "exchangeWest"],
  ["observatory", "exchangeWest"],
  ["neCross", "seCross"],
  ["neCross", "exchangeCenter"],
  ["neCross", "exchangeEast"],
  ["exchangeWest", "exchangeTrade"],
  ["exchangeTrade", "exchangeCenter"],
  ["exchangeCenter", "exchangeEast"],
];

const ADJACENCY: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const key of Object.keys(WAYPOINTS)) map.set(key, []);
  for (const [a, b] of EDGES) {
    map.get(a)!.push(b);
    map.get(b)!.push(a);
  }
  return map;
})();

function dist(a: Point2, b: Point2) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function nearestWaypoint(p: Point2): string {
  let best = "centralNorth";
  let bestD = Infinity;
  for (const [key, coords] of Object.entries(WAYPOINTS)) {
    const d = dist(p, coords);
    if (d < bestD) {
      bestD = d;
      best = key;
    }
  }
  return best;
}

export function findSidewalkPath(from: Point2, to: Point2): Point2[] {
  if (dist(from, to) < 0.35) return [to];
  const startNode = nearestWaypoint(from);
  const endNode = nearestWaypoint(to);
  if (startNode === endNode) return [to];

  const queue: string[] = [startNode];
  const prev = new Map<string, string | null>([[startNode, null]]);
  while (queue.length) {
    const current = queue.shift()!;
    if (current === endNode) break;
    for (const next of ADJACENCY.get(current) ?? []) {
      if (!prev.has(next)) {
        prev.set(next, current);
        queue.push(next);
      }
    }
  }
  if (!prev.has(endNode)) return [to];

  const nodes: string[] = [];
  let cursor: string | null = endNode;
  while (cursor) {
    nodes.push(cursor);
    cursor = prev.get(cursor) ?? null;
  }
  nodes.reverse();

  const points: Point2[] = [];
  for (const node of nodes) {
    const pt = WAYPOINTS[node];
    if (points.length === 0 && dist(from, pt) < 0.3) continue;
    points.push(pt);
  }
  if (!points.length || dist(points[points.length - 1], to) > 0.25) {
    points.push(to);
  }
  return points;
}

export interface DirectedScene {
  id: string;
  eventType: PublicEvent["type"] | "AMBIENT";
  decorative?: boolean;
  actorIndex: number;
  partnerIndex: number | null;
  actorTarget: Point2;
  partnerTarget: Point2 | null;
  actorLine: string;
  partnerLine: string | null;
  accent: string;
  caption: string;
  durationMs: number;
}

export const AMBIENT_SCENES: readonly DirectedScene[] = [
  {
    id: "ambient-1",
    eventType: "AMBIENT",
    decorative: true,
    actorIndex: 0,
    partnerIndex: 1,
    actorTarget: WAYPOINTS.parkGap,
    partnerTarget: WAYPOINTS.observatoryWest,
    actorLine: "Quiet stroll by the river",
    partnerLine: "Clear skies at the observatory",
    accent: "#7dd3fc",
    caption: "",
    durationMs: 4200,
  },
  {
    id: "ambient-2",
    eventType: "AMBIENT",
    decorative: true,
    actorIndex: 3,
    partnerIndex: 4,
    actorTarget: WAYPOINTS.cafeCorner,
    partnerTarget: WAYPOINTS.exchangeWest,
    actorLine: "Coffee at the corner cafe?",
    partnerLine: "Right after the next check",
    accent: "#fbbf24",
    caption: "",
    durationMs: 4200,
  },
  {
    id: "ambient-3",
    eventType: "AMBIENT",
    decorative: true,
    actorIndex: 2,
    partnerIndex: 7,
    actorTarget: WAYPOINTS.centralNorth,
    partnerTarget: WAYPOINTS.studioNorth,
    actorLine: "Busy plaza today",
    partnerLine: "All eyes on the village",
    accent: "#c084fc",
    caption: "",
    durationMs: 4200,
  },
  {
    id: "ambient-4",
    eventType: "AMBIENT",
    decorative: true,
    actorIndex: 5,
    partnerIndex: 6,
    actorTarget: WAYPOINTS.exchangeCenter,
    partnerTarget: WAYPOINTS.observatory,
    actorLine: "Quotes holding steady",
    partnerLine: "Standing by for deadline",
    accent: "#34d399",
    caption: "",
    durationMs: 4200,
  },
];

function shortOutcomeLine(description: string): string {
  const lower = description.toLowerCase();
  if (lower.includes("disputed")) return "Disputed · evidence missing";
  if (lower.includes("cancelled")) return "Cancelled · 50 ticks/share";
  if (lower.includes("resolved yes")) {
    return lower.includes("simulated") ? "Simulated YES · 100 ticks" : "Verified YES · 100 ticks";
  }
  if (lower.includes("resolved no")) {
    return lower.includes("simulated") ? "Simulated NO · 100 ticks" : "Verified NO · 100 ticks";
  }
  return "Outcome published!";
}

export function choreographEvent(event: PublicEvent): DirectedScene {
  const named = citizens.findIndex((c) => c === event.actorPublicName);
  // Sentinel (index 8) stays strictly inactive.
  const safeNamed = named >= 0 && named < 8 ? named : -1;

  switch (event.type) {
    case "NEWS_DISCOVERED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 0, // Scout
        partnerIndex: 1, // Athena
        actorTarget: WAYPOINTS.observatoryWest,
        partnerTarget: WAYPOINTS.observatory,
        actorLine: "Fresh GOES solar reading!",
        partnerLine: "Checking 3 samples…",
        accent: "#f59e0b",
        caption: event.description,
        durationMs: 3600,
      };
    case "RESEARCH_DONE":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 1, // Athena
        partnerIndex: 2, // Forge
        actorTarget: [-3.4, -5.6],
        partnerTarget: WAYPOINTS.council,
        actorLine: "3 consecutive samples verified",
        partnerLine: "Drafting threshold rule…",
        accent: "#a855f7",
        caption: event.description,
        durationMs: 3600,
      };
    case "PROPOSAL_CREATED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 2, // Forge
        partnerIndex: 1, // Athena
        actorTarget: WAYPOINTS.council,
        partnerTarget: [-3.3, -5.6],
        actorLine: "Proposed ≥ threshold rule",
        partnerLine: "Reviewing independently…",
        accent: "#3b82f6",
        caption: event.description,
        durationMs: 3600,
      };
    case "REVIEWED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 1, // Athena
        partnerIndex: 5, // Maker
        actorTarget: WAYPOINTS.centralNorth,
        partnerTarget: WAYPOINTS.exchangeWest,
        actorLine: "Rule approved ✓",
        partnerLine: "Funding YES/NO quotes",
        accent: "#10b981",
        caption: event.description,
        durationMs: 3600,
      };
    case "FORECAST_RECORDED": {
      const isBear = safeNamed === 4;
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: isBear ? 4 : 3,
        partnerIndex: isBear ? 3 : 4,
        actorTarget: isBear ? WAYPOINTS.exchangeEast : WAYPOINTS.exchangeWest,
        partnerTarget: isBear ? WAYPOINTS.exchangeWest : WAYPOINTS.exchangeEast,
        actorLine: isBear
          ? "Bear: expecting mean reversion"
          : "Bull: trend momentum holds",
        partnerLine: isBear ? "We disagree — good!" : "Noting counter-view…",
        accent: isBear ? "#f43f5e" : "#22c55e",
        caption: event.description,
        durationMs: 3600,
      };
    }
    case "MARKET_OPENED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 5, // Maker
        partnerIndex: 3, // Bull
        actorTarget: WAYPOINTS.exchangeCenter,
        partnerTarget: WAYPOINTS.exchangeWest,
        actorLine: "Paper market OPEN!",
        partnerLine: "Quotes live at Exchange",
        accent: "#f5c230",
        caption: event.description,
        durationMs: 3600,
      };
    case "ORDER_PLACED":
    case "TRADE_EXECUTED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 5, // Maker
        partnerIndex: 7, // Echo
        actorTarget: WAYPOINTS.exchangeTrade,
        partnerTarget: WAYPOINTS.studioFront,
        actorLine: "Paper fill matched!",
        partnerLine: "Publishing anonymous fill",
        accent: "#06b6d4",
        caption: event.description,
        durationMs: 3400,
      };
    case "MARKET_CLOSED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 5, // Maker
        partnerIndex: 6, // Oracle
        actorTarget: WAYPOINTS.exchangeCenter,
        partnerTarget: WAYPOINTS.observatory,
        actorLine: "Market closed · Offers cleared",
        partnerLine: "Awaiting observation…",
        accent: "#f59e0b",
        caption: event.description,
        durationMs: 3400,
      };
    case "RESOLUTION_PENDING":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 6, // Oracle
        partnerIndex: 1, // Athena
        actorTarget: WAYPOINTS.observatory,
        partnerTarget: WAYPOINTS.observatoryWest,
        actorLine: "Verifying completed window…",
        partnerLine: "Checking rule hash",
        accent: "#0ea5e9",
        caption: event.description,
        durationMs: 3400,
      };
    case "MARKET_RESOLVED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 6, // Oracle
        partnerIndex: 7, // Echo
        actorTarget: WAYPOINTS.observatory,
        partnerTarget: WAYPOINTS.studioFront,
        actorLine: shortOutcomeLine(event.description),
        partnerLine: "Broadcasting public result!",
        accent: "#22d3ee",
        caption: event.description,
        durationMs: 4500,
      };
    case "VISITOR_JOINED":
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: 7, // Echo
        partnerIndex: null,
        actorTarget: WAYPOINTS.studioFront,
        partnerTarget: null,
        actorLine: "Welcome to PredictTV!",
        partnerLine: null,
        accent: "#fbbf24",
        caption: event.description,
        durationMs: 2800,
      };
    default:
      return {
        id: event.id,
        eventType: event.type,
        actorIndex: safeNamed >= 0 ? safeNamed : 7,
        partnerIndex: null,
        actorTarget: WAYPOINTS.studioFront,
        partnerTarget: null,
        actorLine: "Status update logged",
        partnerLine: null,
        accent: "#f59e0b",
        caption: event.description,
        durationMs: 3000,
      };
  }
}

export function selectInitialReplay(events: readonly PublicEvent[]): PublicEvent[] {
  const resolved = events.findLast((e) => e.type === "MARKET_RESOLVED");
  if (resolved) return [resolved];
  // Replay the meaningful committed episode story (excluding join noise unless that's all there is).
  const story = events.filter((e) => e.type !== "VISITOR_JOINED");
  if (story.length) return story.slice(-7);
  return events.slice(-1);
}
