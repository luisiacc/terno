import { SCHEDULED_BYTES_MAX, SCHEDULED_MAX } from "@terno/core";
import { captureError } from "@terno/core/diag";
import { contract, RpcError, type ParsedParamsOf, type ScheduledFailure, type ScheduledInfo, type ScheduledSent, type ScheduledSnapshot } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { sameSchedule } from "@terno/store";
import type { MailStore, ScheduledReplies, ScheduledReply, ScheduledRow, ScheduledSend } from "@terno/store";

/**
 * Plan 94's scheduled sends, on the backend: one timer for the soonest one
 * (none without any: idle stays idle), the send itself through compose.send's
 * own path when its time comes (fenced: only while it is still scheduled for
 * that moment, so a cancel or a new time meanwhile wins), and a snapshot to
 * the windows whenever what they show changed.
 *
 * A send that can't go because its draft changed or went, or its account
 * did, won't ever go: its row goes, its draft is a draft again, and a
 * failure is kept (a setting) until the user saw it. Anything else (a full
 * Sent-copy queue, a store hiccup) keeps it scheduled, says why, and tries
 * again later.
 *
 * Send's Undo window (plan 158) is one of these, for a few seconds: the same durable row, timer and fence, so a quit or a
 * crash neither loses it nor sends it twice (the row goes in the transaction that queues the send, and Undo is that row's
 * delete: one of them wins). Only the name differs: a hold isn't something the user scheduled, so it's left out of the
 * snapshot, and a quit sends it instead of keeping it for the next launch. One that couldn't go stops being a hold: it's
 * listed, saying why, and from then on it's a scheduled send like any other, moved and kept as one.
 *
 * Plan 435: a send that goes only if nobody replies is cancelled the moment a reply comes into its conversation (as mail
 * arrives: `touched` names the threads), and at its time it goes only once its account's mail was checked since
 * (`mailCheckedAt`), never on what was known before: held until then (a pass asked for), and after a day held, given back.
 */

export type ComposeSendParams = ParsedParamsOf<"compose.send">;

/** setTimeout's longest delay; a later one re-arms when it runs out */
const MAX_DELAY = 2 ** 31 - 1;
/** failures the user hasn't seen yet (a setting: they outlive a restart) */
export const FAILED_KEY = "scheduled:failed";
const FAILED_MAX = 20;
/** the next try after a failure, by how long it has been failing */
export function retryDelay(sinceSendAt: number): number {
  if (sinceSendAt < 60_000) return 60_000;
  if (sinceSendAt < 10 * 60_000) return 5 * 60_000;
  if (sinceSendAt < 60 * 60_000) return 15 * 60_000;
  return 60 * 60_000;
}

/** plan 575: a shared send still stuck this long past its time says so on its row (a moment's wait says nothing) */
export const STUCK_SHOWN_MS = 10 * 60_000;

/** plan 435: a conditional send held for its mail to be checked is given back after this long held (never sent blind) */
export const UNCHECKED_MAX_MS = 24 * 3_600_000;
/** plan 435: a held send looks again (and asks for a pass again) at least this often, should no pass come */
export const CHECK_AGAIN_MS = 5 * 60_000;

/** plan 435: local parts that are only ever machines answering (bounces) */
const AUTOMATIC_SENDER = /^(mailer-daemon|postmaster|mail-daemon)$/i;
/** plan 435: subjects automatic replies open with (out of office, vacation): a heuristic that only degrades (a miss cancels a nudge, never loses it) */
const AUTOMATIC_SUBJECT = /^\s*(automatic reply|auto(matic)?[- ]?(reply|response)|auto|out of (the )?office|ooo|away from (the )?office|on vacation|vacation reply|abwesenheitsnotiz|respuesta autom[aá]tica|fuera de (la )?oficina|r[eé]ponse automatique|absence|risposta automatica|resposta autom[aá]tica|undeliverable|undelivered mail|delivery status notification|mail delivery failed|returned mail)\b\s*:?/i;

/**
 * Plan 435: a reply as the condition means it: a person's answer, not an automatic one (bulk headers, Auto-Submitted,
 * list mail, a bounce, an out-of-office). The store already left out Spam, Trash, sent mail, drafts and your own.
 */
export function realReply(m: Pick<ScheduledReply, "email" | "subject" | "bulk">): boolean {
  if (m.bulk) return false;
  const local = m.email.slice(0, Math.max(0, m.email.lastIndexOf("@")));
  if (AUTOMATIC_SENDER.test(local)) return false;
  return !AUTOMATIC_SUBJECT.test(m.subject);
}

/** plan 435: who replied, as the notice names them */
export const replier = (m: Pick<ScheduledReply, "name" | "email">): string => m.name.trim() || m.email;

/**
 * Plan 435: the condition at a send's time: `stale` while its account's mail wasn't checked since `due` (a pass that began
 * at or after it), else the first real reply (null: none, it may go). `undefined`: the conversation isn't here.
 */
export async function replyAtTime(store: MailStore, checkedAt: number | null, due: number, q: ScheduledReplies): Promise<"stale" | ScheduledReply | null | undefined> {
  if (checkedAt === null || checkedAt < due) return "stale";
  const found = await store.scheduled.replies(q);
  return found === null ? undefined : (found.find(realReply) ?? null);
}

/** Plan 371: a shared send's turn, as its claim decided */
export type SharedTurn =
  /** this Mac holds the claim: it sends, under it, with the Message-ID minted when it was scheduled */
  | { go: { sendId: string; messageId: string } }
  /** not now, in this long: early, or `stuck` (plan 575): it's due, and what it needs isn't there (Terno, or the account) */
  | { wait: number; stuck?: true }
  /** it sends from here alone now (no other device can claim it): as a local send */
  | { local: true }
  /** settled elsewhere, or waiting on another device: nothing to do here */
  | { done: true };

/** what became of this Mac's shared send on another device */
export type SettledElsewhere = { kind: "sent" } | GivenBackElsewhere | { kind: "cancelled" };
/** `owed` (plan 575): the server wouldn't take its cancel: kept as the row goes, and asked again until it does */
interface GivenBackElsewhere { kind: "givenBack"; message: string; owed?: true }

/**
 * Plan 371: the one hook through which a scheduled send is shared with the account's other devices (`ScheduledSync`).
 * This class keeps its timers, holds and fences; the hook publishes, claims and reports.
 */
export interface ScheduledShare {
  /** scheduled here (or again, or at a new time): shared when it may be */
  scheduled(draftId: number): Promise<void>;
  /**
   * "Don't send" or "Edit message" of a shared send (Astra's review 3): cancelled on the object first, then the draft is
   * a draft again; "pending": Terno can't be reached, so the cancel is kept on its row (nothing sends it) and the draft
   * comes back once it's done; "changed": it's no longer that shared send (taken back to this Mac meanwhile, or shared
   * anew), so nothing was cancelled: read it again. Throws when another device has it (claimed, sent, or unsure).
   */
  cancel(row: ScheduledRow): Promise<"cancelled" | "pending" | "changed">;
  /** a shared send is due: whether it goes from here */
  due(row: ScheduledRow): Promise<SharedTurn>;
  /**
   * plan 435 (the owner's pick B1): a shared send about to be shared anew as another kind (its condition turned):
   * cancelled on the object now, never kept for later, and its row unshared. False: already settled elsewhere (cancelled,
   * given back, sent), as the row now says. Throws when Terno can't be reached, or another device has it
   */
  withdraw(row: ScheduledRow): Promise<boolean>;
  /** it went under this Mac's claim but couldn't be queued, for good: the claim reports it given back */
  failed(row: ScheduledRow, error: unknown): Promise<void>;
  /** what the windows show of the list: where each sends from, what's unsure, the other devices' sends */
  decorate(snapshot: ScheduledSnapshot, list: readonly ScheduledSend[]): Promise<ScheduledSnapshot>;
  /** how far the server's clock is ahead of this Mac's: a shared send is due on its clock (Astra's review 12) */
  skew(): number;
}

export interface ScheduledHost {
  readonly store: MailStore;
  now(): number;
  emit(snapshot: ScheduledSnapshot): void;
  /** compose.send's durable part (throws when nothing was queued) and its effects: the queued copy */
  send(params: ComposeSendParams & { scheduled: ScheduledRow; shared?: { sendId: string }; messageId?: string }): Promise<{ threadId: number; messageId: number }>;
  /** plan 182: it went: which copy it became, for the window that held it (its card gives way to that copy) */
  sent(info: ScheduledSent): void;
  /** a draft is a draft again: the windows load it */
  draftsBack(): void;
  /** plan 435: when the account's last pass that ended well began (null: none since this process started) */
  mailCheckedAt(accountId: number): number | null;
  /** plan 435: a pass of the account, asked for (one already running is followed by another) */
  checkMail(accountId: number): void;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
}

const toInfo = (s: ScheduledSend): ScheduledInfo => ({
  draftId: s.draftId,
  sendAt: s.sendAt,
  accountId: s.accountId,
  threadId: s.threadId,
  mode: s.mode,
  to: s.to.flatMap((a) => (a && typeof a === "object" && typeof (a as { email?: unknown }).email === "string" ? [{ name: String((a as { name?: unknown }).name ?? ""), email: (a as { email: string }).email }] : [])),
  subject: s.subject,
  error: s.error,
  retryAt: s.retryAt,
  ...(s.unlessAfter !== null && { unlessReply: true as const }),
});

/** when it's due on this Mac's clock: a shared one at its time on the server's (Astra's review 12) */
const dueAt = (s: ScheduledSend, skew: number): number => s.retryAt ?? (s.syncId ? s.sendAt - skew : s.sendAt);

/** refusals that a later try would meet again: what it answers is gone, it's too large, a file is missing */
const NEVER_GOES = new Set(["errors.gmail.sendAs", "smtpSender.gone", "smtpSender.refused", "errors.replySourceGone", "attachments.tooLarge", "attachments.unavailable"]);

/** never sent again: the draft changed or went (or its account), or the message itself can't go as it is */
function permanent(error: unknown): boolean {
  return error instanceof RpcError && (error.code === "STALE" || error.code === "NOT_FOUND" || (error.code === "BAD_REQUEST" && NEVER_GOES.has(error.i18n?.key ?? "")));
}
/** a look that failed (the store refused, a disk full) tries again in this long: never left without a timer */
const LOOK_RETRY_MS = 60_000;

export class ScheduledSends {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<ScheduledSnapshot> | null = null;
  private queued: Promise<ScheduledSnapshot> | null = null;
  private sent = "";
  private armedAt: number | null = null;
  /** the drafts scheduled as of the last look (drafts.list leaves them out) */
  private ids = new Set<number>();
  /** those that are Send's Undo window: in memory, since after a restart one is due and goes first anyway */
  private holds = new Set<number>();
  private stopped = false;
  /** plan 371: shared sends' hook (none: every send is this Mac's alone) */
  private share: ScheduledShare | null = null;
  /** plan 371: shared sends waiting on their claim (early, unreachable: until then; settled elsewhere or unsure: for good) */
  private readonly waits = new Map<number, number>();
  /** plan 575: those among them that are due and stuck, as of their last try */
  private readonly stuck = new Set<number>();
  /** plan 435: the conditional sends by their conversation, as of the last look (what arriving mail is checked against) */
  private conditional = new Map<number, number>();
  /** plan 435: conversations that changed since the last look, among those */
  private replyThreads = new Set<number>();
  /** plan 435: shared sends given back for want of a mail check: said once their cancel settles (Codex code review #7) */
  private readonly uncheckedCancels = new Set<number>();
  /** plan 435: shared sends the person cancelled here (their settling never says someone replied) */
  private readonly ownCancels = new Set<number>();
  /** plan 435: conditional sends due and held for their account's mail to be checked: since when, the account, and the next look */
  private readonly unchecked = new Map<number, { since: number; accountId: number; next: number }>();
  /** plan 435 (owner): conditional sends the person told to go now, by the moment asked: they go without waiting for a mail check */
  private readonly sendNow = new Map<number, number>();

  constructor(private readonly host: ScheduledHost) {}

  /** plan 371 */
  useShare(share: ScheduledShare): void {
    this.share = share;
  }

  /** when the timer runs next (null: none armed); for tests */
  get nextAt(): number | null {
    return this.armedAt;
  }

  /** whether a draft was scheduled at the last look */
  has(draftId: number): boolean {
    return this.ids.has(draftId);
  }

  /** The scheduled sends now (the due ones sent first); the windows hear of it if it changed, and the timer follows. */
  refresh(): Promise<ScheduledSnapshot> {
    if (this.running) {
      this.queued ??= this.running.catch(() => undefined).then(() => {
        this.queued = null;
        return this.refresh();
      });
      return this.queued;
    }
    const run = this.look().finally(() => {
      if (this.running === run) this.running = null;
    });
    this.running = run;
    return run;
  }

  /** a refresh that logs instead of failing (a start, a wake, a focus, a change); a failed one looks again in a minute */
  poke(): void {
    if (this.stopped) return;
    this.refresh().catch((error: unknown) => {
      captureError(error, { code: "scheduled.failed" });
      this.host.log("warn", "scheduled sends couldn't be read", error instanceof Error ? error.message : error);
      if (!this.stopped && (this.armedAt === null || this.armedAt > this.host.now() + LOOK_RETRY_MS)) this.armIn(LOOK_RETRY_MS);
    });
  }

  /**
   * Mail or drafts changed: a look, but only while something is scheduled (a deleted draft or account takes its row).
   * Plan 435: the conversations named are checked for a reply at that look, those with a conditional send only.
   */
  touched(threadIds?: Iterable<number>): void {
    if (!this.ids.size) return;
    if (threadIds && this.conditional.size) for (const id of threadIds) if (this.conditional.has(id)) this.replyThreads.add(id);
    this.poke();
  }

  /** plan 435: a pass of the account ended well: a send held for it looks again now */
  mailChecked(accountId: number): void {
    let held = false;
    for (const h of this.unchecked.values()) if (h.accountId === accountId) { h.next = 0; held = true; }
    if (held) this.poke();
  }

  /** No new send starts; the one in flight finishes before the store closes. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    await this.queued?.catch(() => {});
    await this.running?.catch(() => {});
  }

  async schedule(params: ComposeSendParams & { draftId: number; draftGeneration: string; draftRevision: number }, sendAt: number, hold = false, unlessReply = false): Promise<"ok" | "full" | "stale"> {
    const r = await this.host.store.scheduled.put(
      { accountId: params.accountId, sendAs: params.sendAs, draftId: params.draftId, generation: params.draftGeneration, revision: params.draftRevision, sendAt, setAt: this.host.now(), paramsJson: JSON.stringify(params), ...(unlessReply && { unlessReply }) },
      // a full list of scheduled sends doesn't stop a plain Send: holds have room of their own, and past that it isn't held
      hold ? { count: SCHEDULED_MAX * 2, bytes: SCHEDULED_BYTES_MAX * 2 } : { count: SCHEDULED_MAX, bytes: SCHEDULED_BYTES_MAX },
    );
    if (r === "ok") {
      this.ids.add(params.draftId);
      this.unchecked.delete(params.draftId);
      if (hold) this.holds.add(params.draftId);
      else this.holds.delete(params.draftId);
      // plan 371: Undo's hold never syncs; a scheduled send is shared once it's kept here
      this.waits.delete(params.draftId);
      this.stuck.delete(params.draftId);
      if (!hold) this.shared(params.draftId);
      this.poke();
    }
    return r;
  }

  /** plan 371: published in the background (a failure leaves it local, and the list says so) */
  private shared(draftId: number): void {
    void this.share?.scheduled(draftId).then(
      () => this.poke(),
      (error: unknown) => {
        captureError(error, { code: "scheduled.failed" });
        this.host.log("warn", "a scheduled send couldn't be shared", error instanceof Error ? error.message : error);
      },
    );
  }

  /** A quit: what's held for its Undo goes now, as a send in flight would, not whenever the app next opens. How many there were. */
  async releaseHolds(): Promise<number> {
    const held = [...this.holds];
    if (!held.length) return 0;
    const now = this.host.now();
    // asked each time: another window's new time may have made one a real schedule while the last write was out
    for (const draftId of held) if (this.holds.has(draftId)) await this.host.store.scheduled.reschedule(draftId, now);
    await this.refresh();
    return held.length;
  }

  async reschedule(draftId: number, sendAt: number, now = false): Promise<boolean> {
    const ok = await this.host.store.scheduled.reschedule(draftId, sendAt);
    if (ok) await this.afterReschedule(draftId, sendAt, now);
    return ok;
  }

  /** Atomic reschedule undo: verifies expected time, cancel state, and backend clock (with shared skew) at write time. */
  async undoReschedule(draftId: number, sendAt: number, expectedSendAt: number): Promise<"ok" | "gone" | "cancelling" | "moved" | "past"> {
    const row = await this.host.store.scheduled.get(draftId);
    if (!row) return "gone";
    if (row.cancelAt !== null) return "cancelling";
    if (row.sendAt !== expectedSendAt) return "moved";
    const effective = row.syncId ? sendAt - (this.share?.skew() ?? 0) : sendAt;
    if (effective <= this.host.now()) return "past";
    if (!(await this.host.store.scheduled.reschedule(draftId, sendAt, expectedSendAt))) {
      const after = await this.host.store.scheduled.get(draftId);
      if (!after) return "gone";
      return after.cancelAt !== null ? "cancelling" : "moved";
    }
    await this.afterReschedule(draftId, sendAt, false);
    return "ok";
  }

  private async afterReschedule(draftId: number, sendAt: number, now: boolean): Promise<void> {
    // plan 435 (owner): Send now is the person's own call: it doesn't wait to learn whether they replied
    if (now) this.sendNow.set(draftId, sendAt);
    else this.sendNow.delete(draftId);
    // a shared one's revision rose with its time: the other devices hear it
    if ((await this.host.store.scheduled.get(draftId))?.syncId) this.shared(draftId);
    this.waits.delete(draftId);
    this.stuck.delete(draftId);
    this.holds.delete(draftId);
    // a new time: its check starts again then (an old fallback would wake the timer at once, again and again: Codex code review #6)
    this.unchecked.delete(draftId);
    this.poke();
  }

  /**
   * Plan 435 (the owner's pick B1): its condition turned on or off in place, its time and params as they are. Put again
   * through the store's own `put`, so the line is the one scheduling draws (turned on: the conversation's newest message
   * now; off: none) and its moment (`setAt`) is now, so a reply check from before it can't act on it (Codex's code
   * review). A shared send changes kind (plan 371): the old record is cancelled on the object first, never left for
   * later, so the two can't both go; then it's shared anew. `check` refuses what compose.schedule refuses, only for on.
   * "gone": not scheduled, its cancel waits, or it changed while this ran (an Edit message, a new time, Send now from
   * another window wins); "stale": its draft isn't the one scheduled; "unanswered": its draft has no conversation to
   * wait on. Throws when Terno can't be reached for a shared one, or another device has it.
   */
  async setUnlessReply(draftId: number, on: boolean, check: (params: ComposeSendParams) => Promise<void>): Promise<"ok" | "gone" | "stale" | "unanswered"> {
    const store = this.host.store.scheduled;
    const row = await store.get(draftId);
    if (!row || row.cancelAt !== null || this.holds.has(draftId)) return "gone";
    if ((row.unlessAfter !== null) === on) return "ok";
    const threadId = (await store.list()).find((s) => s.draftId === draftId)?.threadId ?? null;
    // the store draws the line in the draft's own conversation: without one, the condition couldn't be kept
    if (on && threadId === null) return "unanswered";
    const params = JSON.parse(row.paramsJson) as ComposeSendParams & { draftGeneration: string; draftRevision: number };
    if (on) await check(params);
    const same = (now: ScheduledRow | null, synced = true) =>
      !!now && now.sendAt === row.sendAt && now.setAt === row.setAt && (!synced || now.syncId === row.syncId) && now.cancelAt === null && now.unlessAfter === row.unlessAfter;
    if (!same(await store.get(draftId))) return "gone";
    if (row.syncId && this.share) {
      if (!(await this.share.withdraw(row))) return "gone";
      // withdrawn, it's unshared: a newer row (a new time from another window) is shared anew as it is
      if (!same(await store.get(draftId), false)) {
        this.shared(draftId);
        return "gone";
      }
    } else if (!same(await store.get(draftId))) return "gone";
    // already counted: it replaces itself, so the cap it was put under holds it
    const r = await store.put(
      { accountId: params.accountId, sendAs: params.sendAs, draftId, generation: params.draftGeneration, revision: params.draftRevision, sendAt: row.sendAt, setAt: this.host.now(), paramsJson: row.paramsJson, ...(on && { unlessReply: true }) },
      { count: SCHEDULED_MAX * 2, bytes: SCHEDULED_BYTES_MAX * 2 },
    );
    if (r === "stale") return "stale";
    if (r === "full") return "gone";
    // a check waiting on it is over (turned off, it goes at its next look; turned on, a new hold starts from now)
    this.unchecked.delete(draftId);
    this.waits.delete(draftId);
    // turned on: a reply that came in before the next look rebuilds the conversations watched is looked for then
    if (on && threadId !== null) this.replyThreads.add(threadId);
    this.shared(draftId);
    this.poke();
    return "ok";
  }

  /** Unscheduled: false if it wasn't; "pending" while a shared one's cancel waits for Terno (plan 371) */
  async cancel(draftId: number): Promise<"cancelled" | "pending" | false> {
    const row = await this.host.store.scheduled.get(draftId);
    if (!row) return false;
    // plan 371: a shared one is cancelled on the object first (Astra's review 3)
    if (row.syncId && this.share) {
      // plan 435: the person's own: never told someone replied
      this.ownCancels.add(draftId);
      const r = await this.share.cancel(row).catch((error: unknown) => {
        this.ownCancels.delete(draftId);
        throw error;
      });
      if (r === "changed") {
        this.ownCancels.delete(draftId);
        return this.cancel(draftId);
      }
      if (r === "cancelled") this.ids.delete(draftId);
      this.poke();
      return r;
    }
    const ok = await this.host.store.scheduled.delete(draftId, row);
    if (ok) {
      this.ids.delete(draftId);
      this.poke();
      // no snapshot told the other windows it was gone, so none will tell them it's back
      if (this.holds.delete(draftId)) this.host.draftsBack();
    }
    return ok && "cancelled";
  }

  /** plan 371: what a shared send waits on may have changed (a wake, a pull, the network back): it's asked again */
  sharedChanged(): void {
    if (!this.waits.size) return;
    this.waits.clear();
    this.poke();
  }

  /**
   * Plan 371: this Mac's shared send was settled by another device: sent (its draft goes, as a send here would take it),
   * given back (a draft again, saying why), or cancelled (a draft again, quietly). Only that send: a draft edited or
   * scheduled again since keeps its own (Astra's review 11). False: it wasn't that send any more.
   */
  async settledElsewhere(draftId: number, sendId: string, outcome: SettledElsewhere): Promise<boolean> {
    const store = this.host.store;
    const s = (await store.scheduled.list()).find((x) => x.draftId === draftId);
    // plan 435: a conditional one cancelled for a reply (here, or by a device that saw it): who replied, once it's here too;
    // never for the person's own Don't send or Edit message
    const own = this.ownCancels.delete(draftId);
    const unchecked = this.uncheckedCancels.delete(draftId) && outcome.kind === "cancelled";
    const forReply = outcome.kind === "cancelled" && !unchecked && !own;
    const reply = s && forReply && s.unlessAfter !== null && s.threadId !== null ? await this.replyIn(s).catch(() => null) : null;
    if (!s) return false;
    if (outcome.kind === "givenBack" && outcome.owed) {
      const row = await store.scheduled.get(draftId);
      if (row?.syncId !== sendId || !(await store.scheduled.delete(draftId, row))) return false;
    } else if (!(await store.scheduled.settle(draftId, sendId, outcome.kind === "sent" ? "sent" : "back"))) return false;
    this.ids.delete(draftId);
    this.unchecked.delete(draftId);
    if (outcome.kind === "givenBack") await this.noteFailure(s, new Error(outcome.message));
    if (reply) await this.noteReplied(s, reply);
    if (unchecked) await this.noteFailure(s, new Error(L("errors.scheduledNoCheck").message), { kind: "unchecked" });
    this.host.draftsBack();
    this.poke();
    return true;
  }

  async ackFailed(ids: readonly string[]): Promise<void> {
    const gone = new Set(ids);
    await this.host.store.settings.update<ScheduledFailure[], void>(FAILED_KEY, [], (list) => ({ value: list.filter((f) => !gone.has(f.id)), result: undefined }));
    this.poke();
  }

  private async look(): Promise<ScheduledSnapshot> {
    const store = this.host.store;
    // only these can be judged by what's about to be read: a hold made while this runs isn't in it, and isn't gone
    const heldAtStart = [...this.holds];
    let list = await store.scheduled.list();
    // plan 435: a reply came into a conditional send's conversation: it's cancelled now, not at its time
    const replyThreads = this.replyThreads;
    this.replyThreads = new Set();
    let cancelled = false;
    for (const s of list) {
      if (this.stopped || s.unlessAfter === null || s.threadId === null || !replyThreads.has(s.threadId) || this.holds.has(s.draftId) || s.cancelAt !== null) continue;
      try {
        const reply = await this.replyIn(s);
        if (reply) cancelled = (await this.cancelForReply(s, reply)) || cancelled;
      } catch (error) {
        captureError(error, { code: "scheduled.failed" });
      }
    }
    if (cancelled) list = await store.scheduled.list();
    const skew = this.share?.skew() ?? 0;
    const due = list.filter((s) => dueAt(s, skew) <= this.host.now() && !((this.waits.get(s.draftId) ?? 0) > this.host.now()));
    const tried = new Set(due.map((s) => s.draftId));
    // one that couldn't even note its failure (the store refused) waits a minute, in memory; the others go on
    const held = new Map<number, number>();
    for (const s of due) {
      if (this.stopped) break;
      try {
        await this.sendOne(s);
      } catch (error) {
        captureError(error, { code: "scheduled.failed" });
        held.set(s.draftId, this.host.now() + LOOK_RETRY_MS);
      }
    }
    if (due.length) list = await store.scheduled.list();
    const failed = await store.settings.get<ScheduledFailure[]>(FAILED_KEY, []);
    this.ids = new Set(list.map((s) => s.draftId));
    this.conditional = new Map(list.flatMap((s) => (s.unlessAfter !== null && s.threadId !== null ? [[s.threadId, s.draftId] as const] : [])));
    for (const draftId of this.unchecked.keys()) if (!this.ids.has(draftId)) this.unchecked.delete(draftId);
    for (const draftId of this.sendNow.keys()) if (!this.ids.has(draftId)) this.sendNow.delete(draftId);
    for (const draftId of this.stuck) if (!this.ids.has(draftId)) this.stuck.delete(draftId);
    for (const draftId of heldAtStart) if (!this.ids.has(draftId)) this.holds.delete(draftId);
    const shown = list.filter((s) => !this.holds.has(s.draftId));
    let snapshot: ScheduledSnapshot = { items: shown.map((s) => (this.unchecked.has(s.draftId) ? { ...toInfo(s), checking: true as const } : { ...toInfo(s), ...this.stuckNote(s, skew) })), failed };
    if (this.share) snapshot = await this.share.decorate(snapshot, shown);
    if (this.stopped) return snapshot;
    this.arm(list, tried, held);
    const text = JSON.stringify(snapshot);
    if (text !== this.sent) {
      this.sent = text;
      this.host.emit(snapshot);
    }
    return snapshot;
  }

  /** plan 575: a shared send past its time and still stuck says why and when it's tried again: never a past time and silence */
  private stuckNote(s: ScheduledSend, skew: number): Pick<ScheduledInfo, "error" | "retryAt"> | null {
    if (!this.stuck.has(s.draftId) || !s.syncId || s.error !== null || s.cancelAt !== null || this.host.now() - (s.sendAt - skew) < STUCK_SHOWN_MS) return null;
    return { error: L("errors.scheduledStuck").message, retryAt: this.waits.get(s.draftId) ?? null };
  }

  private async sendOne(s: ScheduledSend): Promise<void> {
    const store = this.host.store;
    this.stuck.delete(s.draftId);
    let row = await store.scheduled.get(s.draftId);
    // cancelled or moved since the list was read
    if (!row || row.sendAt !== s.sendAt || row.setAt !== s.setAt) return;
    let params: ComposeSendParams;
    try {
      params = contract["compose.send"].params.parse(JSON.parse(row.paramsJson));
    } catch (error) {
      return this.giveBack(s, row, error);
    }
    // plan 435: only if nobody replied, known from mail checked since its time (one whose cancel waits for the server isn't
    // checked again: its turn below asks for that cancel, at its own pace)
    if (row.unlessAfter !== null && row.cancelAt === null && this.sendNow.get(s.draftId) !== row.sendAt && !(await this.mayGo(s, row))) return;
    // plan 371: a shared one goes from here only under this Mac's claim
    let shared: { sendId: string; messageId: string } | undefined;
    if (row.syncId && this.share) {
      const turn = await this.share.due(row);
      if ("wait" in turn || "done" in turn) {
        if (sameSchedule(await store.scheduled.get(s.draftId), row)) {
          this.waits.set(s.draftId, "done" in turn ? Infinity : this.host.now() + turn.wait);
          if ("wait" in turn && turn.stuck) this.stuck.add(s.draftId);
        }
        return;
      }
      if ("go" in turn) shared = turn.go;
      // A local turn retired this exact share. The message, including its sender, must still match.
      else row = { ...row, syncId: null, syncRev: null };
    }
    this.waits.delete(s.draftId);
    try {
      const { threadId, messageId } = await this.host.send({ ...params, scheduled: row, ...(shared && { shared: { sendId: shared.sendId }, messageId: shared.messageId }) });
      this.host.log("info", "scheduled send queued");
      // queued: nothing after this can fail the send
      try { this.host.sent({ draftId: s.draftId, threadId, messageId }); } catch (error) { captureError(error, { code: "scheduled.failed" }); }
      return;
    } catch (error) {
      // plan 371: the claim was this Mac's, so the other devices hear it won't go from here (never silence)
      if (shared && (permanent(error) || error instanceof RpcError)) await this.share?.failed(row, error);
      // a cancel or a new time won the race: nothing to say
      const reason = error instanceof RpcError && error.code === "STALE" ? (error.details as { reason?: string } | undefined)?.reason : undefined;
      if (reason === "unscheduled") return;
      // plan 371: shared meanwhile, or its cancel waits: it goes (or doesn't) through its claim, at the next look (Astra's review 2)
      if (reason === "shared") return void this.waits.set(s.draftId, this.host.now() + 1_000);
      if (permanent(error)) return this.giveBack(s, row, error);
      const now = this.host.now();
      const message = error instanceof Error ? error.message : String(error);
      captureError(error, { code: "scheduled.send_failed", expected: error instanceof RpcError });
      if (await store.scheduled.fail(row, message, now + retryDelay(now - row.sendAt))) this.holds.delete(s.draftId);
    }
  }

  /** plan 435: where a conditional send's reply would be: its conversation here, anything newer than its lines */
  private replyQuery(s: ScheduledSend, row: ScheduledRow | null): ScheduledReplies {
    return { accountId: s.accountId, threadId: s.threadId, refs: [], after: row?.unlessAfter ?? s.unlessAfter ?? 0, ...(row?.unlessId != null && { afterId: row.unlessId }) };
  }

  /** plan 435: the first real reply in a conditional send's conversation (null: none) */
  private async replyIn(s: ScheduledSend): Promise<ScheduledReply | null> {
    const found = await this.host.store.scheduled.replies(this.replyQuery(s, await this.host.store.scheduled.get(s.draftId)));
    return found?.find(realReply) ?? null;
  }

  /**
   * Plan 435: a conditional send at its time goes only once its account's mail was checked since (held until then, a pass
   * asked for; a day held, given back) and nobody replied (cancelled, saying who). True: it may go.
   */
  private async mayGo(s: ScheduledSend, row: ScheduledRow): Promise<boolean> {
    const now = this.host.now();
    const due = dueAt(s, this.share?.skew() ?? 0);
    const verdict = await replyAtTime(this.host.store, this.host.mailCheckedAt(s.accountId), Math.min(due, now), this.replyQuery(s, row));
    if (verdict === "stale") {
      const held = this.unchecked.get(s.draftId);
      if (held && now - held.since >= UNCHECKED_MAX_MS) {
        this.unchecked.delete(s.draftId);
        await this.cancelUnchecked(s, row);
        return false;
      }
      // a pass is asked for when the hold starts and at each fallback look, never at every look
      if (!held || held.next <= now) this.host.checkMail(s.accountId);
      this.unchecked.set(s.draftId, { since: held?.since ?? now, accountId: s.accountId, next: now + CHECK_AGAIN_MS });
      return false;
    }
    this.unchecked.delete(s.draftId);
    if (verdict && (await this.cancelForReply(s, verdict))) return false;
    // its own conversation is always here; a reply found but not cancelled (another device has it) doesn't go from here
    return !verdict;
  }

  /** plan 435: cancelled as the person's own Don't send would be; true once it's no longer this Mac's to send */
  private async cancelForReply(s: ScheduledSend, reply: ScheduledReply): Promise<boolean> {
    const row = await this.host.store.scheduled.get(s.draftId);
    // only the send that was checked: one scheduled again meanwhile has lines of its own
    if (!row || row.sendAt !== s.sendAt || row.setAt !== s.setAt) return false;
    if (row.syncId && this.share) {
      // shared: cancelled on the object first; its settling here says who replied (settledElsewhere)
      try {
        const r = await this.share.cancel(row);
        if (r === "changed") return this.cancelForReply(s, reply);
        if (r === "cancelled") this.ids.delete(s.draftId);
        this.host.log("info", "a scheduled send was cancelled: someone replied");
        return true;
      } catch (error) {
        // claimed: by this Mac, its answer lost and nothing queued, it's reported given back (never sent, never unsure);
        // by another device, which checked for a reply itself, it's that device's now
        this.host.log("warn", "a scheduled send couldn't be cancelled after a reply", error instanceof Error ? error.message : error);
        // (no name: the reason travels to the other devices through Terno's server: Codex code review #8)
        await this.share.failed(row, new Error(L("errors.scheduledRepliedSomeone").message)).catch(() => {});
        this.cancelLaterOn(row);
        return false;
      }
    }
    if (!(await this.host.store.scheduled.delete(s.draftId, row))) return false;
    this.ids.delete(s.draftId);
    this.unchecked.delete(s.draftId);
    await this.noteReplied(s, reply);
    this.host.draftsBack();
    this.host.log("info", "a scheduled send was cancelled: someone replied");
    return true;
  }

  /** a cancel another device's claim refused is asked again in a while, never at each look (plan 575; a wake asks sooner) */
  private cancelLaterOn(row: ScheduledRow): void {
    const now = this.host.now();
    this.waits.set(row.draftId, now + retryDelay(now - row.sendAt));
  }

  /** plan 435: held a day for its mail to be checked: given back, never sent blind (a shared one cancelled on the object first) */
  private async cancelUnchecked(s: ScheduledSend, row: ScheduledRow): Promise<void> {
    if (row.syncId && this.share) {
      // said when the cancel settles (now, or once Terno is reached): until then the draft isn't back
      this.uncheckedCancels.add(s.draftId);
      try {
        const r = await this.share.cancel(row);
        if (r === "changed") {
          this.uncheckedCancels.delete(s.draftId);
          const now = await this.host.store.scheduled.get(s.draftId);
          if (now && now.sendAt === row.sendAt && now.setAt === row.setAt) await this.cancelUnchecked(s, now);
          return;
        }
        if (r === "cancelled") this.ids.delete(s.draftId);
      } catch (error) {
        this.uncheckedCancels.delete(s.draftId);
        this.host.log("warn", "an unchecked scheduled send couldn't be cancelled", error instanceof Error ? error.message : error);
        this.cancelLaterOn(row);
      }
      return;
    }
    if (!(await this.host.store.scheduled.delete(s.draftId, row))) return;
    this.ids.delete(s.draftId);
    await this.noteFailure(s, new Error(L("errors.scheduledNoCheck").message), { kind: "unchecked" });
    this.host.draftsBack();
  }

  private async noteReplied(s: ScheduledSend, reply: ScheduledReply): Promise<void> {
    const who = replier(reply);
    await this.noteFailure(s, new Error(L("errors.scheduledReplied", { name: who }).message), { kind: "replied", who });
  }

  /** It won't go: the row goes, the draft (if any) is a draft again, and the user is told until they saw it. */
  private async giveBack(s: ScheduledSend, row: ScheduledRow, error: unknown): Promise<void> {
    if (!(await this.host.store.scheduled.delete(s.draftId, row))) return;
    await this.noteFailure(s, error);
    this.host.draftsBack();
  }

  private async noteFailure(s: ScheduledSend, error: unknown, why?: Pick<ScheduledFailure, "kind" | "who">): Promise<void> {
    const store = this.host.store;
    const now = this.host.now();
    const failure: ScheduledFailure = { id: `${s.draftId}-${now.toString(36)}`, draftId: s.draftId, subject: s.subject, message: error instanceof Error ? error.message : String(error), at: now, ...why };
    await store.settings.update<ScheduledFailure[], void>(FAILED_KEY, [], (list) => ({ value: [...list, failure].slice(-FAILED_MAX), result: undefined }));
    // plan 435: a reply isn't a failure (and who replied never leaves the machine)
    if (why?.kind !== "replied") captureError(error, { code: "scheduled.given_back", expected: true });
  }

  /** One timer, for the soonest one (a failed one at its retry; one just tried and still due, a minute on, never a spin). */
  private arm(list: readonly ScheduledSend[], tried: ReadonlySet<number>, held: ReadonlyMap<number, number>): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    const now = this.host.now();
    let next = Infinity;
    for (const [draftId, until] of this.waits) if (until <= now || !list.some((s) => s.draftId === draftId)) this.waits.delete(draftId);
    const skew = this.share?.skew() ?? 0;
    for (const s of list) {
      // (a check's fallback never before its time: a send moved later waits for that, Codex code review #6)
      const at = held.get(s.draftId) ?? this.waits.get(s.draftId) ?? Math.max(this.unchecked.get(s.draftId)?.next ?? 0, dueAt(s, skew));
      const when = at <= now && tried.has(s.draftId) ? now + 60_000 : at;
      if (when < next) next = when;
    }
    if (next === Infinity) return;
    this.armIn(next - now);
  }

  private armIn(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.min(MAX_DELAY, Math.max(0, ms));
    this.armedAt = this.host.now() + delay;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.armedAt = null;
      this.poke();
    }, delay);
    // never keeps a quitting process alive
    (this.timer as { unref?: () => void }).unref?.();
  }
}
