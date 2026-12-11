import { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { composeStart, type ComposeRequest } from "./compose-open";

/**
 * Plan 377 §4: the phone's one composer, a sheet over everything (ui/composer's host). Opening it makes the draft's
 * session (`DraftSession`: saved as the user writes). Closing says what became of the draft (`sayWith`: the host's
 * snack). The sheet goes as it's pulled down, but a draft that couldn't be stored comes back with why, never lost
 * (Astra's step 4 review, 2); so does one Delete couldn't delete (4). A composer already open is kept first, its draft
 * stored, and stays if it can't be; one being sent is never replaced (1).
 */
export interface ComposerOpen {
  id: number;
  session: DraftSession;
  /** said at its top: why it's back, or what it can't carry */
  problem: string | null;
  /** a forward's files that aren't on this phone, so won't go with it (review, 7) */
  missing: string[];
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
/** a close or delete still storing: a switch waits for it, as it can bring the composer back (Astra's plan 379 review) */
let settling: Promise<void> | null = null;
const settle = (work: Promise<void>): Promise<void> => {
  const mine = work.finally(() => {
    if (settling === mine) settling = null;
  });
  settling = mine;
  return mine;
};
/** the open composer is sending: it can't be pulled down or put away (review, 1) */
let busy = false;
/** the open composer's files are being added: it can't be pulled down or put away until they're in (plan 379 §8) */
let attaching = false;

const back = (open: ComposerOpen, problem: string): void => publish({ ...open, id: nextId++, problem });
const bump = (): void => {
  touched++;
  for (const l of listeners) l();
};

export const composer = {
  /** false: nothing opened (no account, the conversation's is gone, or the one open can't be put away now) */
  async open(rpc: RpcLike, req: ComposeRequest, accounts: readonly Account[]): Promise<boolean> {
    const start = composeStart(req, accounts);
    if (!start) return false;
    const before = current;
    if (before) {
      if (before.session.isFrozen) return false;
      const closed = await before.session.close();
      if (current !== before) return false;
      if (closed === "unsaved") {
        back(before, t("mobile.compose.notSaved"));
        return false;
      }
      bump();
      said(closed);
    }
    const session = start.stored ? DraftSession.fromStored(rpc, start.stored, start.fields) : new DraftSession(rpc, start.fields);
    publish({ id: nextId++, session, problem: null, missing: start.missing });
    return true;
  },
  /** pulled down, or Close's Save: the draft kept (or gone, with nothing in it); back with why when it couldn't be stored */
  close(open: ComposerOpen): Promise<void> {
    if (current?.session !== open.session || open.session.isFrozen) return Promise.resolve();
    publish(null);
    return settle(
      (async () => {
        const closed = await open.session.close();
        bump();
        if (closed !== "unsaved") return said(closed);
        if (current === null) back(open, t("mobile.compose.notSaved"));
      })(),
    );
  },
  /**
   * Before another mailbox opens (plan 379 §1, Neon 5): the open draft saved and closed, so nothing of this mailbox comes
   * back in the next. False, with the composer back and why, when it couldn't be saved or a send is under way.
   */
  async putAway(): Promise<boolean> {
    while (settling) await settling;
    const open = current;
    if (!open) return true;
    if (busy || attaching || open.session.isFrozen) return false;
    publish(null);
    const closed = await open.session.close();
    bump();
    if (closed !== "unsaved") return true;
    if (current === null) back(open, t("mobile.compose.notSaved"));
    return false;
  },
  /** Close's Delete Draft: back with why when it couldn't be deleted */
  discard(open: ComposerOpen): Promise<void> {
    if (current?.session !== open.session || open.session.isFrozen) return Promise.resolve();
    publish(null);
    return settle(
      (async () => {
        const ok = await open.session.discard();
        bump();
        if (ok) return said("deleted");
        if (current === null) back(open, t("mobile.compose.notDeleted"));
      })(),
    );
  },
  /** sent or held: the session is done (`sendDraft` ended it) */
  sent(open: ComposerOpen): void {
    if (current?.session === open.session) publish(null);
    bump();
  },
  current: (): ComposerOpen | null => current,
  busy: (): boolean => busy,
  attaching: (): boolean => attaching,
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
