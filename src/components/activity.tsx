import { Radio, UserRoundPlus } from "lucide-react";
import type { World } from "@/shared/contracts";

export function ActivityFeed({
  world,
  status,
}: {
  world?: World;
  status: string;
}) {
  return (
    <div className="feed">
      <div className="connection">
        <Radio size={18} />
        {status} · {world?.mode === "fixture" ? "Demo" : "Village"}
      </div>
      {!world?.events.length && (
        <p>{world ? "No village events yet." : "Waiting for the village…"}</p>
      )}
      <ol aria-live="polite" aria-label="Public events">
        {world?.events
          .slice()
          .reverse()
          .map((event) => (
            <li key={event.id}>
              <UserRoundPlus aria-hidden size={20} />
              <div>
                <strong>{event.description}</strong>
                <time dateTime={event.occurredAt}>
                  {event.occurredAt.slice(11, 19)} UTC · #{event.id}
                </time>
              </div>
            </li>
          ))}
      </ol>
    </div>
  );
}
