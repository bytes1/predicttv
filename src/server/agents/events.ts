import type { PublicEvent } from "../../shared/contracts";
import type { Role } from "./episode";

export const steps = {
  Scout: [
    "NEWS_DISCOVERED",
    "Scout",
    "newsroom",
    "Scout selected a solar flux reading.",
  ],
  Athena: [
    "RESEARCH_DONE",
    "Athena",
    "observatory",
    "Athena checked three consecutive readings.",
  ],
  Forge: [
    "PROPOSAL_CREATED",
    "Forge",
    "council",
    "Forge proposed a solar flux threshold.",
  ],
  Review: [
    "REVIEWED",
    "Athena",
    "council",
    "Athena approved the measurement rule.",
  ],
  Bull: [
    "FORECAST_RECORDED",
    "Bull",
    "exchange",
    "Bull completed an independent assessment.",
  ],
  Bear: [
    "FORECAST_RECORDED",
    "Bear",
    "exchange",
    "Bear completed an independent assessment.",
  ],
} as const;
export function decisionEvent(
  role: Role,
  id: string,
  marketRef: string,
): PublicEvent {
  const [type, actorPublicName, targetBuilding, description] = steps[role];
  return {
    version: 1,
    type,
    actorPublicName,
    targetBuilding,
    description,
    id,
    marketRef,
    occurredAt: new Date().toISOString(),
  };
}
