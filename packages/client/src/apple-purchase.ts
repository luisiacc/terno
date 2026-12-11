import { proOfferEligible, type ApplePurchase, type AppleSubmitResult, type AppleSubmitState, type PlanState } from "@terno/core";
import type { RpcLike } from "./rpc";

/**
 * Plan 372, framework-free for every host that sells through the App Store: Terno Pro bought with StoreKit 2. A purchase
 * is made ready on Terno's server first (its token binds StoreKit's transaction to it), StoreKit's sheet buys it, and the
 * signed transaction goes to Terno's server through the backend; StoreKit finishes it only on the server's final word
 * (revision 10). Every other transaction (a renewal, Ask to Buy approved later, one from another device, one a quit
 * left unfinished) goes the same way through `followTransactions`, at the app's root.
 */

/** Terno Pro, monthly, as App Store Connect sells it (Terno's server checks the same id: cloud-protocol's APPLE_PRO_PRODUCT) */
export const APPLE_PRO_PRODUCT_ID = "app.terno.pro.monthly";

/**
 * Whether My Account offers Pro through the App Store: as the desktop offers it (`proOfferEligible`: a server, Free, no
 * paid purchase waiting), never in the sample mail, never by a dev run's stand-in (it sells no App Store purchase), and
 * only where StoreKit is there. The backend's plan.applePrepare refuses the same.
 */
export function appleOffered(state: PlanState | undefined, o: { demo: boolean; storeKit: boolean }): boolean {
  return !!state && o.storeKit && !o.demo && !state.offer.standIn && proOfferEligible({ state, simulated: false, demo: o.demo });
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
}

/** StoreKit, as the host's native module gives it */
export interface AppleStore {
  product(id: string): Promise<StoreProduct | null>;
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

/** the backend's half: a purchase made ready, a transaction sent */
export interface AppleVia {
  prepare(): Promise<ApplePurchase>;
  submit(jws: string, restore?: boolean): Promise<AppleSubmitResult>;
}

export function appleVia(rpc: RpcLike): AppleVia {
  return {
    prepare: () => rpc.call("plan.applePrepare", {}),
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
  /** the price as the App Store shows it here; null until read, or when StoreKit has no such product */
  product: StoreProduct | null;
  /** the product was looked for and isn't sold here (not configured, or no App Store) */
  missing: boolean;
  busy: "buy" | "restore" | null;
  outcome: AppleOutcome | null;
  /** what went wrong, in the backend's or StoreKit's words */
  error: string | null;
}

export interface ApplePurchaseFlow {
  state(): ApplePurchaseState;
  /** reads the product's price (on My Account opening) */
  load(productId: string): Promise<void>;
  /** Get Pro: made ready, StoreKit's sheet, sent, finished */
  buy(): Promise<void>;
  /** Restore Purchases: the App Store synced, each subscription sent with Restore */
  restore(): Promise<void>;
  /** the screen went: nothing more is published */
  dispose(): void;
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** what a transaction's answer means to the person (`active` is Pro; `later` is a purchase made, its word to come) */
const OUTCOME: Record<AppleSubmitState, AppleOutcome> = { active: "pro", ended: "ended", linked: "linked", refused: "refused", later: "later" };
/** Restore's outcome over several subscriptions: the best news first */
const RANK: AppleOutcome[] = ["pro", "linked", "later", "ended", "refused"];

export function createApplePurchase(store: AppleStore, via: AppleVia, publish: (state: ApplePurchaseState) => void): ApplePurchaseFlow {
  let state: ApplePurchaseState = { product: null, missing: false, busy: null, outcome: null, error: null };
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
    async load(productId) {
      try {
        const product = await store.product(productId);
        set({ product, missing: !product });
      } catch {
        set({ product: null, missing: true });
      }
    },
    buy: () =>
      run("buy", async () => {
        const ready = await via.prepare();
        const bought = await store.purchase(ready.productId, ready.appAccountToken);
        if (bought.kind === "cancelled") return null;
        if (bought.kind === "pending") return "pending";
        return OUTCOME[await settle(store, via, bought.transaction)];
      }),
    restore: () =>
      run("restore", async () => {
        await store.sync();
        const held = await store.current();
        if (!held.length) return "none";
        const outcomes: AppleOutcome[] = [];
        for (const transaction of held) outcomes.push(OUTCOME[await settle(store, via, transaction, true)]);
        return RANK.find((o) => outcomes.includes(o)) ?? "none";
      }),
    dispose() {
      live = false;
    },
  };
}

/**
 * The app's root: every transaction StoreKit hasn't finished is sent now, and each one Transaction.updates brings while
 * the app runs. One at a time, each id once at a time; one not taken (unreachable) stays unfinished for `drain`, which the
 * host calls again on a wake. `onAnswer` hears each answer.
 */
export function followTransactions(store: AppleStore, via: AppleVia, o: { onAnswer?: (state: AppleSubmitState) => void } = {}): { drain(): Promise<void>; stop(): void } {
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
  const drain = async () => {
    let waiting: StoreTransaction[];
    try {
      waiting = await store.unfinished();
    } catch {
      return;
    }
    await Promise.all(waiting.map(send));
  };
  return {
    drain,
    stop() {
      live = false;
      off();
    },
  };
}
