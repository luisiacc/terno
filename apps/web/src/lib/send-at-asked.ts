import { create } from "zustand";

/**
 * Plan 446: the time a sentence asked a draft to go at ("send Sam a thank-you tomorrow at 10"). Send later offers it
 * first once writing ends; it never sends on its own, and Schedule looks at the clock again (a past time would send at
 * once). Session only, a handful of drafts.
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
