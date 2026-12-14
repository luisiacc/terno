import { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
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
}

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
  const mine = work.finally(() => settling.delete(mine));
  settling.add(mine);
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
const bump = (): void => {
  touched++;
  for (const l of listeners) l();
};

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
    const session = start.stored ? DraftSession.fromStored(rpc, start.stored, start.fields) : new DraftSession(rpc, start.fields);
    const write = new WriteSession(rpc, session, { uuid: () => globalThis.crypto.randomUUID() });
    // its writing holds the sheet: the host hears when it starts and ends
    write.subscribe(() => {
      if (current?.write === write) for (const l of listeners) l();
    });
    publish({ id: nextId++, session, write, problem: null, missing: start.missing, within: start.within });
    return true;
  },
  /** pulled down, or Close's Save: the draft kept (or gone, with nothing in it); back with why when it couldn't be stored */
  close(open: ComposerOpen): Promise<void> {
    // files being added hold it, whichever way it's asked to go (a pull the sheet refused still asks; Back on Android)
    if (current?.session !== open.session || held(open)) return Promise.resolve();
    publish(null);
    return settle(
      (async () => {
        const closed = await open.session.close();
        bump();
        if (closed !== "unsaved") {
          open.write.end(closed);
          return said(closed);
        }
        if (current === null) back(open, t("mobile.compose.notSaved"));
      })(),
    );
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
    publish(null);
    const closed = await open.session.close();
    bump();
    if (closed !== "unsaved") {
      open.write.end(closed);
      return true;
    }
    if (current === null) back(open, t("mobile.compose.notSaved"));
    return false;
  },
  /** Close's Delete Draft: back with why when it couldn't be deleted */
  discard(open: ComposerOpen): Promise<void> {
    if (current?.session !== open.session || held(open)) return Promise.resolve();
    publish(null);
    return settle(
      (async () => {
        const ok = await open.session.discard();
        bump();
        if (ok) {
          open.write.end("deleted");
          return said("deleted");
        }
        if (current === null) back(open, t("mobile.compose.notDeleted"));
      })(),
    );
  },
  /** sent or held: the session is done (`sendDraft` ended it) */
  sent(open: ComposerOpen): void {
    if (current?.session === open.session) publish(null);
    open.write.end("sent");
    bump();
  },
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
