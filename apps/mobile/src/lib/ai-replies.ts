import { localTimezone, waitsForReply } from "@terno/client/ai-write";
import { autoRecipients } from "@terno/client/compose-fields";
import type { RpcLike } from "@terno/client/rpc";
import { sameSender, type PreparedReply, type ThreadDetail } from "@terno/core";

/**
 * Plan 380 §4 (plan 144, plan 339; the web's lib/replies.ts): the reply prepared for a conversation the phone's reader
 * has open, framework-free over the connection. Asked once the reader opens on a conversation that waits for the user's
 * answer (never a preview, Spam or Trash, nor one with a draft: not before its drafts are read); `aiReply` brings it as
 * it's written and when it's ready. Leaving sends `ai.replyLeave`. Another message in the conversation, one that stopped
 * waiting, or a draft of it saved meanwhile takes it away. Reply opened by hand (`composing`) stops one on its way, and
 * nothing is asked after.
 *
 * Use and a pill (`take`) mark the row used (`ai.replyAct use`, once at a time) and the card goes; `giveBack` (the
 * draft it landed in taken back to nothing, or deleted) brings it back while it still answers the newest message.
 */
/**
 * `arrived` (plan 477 §4): the ready row came while the reader was open (the backend's `aiReply` after an ask it started),
 * not one that was there as it opened (the ask's own answer) or given back: its answers come in one after another.
 */
export type ReplyShown = { phase: "writing"; text: string } | { phase: "ready"; row: PreparedReply; arrived?: true } | null;

export interface ReplyContext {
  /** `repliesOffered` for the conversation's account */
  offered: boolean;
  preview: boolean;
  /** a saved draft of this conversation, other than one open in the composer; null: its drafts aren't read yet */
  drafted: boolean | null;
  /** a composer is open on it */
  composing: boolean;
  /** the user's own addresses */
  mine: readonly string[];
  sendAs?: string;
}

/**
 * Plan 462 §5: the reply the chips under the last message show. Only a ready one; never while drafting: the composer on
 * the conversation, a close still storing its draft, a draft there, or the drafts not yet read (Codex's code review, 9).
 */
export function answersShown(reply: ReplyShown, c: { composing: boolean; closing: boolean; drafted: boolean | null }): ReplyShown {
  if (reply?.phase !== "ready" || c.composing || c.closing || c.drafted !== false) return null;
  return reply;
}

/**
 * Plan 477 §4: whether the answers showing come in one after another. Only an `arrived` reply's, and only the first time it
 * shows, in front: hidden while composing and shown again as an empty composer closes, it's just there (Codex's code
 * review, 3), and one that came while the app was away is there as it comes back (7).
 */
export type ReplyArrival = { reply: ReplyShown; arrives: boolean } | null;

export function replyArrival(was: ReplyArrival, shown: ReplyShown, inFront: boolean): ReplyArrival {
  if (shown?.phase !== "ready" || shown.arrived !== true) return was?.arrives ? { ...was, arrives: false } : was;
  if (was?.reply === shown) return was;
  return { reply: shown, arrives: inFront };
}

/** Whether a reply is prepared for this conversation as the reader shows it (the web's rules, plan 144 and 215). */
export function prepares(detail: ThreadDetail, c: Omit<ReplyContext, "mine">, now = Date.now()): boolean {
  return c.offered && !c.preview && c.drafted === false && !c.composing && !detail.thread.inSpam && !detail.thread.inTrash && waitsForReply(detail.thread, now);
}

export class ReplyCard {
  private shown: ReplyShown = null;
  private readonly listeners = new Set<() => void>();
  /** told the backend it's reading this conversation */
  private reading = false;
  /** the message the reply was asked for; another newest means it's out of date */
  private newest: number | null = null;
  /** the conversation's newest message as last shown */
  private latest: number | null = null;
  /** its text was downloading: asked again once that message's body is here */
  private waitingFor: number | null = null;
  private off: (() => void) | null = null;
  private taking = false;
  private closed = false;
  private asks = 0;
  /** Reply was opened by hand: nothing more is asked */
  private composed = false;
  /** the conversation as last shown: a body that came while it was asked is seen when the answer comes */
  private last: { detail: ThreadDetail; c: ReplyContext } | null = null;

  constructor(
    private readonly rpc: RpcLike,
    readonly threadId: number,
    private readonly o: { timezone?: () => string; now?: () => number } = {},
  ) {}

  get state(): ReplyShown {
    return this.shown;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The reader showed the conversation (and again whenever it changes): asks, waits on, or takes the card away. */
  shows(detail: ThreadDetail, c: ReplyContext): void {
    if (this.closed) return;
    const newest = detail.messages.at(-1)?.id ?? null;
    this.latest = newest;
    const senderChanged = this.last && !sameSender(this.last.c.sendAs, c.sendAs);
    this.last = { detail, c };
    if (this.reading) {
      // another message came in, or it no longer waits: what's shown answered the last one, and nothing starts again. A
      // draft saved here is the reply: one prepared beside it goes (Astra's review of plan 380 steps 3 and 4, 5)
      if (senderChanged || (this.newest !== null && newest !== this.newest) || !waitsForReply(detail.thread, this.now()) || !c.offered || c.drafted === true) this.leave();
      else this.bodyCame();
      return;
    }
    if (this.asks > 0 || this.composed || !prepares(detail, c, this.now())) return;
    void this.ask(detail, c);
  }

  /**
   * Reply opened by hand: they asked for something else (the web's `composing`). Nothing is asked from now on; one on its
   * way (asked, writing, or waiting for a body) stops, and what comes of it late is nobody's. A ready one stays.
   */
  composing(): void {
    if (this.closed) return;
    this.composed = true;
    if (!this.reading || this.shown?.phase === "ready") return;
    this.asks++;
    this.waitingFor = null;
    this.off?.();
    this.off = null;
    this.show(null);
    void this.rpc.call("ai.replyStop", { threadId: this.threadId, dismiss: false }).catch(() => {});
  }

  /**
   * Use or a pill: the row marked used, so it's this draft's, and the card goes. Null when it can't be (another press
   * under way, or the row moved on: out of date).
   */
  async take(row: PreparedReply, detail: ThreadDetail, mine: readonly string[], sendAs?: string | null): Promise<PreparedReply | null> {
    if (this.closed) return null;
    // the words were written for Reply's people: the backend holds Use to them
    const { to, cc } = autoRecipients("reply", detail, [...mine]);
    const used = await this.rpc.call("ai.replyAct", { threadId: this.threadId, rowId: row.rowId, revision: row.revision, action: "use", ...(sendAs && { sendAs }), to, cc, timezone: this.timezone() }).catch(() => null);
    if (this.shown?.phase === "ready" && this.shown.row.rowId === row.rowId) this.show(null);
    return used;
  }

  /** One Use or pill at a time: a second press meanwhile (Yes, then No) does nothing (Fable's review of plan 339). */
  async landing(run: () => Promise<void>): Promise<void> {
    if (this.taking || this.closed) return;
    this.taking = true;
    try {
      await run();
    } finally {
      this.taking = false;
    }
  }

  /** The draft it landed in went back to nothing: the card again, if the row is still what Use left and still current. */
  async giveBack(used: Pick<PreparedReply, "rowId" | "revision">): Promise<void> {
    const row = await this.rpc.call("ai.replyAct", { threadId: this.threadId, rowId: used.rowId, revision: used.revision, action: "restore" }).catch(() => null);
    if (!row || this.closed) return;
    // any message since (theirs or the user's own) and it answers what's no longer the last word
    if (this.latest !== null && row.answeringMessageId && row.answeringMessageId !== this.latest) return;
    this.newest = this.latest;
    this.reading = true;
    this.listen();
    this.show({ phase: "ready", row });
  }

  /** The reader went: the backend stops what hasn't begun, and nothing more is shown. */
  close(): void {
    this.leave();
    this.closed = true;
    this.listeners.clear();
  }

  private async ask(detail: ThreadDetail, c: ReplyContext): Promise<void> {
    const seq = ++this.asks;
    this.newest = detail.messages.at(-1)?.id ?? null;
    this.reading = true;
    this.listen();
    const { to, cc } = autoRecipients("reply", detail, [...c.mine]);
    const r = await this.rpc.call("ai.prepareReply", { threadId: this.threadId, accountId: detail.thread.accountId, ...(c.sendAs && { sendAs: c.sendAs }), to, cc, timezone: this.timezone() }).catch(() => ({ status: "none" as const }));
    if (this.closed || !this.reading || seq !== this.asks) return;
    if (r.status === "ready") this.show(r.row.state === "ready" ? { phase: "ready", row: r.row } : null);
    else if (r.status === "waitingBody") {
      this.waitingFor = r.messageId;
      // it may have come while this was asked: no change would say so again (review, 8). Once, for what was shown since
      if (this.last?.detail !== detail) this.bodyCame();
    }
  }

  /** The message it waits on has its text now (as last shown): asked again */
  private bodyCame(): void {
    const last = this.last;
    if (this.waitingFor === null || !last || last.detail.messages.find((m) => m.id === this.waitingFor)?.bodyState !== "full") return;
    this.waitingFor = null;
    void this.ask(last.detail, last.c);
  }

  private listen(): void {
    if (this.off) return;
    this.off = this.rpc.on("aiReply", (event) => {
      if (event.phase === "cleared") return this.show(null);
      if (event.threadId !== this.threadId || !this.reading) return;
      if (event.phase === "writing") this.show({ phase: "writing", text: event.text });
      else if (event.phase === "ready") this.show(event.row.state === "ready" ? { phase: "ready", row: event.row, arrived: true } : null);
      else this.show(null);
    });
  }

  private leave(): void {
    this.off?.();
    this.off = null;
    this.waitingFor = null;
    const was = this.reading;
    this.reading = false;
    this.show(null);
    if (was) void this.rpc.call("ai.replyLeave", { threadId: this.threadId }).catch(() => {});
  }

  private timezone(): string {
    return (this.o.timezone ?? localTimezone)();
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private show(next: ReplyShown): void {
    if (this.closed || this.shown === next) return;
    this.shown = next;
    for (const l of this.listeners) l();
  }
}
