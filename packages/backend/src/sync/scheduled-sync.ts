import { SENDS_STATUS_MAX, sendsClaimResponse, sendsReportResponse, sendsSetResponse, sendsStatusResponse, type SendView } from "@terno/cloud-protocol";
import { ATTACHMENT_CHUNK, type AttachmentRef, type DevicesStatus } from "@terno/core";
import { captureError } from "@terno/core/diag";
import { contract, RpcError, type ScheduledSnapshot } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { MailStore, ScheduledRow, ScheduledSend, SendThreading, SharedSendRow } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import { retryDelay, type ComposeSendParams, type ScheduledShare, type SettledElsewhere, type SharedTurn } from "../scheduled";
import type { RecordsEngine } from "./engine";
import { accountOfKey, type KindAdapter } from "./kinds";
import { decodeMessage, encodeMessage, newSendId, partKey, readPart, readSched, SCHED_KIND, SCHED_PART_KIND, schedTtl, scheduledKinds, type SchedValue, type SharedMessage } from "./kinds/scheduled";
import type { SendsLink } from "./sends-link";

/**
 * Plan 371: Send later kept by every device that holds the mail account, at most once.
 *
 * - **Publishing.** A send scheduled here while this Mac syncs (paired, Pro, "Sync settings" on) and whose message fits
 *   is shared: its id, revision and Message-ID are kept on its row first, then its parts and its `sched` record go up,
 *   then its revision and time to the account's object (`sends/set`). Otherwise it stays this Mac's, and the list says
 *   "Sends from this Mac" (revision 9).
 * - **Claiming.** At its time (on the server's clock, revision 3), the first device awake claims it (`sends/claim`). A
 *   device claims only when it could send at once: the account can send, every part is here and matches, its files are
 *   made, and Gmail's rules pass (revision 4). The claim's attempt is kept first, so a lost answer or a restart asks with
 *   the same one and is granted again (revision 1). Granted, the send is queued in its own fence (`queueSend` with the
 *   send's id); refused, the send as the object keeps it says what became of it.
 * - **Reporting.** The queued send's op names its claim (`send_reports`); when the op settles, the claim reports `sent`
 *   or `givenBack` (sealed: the Message-ID or why) until the object took it, then the send's records are tombstoned. An
 *   op whose outcome is unknown reports nothing: its claim lapses to `unknown`, never granted again.
 * - **The scheduling device** learns what became of its send from `sends/status` on a wake, after a pull, and when its
 *   own claim is refused: sent (the draft goes), given back (a draft again, saying why), cancelled elsewhere (a draft
 *   again, quietly), unknown ("This message may not have been sent", until its Message-ID turns up in Sent).
 * - **Leaving.** Pro lapsed: a due send is cancelled on the object first (no Pro needed) and goes from here alone.
 *   Syncing off, unpairing: this Mac's shared sends are cancelled there and go local; the others' copies are dropped.
 * - **Idle is idle:** one timer for the soonest of other devices' sends, none without any; status reads only while one of
 *   this Mac's is shared and unsettled.
 */

/** how long a failed request waits at least before it's tried again */
const RETRY_MS = 60_000;
/** another device's send is dropped here this long past its time (its records have expired by then) */
const KEEP_PAST_MS = 2 * 86_400_000;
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
  /** the account can send now (connected, no sign-in asked for) */
  canSend(accountId: number): Promise<boolean>;
  /** Gmail's own rules for what it sends (plan 293): throws as a send would */
  sendable(accountId: number, refs: readonly AttachmentRef[]): Promise<void>;
  /** another device's send queued here under this Mac's claim, with its effects (the Sent copy shown, the worker woken) */
  queue(params: ComposeSendParams, o: { shared: { sendId: string; revision: number }; messageId: string; threading: SendThreading }): Promise<void>;
  /** this Mac's shared send was settled elsewhere */
  settled(draftId: number, outcome: SettledElsewhere): Promise<void>;
  /** what a shared send waits on may have changed (ScheduledSends asks again) */
  waitsChanged(): void;
  /** the Scheduled list may read differently */
  changed(): void;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

type Outcome = { m?: string; r?: string };

const isFinal = (state: SendView["state"]) => state === "sent" || state === "givenBack" || state === "cancelled";

export class ScheduledSync implements ScheduledShare {
  /** what the object last said of each send (in memory: a restart asks again) */
  private readonly views = new Map<string, SendView>();
  /** other devices' sends not to be tried before then */
  private readonly notBefore = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again: Promise<void> | null = null;
  private ready = false;
  private stopped = false;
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

  /** A wake, a pull, the network back: reports kept go, this Mac's shared sends' outcomes are read, the others' looked at. */
  wake(): Promise<void> {
    if (!this.ready || this.stopped) return Promise.resolve();
    const read = this.serial(async () => {
      await this.flushReports();
      await this.readOwn();
      await this.reconcile();
    }).catch((error: unknown) => this.warn("scheduled sends couldn't be read", error));
    this.host.waitsChanged();
    return Promise.all([read, this.poke()]).then(() => {});
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ───────────────────────────── this Mac's sends (the hook) ─────────────────────────────

  async scheduled(draftId: number): Promise<void> {
    await this.serial(() => this.publish(draftId));
  }

  async unscheduled(row: ScheduledRow): Promise<void> {
    if (!row.syncId) return;
    const syncId = row.syncId;
    await this.serial(async () => {
      const view = await this.cancel(syncId);
      // cancelled there (or never put): its records go; not reached: the next look cancels it (its record still lives)
      if (view === null || view?.state === "cancelled") await this.retire(syncId);
    });
  }

  async due(row: ScheduledRow): Promise<SharedTurn> {
    if (!row.syncId || !row.messageId) return { local: true };
    const sendId = row.syncId;
    const messageId = row.messageId;
    const known = this.views.get(sendId);
    if (known && known.state !== "scheduled" && !(known.state === "claimed" && known.holder === this.installId())) return { done: true };
    if (!this.ready) return { wait: RETRY_MS };
    return this.serial(async (): Promise<SharedTurn> => {
      const link = await this.host.link();
      if (!link) return this.unlinked(row);
      const engine = this.host.engine();
      // Pro lapsed: nobody can claim it; cancelled there first (no Pro needed), it goes from here alone
      if (!engine) return this.goLocal(row);
      const revision = row.syncRev ?? 1;
      const attempt = await this.attempt(sendId, row, revision);
      let res = await engine.sends("sends/claim", { sendId, revision, attempt }, sendsClaimResponse);
      // its put never arrived: put now, and claim again
      if (res?.ok && res.value.result === "gone" && (await this.put(engine, sendId, revision, row.sendAt))) res = await engine.sends("sends/claim", { sendId, revision, attempt }, sendsClaimResponse);
      if (!res) return { wait: RETRY_MS };
      if (!res.ok) {
        await this.host.store.sharedSends.reports.delete(sendId);
        if (res.failure.kind === "notPro" || res.failure.kind === "gone") return this.goLocal(row);
        if (res.failure.kind === "notMember" || res.failure.kind === "signedOut") return this.unlinked(row);
        return { wait: retryDelay(link.serverNow() - row.sendAt) };
      }
      const r = res.value;
      if (r.result === "granted") return { go: { sendId, messageId } };
      if (r.result === "refused" && (await this.abandoned(sendId, r.send))) return { done: true };
      await this.host.store.sharedSends.reports.delete(sendId);
      if (r.result === "early") return { wait: Math.max(1_000, r.sendAt - link.serverNow()) };
      if (r.result === "gone") return { wait: retryDelay(link.serverNow() - row.sendAt) };
      await this.apply(row, r.send);
      return { done: true };
    });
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
      return { ...item, ...(devices && !s?.syncId && { here: true as const }), ...(view?.state === "unknown" && { unsure: true as const }) };
    });
    const elsewhere = (await this.host.store.sharedSends.list()).flatMap((row) => {
      const v = readSched(row.recordJson);
      return v ? [{ sendId: row.sendId, sendAt: row.sendAt, accountId: row.accountId, to: v.to, subject: v.subject, ...(this.views.get(row.sendId)?.state === "unknown" && { unsure: true as const }) }] : [];
    });
    return { ...snapshot, items, ...(elsewhere.length && { elsewhere }) };
  }

  // ───────────────────────────── a send queued under a claim ─────────────────────────────

  /** an op settled: a send queued under this Mac's claim reports what became of it (an unknown outcome reports nothing) */
  opSettled(op: { id: string; kind: string; state: string; last_error: string | null; payload_json: string }): void {
    if (op.kind !== "send" || (op.state !== "succeeded" && op.state !== "failed")) return;
    void this.serial(async () => {
      const report = await this.host.store.sharedSends.reports.byOp(op.id);
      if (!report || report.outcome !== null) return;
      const sent = op.state === "succeeded";
      await this.host.store.sharedSends.reports.settle(report.sendId, sent ? "sent" : "givenBack", sent ? null : (op.last_error ?? "").slice(0, REASON_CHARS));
      await this.flushReports();
    }).catch((error: unknown) => this.warn("a shared send's report couldn't be kept", error));
  }

  // ───────────────────────────── another device's send ─────────────────────────────

  /** cancelled from here (another device's: it may be cancelled, never edited); false: it had gone, or was being sent */
  async cancelElsewhere(sendId: string): Promise<boolean> {
    const view = await this.serial(() => this.cancel(sendId));
    if (view === undefined) throw new RpcError("UNAVAILABLE", L("errors.scheduledUnreachable"));
    if (view && view.state !== "cancelled") return false;
    await this.serial(async () => {
      await this.host.store.sharedSends.delete(sendId);
      // the device that scheduled it hears at once (its tombstone), and reads the object's word for it
      await this.retire(sendId);
    });
    this.host.changed();
    return true;
  }

  /** this Mac leaves sync (the switch off, unpairing, signing out): its shared sends go local, cancelled there first */
  async leaveSync(): Promise<void> {
    await this.serial(async () => {
      for (const s of await this.host.store.scheduled.list()) {
        if (!s.syncId) continue;
        const view = await this.cancel(s.syncId);
        if (view === null || view?.state === "cancelled") {
          await this.retire(s.syncId);
          await this.host.store.scheduled.share(s.draftId, null);
        }
        else if (view) await this.apply((await this.host.store.scheduled.get(s.draftId))!, view);
      }
      for (const row of await this.host.store.sharedSends.list()) await this.host.store.sharedSends.delete(row.sendId);
    });
    this.host.changed();
  }

  private async held(sendId: string, holds: string, value: SchedValue, raw: string): Promise<void> {
    const ref = accountOfKey(holds);
    if (!ref) return;
    const account = (await this.host.store.accounts.list()).find((a) => a.kind === ref.kind && normalizeAddress(a.email) === ref.email);
    if (!account) return;
    if (await this.host.store.sharedSends.put({ sendId, accountId: account.id, revision: value.revision, sendAt: value.sendAt, recordJson: raw }, this.host.now())) {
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
    const rows = await this.host.store.sharedSends.list();
    if (!rows.length) return this.arm(null);
    const now = engine?.serverNow() ?? this.host.now();
    for (const row of rows) {
      if (row.sendAt + KEEP_PAST_MS < now) {
        await this.host.store.sharedSends.delete(row.sendId);
        continue;
      }
      if (!engine || row.sendAt > now || (this.notBefore.get(row.sendId) ?? 0) > now) continue;
      const view = this.views.get(row.sendId);
      if (view && view.state !== "scheduled") continue;
      await this.claimElsewhere(engine, row);
    }
    let next: number | null = null;
    for (const row of await this.host.store.sharedSends.list()) {
      const view = this.views.get(row.sendId);
      if (!engine || (view && view.state !== "scheduled")) continue;
      const at = Math.max(row.sendAt, this.notBefore.get(row.sendId) ?? 0);
      if (next === null || at < next) next = at;
    }
    this.arm(next === null ? null : next - now);
  }

  /** another device's send, due: claimed only when this Mac could send it at once, and queued under the claim */
  private async claimElsewhere(engine: RecordsEngine, row: SharedSendRow): Promise<void> {
    const store = this.host.store;
    const v = readSched(row.recordJson);
    if (!v) return void (await store.sharedSends.delete(row.sendId));
    const wait = (ms: number) => void this.notBefore.set(row.sendId, engine.serverNow() + ms);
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
    const attempt = await this.attempt(row.sendId, null, v.revision, row.accountId);
    const res = await engine.sends("sends/claim", { sendId: row.sendId, revision: v.revision, attempt }, sendsClaimResponse);
    if (!res?.ok || res.value.result !== "granted") {
      await this.discard(row.accountId, refs);
      if (res?.ok && res.value.result === "refused" && (await this.abandoned(row.sendId, res.value.send))) return wait(Infinity);
      await store.sharedSends.reports.delete(row.sendId);
      if (!res) return wait(RETRY_MS);
      if (!res.ok) return wait(retryDelay(engine.serverNow() - row.sendAt));
      const r = res.value;
      if (r.result === "early") return wait(Math.max(1_000, r.sendAt - engine.serverNow()));
      if (r.result !== "refused") return wait(retryDelay(engine.serverNow() - row.sendAt));
      this.views.set(row.sendId, r.send);
      if (isFinal(r.send.state)) await store.sharedSends.delete(row.sendId);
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
      if (!(error instanceof RpcError)) return wait(RETRY_MS);
      await store.sharedSends.reports.settle(row.sendId, "givenBack", reasonOf(error));
      await store.sharedSends.delete(row.sendId);
      await this.flushReports();
    }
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

  // ───────────────────────────── publishing ─────────────────────────────

  private async publish(draftId: number): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    const store = this.host.store;
    const row = await store.scheduled.get(draftId);
    if (!row) return;
    const params = contract["compose.send"].params.parse(JSON.parse(row.paramsJson)) as ComposeSendParams;
    const account = await store.accounts.get(params.accountId);
    if (!account) return;
    const message = await this.message(params);
    const encoded = message && (await encodeMessage(message));
    if (!encoded) {
      // too large (or a file is missing): it sends from here alone, and a shared one before goes from the other devices
      if (row.syncId) {
        const view = await this.cancel(row.syncId);
        if (view === null || view?.state === "cancelled") {
          await this.retire(row.syncId);
          await store.scheduled.share(draftId, null);
        }
      }
      return;
    }
    let threading: SendThreading;
    try {
      threading = await store.compose.threading({ accountId: params.accountId, subject: params.subject, inReplyToMessageId: params.inReplyToMessageId, draftId: params.draftId, draftRevision: params.draftRevision });
    } catch {
      // what it answers is gone: it's given back at its time, here
      return;
    }
    let { syncId, syncRev, messageId } = row;
    if (!syncId || !messageId) {
      syncId = newSendId();
      syncRev = 1;
      messageId = `${globalThis.crypto.randomUUID()}@${account.email.split("@")[1] || "terno.local"}`;
      // kept on the row before anything goes up: a quit after this asks the object, never sends it twice
      if (!(await store.scheduled.share(draftId, { syncId, syncRev, messageId }))) return;
    }
    const revision = syncRev ?? 1;
    const holds = { kind: account.kind, email: account.email };
    const at = this.host.now();
    const x = schedTtl(row.sendAt, at);
    const before = await engine.current(SCHED_KIND, syncId);
    const prev = before && !before.deleted ? readSched(before.value) : null;
    // parts first (a new time sends none again), then the record naming them
    if (prev?.body !== encoded.body) {
      for (let i = 0; i < encoded.parts.length; i++) await engine.writeLocal(SCHED_PART_KIND, partKey(syncId, encoded.body, i), { value: { d: encoded.parts[i], x } }, { holds });
      if (prev) for (let i = 0; i < prev.parts.length; i++) await engine.writeLocal(SCHED_PART_KIND, partKey(syncId, prev.body, i), { deleted: true });
    }
    const value: SchedValue = { revision, sendAt: row.sendAt, at, from: engine.installId, messageId, threading, to: message!.to, subject: message!.subject, mode: (await this.modeOf(params)) ?? "new", body: encoded.body, parts: encoded.hashes, size: encoded.size };
    await engine.writeLocal(SCHED_KIND, syncId, { value }, { holds });
    await this.put(engine, syncId, revision, row.sendAt);
  }

  /** the object's row for it: its revision and time; refused (claimed, cancelled), what it is decides */
  private async put(engine: RecordsEngine, sendId: string, revision: number, sendAt: number): Promise<boolean> {
    const res = await engine.sends("sends/set", { op: "put", sendId, revision, sendAt }, sendsSetResponse);
    if (!res?.ok) return false;
    this.views.set(sendId, res.value.send);
    if (!res.value.applied) {
      const s = (await this.host.store.scheduled.list()).find((x) => x.syncId === sendId);
      const row = s && (await this.host.store.scheduled.get(s.draftId));
      if (row) await this.apply(row, res.value.send);
    }
    return res.value.applied;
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
    const rows = (await this.host.store.scheduled.list()).filter((s) => s.syncId && !isFinal(this.views.get(s.syncId)?.state ?? "scheduled"));
    for (let i = 0; i < rows.length; i += SENDS_STATUS_MAX) {
      const page = rows.slice(i, i + SENDS_STATUS_MAX);
      const res = await link.sends("sends/status", { sendIds: page.map((s) => s.syncId!) }, sendsStatusResponse);
      if (!res?.ok) return;
      const byId = new Map(res.value.sends.map((v) => [v.sendId, v]));
      for (const s of page) {
        const row = await this.host.store.scheduled.get(s.draftId);
        if (!row?.syncId) continue;
        const view = byId.get(row.syncId);
        if (view) await this.apply(row, view, link);
        // never put (a quit, no network): put now
        else {
          const engine = this.host.engine();
          if (engine) await this.put(engine, row.syncId, row.syncRev ?? 1, row.sendAt);
        }
      }
    }
  }

  /** what the object says of one of this Mac's shared sends, applied here */
  private async apply(row: ScheduledRow, view: SendView, link?: SendsLink): Promise<void> {
    const sendId = row.syncId!;
    this.views.set(sendId, view);
    if (view.state === "unknown" && row.messageId) {
      // it turned up in Sent (a sync's copy): it was sent after all; not finding it never proves it wasn't
      const params = contract["compose.send"].params.safeParse(JSON.parse(row.paramsJson));
      if (params.success && (await this.host.store.drafts.findMessage(params.data.accountId, row.messageId))) return this.settle(row, { kind: "sent" });
    }
    if (view.state === "unknown") this.host.changed();
    if (view.state === "sent") return this.settle(row, { kind: "sent" });
    if (view.state === "cancelled") return this.settle(row, { kind: "cancelled" });
    if (view.state === "givenBack") {
      const plain = view.sealed && link ? await link.openOutcome(sendId, view.revision, view.sealed) : null;
      const why = readOutcome(plain)?.r;
      return this.settle(row, { kind: "givenBack", message: why || L("errors.scheduledElsewhereFailed").message });
    }
  }

  private async settle(row: ScheduledRow, outcome: SettledElsewhere): Promise<void> {
    await this.retire(row.syncId!);
    await this.host.settled(row.draftId, outcome);
  }

  /** reports kept until the object took them; then the send's records go */
  private async flushReports(): Promise<void> {
    const store = this.host.store.sharedSends;
    const pending = (await store.reports.list()).filter((r) => r.outcome === "sent" || r.outcome === "givenBack");
    if (!pending.length) return;
    const link = await this.host.link();
    if (!link) return;
    for (const r of pending) {
      const plain: Outcome = r.outcome === "sent" ? { m: await this.messageIdOf(r.opId) } : { r: (r.detail ?? "").slice(0, REASON_CHARS) };
      const sealed = await link.sealOutcome(r.sendId, r.revision, JSON.stringify(plain));
      const res = await link.sends("sends/report", { sendId: r.sendId, attempt: r.attempt, outcome: r.outcome, sealed }, sendsReportResponse);
      if (!res) return;
      // taken, or never to be (another holder or outcome, or no such send): either way it's done
      if (res.ok || res.failure.kind === "stale" || (res.failure.kind === "refused" && res.failure.code === "not_found")) {
        if (res.ok) this.views.set(r.sendId, res.value.send);
        await store.reports.delete(r.sendId);
        await this.retire(r.sendId);
      } else return;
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
    for (let after: string | null = null; ; ) {
      const page = await store.syncRecords.listByKind(engine.acct, SCHED_KIND, after, 100);
      for (const rec of page) {
        if (rec.deleted || own.has(rec.key) || readSched(rec.value)?.from !== engine.installId) continue;
        // queued here under its claim: its report retires it
        if (await store.sharedSends.reports.get(rec.key)) continue;
        const view = await this.cancel(rec.key);
        if (view === null || (view && view.state !== "scheduled" && view.state !== "claimed")) await this.retire(rec.key);
      }
      if (page.length < 100) return;
      after = page.at(-1)!.key;
    }
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** cancelled on the object: the send as it is now (null: it has none), undefined: not reached */
  private async cancel(sendId: string): Promise<SendView | null | undefined> {
    const link = await this.host.link();
    if (!link) return undefined;
    const res = await link.sends("sends/set", { op: "cancel", sendId }, sendsSetResponse);
    if (!res?.ok) return res && !res.ok && res.failure.kind === "gone" ? null : undefined;
    this.views.set(sendId, res.value.send);
    return res.value.send;
  }

  /** a send's records tombstoned (the engine's, while this Mac syncs) */
  private async retire(sendId: string): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    const cur = await engine.current(SCHED_KIND, sendId);
    if (!cur || cur.deleted) return;
    const v = readSched(cur.value);
    if (v) for (let i = 0; i < v.parts.length; i++) {
      const part = await engine.current(SCHED_PART_KIND, partKey(sendId, v.body, i));
      if (part && !part.deleted) await engine.writeLocal(SCHED_PART_KIND, partKey(sendId, v.body, i), { deleted: true });
    }
    await engine.writeLocal(SCHED_KIND, sendId, { deleted: true });
  }

  /**
   * Refused, though this Mac holds the claim (granted before a quit or a store hiccup, and lapsed since): nothing was
   * queued under it (a queued one names its op), so it reports it given back, and the others know (revision 4).
   */
  private async abandoned(sendId: string, view: SendView): Promise<boolean> {
    this.views.set(sendId, view);
    if (view.holder !== this.installId() || (view.state !== "claimed" && view.state !== "unknown")) return false;
    const report = await this.host.store.sharedSends.reports.get(sendId);
    if (!report || report.opId) return false;
    await this.host.store.sharedSends.reports.settle(sendId, "givenBack", L("errors.scheduledNotSent").message);
    await this.flushReports();
    return true;
  }

  /** the claim's attempt: the one kept, if this revision's claim wasn't queued yet (a lost answer, a restart), or a new one */
  private async attempt(sendId: string, row: ScheduledRow | null, revision: number, accountId?: number): Promise<string> {
    const store = this.host.store.sharedSends;
    const had = await store.reports.get(sendId);
    if (had && had.revision === revision && had.opId === null && had.outcome === null) return had.attempt;
    const account = accountId ?? (row ? (contract["compose.send"].params.safeParse(JSON.parse(row.paramsJson)).data?.accountId ?? 0) : 0);
    return (await store.reports.begin({ sendId, accountId: account, revision, attempt: globalThis.crypto.randomUUID(), at: this.host.now() })).attempt;
  }

  /** Pro lapsed (or the account's sharing gone): cancelled there, it goes from here alone; refused, what it is decides */
  private async goLocal(row: ScheduledRow): Promise<SharedTurn> {
    const view = await this.cancel(row.syncId!);
    if (view === undefined) return { wait: RETRY_MS };
    if (view === null || view.state === "cancelled") {
      await this.retire(row.syncId!);
      await this.host.store.scheduled.share(row.draftId, null);
      return { local: true };
    }
    await this.apply(row, view);
    return { done: true };
  }

  /** no way to the object (signed out, removed): only a sharing that's gone lets it go from here alone; else it's given back */
  private async unlinked(row: ScheduledRow): Promise<SharedTurn> {
    if (this.host.standing() === "gone") {
      await this.host.store.scheduled.share(row.draftId, null);
      return { local: true };
    }
    await this.host.settled(row.draftId, { kind: "givenBack", message: L("errors.scheduledUnchecked").message });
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

