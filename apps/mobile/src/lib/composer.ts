import { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
import { composeStart, type ComposeRequest } from "./compose-open";

/**
 * Plan 377 §4: the phone's one composer, a sheet over everything (ui/composer's host). Opening it makes the draft's
 * session (`DraftSession`: saved as the user writes); a composer already open is kept first, its draft saved, as
 * pulling it down does. Closing says what became of the draft (`onClosed`: the host's snack).
 */
export interface ComposerOpen {
  id: number;
  session: DraftSession;
}

export type Closed = "discarded" | "kept" | "unsaved" | "deleted" | "sent";

let current: ComposerOpen | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const publish = (c: ComposerOpen | null) => {
  current = c;
  for (const l of listeners) l();
};
let said: (closed: Closed) => void = () => {};

export const composer = {
  /** false: nothing to write from (no account, or the conversation's is gone) */
  open(rpc: RpcLike, req: ComposeRequest, accounts: readonly Account[]): boolean {
    const start = composeStart(req, accounts);
    if (!start) return false;
    const before = current;
    if (before) void before.session.close().then(said);
    const session = start.stored ? DraftSession.fromStored(rpc, start.stored, start.fields) : new DraftSession(rpc, start.fields);
    publish({ id: nextId++, session });
    return true;
  },
  /** pulled down, or Cancel's Save: the draft kept (or gone, with nothing in it) */
  async close(open: ComposerOpen): Promise<void> {
    if (current !== open) return;
    publish(null);
    said(await open.session.close());
  },
  /** Cancel's Delete Draft */
  async discard(open: ComposerOpen): Promise<void> {
    if (current !== open) return;
    publish(null);
    await open.session.discard();
    said("deleted");
  },
  /** sent or held: the session is done (`sendDraft` ended it) */
  sent(open: ComposerOpen): void {
    if (current === open) publish(null);
  },
  current: (): ComposerOpen | null => current,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** what closing says (set once, by the host) */
  sayWith(fn: (closed: Closed) => void): void {
    said = fn;
  },
};
