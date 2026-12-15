import { proOfferEligible, type ApplePurchase, type AppleSubmitResult, type AppleSubmitState, type PlanState } from "@terno/core";
import { t } from "@terno/i18n";
import type { RpcLike } from "./rpc";

/**
 * Plan 372, framework-free for every host that sells through the App Store: Terno Pro bought with StoreKit 2. A purchase
 * is made ready on Terno's server first (its token binds StoreKit's transaction to it), StoreKit's sheet buys it, and the
 * signed transaction goes to Terno's server through the backend; StoreKit finishes it only on the server's final word
 * (revision 10). Every other transaction (a renewal, Ask to Buy approved later, one from another device, one a quit
 * left unfinished) goes the same way through `followTransactions`, at the app's root.
 */

/** how long one App Store purchase of Pro lasts (plan 461: each its own product, in one subscription group) */
export type AppleInterval = "month" | "year";

/**
 * Terno Pro, monthly and yearly, as App Store Connect sells them (Terno's server checks the same ids: cloud-protocol's
 * APPLE_PRO_PRODUCTS)
 */
export const APPLE_PRO_PRODUCT_IDS: Readonly<Record<AppleInterval, string>> = { month: "app.terno.pro.monthly", year: "app.terno.pro.yearly" };

/** the period each product must have, so a product set up wrong in App Store Connect is never sold as the other */
const PERIOD_UNIT: Record<AppleInterval, string> = { month: "month", year: "year" };

/**
 * Whether My Account offers Pro through the App Store: as the desktop offers it (`proOfferEligible`: a server, Free, no
 * paid purchase waiting), never in the sample mail, never by a dev run's stand-in (it sells no App Store purchase), and
 * only where StoreKit is there. The backend's plan.applePrepare refuses the same.
 */
export function appleOffered(state: PlanState | undefined, o: { demo: boolean; storeKit: boolean }): boolean {
  return !!state && o.storeKit && !o.demo && !state.offer.standIn && proOfferEligible({ state, simulated: false, demo: o.demo });
}

/**
 * Plan 385 §4 (Astra's review, 6–7; Neon's, 4): what My Account shows of Pro's App Store offer, only as far as the app can
 * tell the cases apart:
 * - `sample`: the sample mail. Pro is shown, never sold (plan 347): what it adds and StoreKit's price, and the way to your
 *   own mail, where the same card sells. Nothing to buy or restore here.
 *   Without StoreKit (Android) it's the same card with no price (Astra's review of §1–4, 2).
 * - `sell`: offered (`appleOffered`): Get Pro and Restore Purchases, with StoreKit's price; `missing` when StoreKit has no
 *   such product or can't be reached, said in one line.
 * - `noStore`: it would be sold, but this device has no in-app purchase (Android), said in one line.
 * - `closed`: Terno's server sells no plan right now (its catalog is empty or off), said in one line.
 * - `confirming`: a paid purchase is being confirmed (Pro's own Starting row says so).
 * - `none`: nothing to offer here: Pro already, no server in this build, or a dev run's stand-in.
 */
export type AppleOfferView = { kind: "sample"; price: string | null } | { kind: "sell"; price: string | null; missing: boolean } | { kind: "noStore" } | { kind: "closed" } | { kind: "confirming" } | { kind: "none" };

export function appleOfferView(state: PlanState | undefined, o: { demo: boolean; storeKit: boolean }, store: Pick<ApplePurchaseState, "products" | "missing"> | null): AppleOfferView {
  const price = o.storeKit ? (store?.products.month?.displayPrice ?? null) : null;
  if (o.demo) return { kind: "sample", price };
  if (appleOffered(state, o)) return { kind: "sell", price, missing: !price && !!store?.missing };
  if (!o.storeKit && appleOffered(state, { demo: false, storeKit: true })) return { kind: "noStore" };
  if (!state?.purchase || state.offer.standIn || state.plan.tier === "pro") return { kind: "none" };
  if (state.purchase.claim === "paid") return { kind: "confirming" };
  return !state.offer.available || state.offer.tiers.length === 0 ? { kind: "closed" } : { kind: "none" };
}

/** a transaction as StoreKit hands it out: its id (to finish it) and its signed JWS (what Terno's server verifies) */
export interface StoreTransaction {
  id: string;
  jws: string;
}

export type StorePurchase = { kind: "purchased"; transaction: StoreTransaction } | { kind: "pending" } | { kind: "cancelled" };

/** the product as the App Store sells it here, in the user's currency */
export interface StoreProduct {
  id: string;
  displayPrice: string;
  periodValue?: number;
  periodUnit?: string;
  /** plan 461: the price as a plain decimal ("94.99"), its ISO currency, and the storefront's locale (BCP 47) */
  price?: string;
  currency?: string;
  locale?: string;
}

/** StoreKit, as the host's native module gives it */
export interface AppleStore {
  /** the products StoreKit sells here of those asked for, in one request (plan 461) */
  products(ids: string[]): Promise<StoreProduct[]>;
  purchase(productId: string, appAccountToken: string): Promise<StorePurchase>;
  unfinished(): Promise<StoreTransaction[]>;
  /** the subscriptions this Apple ID holds now (Restore) */
  current(): Promise<StoreTransaction[]>;
  /** Restore only: the App Store asked again (it may ask for the Apple ID's password) */
  sync(): Promise<void>;
  finish(id: string): Promise<void>;
  /** Transaction.updates while the app runs; gives back how to stop */
  onTransaction(listener: (transaction: StoreTransaction) => void): () => void;
}

/**
 * Astra's review, 12: a Restore that hasn't had every subscription's final answer yet, kept by the host (the phone's
 * keychain) so it survives a quit. While it's set, each drain reads the current subscriptions again and sends them,
 * never asking the App Store again (`sync` stays on the person's own Restore). A host without one just doesn't retry.
 */
export interface RestoreMark {
  get(): Promise<boolean>;
  set(on: boolean): Promise<void>;
}

/** the backend's half: a purchase made ready, a transaction sent */
export interface AppleVia {
  prepare(interval: AppleInterval): Promise<ApplePurchase>;
  submit(jws: string, restore?: boolean): Promise<AppleSubmitResult>;
}

export function appleVia(rpc: RpcLike): AppleVia {
  return {
    prepare: (interval) => rpc.call("plan.applePrepare", { interval }),
    submit: (jws, restore) => rpc.call("plan.appleSubmit", { jws, ...(restore ? { restore } : {}) }),
  };
}

/** one transaction sent; finished when the answer is final. A failure to send is kept for the next time, as `later` */
async function settle(store: AppleStore, via: AppleVia, transaction: StoreTransaction, restore = false): Promise<AppleSubmitState> {
  let answer: AppleSubmitResult;
  try {
    answer = await via.submit(transaction.jws, restore);
  } catch {
    return "later";
  }
  if (answer.finish) await store.finish(transaction.id).catch(() => {});
  return answer.state;
}

/**
 * What the person sees after Get Pro or Restore Purchases:
 * - `pro`: Pro is theirs (it starts here as a purchase on terno.app does)
 * - `pending`: waiting for approval (Ask to Buy, a bank's check); it arrives by itself when approved
 * - `later`: bought, and Terno's server will hear of it when it can be reached (the transaction is kept and sent again)
 * - `linked`: the subscription is another Terno account's: sign in to that one
 * - `ended`: the App Store says it's over (expired or refunded)
 * - `none`: Restore found nothing to restore
 * - `refused`: Terno's server can't take it (another app's, a test purchase where none are taken)
 */
export type AppleOutcome = "pro" | "pending" | "later" | "linked" | "ended" | "none" | "refused";

export interface ApplePurchaseState {
  /**
   * each product as the App Store shows it here; null until read, or when StoreKit has no such product (plan 461: a
   * yearly one missing leaves monthly sold)
   */
  products: Record<AppleInterval, StoreProduct | null>;
  /** the monthly product was looked for and isn't sold here (not configured, or no App Store) */
  missing: boolean;
  busy: "buy" | "restore" | null;
  outcome: AppleOutcome | null;
  /** what went wrong, in the backend's or StoreKit's words */
  error: string | null;
}

export interface ApplePurchaseFlow {
  state(): ApplePurchaseState;
  /** reads the products' prices (on My Account opening) */
  load(): Promise<void>;
  /** Get Pro for the length chosen (monthly unless said): made ready, StoreKit's sheet, sent, finished */
  buy(interval?: AppleInterval): Promise<void>;
  /** Restore Purchases: the App Store synced, each subscription sent with Restore */
  restore(): Promise<void>;
  /** the screen went: nothing more is published */
  dispose(): void;
}

/** the product for `interval` among those StoreKit gave, only with its id and its period (one month, one year) */
function soldAs(sold: StoreProduct[], interval: AppleInterval): StoreProduct | null {
  const p = sold.find((s) => s.id === APPLE_PRO_PRODUCT_IDS[interval]);
  if (!p || typeof p.displayPrice !== "string" || !p.displayPrice) return null;
  // a subscription of exactly one month or one year (Codex review #6: none said is no subscription, never sold as one)
  return p.periodUnit === PERIOD_UNIT[interval] && p.periodValue === 1 ? p : null;
}

/**
 * Plan 461: the yearly product's sums beside the monthly one, in the storefront's own locale and currency (as StoreKit's
 * displayPrice is), each rounded to that currency's own minor unit: a month of the yearly price, and what a year of it
 * saves against twelve months. Null where they can't be worked out (no yearly product, no numbers, two currencies) or
 * where it saves nothing.
 */
export function appleYearlySums(products: Record<AppleInterval, StoreProduct | null>): { perMonth: string; save: string } | null {
  const { month, year } = products;
  const m = Number(month?.price), y = Number(year?.price);
  if (!month || !year || !year.currency || month.currency !== year.currency || !Number.isFinite(m) || !Number.isFinite(y) || m <= 0 || y <= 0) return null;
  let money: Intl.NumberFormat;
  try {
    money = new Intl.NumberFormat(year.locale || undefined, { style: "currency", currency: year.currency });
  } catch {
    return null;
  }
  const save = m * 12 - y;
  return save > 0 ? { perMonth: money.format(y / 12), save: money.format(save) } : null;
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** what a transaction's answer means to the person (`active` is Pro; `later` is a purchase made, its word to come) */
const OUTCOME: Record<AppleSubmitState, AppleOutcome> = { active: "pro", ended: "ended", linked: "linked", refused: "refused", later: "later" };
/** Restore's outcome over several subscriptions: the best news first */
const RANK: AppleOutcome[] = ["pro", "linked", "later", "ended", "refused"];

/** a mark that can't be read or written is the same as none: the restore still goes now */
const quietly = <T>(p: Promise<T> | undefined, fallback: T): Promise<T> => (p ?? Promise.resolve(fallback)).catch(() => fallback);

/**
 * The subscriptions the Apple ID holds now, each sent as a Restore's. The mark is set before anything is sent and
 * cleared only when every one has a final answer (one kept for later keeps it set). Null: none held.
 */
async function restoreHeld(store: AppleStore, via: AppleVia, mark: RestoreMark | undefined, heard?: (state: AppleSubmitState) => void): Promise<AppleSubmitState[] | null> {
  const held = await store.current();
  if (!held.length) {
    await quietly(mark?.set(false), undefined);
    return null;
  }
  await quietly(mark?.set(true), undefined);
  const answers: AppleSubmitState[] = [];
  for (const transaction of held) {
    const answer = await settle(store, via, transaction, true);
    heard?.(answer);
    answers.push(answer);
  }
  if (!answers.includes("later")) await quietly(mark?.set(false), undefined);
  return answers;
}

export function createApplePurchase(store: AppleStore, via: AppleVia, publish: (state: ApplePurchaseState) => void, o: { mark?: RestoreMark } = {}): ApplePurchaseFlow {
  let state: ApplePurchaseState = { products: { month: null, year: null }, missing: false, busy: null, outcome: null, error: null };
  let live = true;
  /** one gate for Get Pro and Restore (two taps never make two purchases) */
  let working = false;
  const set = (next: Partial<ApplePurchaseState>) => {
    state = { ...state, ...next };
    if (live) publish(state);
  };
  const run = async (busy: "buy" | "restore", work: () => Promise<AppleOutcome | null>) => {
    if (!live || working) return;
    working = true;
    set({ busy, outcome: null, error: null });
    try {
      const outcome = await work();
      set({ busy: null, outcome });
    } catch (error) {
      set({ busy: null, error: said(error) });
    } finally {
      working = false;
    }
  };

  return {
    state: () => state,
    async load() {
      try {
        const sold = await store.products([APPLE_PRO_PRODUCT_IDS.month, APPLE_PRO_PRODUCT_IDS.year]);
        const products = { month: soldAs(sold, "month"), year: soldAs(sold, "year") };
        set({ products, missing: !products.month });
      } catch {
        set({ products: { month: null, year: null }, missing: true });
      }
    },
    buy: (interval = "month") =>
      run("buy", async () => {
        // plan 461: never a yearly purchase StoreKit didn't show a price for, nor one where monthly isn't sold (as the offer)
        if (interval === "year" && (!state.products.year || !state.products.month)) throw new Error(t("errors.pro.yearlyUnavailable"));
        const ready = await via.prepare(interval);
        const bought = await store.purchase(ready.productId, ready.appAccountToken);
        if (bought.kind === "cancelled") return null;
        if (bought.kind === "pending") return "pending";
        return OUTCOME[await settle(store, via, bought.transaction)];
      }),
    restore: () =>
      run("restore", async () => {
        await store.sync();
        const answers = await restoreHeld(store, via, o.mark);
        if (!answers) return "none";
        const outcomes = answers.map((a) => OUTCOME[a]);
        return RANK.find((r) => outcomes.includes(r)) ?? "none";
      }),
    dispose() {
      live = false;
    },
  };
}

/**
 * The app's root: every transaction StoreKit hasn't finished is sent now, and each one Transaction.updates brings while
 * the app runs. One at a time, each id once at a time; one not taken (unreachable) stays unfinished for `drain`, which the
 * host calls again on a wake. A Restore that didn't get every answer (`mark`, Astra's review 12) is sent again on each
 * drain until it does: its subscriptions are already finished, so nothing else would. `onAnswer` hears each answer.
 */
export function followTransactions(store: AppleStore, via: AppleVia, o: { onAnswer?: (state: AppleSubmitState) => void; mark?: RestoreMark } = {}): { drain(): Promise<void>; stop(): void } {
  let live = true;
  const sending = new Set<string>();
  let chain: Promise<void> = Promise.resolve();
  const send = (transaction: StoreTransaction): Promise<void> => {
    if (!live || sending.has(transaction.id)) return chain;
    sending.add(transaction.id);
    chain = chain.then(async () => {
      try {
        // settled whether or not anyone hears the answer (an optional call skips its arguments)
        const answer = await settle(store, via, transaction);
        if (live) o.onAnswer?.(answer);
      } finally {
        sending.delete(transaction.id);
      }
    });
    return chain;
  };
  const off = store.onTransaction((transaction) => void send(transaction));
  /** one Restore's retry at a time */
  let restoring: Promise<unknown> | null = null;
  const drain = async () => {
    let waiting: StoreTransaction[] = [];
    try {
      waiting = await store.unfinished();
    } catch {
      // StoreKit didn't answer: nothing to send now
    }
    await Promise.all(waiting.map(send));
    if (!live || restoring || !(await quietly(o.mark?.get(), false))) return;
    restoring = restoreHeld(store, via, o.mark, (answer) => {
      if (live) o.onAnswer?.(answer);
    })
      .catch(() => {})
      .finally(() => (restoring = null));
    await restoring;
  };
  return {
    drain,
    stop() {
      live = false;
      off();
    },
  };
}
