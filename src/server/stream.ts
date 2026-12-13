import { ticks } from "../shared/contracts";
import { publicEvent, type Store } from "./store";

export function cursorFor(req: Request) {
  const query = new URL(req.url).searchParams;
  if (query.getAll("after").length > 1) return undefined;
  return ticks.safeParse(
    req.headers.get("last-event-id") || (query.get("after") ?? "0"),
  ).data;
}

type Listener = {
  after: bigint;
  send: (text: string) => void;
  stop: () => void;
};
export class Hub {
  private clients = new Set<Listener>();
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private lastBeat = Date.now();
  constructor(private store: Store) {}
  get size() {
    return this.clients.size;
  }
  get running() {
    return !!this.timer;
  }
  async poll() {
    if (this.busy || !this.size) return;
    this.busy = true;
    const current = Array.from(this.clients);
    try {
      const { cursor, events } = await this.store.recent(100);
      const head = BigInt(cursor);
      const batch = events.map(publicEvent);
      const beat = Date.now() - this.lastBeat >= 15000;
      if (beat) this.lastBeat = Date.now();
      for (const client of current) {
        if (!this.clients.has(client)) continue;
        const pending = batch.filter((e) => BigInt(e.id) > client.after);
        if (
          head - client.after !== BigInt(pending.length) ||
          pending.some((e, i) => BigInt(e.id) !== client.after + BigInt(i + 1))
        ) {
          client.send("event: reset\ndata: {}\n\n");
          client.stop();
          continue;
        }
        for (const event of pending) {
          client.send(
            "id: " + event.id + "\ndata: " + JSON.stringify(event) + "\n\n",
          );
          client.after = BigInt(event.id);
        }
        if (beat) client.send("event: heartbeat\ndata: {}\n\n");
      }
    } catch {
      current.forEach((c) => c.stop());
    } finally {
      this.busy = false;
    }
  }
  subscribe(cursor: string, signal: AbortSignal) {
    const encoder = new TextEncoder();
    let stop: () => void;
    return new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          const client: Listener = {
            after: BigInt(cursor),
            send: (text) => {
              if (!this.clients.has(client)) return;
              if ((controller.desiredSize ?? 0) <= 0) return stop();
              controller.enqueue(encoder.encode(text));
            },
            stop: () => {
              if (!this.clients.delete(client)) return;
              signal.removeEventListener("abort", stop);
              try {
                controller.close();
              } catch {
                /* already cancelled */
              }
              if (!this.size) {
                clearInterval(this.timer);
                this.timer = undefined;
              }
            },
          };
          stop = client.stop;
          this.clients.add(client);
          if (signal.aborted) return stop();
          signal.addEventListener("abort", stop, { once: true });
          client.send(": connected\n\n");
          this.timer ??= setInterval(() => void this.poll(), 1000);
          void this.poll();
        },
        cancel: () => stop(),
      },
      { highWaterMark: 128 },
    );
  }
}
