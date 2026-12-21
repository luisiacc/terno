import { localized } from "@terno/client/account-status";
import { composeRequest, localTimezone, type ComposeOp, type WriteScope, type WriteTone } from "@terno/client/ai-write";
import { sameDraftSender } from "@terno/client/compose-fields";
import { validRecipients, type DraftFields } from "@terno/client/draft-fields";
import type { DraftSession } from "@terno/client/draft-session";
import { oneButton } from "@terno/client/one-button";
import type { RpcLike } from "@terno/client/rpc";
import { PACE_START, paceDone, paceStep, shownOf, type Pace } from "@terno/client/stream-pace";
import { BODY_GLANCE_MAX, BODY_READ_MAX, FILL_GAPS_MAX, readBody, settleBody, WRITING_ONE_OFF_MAX, type AiErrorKind, type BodyGap, type BodyRead, type BodyVerdict } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 462 (after plan 380 §5): one composer's writing with AI, framework-free over the connection and the draft's session.
 *
 * - `press` is the one button: it reads the body as the desktop does (plan 163's rules, the fast model only when they
 *   can't tell) and drafts the reply, writes the mail from a note, fills only the gaps, or offers a fuller one beside the
 *   user's own (`suggestion`, outside the draft until Use).
 * - `refine` writes the text it wrote, or the suggestion, again in a tone. `write` is a request as given (Ask's task, a
 *   ready reply's pill).
 * - The text streams in (`aiCompose`), let out at a reading pace a frame at a time (`stream`, its own store, so the
 *   composer doesn't draw again every frame) and ends on the result's own text. A fill's gaps show their words in place.
 * - Stop (`ai.cancel`) leaves the draft as it was. Every request reads the composer as it is then (`WriteNow`).
 * - What it puts in the body is recorded as written (`writing.commitGeneration`); the words it replaced are kept for one
 *   Undo, written again over its own words or not, and an Undo over words typed since keeps those for `bringBack`.
 * - `end` (the composer closed) stops what's running and lets the session's snapshot go (`ai.composeEnd`).
 *
 * A reply's pill or Use (plan 339) lands here too, `linked` to its prepared row: taking the draft back to nothing (the
 * Undo) or deleting it gives the row back to the reader.
 */
export type WritePhase = "idle" | "reading" | "writing" | "waitingBody" | "failed";

export interface WriteState {
  phase: WritePhase;
  /** where the words show while it writes: the body's place, or the suggestion's card under it */
  into: "body" | "suggestion";
  /** what went wrong, in words (`failed`, `waitingBody`) */
  problem: string | null;
  /** said quietly under the body, nothing to do about it (a fill that left gaps as written) */
  notice: string | null;
  /** an Undo is there: the words it replaced can come back */
  canUndo: boolean;
  /** the words it last wrote stopped at the model's length: they're kept, and said to be cut off */
  cutOff: boolean;
  /** Improve's fuller email, beside the user's own until Use or ✕ */
  suggestion: string | null;
  /** how the body's words came: written (Shorter, Warmer, Formal follow) or filled (Fill again follows) */
  last: "write" | "fill" | null;
}

export interface WriteAsk {
  op: ComposeOp;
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

/** The streamed words as they're shown, a store of their own (read every frame by the one component that draws them) */
export interface WriteStream {
  text(): string;
  subscribe(listener: () => void): () => void;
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
  last: WriteState["last"];
}

/** A fill under way: the text it was asked over, its gaps, and each gap's words so far */
interface Filling {
  text: string;
  gaps: BodyGap[];
  words: string[];
}

export interface WriteOptions {
  uuid: () => string;
  /** runs `paint` before the next frame; returns how to cancel it */
  frame?: (paint: () => void) => () => void;
  /** a clock in ms for the pace (tests drive it) */
  clock?: () => number;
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

const IDLE: WriteState = { phase: "idle", into: "body", problem: null, notice: null, canUndo: false, cutOff: false, suggestion: null, last: null };

type Done = { text: string; subject: string | null; cutOff: boolean; fills?: (string | null)[] };

export class WriteSession {
  /** `ai.compose`'s session for this draft (`ai.composeEnd` lets it go) */
  readonly id: string;
  private s: WriteState = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly streamListeners = new Set<() => void>();
  private shown = "";
  readonly stream: WriteStream;
  private request: string | null = null;
  private streamed = "";
  private pace: Pace = PACE_START;
  private paced = false;
  private lastFrame = 0;
  /** the result, while what's left of the stream runs out */
  private landing: { done: Done; land: (done: Done) => void } | null = null;
  private filling: Filling | null = null;
  private cancelPaint: (() => void) | null = null;
  private off: (() => void) | null = null;
  private asked = false;
  private ended = false;
  private last: WriteAsk | null = null;
  private before: Before | null = null;
  /** the words it last put in the body */
  private written: string | null = null;
  /** the body as the last ask was made over it: Try Again over other words asks again from them (Codex's code review, 6) */
  private askedOver: string | null = null;
  /** the body Improve's suggestion was written for: Use over other words is refused (Codex's code review, 6) */
  private suggestionFor: Pick<DraftFields, "bodyText" | "accountId" | "sendAs"> | null = null;
  /** bodies read as a note for the AI (the fast model's verdict, or written from as one): Send asks before sending one (Codex's code review, 2) */
  private readonly notes = new Set<string>();
  /** the AI was there at some moment while this was open (`offered`) */
  private wasOffered = false;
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
    this.stream = {
      text: () => this.shown,
      subscribe: (l) => {
        this.streamListeners.add(l);
        return () => this.streamListeners.delete(l);
      },
    };
  }

  get state(): WriteState {
    return this.s;
  }

  /** reading or streaming: the body, Send, Close, From and Attach wait */
  get writing(): boolean {
    return this.s.phase === "writing" || this.s.phase === "reading";
  }

  /** the body is still what it wrote: the bar's refinements (or Fill again) are for it */
  get untouched(): boolean {
    return this.written !== null && this.draft.fields.bodyText === this.written;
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

  /**
   * The one button (plan 462 §2): what the body holds decides. False: not now (already writing, the composer closed, the
   * AI not offered, or nothing to write from).
   */
  press(now: WriteNow): boolean {
    if (!this.can(now)) return false;
    const d = this.draft.fields;
    const button = oneButton(d);
    if (!button) return false;
    if (button.act !== "read") {
      const read = readBody(d.bodyText, { limit: BODY_READ_MAX });
      return this.act(button.act === "improve" ? "expand" : button.act, read.gaps, now);
    }
    // the rules can't tell: the fast model reads what was typed (and nothing else) first; Stop drops its answer
    const read = readBody(d.bodyText, { limit: BODY_READ_MAX });
    const requestId = this.o.uuid();
    this.request = requestId;
    this.set({ ...this.base(), phase: "reading" });
    const text = d.bodyText.slice(0, WRITING_ONE_OFF_MAX * 4);
    const maybe = read.maybe.filter((g) => g.to <= text.length).slice(0, FILL_GAPS_MAX);
    const params = { requestId, text, maybe: maybe.map(({ from, to }) => ({ from, to })), accountId: d.accountId, ...(d.threadId !== null ? { threadId: d.threadId } : {}) };
    const settle = (verdict: BodyVerdict | null) => {
      if (this.request !== requestId || this.ended) return;
      this.request = null;
      this.set({ ...this.base() });
      // the body changed while it was read: nothing is written from words no longer there
      if (this.draft.fields.bodyText !== d.bodyText) return;
      const settled = settleBody({ ...read, maybe } as BodyRead, verdict);
      if (settled.action === "write") this.noteOf(d.bodyText);
      this.act(settled.action, settled.gaps, now);
    };
    this.rpc.call("ai.readDraft", params).then(
      (v) => settle({ kind: v.kind, gaps: v.gaps.filter((i) => Number.isInteger(i) && i >= 0 && i < maybe.length) }),
      () => settle(null),
    );
    return true;
  }

  /** what `press` settled on, run */
  private act(action: "oneTap" | "write" | "fill" | "expand", gaps: readonly BodyGap[], now: WriteNow): boolean {
    const body = this.draft.fields.bodyText;
    if (action === "oneTap") return this.write({ op: { kind: "oneTap" } }, now);
    if (action === "write") {
      this.noteOf(body);
      return this.write({ op: { kind: "note", note: body } }, now);
    }
    if (action === "fill") return this.write({ op: { kind: "fill", text: body, gaps: gaps.slice(0, FILL_GAPS_MAX).map(({ from, to }) => ({ from, to })) } }, now);
    return this.write({ op: { kind: "improve" } }, now);
  }

  /**
   * The bar's Shorter, Warmer, Formal: the suggestion while there is one, else the words it wrote, written again in that
   * tone. Never after a fill (its words are the user's, a few gaps aside).
   */
  refine(tone: WriteTone, now: WriteNow): boolean {
    const previous = this.s.suggestion ?? (this.s.last === "write" && this.untouched ? this.written : null);
    if (previous === null) return false;
    return this.write({ op: { kind: "refine", previous, tone } }, now);
  }

  /** Fill again: the gaps it left, read from the body as it is now */
  fillAgain(now: WriteNow): boolean {
    const read = readBody(this.draft.fields.bodyText, { limit: BODY_READ_MAX });
    if (!read.gaps.length) return false;
    return this.act("fill", read.gaps, now);
  }

  /** false: not now (already writing, the composer closed, or the AI isn't offered for this draft) */
  write(ask: WriteAsk, now: WriteNow): boolean {
    if (!this.can(now)) return false;
    const op = ask.op;
    this.last = ask;
    const requestId = this.o.uuid();
    const fields = this.draft.fields;
    this.askedOver = fields.bodyText;
    this.request = requestId;
    this.streamed = "";
    this.pace = PACE_START;
    this.paced = op.kind !== "fill";
    this.landing = null;
    this.asked = true;
    this.filling = op.kind === "fill" ? { text: op.text, gaps: op.gaps.map((g) => ({ ...g, text: op.text.slice(g.from, g.to) })), words: op.gaps.map(() => "") } : null;
    this.show(op.kind === "fill" ? op.text : "");
    this.listen();
    // Improve, and a refinement of its suggestion, write on the card; everything else in the body's place
    const into = op.kind === "improve" || (op.kind === "refine" && this.s.suggestion !== null) ? "suggestion" : "body";
    this.set({ ...this.base(), phase: "writing", into, suggestion: into === "suggestion" ? this.s.suggestion : null });
    const params = composeRequest(fields, { requestId, session: this.id, op, signature: now.signature, timezone: (this.o.timezone ?? localTimezone)(), ...(this.scope ? { scope: this.scope } : {}) });
    this.rpc.call("ai.compose", params).then(
      (result) => {
        if (this.request !== requestId) return;
        if (result.status === "waitingBody") {
          this.finish();
          return this.set({ ...this.base(), phase: "waitingBody", problem: t("aiDraft.downloading") });
        }
        if (op.kind === "fill") {
          this.finish();
          if (!sameDraftSender(fields, this.draft.fields)) return this.set({ ...this.base(), notice: t("aiDraft.fill.changed") });
          return this.landFill(op.text, result.fills ?? [], ask);
        }
        if (!result.text.trim()) {
          this.finish();
          return this.fail(t("errors.ai.draftFailed"));
        }
        // what's left of the stream runs out to the result's own text, then it lands
        this.landing = {
          done: { text: result.text, subject: result.subject, cutOff: result.stop === "length" },
          land: (done) => {
            if (!sameDraftSender(fields, this.draft.fields)) return this.set({ ...this.base(), suggestion: null, notice: t("aiDraft.senderChanged") });
            if (into === "suggestion") {
              this.suggestionFor = { bodyText: this.suggestionFor && op.kind === "refine" ? this.suggestionFor.bodyText : fields.bodyText, accountId: fields.accountId, sendAs: fields.sendAs };
              return this.set({ ...this.base(), suggestion: done.text, cutOff: done.cutOff });
            }
            if (!this.put(done.text, done.subject)) return this.fail(t("errors.ai.draftFailed"));
            this.set({ ...this.base(), canUndo: true, cutOff: done.cutOff, last: "write" });
            ask.written?.();
          },
        };
        this.schedule();
      },
      (error: unknown) => {
        if (this.request !== requestId) return;
        this.finish();
        const e = (error ?? {}) as { code?: string; message?: string; details?: { aiErrorKind?: AiErrorKind }; i18n?: { key: string; params?: Readonly<Record<string, string | number>> } };
        // stopped: nothing was written, and nothing's said
        if (e.code === "CANCELLED" || e.details?.aiErrorKind === "cancelled") return this.set({ ...this.base() });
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
    // words the ask carried (a note, a fill's text, a refinement of the body) changed since: asked again from the body as
    // it is now, never the old words (Codex's code review, 6)
    const kind = this.last.op.kind;
    if (this.askedOver !== null && this.draft.fields.bodyText !== this.askedOver && (kind === "oneTap" || kind === "note" || kind === "fill" || (kind === "refine" && this.s.suggestion === null))) {
      if (kind === "refine") {
        this.set({ ...this.base() });
        return false;
      }
      this.set({ ...this.base() });
      return this.press(now);
    }
    return this.write(this.last, now);
  }

  /** The AI was there while this was open: a note may have been typed for it, whatever became of the AI since (plan 505). */
  offered(): void {
    this.wasOffered = true;
  }

  /**
   * Whether this body is a note for the AI: read as one by the fast model or written from (plan 462 Codex 1, 2), or
   * reading as one here, if the AI was ever there to type it for: hidden or off since, Send still asks (plan 505, Codex's
   * code review, 2).
   */
  isNote(body: string): boolean {
    return this.notes.has(body.trim()) || (this.wasOffered && readBody(body, { limit: BODY_GLANCE_MAX }).kind === "instruction");
  }

  private noteOf(body: string): void {
    if (this.notes.size > 20) this.notes.clear();
    this.notes.add(body.trim());
  }

  /** Stop: the request ends (a read too, or a stream running out), and the draft stays as it was */
  stop(): void {
    const requestId = this.request;
    if (!requestId || !this.writing) return;
    this.finish();
    this.set({ ...this.base() });
    // a read too: the backend lets the fast model's request go (Codex's code review, 10)
    void this.rpc.call("ai.cancel", { requestId }).catch(() => {});
  }

  /** The failure or the wait read: back to the draft */
  dismiss(): void {
    if (this.s.phase === "failed" || this.s.phase === "waitingBody" || this.s.notice) this.set({ ...this.base(), phase: "idle", notice: null });
  }

  /** Improve's Use: its words in the body, with the Undo back to the user's own */
  useSuggestion(): boolean {
    const text = this.s.suggestion;
    if (text === null || this.writing || this.ended) return false;
    // written for other words than the body's now: it goes, and nothing is overwritten
    if (this.suggestionFor !== null && (this.draft.fields.bodyText !== this.suggestionFor.bodyText || !sameDraftSender(this.suggestionFor, this.draft.fields))) {
      this.set({ ...this.base(), suggestion: null });
      return false;
    }
    if (!this.put(text, null)) return false;
    this.set({ ...this.base(), suggestion: null, canUndo: true, last: "write" });
    this.last?.written?.();
    return true;
  }

  /** Improve's ✕, or the body changed under it: the suggestion goes, never saved nor recorded */
  dropSuggestion(): void {
    if (this.s.suggestion !== null && !this.writing) this.set({ ...this.base(), suggestion: null });
  }

  /**
   * Plan 144: Use's words, as they were written ahead (no request): in the body with the same Undo, recorded as written.
   */
  place(text: string): boolean {
    if (this.ended || this.writing || !text.trim()) return false;
    if (!this.put(text, null)) return false;
    this.set({ ...this.base(), canUndo: true, last: "write" });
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
    this.undone = edited ? { bodyText: d.bodyText, bodyHtml: d.bodyHtml, left: before.bodyText, subject, before, written: this.written, last: this.s.last } : null;
    this.before = null;
    this.written = null;
    this.set({ ...IDLE });
    if (!edited && !before.bodyText.trim() && this.link) {
      const back = this.link;
      this.link = null;
      back();
    }
    return { edited };
  }

  /** there's an edited Undo's words to bring back (the composer offers it in place, plan 462 Codex 6) */
  get canBringBack(): boolean {
    const u = this.undone;
    return !!u && !this.ended && !this.writing && !this.before && this.draft.fields.bodyText === u.left;
  }

  /**
   * After an edited Restore: the words typed over the AI's come back, its subject with them, and the Restore is offered
   * again. False once the draft has moved on (typed in, written again, or closed).
   */
  bringBack(): boolean {
    const u = this.undone;
    if (!u || !this.canBringBack) return false;
    const subject = u.subject && this.draft.fields.subject === u.subject.was ? { subject: u.subject.filled, subjectEdited: true } : {};
    if (!this.draft.edit({ bodyText: u.bodyText, bodyHtml: u.bodyHtml, ...subject })) return false;
    this.undone = null;
    this.before = u.before;
    this.written = u.written;
    this.set({ ...IDLE, canUndo: true, last: u.last });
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
    this.streamListeners.clear();
  }

  private can(now: WriteNow): boolean {
    return !this.ended && !this.writing && !this.draft.isFrozen && now.offered;
  }

  /** the state between runs: the Undo and the last way of writing kept, nothing said */
  private base(): WriteState {
    return { ...IDLE, canUndo: this.s.canUndo, last: this.untouched ? this.s.last : null, suggestion: this.s.suggestion };
  }

  private listen(): void {
    if (this.off) return;
    const offCompose = this.rpc.on("aiCompose", (delta) => {
      if (delta.requestId !== this.request || this.s.phase !== "writing" || this.filling) return;
      this.streamed += delta.text;
      this.schedule();
    });
    const offFill = this.rpc.on("aiFill", (delta) => {
      const f = this.filling;
      if (delta.requestId !== this.request || !f) return;
      const i = delta.gap - 1;
      if (i < 0 || i >= f.words.length) return;
      f.words[i] = delta.text;
      this.schedule();
    });
    this.off = () => (offCompose(), offFill());
  }

  /** a frame is asked for while there's something to show */
  private schedule(): void {
    if (this.cancelPaint) return;
    this.lastFrame = this.lastFrame || this.now();
    this.cancelPaint = (this.o.frame ?? defaultFrame)(() => {
      this.cancelPaint = null;
      this.paint();
    });
  }

  private paint(): void {
    if (this.s.phase !== "writing") return;
    const at = this.now();
    const dt = at - this.lastFrame;
    this.lastFrame = at;
    const f = this.filling;
    if (f) return this.show(previewFill(f));
    const land = this.landing;
    const target = land ? land.done.text : this.streamed;
    if (this.paced) {
      this.pace = paceStep(this.pace, target, dt, land !== null);
      this.show(shownOf(this.pace, target, land !== null));
    } else this.show(target);
    if (land && (!this.paced || paceDone(this.pace, target, true))) {
      this.finish();
      return land.land(land.done);
    }
    // more to let out: another frame; caught up with a stream that's paused (a word still arriving), none until the next
    // delta (Codex's code review, 11)
    if (land || (this.paced && this.pace.budget < target.length)) this.schedule();
    else this.lastFrame = 0;
  }

  /** A fill's result: each gap's words in place, in one edit, against the text it was asked over */
  private landFill(text: string, fills: (string | null)[], ask: WriteAsk): void {
    const op = ask.op.kind === "fill" ? ask.op : null;
    if (!op) return this.fail(t("errors.ai.draftFailed"));
    // the body changed while it filled: nothing lands on words no longer there
    if (this.draft.fields.bodyText !== text) return this.set({ ...this.base(), notice: t("aiDraft.fill.changed") });
    let out = text;
    let filled = 0;
    for (let i = op.gaps.length - 1; i >= 0; i--) {
      const words = fills[i];
      const g = op.gaps[i]!;
      if (!words?.trim()) continue;
      out = out.slice(0, g.from) + words + out.slice(g.to);
      filled++;
    }
    const left = op.gaps.length - filled;
    if (filled === 0) return this.set({ ...this.base(), notice: t("aiDraft.fill.none", { count: left }) });
    if (!this.put(out, null)) return this.fail(t("errors.ai.draftFailed"));
    this.set({ ...this.base(), canUndo: true, last: "fill", notice: left > 0 ? t("aiDraft.check.fillLeft", { count: left }) : null });
    ask.written?.();
  }

  private now(): number {
    return (this.o.clock ?? Date.now)();
  }

  private show(text: string | false): void {
    const next = text || "";
    if (next === this.shown) return;
    this.shown = next;
    for (const l of this.streamListeners) l();
  }

  private finish(): void {
    this.request = null;
    this.landing = null;
    this.filling = null;
    this.cancelPaint?.();
    this.cancelPaint = null;
    this.lastFrame = 0;
  }

  private fail(problem: string): void {
    this.set({ ...this.base(), phase: "failed", problem });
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

/** the text a fill was asked over, each gap showing its words so far (or as written, until they come) */
function previewFill(f: Filling): string {
  let out = f.text;
  for (let i = f.gaps.length - 1; i >= 0; i--) {
    const words = f.words[i];
    const g = f.gaps[i]!;
    if (words) out = out.slice(0, g.from) + words + out.slice(g.to);
  }
  return out;
}
