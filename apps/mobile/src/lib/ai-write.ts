import { localized } from "@terno/client/account-status";
import { composeRequest, localTimezone, writeInstruction, type WriteTone } from "@terno/client/ai-write";
import { validRecipients } from "@terno/client/draft-fields";
import type { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import type { AiErrorKind, ReplyAnswerOffer } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 380 §5 (design 14): one composer's Write with AI, framework-free over the connection and the draft's session.
 *
 * - `write` asks `ai.compose` for the draft as it stands (its words are what the author means to say), with what to say
 *   and a tone, or a ready reply's answer (`decision`, plan 339). The text streams in (`aiCompose`), painted a frame at a
 *   time; the composer shows it in the body's place and nothing can be typed there meanwhile (`writing`).
 * - Stop (`ai.cancel`) leaves the draft as it was.
 * - The answer replaces the body, fills an empty subject, and is recorded as written (`writing.commitGeneration`, after
 *   the save that gives the draft its id); the words it replaced are kept for one Undo ("Restore what you wrote").
 * - `end` (the composer closed) stops what's running and lets the session's snapshot go (`ai.composeEnd`).
 *
 * A reply's pill or Use (plan 339) lands here too, `linked` to its prepared row: taking the draft back to nothing (the
 * Undo) or deleting it gives the row back to the reader's card.
 */
export type WritePhase = "idle" | "writing" | "waitingBody" | "failed";

export interface WriteState {
  phase: WritePhase;
  /** the words so far, while it writes */
  text: string;
  /** what went wrong, in words (`failed`, `waitingBody`) */
  problem: string | null;
  /** an Undo is there: the words it replaced can come back */
  canUndo: boolean;
}

export interface WriteAsk {
  said: string;
  tone: WriteTone | null;
  decision?: ReplyAnswerOffer;
  /** the text of the signature the draft goes with; null: none */
  signature: string | null;
}

interface Before {
  bodyText: string;
  bodyHtml: string;
  subject?: string;
  subjectEdited?: boolean;
}

export interface WriteOptions {
  uuid: () => string;
  /** runs `paint` before the next frame; returns how to cancel it */
  frame?: (paint: () => void) => () => void;
  timezone?: () => string;
}

const defaultFrame = (paint: () => void): (() => void) => {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(paint, 16);
  return () => clearTimeout(id);
};

const IDLE: WriteState = { phase: "idle", text: "", problem: null, canUndo: false };

export class WriteSession {
  /** `ai.compose`'s session for this draft (`ai.composeEnd` lets it go) */
  readonly id: string;
  private s: WriteState = IDLE;
  private readonly listeners = new Set<() => void>();
  private request: string | null = null;
  private streamed = "";
  private cancelPaint: (() => void) | null = null;
  private off: (() => void) | null = null;
  private asked = false;
  private ended = false;
  private last: WriteAsk | null = null;
  private before: Before | null = null;
  /** the words it last put in the body */
  private written: string | null = null;
  /** the prepared reply this draft was opened from, and how to give it back */
  private link: (() => void) | null = null;

  constructor(
    private readonly rpc: RpcLike,
    private readonly draft: DraftSession,
    private readonly o: WriteOptions,
  ) {
    this.id = o.uuid().slice(0, 64);
  }

  get state(): WriteState {
    return this.s;
  }

  /** streaming: the body, Send, Close, From and Attach wait */
  get writing(): boolean {
    return this.s.phase === "writing";
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Plan 339: the draft was opened from a ready reply; `back` gives that reply to the reader again. */
  linked(back: () => void): void {
    this.link = back;
  }

  /** false: not now (already writing, or the composer closed) */
  write(ask: WriteAsk): boolean {
    if (this.ended || this.writing || this.draft.isFrozen) return false;
    this.last = ask;
    const requestId = this.o.uuid();
    const fields = this.draft.fields;
    this.request = requestId;
    this.streamed = "";
    this.asked = true;
    this.listen();
    this.set({ phase: "writing", text: "", problem: null, canUndo: this.s.canUndo });
    const params = composeRequest(fields, {
      requestId,
      session: this.id,
      instruction: writeInstruction(ask.said, ask.tone),
      ...(ask.decision ? { decision: ask.decision } : {}),
      signature: ask.signature,
      timezone: (this.o.timezone ?? localTimezone)(),
    });
    this.rpc.call("ai.compose", params).then(
      (result) => {
        if (this.request !== requestId) return;
        this.finish();
        if (result.status === "waitingBody") return this.set({ phase: "waitingBody", text: "", problem: t("aiDraft.downloading"), canUndo: this.s.canUndo });
        if (!result.text.trim()) return this.fail(t("errors.ai.draftFailed"));
        if (!this.put(result.text, result.subject)) return this.fail(t("errors.ai.draftFailed"));
        this.set({ ...IDLE, canUndo: true });
      },
      (error: unknown) => {
        if (this.request !== requestId) return;
        this.finish();
        const e = (error ?? {}) as { code?: string; message?: string; details?: { aiErrorKind?: AiErrorKind }; i18n?: { key: string; params?: Readonly<Record<string, string | number>> } };
        // stopped: nothing was written, and nothing's said
        if (e.code === "CANCELLED" || e.details?.aiErrorKind === "cancelled") return this.set({ ...IDLE, canUndo: this.s.canUndo });
        this.fail(e.i18n ? localized(e.message ?? "", e.i18n) : t("errors.ai.draftFailed"));
      },
    );
    return true;
  }

  /** Try Again: what was asked last, over the draft as it is now */
  retry(): boolean {
    return this.last ? this.write(this.last) : false;
  }

  /** Stop: the request ends, and the draft stays as it was */
  stop(): void {
    const requestId = this.request;
    if (!requestId || !this.writing) return;
    this.finish();
    this.set({ ...IDLE, canUndo: this.s.canUndo });
    void this.rpc.call("ai.cancel", { requestId }).catch(() => {});
  }

  /** The failure or the wait read: back to the draft */
  dismiss(): void {
    if (this.s.phase === "failed" || this.s.phase === "waitingBody") this.set({ ...IDLE, canUndo: this.s.canUndo });
  }

  /**
   * Plan 144: Use's words, as they were written ahead (no request): in the body with the same Undo, recorded as written.
   */
  place(text: string): boolean {
    if (this.ended || this.writing || !text.trim()) return false;
    if (!this.put(text, null)) return false;
    this.set({ ...IDLE, canUndo: true });
    return true;
  }

  /** "Restore what you wrote": the words it replaced, once. A draft taken back to nothing gives its reply back. */
  undo(): boolean {
    const before = this.before;
    if (!before || this.writing || this.ended) return false;
    const subject = before.subject !== undefined ? { subject: before.subject, subjectEdited: before.subjectEdited ?? false } : {};
    if (!this.draft.edit({ bodyText: before.bodyText, bodyHtml: before.bodyHtml, ...subject })) return false;
    this.before = null;
    this.set({ ...IDLE });
    if (!before.bodyText.trim() && this.link) {
      const back = this.link;
      this.link = null;
      back();
    }
    return true;
  }

  /**
   * The composer closed (`closed`: what became of the draft). What's running stops, and the session's snapshot goes. A
   * draft deleted, or closed with nothing in it, gives its reply back.
   */
  end(closed: "discarded" | "kept" | "deleted" | "sent"): void {
    if (this.ended) return;
    this.ended = true;
    if (this.writing && this.request) void this.rpc.call("ai.cancel", { requestId: this.request }).catch(() => {});
    this.finish();
    this.off?.();
    this.off = null;
    if (this.asked) void this.rpc.call("ai.composeEnd", { session: this.id }).catch(() => {});
    if ((closed === "discarded" || closed === "deleted") && this.link) this.link();
    this.link = null;
    this.listeners.clear();
  }

  private listen(): void {
    if (this.off) return;
    this.off = this.rpc.on("aiCompose", (delta) => {
      if (delta.requestId !== this.request || !this.writing) return;
      this.streamed += delta.text;
      // a frame at most: the text comes faster than anything can be read
      this.cancelPaint ??= (this.o.frame ?? defaultFrame)(() => {
        this.cancelPaint = null;
        if (this.writing) this.set({ ...this.s, text: this.streamed });
      });
    });
  }

  private finish(): void {
    this.request = null;
    this.cancelPaint?.();
    this.cancelPaint = null;
  }

  private fail(problem: string): void {
    this.set({ phase: "failed", text: "", problem, canUndo: this.s.canUndo });
  }

  /** The text in the body, an empty subject filled; what it replaced kept for the Undo. False: the draft refused it. */
  private put(text: string, subject: string | null): boolean {
    const d = this.draft.fields;
    const fill = subject?.trim() && !d.subject.trim() ? subject.trim() : null;
    // written again over its own words, untouched: the Undo still brings back what the user wrote
    const before: Before = this.before && d.bodyText === this.written ? this.before : { bodyText: d.bodyText, bodyHtml: d.bodyHtml, ...(fill ? { subject: d.subject, subjectEdited: d.subjectEdited } : {}) };
    // the phone writes plain text: a rich draft's HTML would keep the old words beside the new
    if (!this.draft.edit({ bodyText: text, bodyHtml: "", ...(fill ? { subject: fill, subjectEdited: true } : {}) })) return false;
    this.before = before;
    this.written = text;
    void this.record(text);
    return true;
  }

  /** Plan 133: what the AI wrote, so what the user changes of it can be learned; after the save that gives the draft its id */
  private async record(text: string): Promise<void> {
    if (!(await this.draft.flush())) return;
    const stored = this.draft.stored;
    const d = this.draft.fields;
    if (!stored?.generation) return;
    await this.rpc.call("writing.commitGeneration", { accountId: d.accountId, draftId: stored.id, draftGeneration: stored.generation, address: validRecipients(d.toText)[0]?.email ?? "", text }).catch(() => {});
  }

  private set(next: WriteState): void {
    this.s = next;
    for (const l of this.listeners) l();
  }
}
