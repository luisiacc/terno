import { create } from "zustand";

export { canWaitForReply, type Later } from "@terno/client/send-later";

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
