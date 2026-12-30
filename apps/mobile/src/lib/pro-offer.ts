import type { Key } from "@terno/i18n";

/**
 * Plan 421: the Pro offer's words, framework-free. It leads with the problem: the person's own unread count where there's
 * one worth naming (the desktop's sidebar box names it from 20, plan 334), else the sample's. Free has no AI, so a count of
 * what needs them is only ever the sample's.
 */

/** from this many unread the offer names the person's own count */
export const OWN_COUNT_FROM = 20;

export type OfferTitle = { kind: "own"; count: number } | { kind: "sample" };

/** the title's count: the person's own Inbox unread (null before there's mail, or in the sample mail) */
export function offerTitle(unread: number | null): OfferTitle {
  return unread !== null && unread >= OWN_COUNT_FROM ? { kind: "own", count: unread } : { kind: "sample" };
}

/** the count the sample's title names */
export const SAMPLE_COUNT = 43;

/** plan 584: what Pro does, a few words each, in the order they give way (the last first) when the page is short */
export const OFFER_BENEFITS = ["mobile.pro.offer.promise", "mobile.pro.offer.summary", "mobile.pro.offer.ask"] as const satisfies readonly Key[];

/**
 * How many of the benefits fit the room left between the title and the buttons (the page never scrolls at the default text
 * size): the first ones whose heights, with the gap before each after the first, add up within `room`. Unmeasured
 * heights count as not fitting.
 */
export function benefitsThatFit(room: number, heights: readonly (number | undefined)[], gap: number): number {
  let used = 0;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (h === undefined) return i;
    used += h + (i > 0 ? gap : 0);
    if (used > room) return i;
  }
  return heights.length;
}

type OfferWhy = "mobile.pro.closed" | "mobile.pro.apple.missing" | "mobile.onboarding.pro.received" | "mobile.pro.apple.later" | "mobile.pro.sample.note";

/** what the offer's buttons can do, from `appleOfferView` and StoreKit's state (setup and Settings alike) */
export interface OfferButtons {
  /**
   * Get Pro shows: StoreKit gave a price, and Pro is sold here (or a purchase runs, whatever the plan says meanwhile);
   * plan 461: kept, not pressable, while a Restore runs that started with it showing (`shownAtRestore`), whatever the
   * plan says meanwhile, so the page doesn't change under it
   */
  getPro: boolean;
  /** StoreKit's price is still being read */
  waiting: boolean;
  /** why there's nothing to buy, in one line */
  why: OfferWhy | null;
}

/**
 * `place`: a purchase being confirmed says so in each place's words: setup has no mail yet ("Add your mail to start Pro"),
 * Settings has (Astra's code review, 6)
 */
export function offerButtons(view: { kind: string; missing?: boolean }, price: string | null, busy: "buy" | "restore" | null, place: "setup" | "settings", shownAtRestore = false): OfferButtons {
  const getPro = price !== null && (busy === "buy" || (busy === "restore" && shownAtRestore) || (busy === null && view.kind === "sell"));
  const waiting = view.kind === "sell" && !price && !view.missing;
  const why: OfferWhy | null =
    getPro || busy ? null : view.kind === "closed" ? "mobile.pro.closed" : view.kind === "sell" && view.missing ? "mobile.pro.apple.missing" : view.kind === "confirming" ? (place === "setup" ? "mobile.onboarding.pro.received" : "mobile.pro.apple.later") : view.kind === "sample" ? "mobile.pro.sample.note" : null;
  return { getPro, waiting, why };
}

/**
 * Plan 584: setup's way on, so the step always has one filled button: quiet under Get Pro (or while its price is read),
 * filled where there's nothing to buy. Pro already on, or a purchase being confirmed, never reads "without Pro"; while a purchase runs
 * its words stay as they were.
 */
export function setupWayOn(view: { kind: string }, isPro: boolean, { getPro, waiting }: OfferButtons): { label: "common.continue" | "mobile.onboarding.pro.skip"; filled: boolean } {
  return { label: !getPro && (isPro || view.kind === "confirming") ? "common.continue" : "mobile.onboarding.pro.skip", filled: !getPro && !waiting };
}
