import type { NetReason } from "./connectivity";

/**
 * Plan 451: what the backend's syncing did lately, in memory and bounded, for `sync.details` (a phone that shows
 * "Reconnecting…" forever says why when its line is long-pressed). No timers, nothing written: the host's last network
 * words, each account's passes now (their steps) and its last passes (how each ended). A pass says its outcome where it
 * decides it, and is done only once its run settles (a pass that said "ok" and then hangs still shows running).
 */

export type PassStep = "waiting" | "status" | "provider" | "observation" | "mail" | "folders" | "finishing";
/**
 * - `ok`, `retry` (a retryable failure, its retry scheduled), `not-counted` (a retryable failure the schedule didn't count:
 *   a reconnect came during it), `background` (a background check's end), `cooldown`, `error`;
 * - unsaid: `threw`, `skipped` (returned before its mail was asked for), `stale` (returned after: the account moved on);
 * - refused before a pass began: `paused` (its requests are held), `gone` (the account's lifetime ended).
 */
export type PassOutcome = "ok" | "retry" | "not-counted" | "background" | "cooldown" | "error" | "threw" | "skipped" | "stale" | "paused" | "gone";

export interface PassNow {
  startedAt: number;
  step: PassStep;
  /** when it reached that step */
  stepAt: number;
  quick: boolean;
  /** the outcome it said, while its run hasn't settled */
  said: PassOutcome | null;
}

export interface PassDone {
  startedAt: number;
  endedAt: number;
  step: PassStep;
  outcome: PassOutcome;
  quick: boolean;
}

export interface NetWord {
  at: number;
  online: boolean;
  reason: NetReason;
}

export interface PassHandle {
  step(step: PassStep): void;
  /** the outcome, where the pass decides it (the first said is kept); the pass is done when its run settles */
  say(outcome: PassOutcome): void;
  /** the run is over: done with what it said, or, unsaid, with how it ended and the step it reached */
  settle(threw: boolean): void;
}

export const NET_WORDS = 20;
export const PASSES_KEPT = 8;

const RAN: ReadonlySet<PassStep> = new Set(["observation", "mail", "folders", "finishing"]);

interface AccountRecord {
  /** usually one; a capture retry queues one behind the running pass */
  now: PassNow[];
  done: PassDone[];
}

export class SyncTrace {
  private readonly words: NetWord[] = [];
  /** a removed account's record goes, and its passes still running hold the old one: they write nothing anyone reads */
  private readonly records = new Map<number, AccountRecord>();
  constructor(private readonly clock: () => number) {}

  network(online: boolean, reason: NetReason): void {
    this.words.push({ at: this.clock(), online, reason });
    if (this.words.length > NET_WORDS) this.words.shift();
  }

  /** a pass of the account began (it may wait behind a folder change first) */
  begin(accountId: number, quick: boolean): PassHandle {
    const at = this.clock();
    const record = this.record(accountId);
    const pass: PassNow = { startedAt: at, step: "waiting", stepAt: at, quick, said: null };
    record.now.push(pass);
    let settled = false;
    return {
      step: (step) => {
        if (settled) return;
        pass.step = step;
        pass.stepAt = this.clock();
      },
      say: (outcome) => {
        if (!settled) pass.said ??= outcome;
      },
      settle: (threw) => {
        if (settled) return;
        settled = true;
        record.now = record.now.filter((p) => p !== pass);
        // a throw after an outcome was said is the throw (the outcome's own work failed)
        this.keep(record, { startedAt: pass.startedAt, endedAt: this.clock(), step: pass.step, outcome: threw ? "threw" : (pass.said ?? (RAN.has(pass.step) ? "stale" : "skipped")), quick: pass.quick });
      },
    };
  }

  /** a pass asked for that never began */
  refused(accountId: number, outcome: "paused" | "gone", quick: boolean): void {
    const at = this.clock();
    this.keep(this.record(accountId), { startedAt: at, endedAt: at, step: "waiting", outcome, quick });
  }

  /**
   * The account's lifetime was replaced (a sign-in, a reconnect): its passes running now belong to the old provider and
   * no longer hold the account (Codex code review 5). They leave what's running; one that ends late still says how.
   */
  retire(accountId: number): void {
    const record = this.records.get(accountId);
    if (record) record.now = [];
  }

  /** the account was removed: what it kept goes, and its passes still running write nothing */
  forget(accountId: number): void {
    this.records.delete(accountId);
  }

  /** how the account's last ended pass ended; null before one has */
  last(accountId: number): PassOutcome | null {
    return this.records.get(accountId)?.done.at(-1)?.outcome ?? null;
  }

  snapshot(): { network: NetWord[]; accounts: Map<number, { running: PassNow[]; passes: PassDone[] }> } {
    const accounts = new Map<number, { running: PassNow[]; passes: PassDone[] }>();
    for (const [id, record] of this.records) accounts.set(id, { running: record.now.map((p) => ({ ...p })), passes: record.done.map((p) => ({ ...p })) });
    return { network: this.words.map((w) => ({ ...w })), accounts };
  }

  private record(accountId: number): AccountRecord {
    let record = this.records.get(accountId);
    if (!record) this.records.set(accountId, (record = { now: [], done: [] }));
    return record;
  }

  private keep(record: AccountRecord, pass: PassDone): void {
    record.done.push(pass);
    if (record.done.length > PASSES_KEPT) record.done.shift();
  }
}
