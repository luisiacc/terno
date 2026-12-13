import { create } from "zustand";

/**
 * Plan 446: the time a sentence asked a draft to go at ("send Sam a thank-you tomorrow at 10"). Once writing ends, Send
 * itself schedules it (ask446-r01: it sent at once beside the time asked); Send now, in Send later, forgets it first. It
 * never sends on its own, and a time gone by is no longer offered (it would send at once). Session only, a handful of
 * drafts.
 */
export const useSendAtAsked = create<{ byKey: Readonly<Record<string, number>> }>(() => ({ byKey: {} }));

const KEEP = 16;

export function askSendAt(key: string, at: number): void {
  const entries = Object.entries(useSendAtAsked.getState().byKey).filter(([k]) => k !== key);
  useSendAtAsked.setState({ byKey: Object.fromEntries([...entries, [key, at]].slice(-KEEP)) });
}

export function forgetSendAt(key: string): void {
  const { byKey } = useSendAtAsked.getState();
  if (!(key in byKey)) return;
  const { [key]: _, ...rest } = byKey;
  useSendAtAsked.setState({ byKey: rest });
}

/** The time asked, while it's still ahead: what Send schedules for this draft. */
export function offeredSendAt(key: string, now = Date.now()): number | undefined {
  const at = useSendAtAsked.getState().byKey[key];
  return at !== undefined && at > now ? at : undefined;
}
