import { haptic } from "./haptics";

interface TabNavigation {
  isFocused(): boolean;
  getState(): { routes: readonly { key: string; state?: { index?: number } }[] };
}

/**
 * Plan 437 §13: a tab chosen in the tab bar (What matters, Mail, Ask) is felt, never heard, as the router hears the
 * press. The tab already in front tapped again pops its stack to the top, which is felt as going back (§7, §12): not
 * twice. At its top it's still felt (Ask closes its chat then). A disabled tab refused natively isn't. Arriving on Ask
 * by its button is remembered for Ask's field (`arrivedOnAsk`).
 */
export function tabPressed(navigation: TabNavigation, route: { key: string; name: string }, prevented: boolean | undefined): void {
  if (prevented) return;
  const depth = navigation.getState().routes.find((r) => r.key === route.key)?.state?.index ?? 0;
  const inFront = navigation.isFocused();
  if (inFront && depth > 0) return;
  haptic.tab();
  // from another tab, onto Ask's own page: a source read left open over it keeps its place, as does Back to it later
  // (Codex's code review of §13, 2); tapped again in front, Ask's page focuses its field itself
  if (route.name === "ask" && !inFront && depth === 0) arrived = Date.now();
}

/** the press's arrival counts this long: Ask's page is in front at once after it (mounted then if it wasn't) */
export const ARRIVAL = 600;
let arrived = -Infinity;

/**
 * Plan 437 §13 (the owner, 2026-12-13: "on the ask ai box, it needs to autofocus the input right away"): whether Ask's
 * page, now in front, came by the Ask button just now; told once. Kept here, not by the page, so a page mounted by the
 * press, or whose navigation is replaced as it first shows, still hears it (Codex's code review of §13, 1).
 */
export function arrivedOnAsk(): boolean {
  const yes = Date.now() - arrived < ARRIVAL;
  arrived = -Infinity;
  return yes;
}
