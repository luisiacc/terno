import { localized } from "@terno/client/account-status";
import { composeRequest, localTimezone, writeInstruction, type WriteScope, type WriteTone } from "@terno/client/ai-write";
import { validRecipients, type DraftFields } from "@terno/client/draft-fields";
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
 *   the save that gives the draft its id); the words it replaced are kept for one Undo ("Restore what you wrote"). An
 *   answer cut off at the model's length is kept, and said to be (`cutOff`).
 * - The Undo puts the subject back only while it's still the one it filled. Over words typed since it wrote, it keeps
 *   those for `bringBack` (the snack's Undo), as the desktop's edited Undo does (plan 161): nothing typed is lost.
 * - Every submission, Try Again too, reads the composer as it is then (`WriteNow`): the gate, and the signature of the
 *   account the draft is from now.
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
  /** the words it last wrote stopped at the model's length: they're kept, and said to be cut off */
  cutOff: boolean;
}

export interface WriteAsk {
  said: string;
  tone: WriteTone | null;
  decision?: ReplyAnswerOffer;
  /** it wrote (this ask, or Try Again of it): what was asked is done with */
  written?: () => void;
  /** plan 448: Ask's task's own words, which Try Again checks the draft's people against first (`forTask`) */
  task?: true;
}

/** What a submission reads of the composer as it is then. */
export interface WriteNow {
  /** `draftingOffered` for the draft's account now */
  offered: boolean;
  /** the text of the signature the draft goes with now; null: none */
  signature: string | null;
}

interface Before {
  bodyText: string;
  bodyHtml: string;
  /** the subject it filled, and what was there before */
  subject?: { was: string; wasEdited: boolean; filled: string };
}

/** An Undo over words typed since it wrote: those words, for `bringBack` */
interface Undone {
  bodyText: string;
  bodyHtml: string;
  /** the body the Undo left: anything else there since and they don't come back */
  left: string;
  /** the subject the Undo put back, from the one it filled */
  subject: Before["subject"] | null;
  before: Before;
  written: string | null;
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

const IDLE: WriteState = { phase: "idle", text: "", problem: null, canUndo: false, cutOff: false };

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
  /** an edited Undo's words, until the draft moves on */
  private undone: Undone | null = null;
  /** the prepared reply this draft was opened from, and how to give it back */
  private link: (() => void) | null = null;
  /** plan 448: Ask's task this draft was opened for: its space and reference mail */
  private scope: WriteScope | null = null;
  /** plan 448: why the task's words can't be written into the draft as its people are now (a reply gone to others) */
  private check: ((fields: DraftFields) => string | null) | null = null;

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

  /**
   * Plan 448 (Codex 7): the draft was opened for Ask's task: every run of it (a refinement, Try Again too) keeps to the
   * space the task was asked in and reads its reference mail, never every account.
   */
  forTask(scope: WriteScope, check?: (fields: DraftFields) => string | null): void {
    this.scope = scope;
    this.check = check ?? null;
  }

  /** false: not now (already writing, the composer closed, or the AI isn't offered for this draft) */
  write(ask: WriteAsk, now: WriteNow): boolean {
    if (this.ended || this.writing || this.draft.isFrozen || !now.offered) return false;
    this.last = ask;
    const requestId = this.o.uuid();
    const fields = this.draft.fields;
    this.request = requestId;
    this.streamed = "";
    this.asked = true;
    this.listen();
    this.set({ ...IDLE, phase: "writing", canUndo: this.s.canUndo });
    const params = composeRequest(fields, {
      requestId,
      session: this.id,
      instruction: writeInstruction(ask.said, ask.tone),
      ...(ask.decision ? { decision: ask.decision } : {}),
      signature: now.signature,
      timezone: (this.o.timezone ?? localTimezone)(),
      ...(this.scope ? { scope: this.scope } : {}),
    });
    this.rpc.call("ai.compose", params).then(
      (result) => {
        if (this.request !== requestId) return;
        this.finish();
        if (result.status === "waitingBody") return this.set({ ...IDLE, phase: "waitingBody", problem: t("aiDraft.downloading"), canUndo: this.s.canUndo });
        if (!result.text.trim()) return this.fail(t("errors.ai.draftFailed"));
        if (!this.put(result.text, result.subject)) return this.fail(t("errors.ai.draftFailed"));
        this.set({ ...IDLE, canUndo: true, cutOff: result.stop === "length" });
        ask.written?.();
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

  /** Try Again: what was asked last, over the draft as it is now (its gate and signature too) */
  retry(now: WriteNow): boolean {
    if (!this.last) return false;
    // the task's words, for the one person Ask resolved: never written for a reply since sent to others too (Codex's code
    // review, 5); said, and nothing asked
    const other = this.last.task && !this.writing ? this.check?.(this.draft.fields) : null;
    if (other) {
      this.fail(other);
      return false;
    }
    return this.write(this.last, now);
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

  /**
   * "Restore what you wrote": the words it replaced, once, and the subject it filled while it's still that. `edited`:
   * words were typed over its own since, and `bringBack` can bring them back. A draft taken back to nothing, untouched
   * since, gives its reply back.
   */
  undo(): false | { edited: boolean } {
    const before = this.before;
    if (!before || this.writing || this.ended) return false;
    const d = this.draft.fields;
    const edited = d.bodyText !== this.written;
    // a subject the user changed since is theirs
    const subject = before.subject && d.subject === before.subject.filled ? before.subject : null;
    if (!this.draft.edit({ bodyText: before.bodyText, bodyHtml: before.bodyHtml, ...(subject ? { subject: subject.was, subjectEdited: subject.wasEdited } : {}) })) return false;
    this.undone = edited ? { bodyText: d.bodyText, bodyHtml: d.bodyHtml, left: before.bodyText, subject, before, written: this.written } : null;
    this.before = null;
    this.set({ ...IDLE });
    if (!edited && !before.bodyText.trim() && this.link) {
      const back = this.link;
      this.link = null;
      back();
    }
    return { edited };
  }

  /**
   * The snack's Undo after an edited Restore: the words typed over the AI's come back, its subject with them, and the
   * Restore is offered again. False once the draft has moved on (typed in, written again, or closed).
   */
  bringBack(): boolean {
    const u = this.undone;
    if (!u || this.ended || this.writing || this.before) return false;
    const d = this.draft.fields;
    if (d.bodyText !== u.left) return false;
    const subject = u.subject && d.subject === u.subject.was ? { subject: u.subject.filled, subjectEdited: true } : {};
    if (!this.draft.edit({ bodyText: u.bodyText, bodyHtml: u.bodyHtml, ...subject })) return false;
    this.undone = null;
    this.before = u.before;
    this.written = u.written;
    this.set({ ...IDLE, canUndo: true });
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
    this.set({ ...IDLE, phase: "failed", problem, canUndo: this.s.canUndo });
  }

  /** The text in the body, an empty subject filled; what it replaced kept for the Undo. False: the draft refused it. */
  private put(text: string, subject: string | null): boolean {
    const d = this.draft.fields;
    const fill = subject?.trim() && !d.subject.trim() ? subject.trim() : null;
    // written again over its own words, untouched: the Undo still brings back what the user wrote
    const kept = this.before && d.bodyText === this.written ? this.before : null;
    const filled = fill ? { was: d.subject, wasEdited: d.subjectEdited, filled: fill } : kept?.subject;
    const before: Before = { bodyText: kept ? kept.bodyText : d.bodyText, bodyHtml: kept ? kept.bodyHtml : d.bodyHtml, ...(filled ? { subject: filled } : {}) };
    // the phone writes plain text: a rich draft's HTML would keep the old words beside the new
    if (!this.draft.edit({ bodyText: text, bodyHtml: "", ...(fill ? { subject: fill, subjectEdited: true } : {}) })) return false;
    this.before = before;
    this.written = text;
    this.undone = null;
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
