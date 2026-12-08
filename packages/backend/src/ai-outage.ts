import type { ModelTransport, RelayUpstream, StreamEvent } from "@terno/ai";
import { captureError } from "@terno/core/diag";
import { isPassing } from "./ai-retry";

/** how long every request on one upstream fails before it's an outage worth a report */
export const OUTAGE_MS = 10 * 60_000;

/**
 * A fixed name and message: Sentry groups it on its own, and nothing of the provider's error or its cause goes with it. The
 * upstream (one of three) is in its name, so two outages in one minute aren't folded into one (Codex code review 7).
 */
export class TernoAiOutage extends Error {
  constructor(upstream: RelayUpstream) {
    // i18n-ignore: a report's own words, never shown
    super("Terno AI failed every request for 10 minutes");
    this.name = `TernoAiOutage_${upstream}`;
  }
}

/**
 * Plan 362: Terno AI failing every request on one upstream (a rate limit, unreachable, timing out) for 10 minutes, reported
 * once (`ai.outage`, under plan 78's consent like any record) and again only after an answer on that upstream. What the
 * Pro server can't see itself: a relay out of reach, a Cloudflare problem, timeouts. Pro only: AiService watches its
 * managed transport alone, inside the limiter, so the limiter's own refusals (the day's guard, a full queue) never count.
 * `reset`: another Pro session or destination; what an earlier one answers late counts for nothing. No timer: the readers'
 * own retries (at most every 10 minutes) are what notice.
 */
export class OutageWatch {
  private readonly failing = new Map<RelayUpstream, { since: number; reported: boolean }>();
  private generation = 0;

  constructor(private readonly now: () => number) {}

  reset(): void {
    this.failing.clear();
    this.generation++;
  }

  watch(transport: ModelTransport, upstream: RelayUpstream): ModelTransport {
    const generation = this.generation;
    const answered = () => {
      if (generation === this.generation) this.failing.delete(upstream);
    };
    const failed = (error: unknown) => {
      if (generation === this.generation) this.failed(upstream, error);
    };
    const watched: ModelTransport = {
      ...transport,
      complete: async (req) => {
        try {
          const completion = await transport.complete(req);
          answered();
          return completion;
        } catch (error) {
          failed(error);
          throw error;
        }
      },
    };
    if (transport.stream) {
      const inner = transport.stream.bind(transport);
      watched.stream = async function* (req): AsyncGenerator<StreamEvent> {
        try {
          for await (const event of inner(req)) {
            if (event.type === "done") answered();
            yield event;
          }
        } catch (error) {
          failed(error);
          throw error;
        }
      };
    }
    return watched;
  }

  private failed(upstream: RelayUpstream, error: unknown): void {
    if (!isPassing(error)) return;
    const now = this.now();
    let outage = this.failing.get(upstream);
    if (!outage) this.failing.set(upstream, (outage = { since: now, reported: false }));
    if (outage.reported || now - outage.since < OUTAGE_MS) return;
    outage.reported = true;
    captureError(new TernoAiOutage(upstream), { code: "ai.outage", fields: { aiKind: error.kind, durationMs: now - outage.since }, expected: false });
  }
}
