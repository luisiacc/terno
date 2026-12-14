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

export class SyncTrace {
  private readonly words: NetWord[] = [];
  /** usually one; a capture retry queues one behind the running pass */
  private readonly now = new Map<number, PassNow[]>();
  private readonly done = new Map<number, PassDone[]>();
  /** bumped by `forget`: a removed account's late passes write nothing */
  private readonly generations = new Map<number, number>();
  constructor(private readonly clock: () => number) {}

  network(online: boolean, reason: NetReason): void {
    this.words.push({ at: this.clock(), online, reason });
    if (this.words.length > NET_WORDS) this.words.shift();
  }

  /** a pass of the account began (it may wait behind a folder change first) */
  begin(accountId: number, quick: boolean): PassHandle {
    const at = this.clock();
    const generation = this.generations.get(accountId) ?? 0;
    const pass: PassNow = { startedAt: at, step: "waiting", stepAt: at, quick, said: null };
    this.now.set(accountId, [...(this.now.get(accountId) ?? []), pass]);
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
        if ((this.generations.get(accountId) ?? 0) !== generation) return;
        const running = (this.now.get(accountId) ?? []).filter((p) => p !== pass);
        if (running.length) this.now.set(accountId, running);
        else this.now.delete(accountId);
        // a throw after an outcome was said is the throw (the outcome's own work failed)
        this.record(accountId, { startedAt: pass.startedAt, endedAt: this.clock(), step: pass.step, outcome: threw ? "threw" : (pass.said ?? (RAN.has(pass.step) ? "stale" : "skipped")), quick: pass.quick });
      },
    };
  }

  /** a pass asked for that never began */
  refused(accountId: number, outcome: "paused" | "gone", quick: boolean): void {
    const at = this.clock();
    this.record(accountId, { startedAt: at, endedAt: at, step: "waiting", outcome, quick });
  }

  /** the account was removed: what it kept goes, and its passes still running write nothing */
  forget(accountId: number): void {
    this.generations.set(accountId, (this.generations.get(accountId) ?? 0) + 1);
    this.now.delete(accountId);
    this.done.delete(accountId);
  }

  snapshot(): { network: NetWord[]; accounts: Map<number, { running: PassNow[]; passes: PassDone[] }> } {
    const accounts = new Map<number, { running: PassNow[]; passes: PassDone[] }>();
    for (const id of new Set([...this.now.keys(), ...this.done.keys()])) {
      accounts.set(id, { running: (this.now.get(id) ?? []).map((p) => ({ ...p })), passes: (this.done.get(id) ?? []).map((p) => ({ ...p })) });
    }
    return { network: this.words.map((w) => ({ ...w })), accounts };
  }

  private record(accountId: number, pass: PassDone): void {
    const list = this.done.get(accountId) ?? [];
    list.push(pass);
    if (list.length > PASSES_KEPT) list.shift();
    this.done.set(accountId, list);
  }
}
