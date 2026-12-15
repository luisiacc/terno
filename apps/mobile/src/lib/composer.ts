import type { DraftFields } from "@terno/client/draft-fields";
import { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import type { AskedAt } from "@terno/client/send-later";
import type { Account } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { WriteSession } from "./ai-write";
import { composeStart, type ComposeRequest } from "./compose-open";

/**
 * Plan 397 §4: the phone's one composer, a sheet over everything (ui/composer's host). Opening it makes the draft's
 * session (`DraftSession`: saved as the user writes). Closing says what became of the draft (`sayWith`: the host's
 * snack). The sheet goes as it's pulled down, but a draft that couldn't be stored comes back with why, never lost
 * (Astra's step 4 review, 2); so does one Delete couldn't delete (4). A composer already open is kept first, its draft
 * stored, and stays if it can't be; one being sent is never replaced (1). Plan 380 §5: each has its Write with AI
 * (`write`); while it writes, the composer can't be closed, replaced or put away, and its end lets the AI's session go.
 */
export interface ComposerOpen {
  id: number;
  session: DraftSession;
  /** Write with AI for this draft (plan 380 §5) */
  write: WriteSession;
  /** said at its top: why it's back, or what it can't carry */
  problem: string | null;
  /** a forward's files that aren't on this phone, so won't go with it (review, 7) */
  missing: string[];
  /** the space it was opened in: its From offers that space's accounts (plan 382, Astra's review, 7) */
  within: readonly number[] | null;
  /**
   * plan 448: the time Ask's sentence asked it to go at. Exact, Send itself schedules it (said under the bar); a guess
   * is only the first of Send later's times. Never sent on its own.
   */
  asked: AskedAt | null;
}

/** Plan 448: what Ask's task opening came to: opened, a draft the conversation already has (left as it is), or nothing */
export type TaskOpened = "opened" | { exists: Draft } | "noAccount" | "busy" | "failed" | "left";

/** a draft the conversation already has: on the thread, or answering or forwarding one of its messages */
export const draftOnConversation = (drafts: readonly Draft[], threadId: number, messageIds: readonly number[]): Draft | null =>
  drafts.find((d) => d.threadId === threadId || [d.inReplyToMessageId, d.forwardOfMessageId, d.replyContext?.sourceId].some((id) => id != null && messageIds.includes(id))) ?? null;

export type Closed = "discarded" | "kept" | "deleted" | "sent";

let current: ComposerOpen | null = null;
let nextId = 1;
/** bumped by every close, send and delete: the lists of drafts read again (review, 5) */
let touched = 0;
const listeners = new Set<() => void>();
const publish = (c: ComposerOpen | null) => {
  current = c;
  busy = false;
  attaching = false;
  for (const l of listeners) l();
};
let said: (closed: Closed) => void = () => {};
/**
 * Closes and deletes still storing: each can bring its composer back, so a switch and the next open wait for all of them
 * (Astra's plan 379 reviews: one at a time, a second close hid the first).
 */
const settling = new Set<Promise<void>>();
const settle = (work: Promise<void>): Promise<void> => {
  const mine = work.finally(() => {
    settling.delete(mine);
    // the reader's answers wait for this (plan 462, Codex's code review 9)
    if (!settling.size) for (const l of listeners) l();
  });
  settling.add(mine);
  for (const l of listeners) l();
  return mine;
};
const settled = async (): Promise<void> => {
  while (settling.size) await Promise.all(settling);
};
/** the open composer is sending: it can't be pulled down or put away (review, 1) */
let busy = false;
/** the open composer's files are being added: it can't be pulled down or put away until they're in (plan 379 §8) */
let attaching = false;
/** the open composer's AI is writing in it: nothing closes it until it's done or stopped (plan 380 §5) */
const writing = (): boolean => current?.write.writing ?? false;
/** what's held now: a send, files on their way, or the AI writing */
const held = (open: ComposerOpen): boolean => open.session.isFrozen || attaching || open.write.writing;

const back = (open: ComposerOpen, problem: string): void => publish({ ...open, id: nextId++, problem });

/** the composer opened: its draft's session and its Write, the sheet's from now */
function begin(rpc: RpcLike, start: NonNullable<ReturnType<typeof composeStart>>, o: { asked?: AskedAt | null; problem?: string | null } = {}): void {
  const session = start.stored ? DraftSession.fromStored(rpc, start.stored, start.fields) : new DraftSession(rpc, start.fields);
  const write = new WriteSession(rpc, session, { uuid: () => globalThis.crypto.randomUUID() });
  // its writing holds the sheet: the host hears when it starts and ends
  write.subscribe(() => {
    if (current?.write === write) for (const l of listeners) l();
  });
  publish({ id: nextId++, session, write, problem: o.problem ?? null, missing: start.missing, within: start.within, asked: o.asked ?? null });
}
const bump = (): void => {
  touched++;
  for (const l of listeners) l();
};

/** what an open composer finishes before its draft is stored, whichever way it closes (plan 462, Codex's code review 3) */
const finishing = new WeakMap<object, () => void>();
const finish = (open: ComposerOpen): void => finishing.get(open.session)?.();

export const composer = {
  /**
   * false: nothing opened (no account, the conversation's is gone, or the one open can't be put away now). `idle`: only
   * while no composer is open once any closing has settled (an Undo's or Edit message's draft never takes the place of
   * one the user is writing: plan 449, Codex review 4)
   */
  async open(rpc: RpcLike, req: ComposeRequest, accounts: readonly Account[], within: readonly number[] | null = null, o: { idle?: boolean } = {}): Promise<boolean> {
    const start = composeStart(req, accounts, within);
    if (!start) return false;
    await settled();
    const before = current;
    if (before && o.idle) return false;
    if (before) {
      if (held(before)) return false;
      finish(before);
      const closed = await before.session.close();
      if (current !== before) return false;
      if (closed === "unsaved") {
        back(before, t("mobile.compose.notSaved"));
        return false;
      }
      before.write.end(closed);
      bump();
      said(closed);
    }
    begin(rpc, start);
    return true;
  },
  /**
   * Plan 448: Ask's task opens a composer only while none is open (it never takes the place of one the user is writing),
   * and a reply or forward (`createOnly`) never over a draft the conversation already has: that one's returned, left as
   * it is (Codex 8). A drafts list that can't be read opens nothing. `say`: what the composer says at its top as it
   * opens (a reply's people who aren't the one asked for). `still`: the landing is still Ask's, asked after every wait
   * (`left` when it isn't: Codex's code review, 2). A composer opened and closed while the drafts were read may have
   * left one on the conversation: they're read again (8).
   */
  async openTask(rpc: RpcLike, req: ComposeRequest, accounts: readonly Account[], within: readonly number[] | null, o: { asked: AskedAt | null; createOnly?: { threadId: number; messageIds: readonly number[] }; say?: (fields: DraftFields) => string | null; still?: () => boolean }): Promise<TaskOpened> {
    const still = o.still ?? (() => true);
    const start = composeStart(req, accounts, within);
    if (!start) return "noAccount";
    await settled();
    if (!still()) return "left";
    if (current) return "busy";
    for (let reads = 0; o.createOnly; reads++) {
      const seen = composer.generation();
      const drafts = await rpc.call("drafts.list", {}).catch(() => null);
      if (!still()) return "left";
      if (!drafts) return "failed";
      const exists = draftOnConversation(drafts, o.createOnly.threadId, o.createOnly.messageIds);
      if (exists) return { exists };
      // one opened meanwhile (or a close still settling) is the user's
      await settled();
      if (!still()) return "left";
      if (current) return "busy";
      if (composer.generation() === seen) break;
      if (reads >= 2) return "busy";
    }
    begin(rpc, start, { asked: o.asked, problem: o.say?.(start.fields) ?? null });
    return "opened";
  },
  /** pulled down, or Close's Save: the draft kept (or gone, with nothing in it); back with why when it couldn't be stored */
  close(open: ComposerOpen): Promise<void> {
    // files being added hold it, whichever way it's asked to go (a pull the sheet refused still asks; Back on Android)
    if (current?.session !== open.session || held(open)) return Promise.resolve();
    finish(open);
    // closing before it's gone: nothing hears a composer gone with nothing storing (Codex's round 2, 5)
    const storing = settle(
      (async () => {
        await Promise.resolve();
        const closed = await open.session.close();
        bump();
        if (closed !== "unsaved") {
          open.write.end(closed);
          return said(closed);
        }
        if (current === null) back(open, t("mobile.compose.notSaved"));
      })(),
    );
    publish(null);
    return storing;
  },
  /**
   * Before another mailbox opens (plan 379 §1, Neon 5): the open draft saved and closed, so nothing of this mailbox comes
   * back in the next. False, with the composer back and why, when it couldn't be saved or a send is under way.
   */
  async putAway(): Promise<boolean> {
    await settled();
    const open = current;
    if (!open) return true;
    if (busy || held(open)) return false;
    finish(open);
    let kept = false;
    const storing = settle(
      (async () => {
        await Promise.resolve();
        const closed = await open.session.close();
        bump();
        if (closed !== "unsaved") {
          open.write.end(closed);
          kept = true;
          return;
        }
        if (current === null) back(open, t("mobile.compose.notSaved"));
      })(),
    );
    publish(null);
    await storing;
    return kept;
  },
  /** Close's Delete Draft: back with why when it couldn't be deleted */
  discard(open: ComposerOpen): Promise<void> {
    if (current?.session !== open.session || held(open)) return Promise.resolve();
    const storing = settle(
      (async () => {
        await Promise.resolve();
        const ok = await open.session.discard();
        bump();
        if (ok) {
          open.write.end("deleted");
          return said("deleted");
        }
        if (current === null) back(open, t("mobile.compose.notDeleted"));
      })(),
    );
    publish(null);
    return storing;
  },
  /** sent or held: the session is done (`sendDraft` ended it) */
  sent(open: ComposerOpen): void {
    if (current?.session === open.session) publish(null);
    open.write.end("sent");
    bump();
  },
  /**
   * Plan 462 §3: what the composer on screen finishes before its draft is stored, whichever way it closes (Close, a pull
   * down, Back, another composer, another mailbox): dictation's words heard so far go in. The returned function lets go.
   */
  beforeClose(open: ComposerOpen, run: () => void): () => void {
    finishing.set(open.session, run);
    return () => {
      if (finishing.get(open.session) === run) finishing.delete(open.session);
    };
  },
  /** a close or delete is still storing its draft */
  closing: (): boolean => settling.size > 0,
  current: (): ComposerOpen | null => current,
  busy: (): boolean => busy,
  attaching: (): boolean => attaching,
  writing,
  setAttaching(open: ComposerOpen, now: boolean): void {
    if (current?.session !== open.session || attaching === now) return;
    attaching = now;
    for (const l of listeners) l();
  },
  setBusy(open: ComposerOpen, now: boolean): void {
    if (current?.session !== open.session || busy === now) return;
    busy = now;
    for (const l of listeners) l();
  },
  /** which composer is open now: an Undo that comes back late reopens its draft only if the user hasn't moved on (review, 12) */
  generation: (): number => (current ? current.id : -nextId),
  touched: (): number => touched,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** what closing says (set once, by the host) */
  sayWith(fn: (closed: Closed) => void): void {
    said = fn;
  },
};
