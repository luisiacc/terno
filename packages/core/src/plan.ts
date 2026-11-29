/**
 * Plan 297: which plan this install is on, and whether Pro can be offered here. One answer for every surface (setup's
 * last step, the sidebar box, Settings → My Account) and for the backend's checkout.
 */

/** What the user pays for. Only a verified entitlement makes it Pro (plan 298). */
export type Plan = { tier: "free" } | { tier: "pro"; renews: boolean; periodEnd: number | null };

/**
 * Whether this build can sell Pro (plan 297 rev. 3 and 7, plan 298): Terno's server is configured. Off in release builds
 * until it's deployed; on where a local build or a test points the backend at one.
 */
export interface ProOffer {
  available: boolean;
  /** the monthly price, formatted where it's shown (never written into a string) */
  monthly: { amount: number; currency: string } | null;
  /** plan 307: the yearly price, where it can be bought */
  yearly: { amount: number; currency: string } | null;
}

export const NO_PRO_OFFER: ProOffer = { available: false, monthly: null, yearly: null };

/** Pro's price until plan 85's catalog serves it (decision 12). */
export const PRO_MONTHLY = { amount: 15, currency: "USD" } as const;
/** Plan 307: Pro billed yearly, $12 a month (the owner, 2026-11-28) */
export const PRO_YEARLY = { amount: 144, currency: "USD" } as const;

/**
 * Plan 298: a purchase on this install, as far as the app knows: none, a checkout opened and not yet paid, or paid and
 * waiting for the user to confirm who they are (a code to the owner's address) before it becomes Pro.
 */
export type ClaimState = "none" | "pending" | "paid";

/** Plan 298: what the windows need of the purchase and the Terno account it belongs to. Never a secret or an id. */
export interface Purchase {
  claim: ClaimState;
  /** the Terno account's address Pro is linked to, once signed in */
  account: string | null;
  /** rev. 5: the linked account isn't this install's owner any more: Pro stops until the owner signs in */
  signInAgain: boolean;
  /** rev. 7: the user said yes to Terno AI; nothing goes to the relay before it */
  aiConsent: boolean;
}

export const NO_PURCHASE: Purchase = { claim: "none", account: null, signInAgain: false, aiConsent: false };

/** What the backend tells a window, in `Bootstrap` and on `plan`. */
export interface PlanState {
  plan: Plan;
  offer: ProOffer;
  /** plan 298: absent where this build has no cloud (nothing can be bought) */
  purchase?: Purchase;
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
  // plan 298: a paid purchase is confirmed, never bought again
  return c.state.offer.available && c.state.plan.tier === "free" && c.state.purchase?.claim !== "paid" && !c.simulated && !c.demo;
}
