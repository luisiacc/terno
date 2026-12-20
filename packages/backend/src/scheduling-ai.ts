import { aiCanRun, type SchedulingReading } from "@terno/core";
import type { SchedulingInput } from "@terno/ai";
import type { BackendCore as Backend } from "./core";
import { readSettings } from "./settings";

/**
 * Plan 514: a conversation the rules can't settle, read by the user's small model. One reading a conversation as it stands:
 * kept in memory by its messages, so a press, a calendar change or coming back to it asks nothing again. Whether AI may run
 * for the account is looked at every time, a kept reading included. A failure is the rules' turn, and isn't tried again at once.
 */
const DEADLINE_MS = 10_000;
/** past it the oldest gives way: its conversation was left, and the one on screen is what's waited for */
const AT_ONCE = 2;
const KEEP = 32;
const FAILED_MS = 60_000;

export interface SchedulingAiRequest {
  accountId: number;
  /** every account whose mail or calendar it's told of: each one's switch, looked at again once a switch turned off stops it */
  accounts: readonly number[];
  /** what it would be read from, as it stands */
  key: string;
  input: SchedulingInput;
}

export class SchedulingAi {
  private readonly kept = new Map<string, SchedulingReading | null>();
  private readonly failed = new Map<string, number>();
  private readonly running = new Map<string, { settled: Promise<void>; stop: AbortController }>();

  constructor(private readonly b: Pick<Backend, "store" | "gate" | "aiService" | "writing" | "now">) {}

  async allowed(accountId: number): Promise<boolean> {
    return this.b.gate.ai(accountId) && aiCanRun("scheduling", (await readSettings(this.b.store)).ai);
  }

  /** The kept reading (`reading` null: nothing for the user); undefined: none yet. */
  reading(key: string): { reading: SchedulingReading | null } | undefined {
    return this.kept.has(key) ? { reading: this.kept.get(key)! } : undefined;
  }

  /** Nothing to wait for: it failed just now. */
  gaveUp(key: string): boolean {
    const at = this.failed.get(key);
    return at !== undefined && this.b.now() - at < FAILED_MS;
  }

  /** Reads it, once however many ask; settles either way, with the reading kept when there's one. */
  async read(p: SchedulingAiRequest, clientId: string): Promise<void> {
    const already = this.running.get(p.key);
    if (already) return already.settled;
    if (this.kept.has(p.key) || this.gaveUp(p.key)) return;
    if (this.running.size >= AT_ONCE) {
      // it no longer counts while its abort settles (Astra's review): a third and fourth would otherwise run beside it
      const [oldest, entry] = this.running.entries().next().value!;
      this.running.delete(oldest);
      entry.stop.abort();
    }
    const stop = new AbortController();
    const entry = { settled: Promise.resolve(), stop };
    entry.settled = this.ask(p, clientId, stop.signal).finally(() => {
      if (this.running.get(p.key) === entry) this.running.delete(p.key);
    });
    this.running.set(p.key, entry);
    return entry.settled;
  }

  private async ask({ accountId, accounts, key, input }: SchedulingAiRequest, clientId: string, stopped: AbortSignal): Promise<void> {
    const { b } = this;
    // a provider changed, a key come or gone, the account's switch turned off or the window closed stops it
    const begun = b.aiService.begin(`scheduling:${crypto.randomUUID()}`, clientId);
    const deadline = AbortSignal.timeout(DEADLINE_MS);
    const { signal, done } = b.writing.underPermission(accountId, AbortSignal.any([deadline, stopped, begun.signal, b.aiService.reroutes()]));
    try {
      const ai = await b.aiService.forTask("scheduling", { foreground: true });
      // a switch turned off before this was listening stopped nothing (Astra's review): looked at again, now that one would
      for (const id of new Set([accountId, ...accounts])) if (!(await this.allowed(id))) return;
      signal.throwIfAborted();
      const reading = await ai.readScheduling(input, signal);
      signal.throwIfAborted();
      bounded(this.kept, key, reading);
      this.failed.delete(key);
    } catch {
      // stopped isn't failed: it may be asked again, where it's still allowed
      if (signal.aborted && !deadline.aborted) return;
      bounded(this.failed, key, b.now());
    } finally {
      done();
      begun.release();
    }
  }
}

function bounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > KEEP) map.delete(map.keys().next().value!);
}
