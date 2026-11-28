/**
 * Plan 297: which plan this install is on, and whether Pro can be offered here. One answer for every surface (setup's
 * last step, the sidebar box, Settings → My Account) and for the backend's checkout.
 */

/** What the user pays for. Only plan 50's verified token makes it Pro; until that exists it is always Free. */
export type Plan = { tier: "free" } | { tier: "pro"; renews: boolean; periodEnd: number | null };

/**
 * Whether this build can sell Pro (plan 297 rev. 3 and 7): a checkout is configured. Off in release builds until plan
 * 50's server and Terno AI exist; on where a local build, a test or the rating harness points it at a checkout.
 */
export interface ProOffer {
  available: boolean;
  /** the monthly price, formatted where it's shown (never written into a string) */
  monthly: { amount: number; currency: string } | null;
}

export const NO_PRO_OFFER: ProOffer = { available: false, monthly: null };

/** Pro's price until plan 85's catalog serves it (decision 12). */
export const PRO_MONTHLY = { amount: 15, currency: "USD" } as const;

/** What the backend tells a window, in `Bootstrap`. */
export interface PlanState {
  plan: Plan;
  offer: ProOffer;
}

export const FREE_PLAN: PlanState = { plan: { tier: "free" }, offer: NO_PRO_OFFER };

/**
 * Hosts Pro's checkout may open (plan 297 rev. 4): HTTPS on Terno's site or the merchant of record, and loopback for
 * tests' fake checkout. Anything else is refused before it reaches the browser.
 */
export function checkoutUrlAllowed(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (url.protocol === "http:") return host === "127.0.0.1" || host === "localhost";
  if (url.protocol !== "https:") return false;
  return host === "terno.app" || host.endsWith(".terno.app") || host === "creem.io" || host.endsWith(".creem.io");
}

export interface ProOfferContext {
  state: PlanState;
  /** Dev mode's Pro AI is on: the app already runs as Pro will, so nothing offers it (rev. 8) */
  simulated: boolean;
  demo: boolean;
}

/**
 * Plan 297 rev. 9: the one rule for showing Pro's offer and for starting a checkout. No Terno account is needed: the setup
 * offers Pro before the first account (the owner, 2026-11-28), and the purchase is matched to the Terno account when it
 * connects (plan 50).
 */
export function proOfferEligible(c: ProOfferContext): boolean {
  return c.state.offer.available && c.state.plan.tier === "free" && !c.simulated && !c.demo;
}
