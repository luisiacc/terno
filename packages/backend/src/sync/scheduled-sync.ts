import { SEND_CLAIM_LAPSE_MS, SENDS_KEEP_MS, SENDS_STATUS_MAX, sendsClaimResponse, sendsReportResponse, sendsSetResponse, sendsStatusResponse, type SendView } from "@terno/cloud-protocol";
import { ATTACHMENT_CHUNK, type AttachmentRef, type DevicesStatus } from "@terno/core";
import { captureError } from "@terno/core/diag";
import { contract, RpcError, type ScheduledSnapshot } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { sameSchedule } from "@terno/store";
import type { MailStore, ScheduledRow, ScheduledSend, SendThreading, SharedSendRow } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import { CHECK_AGAIN_MS, replyAtTime, retryDelay, type ComposeSendParams, type ScheduledShare, type SettledElsewhere, type SharedTurn } from "../scheduled";
import type { RecordsEngine } from "./engine";
import { accountOfKey, type KindAdapter } from "./kinds";
import { decodeMessage, encodeMessage, newSendId, partKey, readPart, readSched, SCHED_IF_KIND, SCHED_KIND, SCHED_PART_KIND, schedKindOf, schedTtl, scheduledKinds, type SchedValue, type SharedMessage } from "./kinds/scheduled";
import type { SendsLink } from "./sends-link";

/**
 * Plan 371: Send later kept by every device that holds the mail account, at most once.
 *
 * - **Publishing.** A send scheduled here while this Mac syncs (paired, Pro, "Sync settings" on) and whose message fits
 *   is shared: its id, revision, Message-ID, Terno account and the server's time its id was minted are kept on its row
 *   first, then its parts and its `sched` record go up, then its revision and time to the account's object
 *   (`sends/set`). The revision the object took is kept too, so one a quit or a failed put left behind is published
 *   again before it's claimed (Astra's review 7). Otherwise it stays this Mac's, and the list says "Sends from this Mac".
 * - **Claiming.** At its time (on the server's clock, revision 3; the timer too, Astra's review 12), the first device
 *   awake claims it (`sends/claim`). A device claims only when it could send at once: online, the account can send and
 *   holds no send (a sign-in, a pause), every part is here and matches, its files are made, and Gmail's rules pass
 *   (revision 4; the scheduling Mac too, Astra's review 10). The claim's attempt is kept first and is never given up on
 *   an answer that may have been a grant, so a lost answer, a restart or a lapse asks with the same one (Astra's
 *   review 8). Granted, the send is queued in its own fence (`queueSend` with the send's id: a plain send of it is
 *   refused, whatever asks, Astra's review 2); refused, the send as the object keeps it says what became of it.
 * - **Reporting.** The queued send's op names its claim (`send_reports`), and the op's end settles it in the same
 *   transaction (Astra's review 9); the claim reports `sent` or `givenBack` (sealed: the Message-ID or why) until the
 *   object took it, then the send's records are tombstoned. An op whose outcome is unknown reports nothing: its claim
 *   lapses to `unknown`, never granted again.
 * - **The scheduling device** learns what became of its send from `sends/status` on a wake, after a pull, and when its
 *   own claim is refused: sent (the draft goes), given back (a draft again, saying why), cancelled elsewhere (a draft
 *   again, quietly), unknown ("This message may not have been sent", until its Message-ID turns up in Sent). Each
 *   outcome settles only the send it was about (Astra's review 11). One the object no longer knows, past its history,
 *   is unknown, never sent again (Astra's review 1).
 * - **Cancelling.** "Don't send" and "Edit message" ask the object first: a draft again only once it's cancelled there;
 *   claimed by another device, it says so; unreachable, the cancel is kept and the draft comes back once it went
 *   (Astra's review 3). An edit or a deletion of the draft leaves its cancel in the same transaction, sent at once
 *   (Astra's review 6).
 * - **Leaving.** A send taken back to this Mac (Pro lapsed, syncing off, unpairing, signing out before the account goes,
 *   too large) is made `local` on the object, apart from the person's cancel, so one cancelled elsewhere stays cancelled
 *   (Astra's review 4); one bound to another Terno account is given back, unchecked (Astra's review 5).
 * - **Idle is idle:** one timer for the soonest of other devices' sends (or a claim's lapse), none without any; status
 *   reads only while a send is shared and unsettled.
 * - **Only if nobody replied** (plan 435): the condition travels in the record (`unless`). A device holding another's
 *   conditional send claims it only once its own mail was checked since its time and no reply is in the conversation
 *   (found by the record's Message-IDs; not here at all, it's never claimed from here); a reply cancels it on the object
 *   for every device, and the device that scheduled it says who replied once its own mail has the reply.
 */

/** how long a failed request waits at least before it's tried again */
const RETRY_MS = 60_000;
/** another device's send this long past its time is asked about before anything is made for it */
const LATE_MS = 2 * 86_400_000;
/** a send's parts are sent again when the server would keep them less than this past its time (Astra's review 13) */
const PARTS_MARGIN_MS = 12 * 3_600_000;
/** setTimeout's longest delay */
const MAX_DELAY = 2 ** 31 - 1;
/** what a given-back reason keeps of its words (the sealed outcome is at most 512 bytes) */
const REASON_CHARS = 120;
/** a file's chunk as base64 (the store's chunks are ATTACHMENT_CHUNK bytes) */
const CHUNK_CHARS = (ATTACHMENT_CHUNK / 3) * 4;

export interface ScheduledSyncHost {
  store: MailStore;
  /** the records engine while this Mac syncs; null otherwise */
  engine(): RecordsEngine | null;
  /** the account's object: the engine, or while Pro is lapsed the light link (no Pro needed for a report, a status, a cancel) */
  link(): Promise<SendsLink | null>;
  standing(): DevicesStatus;
  /** the account could send now: online, connected, no sign-in asked for, sends not held (the worker's own admission) */
  canSend(accountId: number): Promise<boolean>;
  /** Gmail's own rules for what it sends (plan 293): throws as a send would */
  sendable(accountId: number, refs: readonly AttachmentRef[]): Promise<void>;
  /** plan 435: when the account's last pass that ended well began (null: none since this process started) */
  mailCheckedAt(accountId: number): number | null;
  /** plan 435: a pass of the account, asked for */
  checkMail(accountId: number): void;
  /** another device's send queued here under this Mac's claim, with its effects (the Sent copy shown, the worker woken) */
  queue(params: ComposeSendParams, o: { shared: { sendId: string; revision: number }; messageId: string; threading: SendThreading }): Promise<void>;
  /** this Mac's shared send was settled elsewhere (only that send: a replacement stays; false: it wasn't there any more) */
  settled(draftId: number, sendId: string, outcome: SettledElsewhere): Promise<boolean>;
  /** what a shared send waits on may have changed (ScheduledSends asks again) */
  waitsChanged(): void;
  /** the Scheduled list may read differently */
  changed(): void;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

type Outcome = { m?: string; r?: string };

const isFinal = (state: SendView["state"]) => state === "sent" || state === "givenBack" || state === "cancelled";
/** the object can't say: a claimer gone quiet, or a send past its history */
const isUnsure = (state: SendView["state"]) => state === "unknown" || state === "expired";
const elsewhereError = (key: "errors.scheduledSending" | "errors.scheduledSentElsewhere" | "errors.scheduledMaybeSent") => new RpcError("STALE", L(key), { reason: "elsewhere" });

export class ScheduledSync implements ScheduledShare {
  /** what the object last said of each send (in memory: a restart asks again) */
  private readonly views = new Map<string, SendView>();
  /** other devices' sends not to be tried before then */
  private readonly notBefore = new Map<string, number>();
  /** plan 435: other devices' conditional sends waiting for this Mac's mail to be checked, by account */
  private readonly awaitingCheck = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again: Promise<void> | null = null;
  private ready = false;
  private stopped = false;
  /** plan 575: sends whose cancel the server refused as it is, said once a run (it's asked again on a wake) */
  private readonly refusedCancels = new Set<string>();
  /** one publish, claim or settle at a time (a reschedule while a publish runs comes after it) */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: ScheduledSyncHost) {}

  adapters(): KindAdapter[] {
    return scheduledKinds({
      installId: () => this.host.engine()?.installId ?? null,
      put: (sendId, holds, value, raw) => this.held(sendId, holds, value, raw),
      removed: (sendId) => this.removed(sendId),
    });
  }

  /** The devices service has started (revision 3: nothing shared is claimed before): what's due goes now. */
  started(): void {
    this.ready = true;
    void this.wake();
  }

  /**
   * A wake, a pull, the network back: reports and cancels kept go, this Mac's shared sends' outcomes are read (one a
   * quit left unpublished goes up), the others' looked at.
   */
  wake(): Promise<void> {
    if (!this.ready || this.stopped) return Promise.resolve();
    // what waited on the network, a sign-in or a pull is tried again now (a mismatch that can't change still waits)
    for (const [sendId, at] of this.notBefore) if (Number.isFinite(at)) this.notBefore.delete(sendId);
    const read = this.serial(async () => {
      await this.flushReports();
      await this.flushCancels();
      await this.readOwn();
      await this.reconcile();
    }).catch((error: unknown) => this.warn("scheduled sends couldn't be read", error));
    this.host.waitsChanged();
    return Promise.all([read, this.poke()]).then(() => {});
  }

  /** plan 435: a pass of the account ended well: another device's conditional send waiting for it is looked at now */
  mailChecked(accountId: number): void {
    let held = false;
    for (const [sendId, id] of this.awaitingCheck) if (id === accountId) { this.notBefore.delete(sendId); held = true; }
    if (held) void this.poke();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** how far the server's clock is ahead of this Mac's (a shared send is due on its clock, Astra's review 12) */
  skew(): number {
    const engine = this.host.engine();
    return engine ? engine.serverNow() - this.host.now() : 0;
  }

  // ───────────────────────────── this Mac's sends (the hook) ─────────────────────────────

  async scheduled(draftId: number): Promise<void> {
    await this.serial(() => this.publish(draftId));
  }

  /**
   * "Don't send" or "Edit message" of a shared send: cancelled on the object first, a draft again only then. Unreachable,
   * the cancel is kept on its row (nothing sends it meanwhile) and goes on the next wake. Claimed, sent or unsure
   * elsewhere: an error saying so (sent: its draft goes as a send here would take it). "changed": while this waited its
   * turn the send was taken back to this Mac, or shared anew: nothing was cancelled, and the caller reads it again.
   */
  async cancel(row: ScheduledRow): Promise<"cancelled" | "pending" | "changed"> {
    const sendId = row.syncId!;
    const result = await this.serial(async (): Promise<"cancelled" | "pending" | "changed"> => {
      const now = await this.host.store.scheduled.get(row.draftId);
      if (now && now.syncId !== sendId) return "changed";
      const view = await this.cancelOn(sendId, row.syncAcct);
      // (not there any more: it went under this Mac's claim while this asked)
      if (view === "refused") return (await this.owed(row)) ? "cancelled" : "changed";
      if (view === undefined) {
        await this.host.store.scheduled.cancelLater(row.draftId, sendId, this.host.now());
        return "pending";
      }
      await this.cancelled(row, view);
      return "cancelled";
    });
    this.host.changed();
    return result;
  }

  async withdraw(row: ScheduledRow): Promise<boolean> {
    const sendId = row.syncId!;
    const unreachable = () => new RpcError("UNAVAILABLE", L("errors.scheduledUnreachable"));
    return this.serial(async () => {
      const link = await this.host.link();
      if (!link || (row.syncAcct && row.syncAcct !== link.acct)) throw unreachable();
      // settled elsewhere before this (another device's Don't send, given back, sent): that stands, as the next sync would
      // say, and is never revived as a new send (Codex's code review)
      const status = await link.sends("sends/status", { sendIds: [sendId] }, sendsStatusResponse);
      if (!status?.ok) throw unreachable();
      const before = status.value.sends.find((v) => v.sendId === sendId);
      if (before && (before.state === "cancelled" || before.state === "givenBack" || before.state === "sent")) {
        await this.apply(row, before, link);
        this.host.changed();
        if (before.state === "sent") throw elsewhereError("errors.scheduledSentElsewhere");
        return false;
      }
      const view = await this.cancelOn(sendId, row.syncAcct);
      if (view === undefined || view === "refused") throw unreachable();
      if (view && view.state === "sent") {
        // its draft goes, as a send here would take it
        await this.settle(row, { kind: "sent" });
        this.host.changed();
        throw elsewhereError("errors.scheduledSentElsewhere");
      }
      if (view && view.state !== "cancelled" && view.state !== "givenBack" && !(view.state === "local" && view.holder === link.installId)) {
        this.host.changed();
        throw elsewhereError(view.state === "claimed" ? "errors.scheduledSending" : "errors.scheduledMaybeSent");
      }
      // cancelled under its old id: the row forgets it now, in this turn, so nothing queued behind it (a new time from
      // another window) puts it up on the cancelled one and loses it (Codex's code review)
      await this.retire(sendId);
      if ((await this.host.store.scheduled.get(row.draftId))?.syncId === sendId) await this.host.store.scheduled.share(row.draftId, null);
      return true;
    });
  }

  async due(row: ScheduledRow): Promise<SharedTurn> {
    if (!row.syncId || !row.messageId) return { local: true };
    if (!this.ready) return { wait: RETRY_MS };
    return this.serial(() => this.claimOwn(row));
  }

  async failed(row: ScheduledRow, error: unknown): Promise<void> {
    if (!row.syncId) return;
    const sendId = row.syncId;
    await this.serial(async () => {
      const report = await this.host.store.sharedSends.reports.get(sendId);
      // queued after all (a second try's fence): its op reports
      if (!report || report.opId) return;
      await this.host.store.sharedSends.reports.settle(sendId, "givenBack", reasonOf(error));
      await this.flushReports();
    });
  }

  async decorate(snapshot: ScheduledSnapshot, list: readonly ScheduledSend[]): Promise<ScheduledSnapshot> {
    const standing = this.host.standing();
    const devices = standing === "paired" || standing === "lapsed";
    const items = snapshot.items.map((item) => {
      const s = list.find((x) => x.draftId === item.draftId);
      const view = s?.syncId ? this.views.get(s.syncId) : undefined;
      const unsure = !!view && isUnsure(view.state);
      const cancelling = !unsure && s?.cancelAt != null;
      // plan 449 (Codex 5, 12): a change the server hasn't taken since it took an earlier one: another device may still
      // send that one (a first one not up yet has nothing older for anyone to send)
      const publishing = !!s?.syncId && !unsure && !cancelling && s.pubRev !== null && s.syncRev !== s.pubRev;
      return { ...item, ...(devices && !s?.syncId && { here: true as const }), ...(unsure && { unsure: true as const }), ...(cancelling && { cancelling: true as const }), ...(publishing && { publishing: true as const }) };
    });
    const elsewhere = (await this.host.store.sharedSends.list()).flatMap((row) => {
      const v = readSched(row.recordJson);
      const view = this.views.get(row.sendId);
      return v ? [{ sendId: row.sendId, sendAt: row.sendAt, accountId: row.accountId, to: v.to, subject: v.subject, ...(view && isUnsure(view.state) && { unsure: true as const }), ...(v.unless !== undefined && { unlessReply: true as const }) }] : [];
    });
    return { ...snapshot, items, ...(elsewhere.length && { elsewhere }) };
  }

  // ───────────────────────────── a send queued under a claim ─────────────────────────────

  /** an op settled: its claim's report was settled in the op's own transaction (Astra's review 9); it goes now */
  opSettled(op: { kind: string; state: string }): void {
    if (op.kind !== "send" || (op.state !== "succeeded" && op.state !== "failed")) return;
    void this.serial(() => this.flushReports()).catch((error: unknown) => this.warn("a shared send's report couldn't be sent", error));
  }

  // ───────────────────────────── cancels kept ─────────────────────────────

  /** a draft's edit or deletion left its shared send's cancel (Astra's review 6): it goes now */
  cancelsChanged(): void {
    if (!this.ready || this.stopped) return;
    void this.serial(() => this.flushCancels()).catch((error: unknown) => this.warn("a scheduled send's cancel couldn't be sent", error));
  }

  // ───────────────────────────── another device's send ─────────────────────────────

  /** cancelled from here (another device's: it may be cancelled, never edited); false: it had gone, or was being sent */
  async cancelElsewhere(sendId: string): Promise<boolean> {
    const view = await this.serial(() => this.cancelOn(sendId, null));
    if (view === undefined || view === "refused") throw new RpcError("UNAVAILABLE", L("errors.scheduledUnreachable"));
    if (view && view.state !== "cancelled") return false;
    await this.serial(async () => {
      await this.host.store.sharedSends.delete(sendId);
      // the device that scheduled it hears at once (its tombstone), and reads the object's word for it
      await this.retire(sendId);
    });
    this.host.changed();
    return true;
  }

  /**
   * This Mac leaves sync (the switch off, unpairing, signing out before the account goes): its shared sends are made
   * this Mac's alone on the object first (one cancelled or claimed elsewhere is what it is there), what it owes the
   * object goes, and the others' copies are dropped. One not reached is given back at its time, unchecked.
   */
  async leaveSync(): Promise<void> {
    await this.serial(async () => {
      const link = await this.host.link();
      for (const s of await this.host.store.scheduled.list()) {
        const row = s.syncId ? await this.host.store.scheduled.get(s.draftId) : null;
        if (!row?.syncId || !link || (row.syncAcct && row.syncAcct !== link.acct)) continue;
        if (row.cancelAt !== null) {
          const view = await this.cancelOn(row.syncId, row.syncAcct);
          if (view === "refused") await this.owed(row);
          else if (view !== undefined) await this.cancelled(row, view).catch(() => {});
          continue;
        }
        await this.toLocal(row, link);
      }
      await this.flushReports();
      await this.flushCancels();
      for (const row of await this.host.store.sharedSends.list()) await this.host.store.sharedSends.delete(row.sendId);
      // (plan 435) and nothing of theirs waits for a mail check (Codex code review round 2 #6)
      this.awaitingCheck.clear();
    });
    // what was held for the object goes by this Mac's own rules now
    this.host.waitsChanged();
    this.host.changed();
  }

  private async held(sendId: string, holds: string, value: SchedValue, raw: string): Promise<void> {
    const engine = this.host.engine();
    const ref = accountOfKey(holds);
    if (!engine || !ref) return;
    const account = (await this.host.store.accounts.list()).find((a) => a.kind === ref.kind && normalizeAddress(a.email) === ref.email);
    if (!account) return;
    if (await this.host.store.sharedSends.put({ sendId, acct: engine.acct, accountId: account.id, revision: value.revision, sendAt: value.sendAt, recordJson: raw }, this.host.now())) {
      this.notBefore.delete(sendId);
      this.views.delete(sendId);
      this.host.changed();
      void this.poke();
    }
  }

  private async removed(sendId: string): Promise<void> {
    if (await this.host.store.sharedSends.delete(sendId)) this.host.changed();
    // one of this Mac's: another device cancelled it, or reported it; the object says which
    if ((await this.host.store.scheduled.list()).some((s) => s.syncId === sendId)) void this.wake();
  }

  /** a look at other devices' sends: the due ones claimed, the timer for the next (one at a time; one asked meanwhile follows) */
  private poke(): Promise<void> {
    if (!this.ready || this.stopped) return Promise.resolve();
    if (this.running) {
      this.again ??= this.running.then(() => {
        this.again = null;
        return this.poke();
      });
      return this.again;
    }
    const run: Promise<void> = this.serial(() => this.look())
      .catch((error: unknown) => this.warn("other devices' scheduled sends couldn't be looked at", error))
      .finally(() => {
        if (this.running === run) this.running = null;
      });
    this.running = run;
    return run;
  }

  private async look(): Promise<void> {
    const engine = this.host.engine();
    if (!engine) {
      // sync left: the other devices' sends went with it, and nothing waits for a check (Codex code review round 2 #6)
      this.awaitingCheck.clear();
      return this.arm(null);
    }
    const store = this.host.store.sharedSends;
    const now = engine.serverNow();
    const rows: SharedSendRow[] = [];
    for (const row of await store.list()) {
      // another Terno account's (signed in to another since), or past the object's history: nothing can claim it
      if ((row.acct && row.acct !== engine.acct) || row.sendAt + SENDS_KEEP_MS <= now) await store.delete(row.sendId);
      else rows.push(row);
    }
    if (!rows.length) {
      this.awaitingCheck.clear();
      return this.arm(null);
    }
    // the object first, for each due one not heard of since a start and each claim past its lapse (Astra's reviews 14, 15)
    const ask = rows.filter((row) => {
      const view = this.views.get(row.sendId);
      return row.sendAt <= now && (!view || (view.state === "claimed" && lapseOf(view) <= now));
    });
    for (let i = 0; i < ask.length; i += SENDS_STATUS_MAX) {
      const page = ask.slice(i, i + SENDS_STATUS_MAX);
      const res = await engine.sends("sends/status", { sendIds: page.map((r) => r.sendId) }, sendsStatusResponse);
      if (!res?.ok) break;
      const byId = new Map(res.value.sends.map((v) => [v.sendId, v]));
      for (const row of page) {
        const view = byId.get(row.sendId);
        if (view) this.views.set(row.sendId, view);
        if (view && isFinal(view.state)) await store.delete(row.sendId);
        // not on the object: a put still to come, unless it's long past its time
        else if (!view && row.sendAt + LATE_MS <= now) await store.delete(row.sendId);
      }
      this.host.changed();
    }
    const left = await store.list();
    // a send gone meanwhile (cancelled, sent elsewhere) waits for no check (Codex code review #12)
    for (const sendId of this.awaitingCheck.keys()) if (!left.some((r) => r.sendId === sendId)) this.awaitingCheck.delete(sendId);
    for (const row of left) {
      const view = this.views.get(row.sendId);
      if ((row.acct && row.acct !== engine.acct) || row.sendAt > now || (this.notBefore.get(row.sendId) ?? 0) > now || (view && view.state !== "scheduled")) continue;
      // past its time by days and never heard of: asked above, and not reached
      if (!view && row.sendAt + LATE_MS <= now) continue;
      await this.claimElsewhere(engine, row);
    }
    let next: number | null = null;
    for (const row of await store.list()) {
      const view = this.views.get(row.sendId);
      const at = !view || view.state === "scheduled" ? Math.max(row.sendAt, this.notBefore.get(row.sendId) ?? 0) : view.state === "claimed" ? lapseOf(view) : null;
      // still due after this look (its status not read, nothing to claim yet): in a while, never at once again
      const when = at !== null && at <= now ? now + RETRY_MS : at;
      if (when !== null && (next === null || when < next)) next = when;
    }
    this.arm(next === null ? null : next - now);
  }

  /** another device's send, due: claimed only when this Mac could send it at once, and queued under the claim */
  private async claimElsewhere(engine: RecordsEngine, row: SharedSendRow): Promise<void> {
    const store = this.host.store;
    const v = readSched(row.recordJson);
    if (!v) return void (await store.sharedSends.delete(row.sendId));
    const wait = (ms: number) => void this.notBefore.set(row.sendId, engine.serverNow() + ms);
    // plan 435: only if nobody replied, known from this Mac's mail checked since its time (its time on this Mac's clock)
    if (v.unless !== undefined) {
      const look = (refs: readonly string[]) => replyAtTime(store, this.host.mailCheckedAt(row.accountId), row.sendAt - this.skew(), { accountId: row.accountId, threadId: null, refs, after: v.unless! });
      // the conversation of the message it answers; only without that, its ancestors' (a split thread's other branch
      // never stops it while its own is here: Codex code review #9)
      const answered = v.unlessRef ?? v.threading.inReplyTo;
      let verdict = answered ? await look([answered]) : undefined;
      if (verdict === undefined && v.threading.references.length) verdict = await look(v.threading.references);
      if (verdict === "stale") {
        this.awaitingCheck.set(row.sendId, row.accountId);
        this.host.checkMail(row.accountId);
        return wait(CHECK_AGAIN_MS);
      }
      if (verdict !== undefined) this.awaitingCheck.delete(row.sendId);
      // its conversation isn't here: it can't be checked from this Mac, so it doesn't go from here (a pass that brings it looks again)
      if (verdict === undefined) {
        this.awaitingCheck.set(row.sendId, row.accountId);
        return wait(Infinity);
      }
      if (verdict) return this.repliedElsewhere(row.sendId);
    }
    if (!(await this.host.canSend(row.accountId))) return wait(retryDelay(engine.serverNow() - row.sendAt));
    const parts: string[] = [];
    for (let i = 0; i < v.parts.length; i++) {
      const rec = await engine.current(SCHED_PART_KIND, partKey(row.sendId, v.body, i));
      const part = rec && !rec.deleted ? readPart(rec.value) : null;
      // not all here yet: the next pull brings them
      if (!part) return wait(retryDelay(engine.serverNow() - row.sendAt));
      parts.push(part.d);
    }
    const message = await decodeMessage(v, parts);
    if (!message) {
      this.host.log("warn", "a shared scheduled send's parts didn't match; it isn't sent from here");
      return wait(Infinity);
    }
    let refs: AttachmentRef[] = [];
    try {
      refs = await this.files(row.accountId, message);
      await this.host.sendable(row.accountId, refs);
    } catch (error) {
      await this.discard(row.accountId, refs);
      // it can't go from here (Gmail's rules, no room): another device may send it
      this.host.log("warn", "a shared scheduled send can't go from here", error instanceof Error ? error.message : error);
      return wait(Infinity);
    }
    if (await this.owesReport(row.sendId)) {
      await this.discard(row.accountId, refs);
      return wait(retryDelay(engine.serverNow() - row.sendAt));
    }
    const attempt = await this.attempt(row.sendId, row.accountId, v.revision, engine.acct);
    const res = await engine.sends("sends/claim", { sendId: row.sendId, revision: v.revision, attempt }, sendsClaimResponse);
    if (!res?.ok || res.value.result !== "granted") {
      await this.discard(row.accountId, refs);
      // no answer, or a failure: it may have been granted, so the attempt stays for the next ask (Astra's review 8)
      if (!res) return wait(RETRY_MS);
      if (!res.ok) return wait(retryDelay(engine.serverNow() - row.sendAt));
      const r = res.value;
      if (r.result === "refused" && (await this.abandoned(row.sendId, r.send))) return wait(Infinity);
      if (r.result !== "refused" || r.send.holder !== engine.installId) await store.sharedSends.reports.delete(row.sendId);
      if (r.result === "early") return wait(Math.max(1_000, r.sendAt - engine.serverNow()));
      if (r.result !== "refused") return wait(retryDelay(engine.serverNow() - row.sendAt));
      this.views.set(row.sendId, r.send);
      if (isFinal(r.send.state)) await store.sharedSends.delete(row.sendId);
      // the object has another revision of it: its record is on its way (`held` looks again), nothing to make meanwhile
      if (r.send.state === "scheduled") wait(retryDelay(engine.serverNow() - row.sendAt));
      this.host.changed();
      return;
    }
    try {
      const params: ComposeSendParams = { accountId: row.accountId, to: message.to, cc: message.cc, bcc: message.bcc, subject: message.subject, bodyText: message.bodyText, ...(message.bodyHtml !== undefined && { bodyHtml: message.bodyHtml }), ...(refs.length && { attachments: refs }) };
      await this.host.queue(params, { shared: { sendId: row.sendId, revision: v.revision }, messageId: v.messageId, threading: v.threading });
      this.host.log("info", "another device's scheduled send queued here");
    } catch (error) {
      await this.discard(row.accountId, refs);
      // a store hiccup: the claim is kept, and asked again with the same attempt
      if (!(error instanceof RpcError)) {
        this.warn("another device's scheduled send couldn't be queued here yet", error);
        return wait(RETRY_MS);
      }
      await store.sharedSends.reports.settle(row.sendId, "givenBack", reasonOf(error));
      await store.sharedSends.delete(row.sendId);
      await this.flushReports();
    }
    this.host.changed();
  }

  /** plan 435: someone replied to another device's conditional send: cancelled on the object for every device, as Don't send */
  private async repliedElsewhere(sendId: string): Promise<void> {
    const view = await this.cancelOn(sendId, null);
    if (view === undefined) return void this.notBefore.set(sendId, (this.host.engine()?.serverNow() ?? this.host.now()) + RETRY_MS);
    // refused as it is (plan 575): never sent from here, and not asked again; each other device looks for the reply itself
    if (view === "refused") return void this.notBefore.set(sendId, Infinity);
    this.host.log("info", "another device's scheduled send was cancelled: someone replied");
    if (view && view.state !== "cancelled") {
      if (isFinal(view.state)) await this.host.store.sharedSends.delete(sendId);
      this.host.changed();
      return;
    }
    await this.host.store.sharedSends.delete(sendId);
    // the device that scheduled it hears at once (its tombstone), and reads the object's word for it
    await this.retire(sendId);
    this.host.changed();
  }

  /** the message's files, made here as the send's own */
  private async files(accountId: number, message: SharedMessage): Promise<AttachmentRef[]> {
    const store = this.host.store;
    const refs: AttachmentRef[] = [];
    try {
      for (const a of message.attachments) {
        const pad = a.data.endsWith("==") ? 2 : a.data.endsWith("=") ? 1 : 0;
        const ref = await store.attachments.create({ accountId, filename: a.filename, mime: a.mime, size: (a.data.length / 4) * 3 - pad, contentId: a.contentId ?? null, now: this.host.now() });
        refs.push(ref);
        for (let i = 0, at = 0; at < a.data.length; i++, at += CHUNK_CHARS) await store.attachments.append(accountId, ref.assetId, i, a.data.slice(at, at + CHUNK_CHARS));
        await store.attachments.seal(accountId, ref.assetId);
      }
    } catch (error) {
      await this.discard(accountId, refs);
      throw error;
    }
    return refs;
  }

  private async discard(accountId: number, refs: readonly AttachmentRef[]): Promise<void> {
    for (const ref of refs) await this.host.store.attachments.discard(accountId, ref.assetId).catch(() => {});
  }

  // ───────────────────────────── this Mac's send at its time ─────────────────────────────

  private async claimOwn(asked: ScheduledRow): Promise<SharedTurn> {
    const store = this.host.store;
    const row = await store.scheduled.get(asked.draftId);
    // changed meanwhile (made local, settled, scheduled again): the next look reads it as it is
    if (!row || !sameSchedule(row, asked)) return { wait: 1_000 };
    const sendId = row.syncId!;
    const link = await this.host.link();
    if (!link) return this.unchecked(row);
    // scheduled under another Terno account: its object can't be asked from here (Astra's review 5)
    if (row.syncAcct && row.syncAcct !== link.acct) return this.unchecked(row);
    // a cancel kept: it goes first, and the send never does (Astra's review 3)
    if (row.cancelAt !== null) {
      const view = await this.cancelOn(sendId, row.syncAcct);
      if (view === undefined) return { wait: RETRY_MS };
      if (view === "refused") await this.owed(row);
      else await this.cancelled(row, view).catch(() => {});
      return { done: true };
    }
    const known = this.views.get(sendId);
    if (known && known.holder !== link.installId) {
      if (isFinal(known.state) || isUnsure(known.state)) return { done: true };
      // claimed elsewhere: asked again at its lapse (Astra's review 15)
      if (known.state === "claimed") {
        const left = lapseOf(known) - link.serverNow();
        if (left > 0) return { wait: left + 1_000 };
        const view = await this.status(link, sendId);
        if (view === undefined) return { wait: RETRY_MS, stuck: true };
        if (view) await this.apply(row, view, link);
        return view?.state === "claimed" ? { wait: RETRY_MS } : { done: true };
      }
    }
    if (known?.state === "local" && known.holder === link.installId) return this.localized(row, known, link);
    let params: ComposeSendParams;
    try {
      params = contract["compose.send"].params.parse(JSON.parse(row.paramsJson)) as ComposeSendParams;
    } catch {
      // its own send gives it back, saying why
      return this.toLocal(row, link);
    }
    const engine = this.host.engine();
    // Pro lapsed: nobody can claim it; made local there first (no Pro needed), it goes from here alone
    if (!engine) return this.toLocal(row, link);
    // the worker's own admission, before the object is asked (Astra's review 10)
    const late = retryDelay(engine.serverNow() - row.sendAt);
    if (!(await this.host.canSend(params.accountId))) return { wait: late, stuck: true };
    try {
      await this.host.sendable(params.accountId, params.attachments ?? []);
    } catch (error) {
      // it can't go from any device as it is: from here alone, where its send gives it back saying why
      if (error instanceof RpcError) return this.toLocal(row, link);
      return { wait: late, stuck: true };
    }
    // a revision the object never took (a quit, a failed put): published again before it's claimed (Astra's review 7)
    let current = row;
    if (current.pubRev !== current.syncRev) {
      await this.publish(current.draftId);
      const after = await store.scheduled.get(current.draftId);
      if (!after || !sameSchedule(after, row)) return { wait: 1_000 };
      if (after.pubRev !== after.syncRev) {
        const view = this.views.get(sendId);
        if (!view || view.state === "scheduled") return { wait: late, stuck: true };
        return view.state === "claimed" ? { wait: untilLapse(view, engine) } : { done: true };
      }
      current = after;
    }
    const revision = current.syncRev ?? 1;
    if (await this.owesReport(sendId)) return { wait: late, stuck: true };
    const attempt = await this.attempt(sendId, params.accountId, revision, engine.acct);
    const res = await engine.sends("sends/claim", { sendId, revision, attempt }, sendsClaimResponse);
    // no answer: it may have been granted; the attempt stays (Astra's review 8)
    if (!res) return { wait: RETRY_MS, stuck: true };
    if (!res.ok) {
      if (res.failure.kind === "notPro" || res.failure.kind === "refused") {
        // plan 575: refused as it is, it would be at every look: it goes from here alone, once the object says so
        if (res.failure.kind === "refused") this.warn("a scheduled send's claim was refused", new Error(`sends/claim refused: ${res.failure.code}`));
        return this.toLocal(current, link);
      }
      if (res.failure.kind === "gone" || res.failure.kind === "notMember" || res.failure.kind === "signedOut") return this.unchecked(current);
      return { wait: late, stuck: true };
    }
    const r = res.value;
    if (r.result === "granted") return { go: { sendId, messageId: current.messageId! } };
    if (r.result === "refused" && (await this.gaveUp(current, r.send, link))) return { done: true };
    if (r.result !== "refused" || r.send.holder !== engine.installId) await store.sharedSends.reports.delete(sendId);
    if (r.result === "early") return { wait: Math.max(1_000, r.sendAt - engine.serverNow()) };
    // never put (or past its history): put now; the next look claims it
    if (r.result === "gone") {
      const put = await this.put(engine, current);
      if (put === "taken") return { wait: 1_000 };
      if (put === "refused") return this.toLocal(current, link);
      return this.views.get(sendId)?.state === "expired" ? { done: true } : { wait: late, stuck: true };
    }
    await this.apply(current, r.send, link);
    if (r.send.state === "claimed" && r.send.holder !== engine.installId) return { wait: untilLapse(r.send, engine) };
    // a revision the object holds that isn't this one: published again first
    if (r.send.state === "scheduled") return { wait: late };
    return { done: true };
  }

  // ───────────────────────────── publishing ─────────────────────────────

  private async publish(draftId: number): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    const store = this.host.store;
    const row = await store.scheduled.get(draftId);
    // cancelled (it waits for the object) or another Terno account's: never published from here
    if (!row || row.cancelAt !== null || (row.syncAcct && row.syncAcct !== engine.acct)) return;
    const params = contract["compose.send"].params.parse(JSON.parse(row.paramsJson)) as ComposeSendParams;
    const account = await store.accounts.get(params.accountId);
    if (!account) return;
    // Older peers reconstruct the primary sender. Keep alias schedules on the originating device.
    const message = params.sendAs ? null : await this.message(params);
    const encoded = message && (await encodeMessage(message));
    if (!encoded) {
      // too large (or a file is missing): it sends from here alone, and a shared one before is made local first
      if (row.syncId) await this.takeBack(row, engine);
      return;
    }
    let threading: SendThreading;
    try {
      threading = await store.compose.threading({ accountId: params.accountId, subject: params.subject, inReplyToMessageId: params.inReplyToMessageId, draftId: params.draftId, draftRevision: params.draftRevision });
    } catch {
      // what it answers is gone: it's given back at its time, here; a shared one is made local first, or its claim would
      // wait forever on a put that never comes (plan 574, Codex's code review)
      if (row.syncId) await this.takeBack(row, engine);
      return;
    }
    let shared = row;
    if (!row.syncId || !row.messageId) {
      const syncId = newSendId();
      const messageId = `${globalThis.crypto.randomUUID()}@${account.email.split("@")[1] || "terno.local"}`;
      // kept on the row before anything goes up: a quit after this asks the object, never sends it twice; minted on the
      // server's clock, so the object can tell a first put from one past its history (Astra's review 1)
      if (!(await store.scheduled.share(draftId, { expected: row, syncId, syncRev: 1, messageId, acct: engine.acct, mintedAt: engine.serverNow() }))) return;
      const kept = await store.scheduled.get(draftId);
      if (!kept || kept.syncId !== syncId) return;
      shared = kept;
    }
    const syncId = shared.syncId!;
    const revision = shared.syncRev ?? 1;
    const holds = { kind: account.kind, email: account.email };
    const at = this.host.now();
    const x = schedTtl(shared.sendAt, at);
    const kind = schedKindOf({ unless: shared.unlessAfter ?? undefined });
    // plan 435: where another device looks for the reply, whatever the outgoing threading says
    const unlessRef = shared.unlessAfter !== null && params.inReplyToMessageId !== undefined ? await store.drafts.messageRef(params.inReplyToMessageId) : null;
    const before = await engine.current(kind, syncId);
    const prev = before && !before.deleted ? readSched(before.value) : null;
    // parts first (a new time sends none again, unless the server would drop them before it: Astra's review 13), then
    // the record naming them
    let kept = prev?.kept ?? 0;
    if (prev?.body !== encoded.body || kept < shared.sendAt + PARTS_MARGIN_MS) {
      for (let i = 0; i < encoded.parts.length; i++) await engine.writeLocal(SCHED_PART_KIND, partKey(syncId, encoded.body, i), { value: { d: encoded.parts[i], x } }, { holds });
      if (prev && prev.body !== encoded.body) for (let i = 0; i < prev.parts.length; i++) await engine.writeLocal(SCHED_PART_KIND, partKey(syncId, prev.body, i), { deleted: true });
      kept = at + x;
    }
    const value: SchedValue = { revision, sendAt: shared.sendAt, at, from: engine.installId, messageId: shared.messageId!, threading, to: message!.to, subject: message!.subject, mode: (await this.modeOf(params)) ?? "new", body: encoded.body, parts: encoded.hashes, size: encoded.size, kept, ...(shared.unlessAfter !== null && { unless: shared.unlessAfter }), ...(unlessRef && { unlessRef }) };
    await engine.writeLocal(kind, syncId, { value }, { holds });
    const put = await this.put(engine, shared);
    // plan 575: refused as it is, it would be at every look: it sends from here alone, as one too large does
    if (put === "refused") {
      await this.takeBack(shared, engine);
      this.host.changed();
    } else if (put === "taken") {
      await store.scheduled.published(draftId, syncId, revision);
      // plan 449 (Codex 12): a change that lagged is out now: what's shown of it says so without waiting for another
      if (shared.pubRev !== null && shared.pubRev !== revision) this.host.changed();
    }
  }

  /** made this Mac's alone outside its own turn: what it waited on the object for is over, so it's looked at by its time */
  private async takeBack(row: ScheduledRow, engine: RecordsEngine): Promise<void> {
    if ("local" in (await this.toLocal(row, engine))) this.host.waitsChanged();
  }

  /**
   * The object's row for it: its revision and time. "not": it couldn't be reached, or the send is past changing there
   * (claimed, cancelled, past its history: what it is decides); "refused": the server won't take the request as it is,
   * now or later (plan 575), so whoever asked takes the send back rather than ask again
   */
  private async put(engine: RecordsEngine, row: ScheduledRow): Promise<"taken" | "not" | "refused"> {
    const sendId = row.syncId!;
    const res = await engine.sends("sends/set", { op: "put", sendId, revision: row.syncRev ?? 1, sendAt: row.sendAt, mintedAt: mintedOf(row) }, sendsSetResponse);
    if (!res?.ok) {
      if (res?.failure.kind !== "refused") return "not";
      this.warn("a scheduled send couldn't be shared", new Error(`sends/set refused: ${res.failure.code}`));
      return "refused";
    }
    this.views.set(sendId, res.value.send);
    if (!res.value.applied) await this.apply(row, res.value.send);
    return res.value.applied ? "taken" : "not";
  }

  private async message(params: ComposeSendParams): Promise<SharedMessage | null> {
    const attachments: SharedMessage["attachments"] = [];
    let total = 0;
    for (const ref of params.attachments ?? []) {
      total += ref.size;
      // over the cap whatever its encoding: never read
      if (total > (3 * 4 * 1024 * 1024) / 4) return null;
      const chunks: string[] = [];
      for (let index = 0; ; index++) {
        const chunk = await this.host.store.attachments.read(params.accountId, ref.assetId, index);
        if (chunk === null) break;
        chunks.push(chunk);
        if (chunk.length < CHUNK_CHARS) break;
      }
      if (!chunks.length && ref.size) return null;
      attachments.push({ filename: ref.filename, mime: ref.mime, ...(ref.contentId != null && { contentId: ref.contentId }), data: chunks.join("") });
    }
    return { to: params.to, cc: params.cc, bcc: params.bcc, subject: params.subject, bodyText: params.bodyText, ...(params.bodyHtml !== undefined && { bodyHtml: params.bodyHtml }), attachments };
  }

  private async modeOf(params: ComposeSendParams): Promise<SchedValue["mode"] | null> {
    const s = params.draftId === undefined ? null : (await this.host.store.scheduled.list()).find((x) => x.draftId === params.draftId);
    return s?.mode ?? null;
  }

  // ───────────────────────────── outcomes ─────────────────────────────

  /** what the object says of this Mac's shared sends (only those not settled), and what each means here */
  private async readOwn(): Promise<void> {
    const link = await this.host.link();
    if (!link) return;
    // the person's cancels kept while Terno couldn't be reached (Astra's review 3): each a draft again once it's done
    for (const s of await this.host.store.scheduled.list()) {
      if (!s.syncId || s.cancelAt === null) continue;
      const row = await this.host.store.scheduled.get(s.draftId);
      if (!row?.syncId || row.cancelAt === null) continue;
      const view = await this.cancelOn(row.syncId, row.syncAcct);
      if (view === undefined) return;
      // refused as it is (plan 575): this one alone is given back; the others' are still asked
      if (view === "refused") await this.owed(row);
      else await this.cancelled(row, view).catch(() => {});
    }
    const rows = (await this.host.store.scheduled.list()).filter((s) => s.syncId && !isFinal(this.views.get(s.syncId)?.state ?? "scheduled"));
    for (let i = 0; i < rows.length; i += SENDS_STATUS_MAX) {
      const page = rows.slice(i, i + SENDS_STATUS_MAX);
      const res = await link.sends("sends/status", { sendIds: page.map((s) => s.syncId!) }, sendsStatusResponse);
      if (!res?.ok) return;
      const byId = new Map(res.value.sends.map((v) => [v.sendId, v]));
      for (const s of page) {
        const row = await this.host.store.scheduled.get(s.draftId);
        if (!row?.syncId || (row.syncAcct && row.syncAcct !== link.acct)) continue;
        const view = byId.get(row.syncId);
        if (view) {
          await this.apply(row, view, link);
          // a new time the object hasn't taken yet: up again
          if (view.state === "scheduled" && row.cancelAt === null && (view.revision !== row.syncRev || row.pubRev !== row.syncRev)) await this.publish(row.draftId);
        }
        // never put (a quit, no network), or past the object's history (expired: unsure, never sent again)
        else if (row.cancelAt === null) {
          const engine = this.host.engine();
          if (engine && row.pubRev !== row.syncRev) await this.publish(row.draftId);
          else if (engine && (await this.put(engine, row)) === "refused") await this.takeBack(row, engine);
        }
      }
    }
  }

  /** what the object says of one of this Mac's shared sends, applied here */
  private async apply(row: ScheduledRow, view: SendView, link?: SendsLink): Promise<void> {
    const sendId = row.syncId!;
    this.views.set(sendId, view);
    const cancelling = row.cancelAt !== null;
    if (isUnsure(view.state) && row.messageId) {
      // it turned up in Sent (a sync's copy): it was sent after all; not finding it never proves it wasn't
      const params = contract["compose.send"].params.safeParse(JSON.parse(row.paramsJson));
      if (params.success && (await this.host.store.drafts.findMessage(params.data.accountId, row.messageId))) return this.settle(row, { kind: "sent" });
    }
    if (isUnsure(view.state) || view.state === "claimed") this.host.changed();
    if (view.state === "sent") return this.settle(row, { kind: "sent" });
    if (view.state === "cancelled") return this.settle(row, { kind: "cancelled" });
    if (view.state === "givenBack") {
      // the person cancelled it meanwhile: a draft again, quietly
      if (cancelling) return this.settle(row, { kind: "cancelled" });
      const plain = view.sealed && link ? await link.openOutcome(sendId, view.revision, view.sealed) : null;
      const why = readOutcome(plain)?.r;
      return this.settle(row, { kind: "givenBack", message: why || L("errors.scheduledElsewhereFailed").message });
    }
    if (view.state === "local" && view.holder === (link?.installId ?? this.installId())) {
      // made this Mac's alone, and its row didn't hear it (a quit): its own now, unless it was cancelled meanwhile
      await this.retire(sendId);
      if (cancelling) return this.settle(row, { kind: "cancelled" });
      await this.host.store.scheduled.share(row.draftId, null);
      this.host.waitsChanged();
    }
  }

  private async settle(row: ScheduledRow, outcome: SettledElsewhere): Promise<void> {
    await this.retire(row.syncId!);
    await this.host.settled(row.draftId, row.syncId!, outcome);
  }

  /** the object's answer to this Mac's cancel: a draft again, or an error saying what became of it */
  private async cancelled(row: ScheduledRow, view: SendView | null): Promise<void> {
    const sendId = row.syncId!;
    const mine = this.host.engine()?.installId ?? (await this.host.link())?.installId ?? null;
    if (view) this.views.set(sendId, view);
    if (!view || view.state === "cancelled" || view.state === "givenBack" || (view.state === "local" && view.holder === mine)) return this.settle(row, { kind: "cancelled" });
    if (view.state === "sent") {
      await this.settle(row, { kind: "sent" });
      throw elsewhereError("errors.scheduledSentElsewhere");
    }
    if (view.state === "claimed") {
      this.host.changed();
      throw elsewhereError("errors.scheduledSending");
    }
    this.host.changed();
    throw elsewhereError("errors.scheduledMaybeSent");
  }

  /** reports kept until the object took them; then the send's records go */
  private async flushReports(): Promise<void> {
    const store = this.host.store.sharedSends;
    const all = await store.reports.list();
    const pending = all.filter((r) => r.outcome === "sent" || r.outcome === "givenBack");
    if (!pending.length) return;
    const link = await this.host.link();
    if (!link) return;
    for (const r of pending) {
      // another Terno account's: it goes when that one is signed in again (or the object forgot it)
      if (r.acct && r.acct !== link.acct) {
        if (r.at + SENDS_KEEP_MS <= this.host.now()) await store.reports.delete(r.sendId);
        continue;
      }
      const plain: Outcome = r.outcome === "sent" ? { m: await this.messageIdOf(r.opId) } : { r: (r.detail ?? "").slice(0, REASON_CHARS) };
      const sealed = await link.sealOutcome(r.sendId, r.revision, JSON.stringify(plain));
      const res = await link.sends("sends/report", { sendId: r.sendId, attempt: r.attempt, outcome: r.outcome, sealed }, sendsReportResponse);
      if (!res) return;
      // taken, or never to be (another holder or outcome, or no such send): either way it's done
      if (res.ok || res.failure.kind === "stale" || (res.failure.kind === "refused" && res.failure.code === "not_found")) {
        if (res.ok) this.views.set(r.sendId, res.value.send);
        await store.reports.delete(r.sendId);
        await this.retire(r.sendId);
      } else if (res.failure.kind === "refused") {
        // plan 575: this one alone is refused: the reports behind it still go, and it's let go once the object forgot its send
        this.warn("a shared send's report was refused", new Error(`sends/report refused: ${res.failure.code}`));
        if (r.at + SENDS_KEEP_MS <= this.host.now()) await store.reports.delete(r.sendId);
      } else return;
    }
  }

  /** cancels a draft's edit or deletion left (Astra's review 6): each goes to its object, and its records with it */
  private async flushCancels(): Promise<void> {
    const store = this.host.store.sharedSends;
    const pending = await store.cancels.list();
    if (!pending.length) return;
    const link = await this.host.link();
    if (!link) return;
    for (const c of pending) {
      if (c.acct && c.acct !== link.acct) continue;
      const view = await this.cancelOn(c.sendId, c.acct);
      if (view === undefined) return;
      // refused as it is (plan 575): kept, and asked again on a wake; the ones behind it still go
      if (view === "refused") continue;
      // claimed or sent elsewhere before the edit reached it: what it was is what went
      if (view && view.state !== "cancelled") this.host.log("warn", "an edited scheduled send had already been claimed by another device", view.state);
      await store.cancels.delete(c.sendId);
      if (!view || view.state !== "claimed") await this.retire(c.sendId);
    }
  }

  private async messageIdOf(opId: string | null): Promise<string | undefined> {
    const op = opId ? await this.host.store.ops.get(opId) : null;
    try {
      const id = op ? (JSON.parse(op.payload_json) as { messageId?: unknown }).messageId : undefined;
      return typeof id === "string" ? id : undefined;
    } catch {
      return undefined;
    }
  }

  /** this Mac's own records whose send it no longer schedules (a draft deleted, a cancel not reached): cancelled there */
  private async reconcile(): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    const store = this.host.store;
    const own = new Set((await store.scheduled.list()).flatMap((s) => (s.syncId ? [s.syncId] : [])));
    for (const kind of [SCHED_KIND, SCHED_IF_KIND]) for (let after: string | null = null; ; ) {
      const page = await store.syncRecords.listByKind(engine.acct, kind, after, 100);
      for (const rec of page) {
        if (rec.deleted || own.has(rec.key) || readSched(rec.value)?.from !== engine.installId) continue;
        // queued here under its claim: its report retires it
        if (await store.sharedSends.reports.get(rec.key)) continue;
        const view = await this.cancelOn(rec.key, null);
        if (view === null || (view && view !== "refused" && view.state !== "scheduled" && view.state !== "claimed")) await this.retire(rec.key);
      }
      if (page.length < 100) break;
      after = page.at(-1)!.key;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /**
   * Cancelled on the object: the send as it is now (null: it has none); "refused": the server won't take the request as
   * it is, now or later (plan 575); undefined: not reached (or another account's)
   */
  private async cancelOn(sendId: string, acct: string | null): Promise<SendView | null | "refused" | undefined> {
    const link = await this.host.link();
    if (!link || (acct && acct !== link.acct)) return undefined;
    const res = await link.sends("sends/set", { op: "cancel", sendId }, sendsSetResponse);
    if (!res?.ok) {
      if (res?.failure.kind === "gone") return null;
      if (res?.failure.kind !== "refused") return undefined;
      if (!this.refusedCancels.has(sendId)) this.warn("a scheduled send's cancel was refused", new Error(`sends/set cancel refused: ${res.failure.code}`));
      this.refusedCancels.add(sendId);
      return "refused";
    }
    this.views.set(sendId, res.value.send);
    return res.value.send;
  }

  /**
   * Made this Mac's alone on the object (Astra's review 4): the send as it is now; "gone": no object; "refused": the
   * server won't take the request as it is (plan 575); undefined: not reached
   */
  private async localOn(link: SendsLink, row: ScheduledRow): Promise<SendView | "gone" | "refused" | undefined> {
    const sendId = row.syncId!;
    const res = await link.sends("sends/set", { op: "local", sendId, mintedAt: mintedOf(row) }, sendsSetResponse);
    if (!res?.ok) {
      if (res?.failure.kind === "gone") return "gone";
      if (res?.failure.kind !== "refused") return undefined;
      this.warn("a scheduled send couldn't be made this device's alone", new Error(`sends/set local refused: ${res.failure.code}`));
      return "refused";
    }
    this.views.set(sendId, res.value.send);
    return res.value.send;
  }

  /** what the object's answer to `local` makes of this Mac's send: its own now, or what it is elsewhere */
  private async localized(row: ScheduledRow, view: SendView | "gone", link: SendsLink): Promise<SharedTurn> {
    const sendId = row.syncId!;
    // no object any more: nobody can claim it from now, and nobody could have before its time
    const mine = view === "gone" ? row.sendAt > link.serverNow() : view.state === "local" && view.holder === link.installId;
    if (mine) {
      // nobody held a claim on it: an attempt kept from before has nothing to report
      await this.forgetAttempt(sendId);
      await this.retire(sendId);
      await this.host.store.scheduled.share(row.draftId, null);
      return { local: true };
    }
    if (view === "gone") return this.unchecked(row);
    // claimed by this Mac before (its answer lost), and nothing queued under it: given back, never left unsure
    if (await this.gaveUp(row, view, link)) return { done: true };
    await this.apply(row, view, link);
    if (view.state === "claimed") return { wait: untilLapse(view, link) };
    return { done: true };
  }

  /** made local on the object (Pro lapsed, too large, it can't go from any device): it goes from here alone */
  private async toLocal(row: ScheduledRow, link: SendsLink): Promise<SharedTurn> {
    const view = await this.localOn(link, row);
    if (view === undefined) return { wait: RETRY_MS, stuck: true };
    if (view === "refused") return this.refusedThere(row, link);
    return this.localized(row, view, link);
  }

  /**
   * Plan 575: the server refuses to make it this Mac's: cancelled there instead, so no other device sends it, and a draft
   * again saying so, never sent blind and never left waiting.
   */
  private async refusedThere(row: ScheduledRow, link: SendsLink): Promise<SharedTurn> {
    const view = await this.cancelOn(row.syncId!, row.syncAcct);
    if (view === undefined) return { wait: RETRY_MS, stuck: true };
    if (view === "refused") {
      await this.owed(row);
      return { done: true };
    }
    if (view && view.state !== "cancelled") return this.localized(row, view, link);
    await this.forgetAttempt(row.syncId!);
    await this.retire(row.syncId!);
    return this.unchecked(row);
  }

  /**
   * Plan 575: the server won't even cancel it, so another device may still send it: a draft again, warning so. Its cancel
   * is kept (asked again on each wake), its records are tombstoned (a device that hears of it drops its copy), and a claim
   * this Mac may hold of it is reported given back. False: the row had gone (queued meanwhile under this Mac's claim), and
   * nothing is done.
   */
  private async owed(row: ScheduledRow): Promise<boolean> {
    const sendId = row.syncId!;
    if (!(await this.host.settled(row.draftId, sendId, { kind: "givenBack", message: L("errors.scheduledMaybeSent").message, owed: true }))) return false;
    await this.retire(sendId);
    if (await this.host.store.sharedSends.reports.settle(sendId, "givenBack", L("errors.scheduledNotSent").message)) await this.flushReports();
    return true;
  }

  /** a claim of it was given back and its report still waits (it's tried now): it's never claimed again meanwhile */
  private async owesReport(sendId: string): Promise<boolean> {
    const reports = this.host.store.sharedSends.reports;
    const outcome = async () => (await reports.get(sendId))?.outcome ?? null;
    if ((await outcome()) === null) return false;
    await this.flushReports();
    return (await outcome()) !== null;
  }

  /** a claim's attempt nothing was queued under, and nothing will be */
  private async forgetAttempt(sendId: string): Promise<void> {
    const report = await this.host.store.sharedSends.reports.get(sendId);
    if (report && !report.opId) await this.host.store.sharedSends.reports.delete(sendId);
  }

  /** one send's view on the object; null: it has none; undefined: not reached */
  private async status(link: SendsLink, sendId: string): Promise<SendView | null | undefined> {
    const res = await link.sends("sends/status", { sendIds: [sendId] }, sendsStatusResponse);
    if (!res?.ok) return undefined;
    const view = res.value.sends.find((v) => v.sendId === sendId) ?? null;
    if (view) this.views.set(sendId, view);
    return view;
  }

  /** a send's records tombstoned (the engine's, while this Mac syncs) */
  private async retire(sendId: string): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    // plan 435: under whichever kind it was written
    for (const kind of [SCHED_KIND, SCHED_IF_KIND]) {
      const cur = await engine.current(kind, sendId);
      if (!cur || cur.deleted) continue;
      const v = readSched(cur.value);
      if (v) for (let i = 0; i < v.parts.length; i++) {
        const part = await engine.current(SCHED_PART_KIND, partKey(sendId, v.body, i));
        if (part && !part.deleted) await engine.writeLocal(SCHED_PART_KIND, partKey(sendId, v.body, i), { deleted: true });
      }
      await engine.writeLocal(kind, sendId, { deleted: true });
    }
  }

  /**
   * Refused, though this Mac holds the claim (granted before a quit or a store hiccup, and lapsed since): nothing was
   * queued under it (a queued one names its op), so it reports it given back, and the others know (revision 4).
   */
  private async abandoned(sendId: string, view: SendView, installId = this.installId()): Promise<boolean> {
    this.views.set(sendId, view);
    if (view.holder !== installId || (view.state !== "claimed" && view.state !== "unknown")) return false;
    // (only while nothing is queued under it: the store checks both at once)
    if (!(await this.host.store.sharedSends.reports.settle(sendId, "givenBack", L("errors.scheduledNotSent").message))) return false;
    await this.flushReports();
    return true;
  }

  /**
   * …and for a send scheduled here, its draft is back at once: this Mac holds its claim, so no other device can send it,
   * and nothing goes from here under a claim given back. The report goes by itself until the object took it.
   */
  private async gaveUp(row: ScheduledRow, view: SendView, link: SendsLink): Promise<boolean> {
    const sendId = row.syncId!;
    if (!(await this.abandoned(sendId, view, link.installId))) return false;
    await this.settle(row, row.cancelAt !== null ? { kind: "cancelled" } : { kind: "givenBack", message: L("errors.scheduledNotSent").message });
    return true;
  }

  /**
   * The claim's attempt: the one kept while it wasn't queued yet, whatever happened since (a lost answer, a restart, a
   * lapse, a new revision: the object grants its holder's attempt again, Astra's review 8), or a new one.
   */
  private async attempt(sendId: string, accountId: number, revision: number, acct: string): Promise<string> {
    const store = this.host.store.sharedSends;
    const had = await store.reports.get(sendId);
    if (had && had.opId === null && had.outcome === null) return had.attempt;
    return (await store.reports.begin({ sendId, acct, accountId, revision, attempt: globalThis.crypto.randomUUID(), at: this.host.now() })).attempt;
  }

  /** its object can't be asked (signed out, removed, another Terno account): it's given back, never sent unchecked */
  private async unchecked(row: ScheduledRow): Promise<SharedTurn> {
    await this.host.settled(row.draftId, row.syncId!, { kind: "givenBack", message: L("errors.scheduledUnchecked").message });
    return { done: true };
  }

  private installId(): string | null {
    return this.host.engine()?.installId ?? null;
  }

  private arm(ms: number | null): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (ms === null || this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.poke();
    }, Math.min(MAX_DELAY, Math.max(0, ms)));
    (this.timer as { unref?: () => void }).unref?.();
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private warn(what: string, error: unknown): void {
    captureError(error, { code: "scheduled.failed" });
    this.host.log("warn", what, error instanceof Error ? error.message : error);
  }
}

/**
 * when its id was minted, on the server's clock, as the protocol takes it (whole milliseconds): rows minted before the
 * offset was whole may hold a fraction, which `sends/set` refuses, so they were never published nor sent
 */
const mintedOf = (row: ScheduledRow): number => Math.floor(row.mintedAt ?? row.setAt);

/** when a claim reads as unknown on the object's clock (a moment after, so a look then finds it so) */
function lapseOf(view: SendView): number {
  return (view.claimedAt ?? 0) + SEND_CLAIM_LAPSE_MS + 1_000;
}

/** how long until a claim another device holds can be read as lapsed */
const untilLapse = (view: SendView, link: Pick<SendsLink, "serverNow">): number => Math.max(1_000, lapseOf(view) - link.serverNow() + 1_000);

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, REASON_CHARS);
}

function readOutcome(plain: string | null): Outcome | null {
  if (!plain) return null;
  try {
    const v = JSON.parse(plain) as Outcome;
    return v && typeof v === "object" ? { ...(typeof v.m === "string" && { m: v.m }), ...(typeof v.r === "string" && { r: v.r }) } : null;
  } catch {
    return null;
  }
}
