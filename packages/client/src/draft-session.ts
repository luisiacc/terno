import type { Draft } from "@terno/core/rpc";
import { nothingTyped, recipients, type DraftFields } from "./draft-fields";
import type { RpcLike } from "./rpc";

/**
 * Plan 397 §4: one composer's draft, kept as `drafts.save` keeps it (Neon's review, 5). Framework-free on `RpcLike`.
 *
 * - It's saved once the user has written something (a reply only prefilled isn't), after `QUIET_MS` without typing and
 *   at most `MAX_WAIT_MS` after the first unsaved edit, one save at a time; edits made during a save go in the next.
 * - Every save names the draft it continues (`id`, `generation`, `baseRevision`); the store answers with the draft as
 *   kept, which the session adopts: a stale `baseRevision` comes back as a new draft, and from then on it's that one.
 * - `null` means the draft is gone (sent or discarded on another device): the text stays, nothing is saved over it,
 *   and `saveAsNew()` keeps it as a new draft. `BAD_REQUEST` (too long) is never retried until the next edit; any other
 *   failure is retried with a backoff.
 * - `flush()` resolves once everything typed so far is stored (true), or can't be now (false). Send flushes first:
 *   `compose.hold` needs the stored revision, and holds the draft still meanwhile (`freeze`): what's checked is what's
 *   stored and sent (Astra's step 4 review, 1). `close()` flushes, or discards a draft with nothing typed in it; one
 *   that couldn't be stored stays open to edits and retries (review, 2).
 */
export type DraftState = "clean" | "dirty" | "saving" | "saved" | "error" | "refused" | "gone";

export interface DraftIdentity {
  id: number;
  generation: string;
  revision: number;
}

export const QUIET_MS = 600;
export const MAX_WAIT_MS = 5_000;
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/** What `drafts.save` takes for these fields, continuing `identity` (none: a new draft) */
export function saveParams(d: DraftFields, identity: DraftIdentity | null) {
  return {
    ...(identity ? { id: identity.id, generation: identity.generation, baseRevision: identity.revision } : {}),
    accountId: d.accountId,
    threadId: d.threadId,
    mode: d.mode,
    to: recipients(d.toText, d.auto.to),
    cc: recipients(d.ccText, d.auto.cc),
    bcc: recipients(d.bccText, d.auto.bcc),
    subject: d.subject,
    subjectEdited: d.subjectEdited,
    bodyText: d.bodyText,
    bodyHtml: d.bodyHtml,
    attachments: d.attachments ?? [],
    quotedText: d.quotedText,
    includeQuote: d.includeQuote,
    replyContext: d.replyContext ?? null,
    inReplyToMessageId: d.inReplyToMessageId,
    forwardOfMessageId: d.forwardOfMessageId,
    showSourceContext: d.showSourceContext ?? false,
    uiState: d.uiState,
    // plan 210 (iteration 4): only a forward keeps one
    ...(d.mode === "forward" && { handoff: d.handoff ?? null }),
    // plan 545: original forward files removed by the user (only when known)
    ...(d.mode === "forward" && d.forwardExcluded !== undefined && { forwardExcluded: d.forwardExcluded }),
    sendAs: d.sendAs ?? null,
    signature: d.signature ?? null,
  };
}

const code = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

export class DraftSession {
  private d: DraftFields;
  private identity: DraftIdentity | null;
  private state: DraftState;
  /** bumped by every edit; `savedRev`: the edit the store has */
  private localRev = 0;
  private savedRev = 0;
  private inflight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirtySince: number | null = null;
  private attempts = 0;
  private closed = false;
  private frozen = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly rpc: RpcLike,
    fields: DraftFields,
    stored: DraftIdentity | null = null,
    private readonly now: () => number = Date.now,
  ) {
    this.d = fields;
    this.identity = stored;
    this.state = stored ? "saved" : "clean";
  }

  /** A stored draft, reopened (Drafts, a reader's draft) */
  static fromStored(rpc: RpcLike, draft: Draft, fields: DraftFields): DraftSession {
    return new DraftSession(rpc, fields, draft.generation ? { id: draft.id, generation: draft.generation, revision: draft.revision } : null);
  }

  get fields(): DraftFields {
    return this.d;
  }

  get status(): DraftState {
    return this.state;
  }

  /** the stored draft this is (null: not stored yet) */
  get stored(): DraftIdentity | null {
    return this.identity;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** held still while it's sent: edits are refused until `thaw` (a send that didn't go) */
  freeze(): void {
    this.frozen = true;
  }

  thaw(): void {
    this.frozen = false;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  /** false: refused (closed, or held while it's sent) */
  edit(patch: Partial<DraftFields>): boolean {
    if (this.closed || this.frozen) return false;
    this.d = { ...this.d, ...patch };
    this.localRev++;
    // a refused save waits for an edit; a gone draft waits for saveAsNew
    if (this.state !== "gone") this.set("dirty");
    this.schedule();
    return true;
  }

  /**
   * An edit Send itself makes to the draft it holds still (plan 385 §5: its signature's pictures become its files before
   * the last save). False once it's closed.
   */
  editHeld(patch: Partial<DraftFields>): boolean {
    if (this.closed) return false;
    const frozen = this.frozen;
    this.frozen = false;
    try {
      return this.edit(patch);
    } finally {
      this.frozen = frozen;
    }
  }

  /**
   * What's on screen stored even untouched: a message a link filled in, or Send on a reply as it was prefilled. A draft
   * already stored, or with edits pending, has nothing more to do (review, 6).
   */
  materialize(): void {
    if (this.identity || this.pending() || this.state === "gone" || this.closed) return;
    this.localRev++;
    this.set("dirty");
  }

  /** The store refused the stored revision (changed or gone elsewhere): what's on screen is kept as a new draft by `saveAsNew` (review, 11) */
  lose(): void {
    this.set("gone");
  }

  /** a gone draft (sent or discarded elsewhere) kept as a new one, with what's on screen */
  saveAsNew(): Promise<boolean> {
    if (this.state !== "gone") return this.flush();
    this.identity = null;
    this.localRev++;
    this.set("dirty");
    return this.flush();
  }

  /** Everything typed so far stored (true), or not now (false: failed, refused, gone) */
  async flush(): Promise<boolean> {
    this.clearTimer();
    // each round stores the edits made before it; one made during a save goes in the next
    for (let rounds = 0; rounds < 4; rounds++) {
      if (this.inflight) await this.inflight;
      if (this.state === "gone" || this.state === "refused") return false;
      if (!this.pending()) return this.state !== "error";
      await this.save();
      if (this.state === "error") return false;
    }
    return !this.pending();
  }

  /**
   * The composer closes: a draft with nothing typed in it goes ("discarded", its stored copy deleted), else it's
   * stored ("kept"), or couldn't be now ("unsaved": the store keeps the last save; the session retries no more).
   */
  async close(): Promise<"discarded" | "kept" | "unsaved"> {
    this.clearTimer();
    if (nothingTyped(this.d)) {
      this.closed = true;
      if (this.inflight) await this.inflight.catch(() => {});
      await this.discardStored().catch(() => {});
      return "discarded";
    }
    this.materialize();
    const ok = await this.flush();
    if (!ok) {
      // still the only copy of what's written: open to edits, and retried (review, 2)
      if (this.state === "error") this.schedule();
      return "unsaved";
    }
    this.closed = true;
    this.clearTimer();
    return "kept";
  }

  /**
   * The draft is thrown away (the composer's Delete Draft): only the revision this session stored, never a newer one
   * saved elsewhere. False when it couldn't be (that newer revision, or a failure): the draft stays, open (review, 4).
   */
  async discard(): Promise<boolean> {
    this.clearTimer();
    if (this.inflight) await this.inflight.catch(() => {});
    try {
      await this.discardStored();
    } catch {
      return false;
    }
    this.closed = true;
    this.clearTimer();
    return true;
  }

  /** The draft went (sent, or held to send): nothing more is saved */
  sent(): void {
    this.closed = true;
    this.clearTimer();
  }

  /** an edit not yet stored (a prefilled reply nobody touched has none: it isn't saved) */
  private pending(): boolean {
    return this.localRev > this.savedRev;
  }

  private async discardStored(): Promise<void> {
    const stored = this.identity;
    if (!stored) return;
    await this.rpc.call("drafts.delete", { id: stored.id, generation: stored.generation, revision: stored.revision });
  }

  private schedule(): void {
    if (this.closed || this.state === "gone") return;
    const now = this.now();
    if (this.dirtySince === null) this.dirtySince = now;
    const wait = Math.max(0, Math.min(QUIET_MS, this.dirtySince + MAX_WAIT_MS - now));
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, wait);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private save(): Promise<void> {
    if (this.inflight) return this.inflight;
    if (!this.pending() || this.state === "gone") return Promise.resolve();
    const rev = this.localRev;
    const sent = this.identity;
    this.dirtySince = null;
    this.set("saving");
    const run = this.rpc.call("drafts.save", saveParams(this.d, sent)).then(
      (saved) => {
        this.inflight = null;
        this.attempts = 0;
        if (!saved) {
          this.set("gone");
          return;
        }
        this.identity = { id: saved.id, generation: saved.generation ?? "", revision: saved.revision };
        this.savedRev = rev;
        if (this.localRev === rev) this.set("saved");
        else {
          this.set("dirty");
          // edits made while it saved: their own save, at once if the wait is already past
          if (!this.closed) this.schedule();
        }
      },
      (error: unknown) => {
        this.inflight = null;
        if (code(error) === "BAD_REQUEST") {
          this.set("refused");
          return;
        }
        this.set("error");
        if (this.closed) return;
        const delay = RETRY_MS[Math.min(this.attempts++, RETRY_MS.length - 1)]!;
        this.clearTimer();
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.save();
        }, delay);
      },
    );
    this.inflight = run;
    return run;
  }

  private set(state: DraftState): void {
    if (this.state === state) return;
    this.state = state;
    for (const l of this.listeners) l();
  }
}
