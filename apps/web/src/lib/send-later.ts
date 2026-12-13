import { create } from "zustand";

/**
 * What Send later asked for (plan 94): a time, and for a reply (plan 435) whether a reply that comes first stops it.
 * Taken as it was picked, through every question Send may ask before it goes.
 */
export interface Later {
  at: number;
  unlessReply?: boolean;
}

/**
 * Plan 435: a draft that can wait for an answer: a reply, still in its conversation (sent from another account it has
 * none: Terno would never see the answer there)
 */
export const canWaitForReply = (d: { mode: string; inReplyToMessageId?: number | null; threadId: number | null }): boolean =>
  (d.mode === "reply" || d.mode === "replyAll") && d.inReplyToMessageId != null && d.threadId !== null;

/** Plan 435: "Don't send if they reply", remembered on this device (off, the default, isn't stored). */
const STORAGE_KEY = "terno:send-unless-reply";

export function loadUnlessReply(storage: Pick<Storage, "getItem"> | null = local()): boolean {
  try {
    return storage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveUnlessReply(on: boolean, storage: Pick<Storage, "setItem" | "removeItem"> | null = local()): void {
  try {
    if (on) storage?.setItem(STORAGE_KEY, "1");
    else storage?.removeItem(STORAGE_KEY);
  } catch {
    // private mode: remembered for this session only
  }
}

/** the switch's state, read once (no work until the picker opens: localStorage is synchronous and tiny) */
export const useUnlessReply = create<{ on: boolean }>(() => ({ on: loadUnlessReply() }));
export function setUnlessReply(on: boolean): void {
  useUnlessReply.setState({ on });
  saveUnlessReply(on);
}

/** localStorage, if this context has one (reading the global itself can throw) */
function local(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
