import {
  attachmentMessageBudget,
  catalogWording,
  FORWARD_FILES_WAIT_MS,
  forwardBody,
  forwardChunks,
  forwardQuote,
  forwardSubject,
  fullDateFormat,
  type AttachmentRef,
  type ForwardInfo,
  type ForwardQuestion,
  type ForwardRuleRef,
  type ForwardSnapshot,
  type ForwardStatus,
  type MessageDetail,
} from "@terno/core";
import { captureError } from "@terno/core/diag";
import { RpcError } from "@terno/core/rpc";
import { DEFAULT_LOCALE, isLocaleId, LOCALES, type LocaleId } from "@terno/i18n";
import type { OpState } from "@terno/core";
import type { ForwardFiling, ForwardFloor, ForwardRow, MailStore, ModelDelta, SendCommand } from "@terno/store";

/**
 * Plan 116's forwards, on the backend: new mail a rule matches waits 10 s
 * (one timer for the soonest; none when nothing waits: idle stays idle),
 * then goes through compose's own durable send path, fenced by the store
 * (a forward is claimed once, each of its sends queued once). A rule past
 * its cap holds what comes next until the user answers. The windows get a
 * snapshot whenever what they show changed.
 *
 * No provider code here, on purpose: a forward is queued as an ordinary
 * `send` op (store.compose.queueSend), and the ops worker delivers it
 * through the account's provider like any message (Provider.execute). A new
 * provider forwards once its `execute` sends; forwarding-delivery.int.test.ts
 * runs the same forwards through each provider's server (add the new one's
 * harness there).
 */

/**
 * The categories whose mail is forwarded here. Plan 116: nothing that isn't the user's own choice on this Mac files
 * into one (an agent, without agent sending; an imported filter, plan 426: it comes in turned off).
 */
export async function forwardingCategoryIds(store: Pick<MailStore, "categories">): Promise<Set<number>> {
  return new Set((await store.categories.list()).filter((c) => c.forward?.enabled).map((c) => c.id));
}

/** setTimeout's longest delay; a later one re-arms when it runs out */
const MAX_DELAY = 2 ** 31 - 1;
/** a look that failed (the store refused) tries again in this long: never left without a timer */
const LOOK_RETRY_MS = 60_000;
/** forwards the windows are told about */
const LIST_LIMIT = 200;
/** forwards worked per store read */
const WORK_PAGE = 50;
/** eligible messages per sweep page at start */
const SWEEP_PAGE = 200;
/** where the renderer's language is kept for a "system" setting (the backend can't see the system's) */
export const UI_LOCALE_KEY = "ui:locale";

export interface ForwardingHost {
  readonly store: MailStore;
  now(): number;
  emit(snapshot: ForwardSnapshot): void;
  /** a forward's send was queued: the categorizer, the lists and the ops worker hear of it */
  queued(r: { threadId: number; deltas: ModelDelta[] }): void;
  /** agents may send (settings): their filing makes new mail go too */
  agentsMaySend(): Promise<boolean>;
  /** the UI language ("system", or a locale id) */
  language(): Promise<string>;
  /** plan 351: the text of the signature this account's forwards get ("" for none) */
  signature(accountId: number): Promise<string>;
  yieldTurn(): Promise<void>;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
  /**
   * Plan 321 §5: the accounts whose forwards this device may not plan or send now (another device is their home, or it
   * hasn't confirmed within the hour); none for an account without a synced forward
   */
  heldAccounts?(): Promise<readonly number[]>;
  /** …and those it plans nothing new for (a home being moved lets its queue finish); `heldAccounts` when absent */
  planningHeld?(): Promise<readonly number[]>;
  /** …and the accounts whose eligibility marks are kept for a take-over */
  keepAccounts?(): Promise<readonly number[]>;
  /** the first look waits for this: the pull that says who the home is (2 s at most) */
  beforeFirstLook?(): Promise<void>;
  /** plan 321 §5: rules a device holding the account hasn't approved for it as they are now (`fwd.allowed`): not planned for its mail */
  unapproved?(): Promise<readonly (ForwardRuleRef & { accountId: number })[]>;
  /** plan 321 §5: after a take-over or a move, each account's marks up to its floor are the old home's (or the person's to decide) */
  floors?(): Promise<readonly ForwardFloor[]>;
}

const isStale = (error: unknown) => error instanceof RpcError && error.code === "STALE";
/** a send that may be queued later: the Sent-copy receipts or their bytes are full (plan 65), or the store failed for its own reasons */
const ROOM = new Set(["errors.recipientReceipt.capacity", "errors.recipientReceipt.wireCapacity", "errors.sentCopy.capacity"]);
const transient = (error: unknown) => !(error instanceof RpcError) || ROOM.has(error.i18n?.key ?? "") || !["NOT_FOUND", "BAD_REQUEST", "FORBIDDEN", "STALE"].includes(error.code);
const i18nKey = (error: unknown) => (error instanceof RpcError ? error.i18n?.key : undefined);

export class Forwarding {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private armedAt: number | null = null;
  private running: Promise<ForwardSnapshot> | null = null;
  private queued: Promise<ForwardSnapshot> | null = null;
  private sent = "";
  private stopped = false;
  /** any rule forwards: live ingest marks new mail only then */
  private active = false;
  /** op ids of the forwards last shown: an op of one settling is news */
  private ops = new Set<string>();
  /** plans under way (a home's sent-through time is read after them) */
  private planning = new Set<Promise<unknown>>();
  /** waiting for the next look to end */
  private looked: (() => void)[] = [];

  constructor(private readonly host: ForwardingHost) {}

  /** whether ingest should mark live mail (no rule: no work at all) */
  get isActive(): boolean {
    return this.active && !this.stopped;
  }

  /** when the timer runs next (null: none armed); for tests */
  get nextAt(): number | null {
    return this.armedAt;
  }

  /**
   * At start: whether anything forwards, what is old goes, and new mail a crash left unlooked-at is planned. Plan 321:
   * the first look waits for the pull that says which accounts' home this device is.
   */
  async start(): Promise<void> {
    await this.rules();
    if (this.stopped) return;
    await this.host.beforeFirstLook?.().catch(() => {});
    if (this.stopped) return;
    await this.host.store.forwards.prune(this.host.now(), { keepAccounts: (await this.host.keepAccounts?.()) ?? [] });
    await this.sweep();
  }

  /**
   * New mail marked but not looked at is planned (a crash, or plan 321: an account this device couldn't forward from
   * until now, its home confirmed), then the queue is looked at. Plan 321 §5 (review A4), a planned move's hand-off:
   * `through` stops at that mark (message id), and `also` is planned though its move holds its planning (never past
   * another hold).
   */
  async sweep(o: { through?: number; also?: number } = {}): Promise<void> {
    if (this.active) {
      for (let after = 0; !this.stopped; ) {
        let page = await this.host.store.forwards.eligiblePage(this.host.now(), after, SWEEP_PAGE);
        if (o.through !== undefined) page = page.filter((id) => id <= o.through!);
        if (!page.length) break;
        let skip = await this.planningHeld();
        if (o.also !== undefined) {
          const held = new Set((await this.host.heldAccounts?.()) ?? []);
          skip = skip.filter((id) => id !== o.also || held.has(id));
        }
        await this.track(this.host.store.forwards.plan({ messageIds: page, agentFiles: await this.host.agentsMaySend(), now: this.host.now(), skipAccounts: skip, skipRules: (await this.host.unapproved?.()) ?? [], floors: (await this.host.floors?.()) ?? [] }));
        after = page[page.length - 1]!;
        await this.host.yieldTurn();
      }
    }
    this.poke();
  }

  /** Plan 321 §5: every plan started so far is written (a home's sent-through time is read after them). */
  async planned(): Promise<void> {
    await Promise.allSettled(this.planning);
  }

  /**
   * Plan 321 §5, a planned move of the home: the account's forwards waiting, being queued or sending have finished (the
   * store's sent-through rule), or `ms` has passed. Looked at again after each look of the queue, never polled.
   */
  async drained(accountId: number, ms: number): Promise<void> {
    const until = this.host.now() + ms;
    while (!this.stopped && this.host.now() < until && (await this.host.store.forwards.unfinishedSince(accountId, { bodies: false })) !== null) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      await new Promise<void>((resolve) => {
        this.looked.push(resolve);
        timer = setTimeout(resolve, Math.max(0, until - this.host.now()));
      });
      if (timer) clearTimeout(timer);
    }
  }

  private async planningHeld(): Promise<readonly number[]> {
    return (await (this.host.planningHeld?.() ?? this.host.heldAccounts?.())) ?? [];
  }

  private track<T>(work: Promise<T>): Promise<T> {
    this.planning.add(work);
    void work.finally(() => this.planning.delete(work)).catch(() => {});
    return work;
  }

  /** A rule was saved, deleted, turned on or off: whether anything forwards now. */
  async rules(): Promise<void> {
    this.active = await this.host.store.forwards.active();
  }

  /**
   * New mail (inserted live, a body that arrived) or a filing: the forwards
   * it makes. `filed`: conversations the user filed one at a time, with the
   * categories that filing added (only those categories' forwards count it).
   */
  async plan(p: { messageIds?: readonly number[]; threadIds?: readonly number[]; filed?: readonly ForwardFiling[] }): Promise<void> {
    if (!this.isActive || (!p.messageIds?.length && !p.threadIds?.length)) return;
    const made = await this.track((async () => this.host.store.forwards.plan({ ...p, agentFiles: await this.host.agentsMaySend(), now: this.host.now(), skipAccounts: await this.planningHeld(), skipRules: (await this.host.unapproved?.()) ?? [], floors: (await this.host.floors?.()) ?? [] }))());
    if (made.length) this.poke();
  }

  /** The original's files arrived (a body's capture, by message or by the threads an ingest touched): a forward waiting for them goes now. */
  async filesArrived(p: { messageIds?: readonly number[]; threadIds?: readonly number[] }): Promise<void> {
    if (!this.isActive) return;
    if (await this.host.store.forwards.filesReady(p, this.host.now())) this.poke();
  }

  /** An op settled: if it is a forward's, the windows hear how it went. */
  opSettled(opId: string): void {
    if (this.ops.has(opId)) this.poke();
  }

  /** The notice's Cancel: every forward waiting that was made by the newest it showed, in the list or not. */
  async cancelWaiting(upTo: number): Promise<number> {
    const n = await this.host.store.forwards.cancelWaiting(upTo, this.host.now());
    this.poke();
    return n;
  }

  async cancel(ids: readonly number[]): Promise<number> {
    const n = (await this.host.store.forwards.cancel(ids, this.host.now())).length;
    this.poke();
    return n;
  }

  async retry(id: number): Promise<boolean> {
    const row = await this.host.store.forwards.get(id);
    if (!row) return false;
    const failed: string[] = [];
    for (const op of row.opIds) if (op && (await this.host.store.ops.get(op))?.state === "failed") failed.push(op);
    const ok = (await this.host.store.forwards.retry(id, this.host.now(), failed)) !== null;
    this.poke();
    return ok;
  }

  async answer(rule: ForwardRuleRef, keep: boolean): Promise<void> {
    if (keep) await this.host.store.forwards.approve(rule, this.host.now());
    else await this.host.store.forwards.stop(rule, this.host.now());
    await this.rules();
    this.poke();
  }

  /** The forwards now (the due ones go first); the windows hear of it if it changed, and the timer follows. */
  refresh(): Promise<ForwardSnapshot> {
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

  /** a refresh that logs instead of failing; a failed one looks again in a minute */
  poke(): void {
    if (this.stopped) return;
    this.refresh().catch((error: unknown) => {
      captureError(error, { code: "forward.failed" });
      this.host.log("warn", "forwards couldn't be read", error instanceof Error ? error.message : error);
      if (!this.stopped && (this.armedAt === null || this.armedAt > this.host.now() + LOOK_RETRY_MS)) this.armIn(LOOK_RETRY_MS);
    });
  }

  /** No new forward starts; the one in flight finishes before the store closes. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    for (const resolve of this.looked.splice(0)) resolve();
    await this.queued?.catch(() => {});
    await this.running?.catch(() => {});
  }

  private async look(): Promise<ForwardSnapshot> {
    const store = this.host.store;
    const now = this.host.now();
    // plan 321 §5: an account's forwards wait while this device may not send them (its home confirms, then they go)
    const held = new Set((await this.host.heldAccounts?.()) ?? []);
    // what to do comes from its own query, never the windows' list (a burst bigger than it waits all the same)
    let worked = 0;
    let stuck = false;
    // in pages past the last one tried: forwards that stay (waiting for room) never hide the ones after them
    let after: { dueAt: number; id: number } | undefined;
    while (!this.stopped) {
      const work = await store.forwards.work(now, WORK_PAGE, after);
      if (!work.length) break;
      const last = work[work.length - 1]!;
      after = { dueAt: last.dueAt, id: last.id };
      for (const row of work) {
        if (this.stopped) break;
        if (held.has(row.accountId)) continue;
        worked++;
        try {
          // looks run one at a time: a forward still "sending" here is one a quit, a crash or a full queue interrupted
          if (row.state === "sending") await this.send(row, await this.message(row));
          else await this.admit(row);
        } catch (error) {
          captureError(error, { code: "forward.send_failed", expected: error instanceof RpcError });
          this.host.log("warn", "a forward couldn't be sent", error instanceof Error ? error.message : error);
          // a send that can't be queued now (a full Sent-copy queue, a store hiccup) is tried again later; one that never can fails
          if (transient(error)) stuck = true;
          else await store.forwards.fail(row.id, "forward.reason.failed", this.host.now()).catch(() => {});
        }
      }
      await this.host.yieldTurn();
    }
    // held past their wait are cancelled; history past its time goes
    if (worked || ((await store.forwards.nextDue({ skipAccounts: [...held] })) ?? Infinity) <= now) await store.forwards.prune(this.host.now(), { keepAccounts: (await this.host.keepAccounts?.()) ?? [] });
    const rows = await store.forwards.list(this.host.now(), LIST_LIMIT);
    const snapshot = await this.snapshot(rows);
    for (const resolve of this.looked.splice(0)) resolve();
    if (this.stopped) return snapshot;
    await this.arm(stuck, [...held]);
    const text = JSON.stringify(snapshot);
    if (text !== this.sent) {
      this.sent = text;
      this.host.emit(snapshot);
    }
    return snapshot;
  }

  /** A due forward: its files waited for (at most FORWARD_FILES_WAIT_MS), then claimed in one transaction and sent. */
  private async admit(row: ForwardRow): Promise<void> {
    const store = this.host.store;
    const now = this.host.now();
    const message = await this.message(row);
    if (message?.attachmentState === "pending" && message.hasAttachments) {
      if (row.filesUntil === null) {
        await store.forwards.waitForFiles(row.id, now + FORWARD_FILES_WAIT_MS, now);
        return;
      }
      if (row.filesUntil > now) return;
    }
    const files = filesOf(message);
    const own = (await store.accounts.list()).map((a) => a.email);
    const claim = await store.forwards.claim(row.id, now, { filesMissing: files.missing, own });
    if (claim.kind === "go") await this.send(claim.row, message);
  }

  /**
   * A claimed forward's sends not queued yet (all of them, or what a quit
   * interrupted): each one queued once, the store refusing a second.
   */
  private async send(row: ForwardRow, message: MessageDetail | undefined): Promise<void> {
    const store = this.host.store;
    if (!message) return store.forwards.fail(row.id, "forward.reason.gone", this.host.now());
    const files = filesOf(message);
    const wording = await this.wording();
    const quote = forwardQuote({ from: message.from, to: message.to, subject: message.subject, date: message.date, text: message.bodyText ?? message.snippet }, wording);
    const base: Omit<SendCommand, "to" | "forward" | "attachments" | "now"> = {
      accountId: row.accountId,
      cc: [],
      bcc: [],
      subject: forwardSubject(message.subject, wording),
      bodyText: forwardBody(quote, await this.host.signature(row.accountId)),
      recordReply: false,
    };
    for (const [chunk, to] of forwardChunks(row.to).entries()) {
      if (this.stopped) return;
      if (row.opIds[chunk] !== null) continue;
      const queue = (attachments: AttachmentRef[]) => store.compose.queueSend({ ...base, to, attachments, forward: { id: row.id, chunk }, now: this.host.now() });
      let r: Awaited<ReturnType<MailStore["compose"]["queueSend"]>>;
      try {
        r = await queue(files.refs);
      } catch (error) {
        // cancelled or already queued meanwhile: nothing to say
        if (isStale(error)) return;
        const key = i18nKey(error);
        // files that can't go (too large, gone): it goes without them, as the composer's forward would (plan 60)
        if (files.refs.length && (key === "attachments.tooLarge" || key === "attachments.unavailable")) r = await queue([]);
        else {
          // the rest waits for room (look() tries again); what can never go fails, its queued sends going on
          if (!transient(error)) await store.forwards.fail(row.id, error instanceof RpcError && error.code === "NOT_FOUND" ? "forward.reason.accountGone" : "forward.reason.failed", this.host.now());
          throw error;
        }
      }
      this.host.queued({ threadId: r.threadId, deltas: r.deltas });
    }
    this.host.log("info", "forward queued");
  }

  private async message(row: ForwardRow): Promise<MessageDetail | undefined> {
    return (await this.host.store.threads.get(row.threadId))?.messages.find((m) => m.id === row.messageId);
  }

  /** The language the forward is written in: the setting, else the windows' (a "system" setting), else English. */
  private async wording() {
    const setting = await this.host.language();
    let locale: LocaleId = DEFAULT_LOCALE;
    if (isLocaleId(setting)) locale = setting;
    else {
      const ui = await this.host.store.settings.get<string | null>(UI_LOCALE_KEY, null);
      if (isLocaleId(ui)) locale = ui;
    }
    const format = fullDateFormat(locale);
    return catalogWording(locale, await LOCALES[locale].load(), (ms) => format.format(new Date(ms)));
  }

  private async snapshot(rows: readonly ForwardRow[]): Promise<ForwardSnapshot> {
    const store = this.host.store;
    const names = new Map<string, string>();
    for (const c of await store.categories.list()) names.set(`category:${c.id}`, c.name);
    if (rows.some((r) => r.ruleKind === "filter")) for (const f of await store.filters.list()) names.set(`filter:${f.id}`, f.name);
    const ops = new Set<string>();
    const items: ForwardInfo[] = [];
    for (const r of rows) {
      for (const op of r.opIds) if (op) ops.add(op);
      items.push({
        id: r.id,
        messageId: r.messageId,
        threadId: r.threadId,
        accountId: r.accountId,
        rule: { kind: r.ruleKind, id: r.ruleId },
        ruleName: names.get(`${r.ruleKind}:${r.ruleId}`) ?? "",
        to: r.to,
        status: await this.status(r),
        dueAt: r.dueAt,
        at: r.at,
        filesMissing: r.filesMissing,
        reason: r.reason,
      });
    }
    this.ops = ops;
    const questions: ForwardQuestion[] = (await store.forwards.holds(this.host.now())).map((h) => ({ rule: h.rule, ruleName: names.get(`${h.rule.kind}:${h.rule.id}`) ?? "", count: h.count, held: h.held }));
    return { items, questions, waiting: await store.forwards.waitingCount() };
  }

  /** Where a forward is: its own state until its sends are queued, then theirs (never "failed" while one may have gone). */
  private async status(r: ForwardRow): Promise<ForwardStatus> {
    if (r.state !== "queued") return r.state === "sending" ? "sending" : r.state;
    const ops = [];
    for (const id of r.opIds) if (id) ops.push(await this.host.store.ops.get(id));
    const states: (OpState | undefined)[] = ops.map((op) => op?.state);
    if (states.some((s) => s === "unknown") || ops.some((op) => op?.send_recipient_unknown)) return "unknown";
    // a part that can never go: whatever the rest does, it's partly sent
    if (r.opIds.some((id) => id === null)) return "partial";
    if (states.some((s) => s === "queued" || s === "running")) return "sending";
    // some addresses got it and some didn't: a refused send, a server that took only some
    if (ops.some((op) => op?.send_partial) || (states.some((s) => s === "failed") && states.some((s) => s === "succeeded"))) return "partial";
    if (states.some((s) => s === "failed")) return "failed";
    // its ops pruned (old history) or all succeeded
    return "sent";
  }

  /** One timer, for the soonest due forward or held one's expiry; a minute on while a send waits for room. */
  private async arm(stuck: boolean, held: readonly number[]): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    const now = this.host.now();
    // a held account's forwards make no timer: its home's confirmation looks again (plan 321)
    let next = (await this.host.store.forwards.nextDue({ skipAccounts: held })) ?? Infinity;
    if (stuck) next = Math.min(next, now + LOOK_RETRY_MS);
    if (next === Infinity) return;
    // still due right after a look (a store that refused): a minute on, never a spin
    this.armIn(next <= now ? LOOK_RETRY_MS : next - now);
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

/** The original's files a forward carries (those stored on this device), and whether some can't go. */
function filesOf(message: MessageDetail | undefined): { refs: AttachmentRef[]; missing: boolean } {
  if (!message) return { refs: [], missing: false };
  const refs = message.attachments.filter((a) => a.assetId).map((a) => ({ assetId: a.assetId!, filename: a.filename, mime: a.mime, size: a.size, contentId: a.contentId ?? null }));
  // too large to go together (the quote's text counted, its header's few lines aside): it goes without them
  if (refs.length && !attachmentMessageBudget(message.bodyText ?? message.snippet, undefined, refs)) return { refs: [], missing: true };
  return { refs, missing: message.hasAttachments && (message.attachmentState !== "complete" || refs.length < message.attachments.length) };
}
