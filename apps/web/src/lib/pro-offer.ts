import { proOfferEligible, type Price } from "@terno/core";
import { localeTag } from "@terno/i18n";
import { aiHidden } from "~/lib/ai";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import { noteCheckout } from "~/lib/first-run";
import { snack } from "~/lib/snack";
import { setApp, useApp, type AppState } from "~/state/app";

/** Plan 297: the sidebar box, once dismissed, never comes back (My Account stays the way in). */
export const PRO_BOX_KEY = "terno:pro-offer";

function readDismissed(): boolean {
  try {
    return localStorage.getItem(PRO_BOX_KEY) === "dismissed";
  } catch {
    return false;
  }
}

/**
 * Rev. 10: reactive, unlike the tips' marker: the window that dismisses hides it at once, another window hears the
 * storage event, and a profile whose storage throws keeps the choice for the session.
 */
export const useProBox = create<{ dismissed: boolean }>(() => ({ dismissed: readDismissed() }));

export function dismissProBox(): void {
  useProBox.setState({ dismissed: true });
  try {
    localStorage.setItem(PRO_BOX_KEY, "dismissed");
  } catch {
    // kept for this session only
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === PRO_BOX_KEY || e.key === null) useProBox.setState({ dismissed: readDismissed() });
  });
}

type OfferFields = Pick<AppState, "plan" | "settings" | "devAi" | "demo">;

/** Rev. 8 and 9: the one rule, read from the app's state (Dev mode's Pro AI on = the app already runs as Pro). Plan 505: nothing is offered while AI is hidden. */
export function offerEligible(s: OfferFields): boolean {
  return !aiHidden(s) && proOfferEligible({ state: s.plan, simulated: Boolean(s.devAi && s.settings?.devAi), demo: s.demo });
}

export function useProOffered(): boolean {
  return useApp(offerEligible);
}

/**
 * Plan 348: a purchase under way (a checkout open, paid and starting, or a sign-in asked again), which My Account carries
 * on: the sidebar box sends Get Pro there, and Pro's offer dialog closes when one starts.
 */
export const purchaseUnderway = (s: Pick<AppState, "plan">): boolean => (s.plan.purchase?.claim ?? "none") !== "none" || s.plan.purchase?.signInAgain === true;

/** Plan 432: what opened Pro's offer, for the keys to go back to (an object property: the React Compiler note on module lets) */
export const proOfferFrom: { focus: HTMLElement | null } = { focus: null };

/**
 * Plan 432: the one way to open Pro's offer dialog (the sidebar box, Dev Stuff, Ask's way in where its row isn't on
 * screen). `opener` is what the keys go back to; none given, what has them now.
 */
export function openProOffer(opener?: HTMLElement | null): void {
  const at = opener ?? document.activeElement;
  proOfferFrom.focus = at instanceof HTMLElement && at !== document.body ? at : null;
  setApp({ dialog: "proOffer" });
}

/** Pro's price as the user's language writes it ("$11.99", "11,99 US$"). */
export function proPrice(monthly: { amount: number; currency: string } | null): string {
  if (!monthly) return "";
  return new Intl.NumberFormat(localeTag(), { style: "currency", currency: monthly.currency, maximumFractionDigits: monthly.amount % 1 ? 2 : 0 }).format(monthly.amount);
}

/** Plan 307: how Pro is billed */
export type ProInterval = "month" | "year";

/** the checkout being opened: a second click while it is gets the same answer, never a second checkout */
let opening: Promise<string | null> | null = null;
/** plan 307 (Codex review #1): what the one opening sells (undefined: the pending one's); plan 308: and which plan */
let openingKey: string | undefined;

/**
 * Get Pro: the backend checks the rule again and opens the checkout in the browser. Null once opened, else why not.
 * Plan 307: monthly or yearly (the choice is locked while one opens, so the one in flight is the one chosen); none said
 * (Open checkout again): the one pending, whichever it sells.
 */
export function checkout(interval?: ProInterval, tier?: string, revision?: number | null, price?: Price | null): Promise<string | null> {
  const key = interval === undefined ? undefined : `${interval}|${tier ?? ""}|${revision ?? ""}`;
  // another interval or plan asked while one opens (a click elsewhere): it waits for that one, then opens its own, never takes its answer
  if (opening && openingKey !== key) return opening.then(() => checkout(interval, tier, revision, price));
  openingKey = key;
  // plan 308 (Codex code review #1): with the plans' revision this window showed, and the price it showed
  opening ??= client.call("plan.checkout", { ...(interval ? { interval } : {}), ...(tier ? { tier } : {}), ...(revision != null ? { revision } : {}), ...(price ? { price } : {}) }).then(
    () => {
      // plan 501: one opened again (no interval) stays whoever's it was
      if (interval) noteCheckout();
      return null;
    },
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  ).finally(() => {
    opening = null;
  });
  return opening;
}

/** Get Pro from the main window, where a refusal is a snack. */
export async function getPro(interval?: ProInterval, tier?: string, revision?: number | null, price?: Price | null): Promise<void> {
  const error = await checkout(interval, tier, revision, price);
  if (error) snack.error(error);
}
