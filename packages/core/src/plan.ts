/**
 * Plan 297: which plan this install is on, and whether Pro can be offered here. One answer for every surface (setup's
 * last step, the sidebar box, Settings → My Account) and for the backend's checkout.
 */

/**
 * What the user pays for. Only a verified entitlement makes it Pro (plan 298). Plan 308: every paid tier is `pro` here
 * (each runs Terno AI), and says which it is: `tierId` from Terno's catalog, its `name` where the catalog words it (null:
 * the app's own, "Pro"), and how it's billed where an upgrade keeps that (`interval`, a Creem subscription only).
 */
export type Plan = { tier: "free" } | { tier: "pro"; renews: boolean; periodEnd: number | null; tierId: string; name: string | null; interval: "month" | "year" | null; store?: PlanStore };

/**
 * Plan 372: where a paid Pro was bought, so the windows say where it's managed: Apple's own subscriptions (bought on the
 * iPhone), or the website's (terno.app's checkout). Null: given by Terno, nothing to manage. Absent: an app from before.
 */
export type PlanStore = "apple" | "web" | null;

/** Plan 372: what the phone needs to buy Pro through StoreKit: the product, and the purchase's token on Terno's server. */
export interface ApplePurchase {
  appAccountToken: string;
  productId: string;
}

/**
 * Plan 372 revision 10: what Terno's server made of one App Store transaction. `finish` says StoreKit may finish it (a
 * final answer); a transaction not finished is sent again on the next start. Pro now or not (`active`, `ended`), another
 * Terno account's (`linked`: sign in to that one), refused for good (`refused`: another app's, another environment's),
 * or not heard yet (`later`: unreachable, or no purchase for it here yet).
 */
export type AppleSubmitState = "active" | "ended" | "linked" | "refused" | "later";
export interface AppleSubmitResult {
  finish: boolean;
  state: AppleSubmitState;
}

/** A price, formatted where it's shown (never written into a string). */
export interface Price {
  amount: number;
  currency: string;
}

/**
 * Plan 308: one of Terno's plans as the catalog on Terno's server sells it now. Words in the user's language, or null
 * where the app has its own (Pro: its name and the six things it does, in the app's catalog).
 */
export interface OfferTier {
  id: string;
  rank: number;
  name: string | null;
  tagline: string | null;
  benefits: string[] | null;
  monthly: Price | null;
  yearly: Price | null;
}

/**
 * Whether this build can sell Pro (plan 297 rev. 3 and 7, plan 298): Terno's server is configured. Off in release builds
 * until it's deployed; on where a local build or a test points the backend at one. Plan 308: what it sells is Terno's
 * catalog (the last one read, else the built-in Pro), lowest first; `revision` is the catalog's (null: the built-in one),
 * sent with a checkout so a plan or a price that changed since is never bought unseen.
 */
export interface ProOffer {
  available: boolean;
  tiers: OfferTier[];
  revision: number | null;
  /** plan 347: sold by a dev run's local stand-in, not Terno's server (so a dev demo can simulate a purchase) */
  standIn?: boolean;
}

export const NO_PRO_OFFER: ProOffer = { available: false, tiers: [], revision: null };

/** Pro's price before the catalog (plan 308) is read. Plan 459 (the owner, 2026-12-14): $11.99, the App Store's too. */
export const PRO_MONTHLY = { amount: 11.99, currency: "USD" } as const;
/** Plan 307: Pro billed yearly; plan 459: $94.99 (about $7.92 a month) */
export const PRO_YEARLY = { amount: 94.99, currency: "USD" } as const;
/** Plan 308: the tier every app sold before the catalog, and the one sold when none has been read */
export const PRO_TIER_ID = "pro";
export const BUILT_IN_PRO: OfferTier = { id: PRO_TIER_ID, rank: 10, name: null, tagline: null, benefits: null, monthly: PRO_MONTHLY, yearly: PRO_YEARLY };

/**
 * Plan 298: a purchase on this install, as far as the app knows: none, a checkout opened and not yet paid, or paid and
 * not yet Pro on this Mac (plan 344: being started, or waiting for an email account to be connected).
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
  /**
   * Plan 344: Pro just started from a purchase on this Mac and its welcome hasn't been seen: when it started, which is
   * also what `plan.welcomeSeen` acknowledges (a newer purchase's welcome is never cleared by an older one's)
   */
  welcome?: number;
}

export const NO_PURCHASE: Purchase = { claim: "none", account: null, signInAgain: false, aiConsent: false };

/** What the backend tells a window, in `Bootstrap` and on `plan`. */
export interface PlanState {
  plan: Plan;
  offer: ProOffer;
  /** plan 298: absent where this build has no cloud (nothing can be bought) */
  purchase?: Purchase;
  /**
   * Plan 308: for a Pro subscriber, the next plan up the catalog sells in their billing interval (Upgrade in My Account,
   * the upgrade prompt, the AI pause's note); absent when there's none or it can't be changed to from here.
   */
  upgrade?: OfferTier;
  /** plan 308: Terno's server suggested it (this month's AI use is past the amount the owner set) and it wasn't dismissed */
  suggestUpgrade?: boolean;
  /** the owner (2026-11-29): when this month's Terno AI allowance renews, where it's known (ms) */
  aiRenews?: number;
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
  // plan 298: a paid purchase is confirmed, never bought again; plan 308: a catalog that sells nothing offers nothing
  // plan 347: a demo never sells, except a dev run's simulated Pro (its local stand-in: no server, no money)
  return c.state.offer.available && c.state.offer.tiers.length > 0 && c.state.plan.tier === "free" && c.state.purchase?.claim !== "paid" && !c.simulated && (!c.demo || c.state.offer.standIn === true);
}
