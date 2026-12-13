import { create } from "zustand";

/**
 * Plan 446: the time a sentence asked a draft to go at ("send Sam a thank-you tomorrow at 10"). Once writing ends, Send
 * itself schedules it (ask446-r01: it sent at once beside the time asked); Send now, in Send later, forgets it first. It
 * never sends on its own, and a time gone by is no longer offered (it would send at once). A guessed time (`exact`
 * false: the weekend's Saturday, "at 10" read as morning) is only offered in Send later, never what Send does (Codex
 * review). Session only, a handful of drafts.
 */
export interface AskedSendAt {
  at: number;
  exact: boolean;
}

export const useSendAtAsked = create<{ byKey: Readonly<Record<string, AskedSendAt>> }>(() => ({ byKey: {} }));

const KEEP = 16;

export function askSendAt(key: string, at: AskedSendAt): void {
  const entries = Object.entries(useSendAtAsked.getState().byKey).filter(([k]) => k !== key);
  useSendAtAsked.setState({ byKey: Object.fromEntries([...entries, [key, at]].slice(-KEEP)) });
}

export function forgetSendAt(key: string): void {
  const { byKey } = useSendAtAsked.getState();
  if (!(key in byKey)) return;
  const { [key]: _, ...rest } = byKey;
  useSendAtAsked.setState({ byKey: rest });
}

/** The time asked, while it's still ahead and the words named it exactly: what Send schedules for this draft. */
export function offeredSendAt(key: string, now = Date.now()): number | undefined {
  const asked = useSendAtAsked.getState().byKey[key];
  return asked?.exact && asked.at > now ? asked.at : undefined;
}
