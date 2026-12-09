import type { PlanState, Price } from "@terno/core";
import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { useSetup } from "~/lib/first-run";
import { snack, withdrawSnack } from "~/lib/snack";
import { getApp, setApp } from "~/state/app";

/**
 * Plan 298: the purchase after Get Pro, from the windows' side. Every answer is the backend's plan, applied here as the
 * `plan` event applies it; a refusal comes back as what to say (the backend's words, already plain), never thrown.
 */

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** an answer carrying the plan as it is now (a refused code still signed in, or still didn't) */
function stateOf(error: unknown): PlanState | null {
  const details = (error as { details?: { state?: PlanState } } | null)?.details;
  return details?.state ?? null;
}

async function run<T>(work: () => Promise<T>, apply: (value: T) => void = () => {}): Promise<string | null> {
  try {
    apply(await work());
    return null;
  } catch (error) {
    const state = stateOf(error);
    if (state) applyPlan(state);
    return said(error);
  }
}

/**
 * The plan the backend sent (bootstrap, an answer, or the `plan` event). Plan 344: a purchase paid starts Pro by itself;
 * only one paid with no email account yet to start it for is announced, once, leading to adding one.
 */
export function applyPlan(plan: PlanState): void {
  const before = getApp().plan;
  setApp({ plan });
  const waiting = plan.purchase?.claim === "paid" && before.purchase?.claim !== "paid" && plan.plan.tier === "free" && !getApp().owner;
  // the purchase started (or gone): its note doesn't stay to ask for what's done
  if (plan.purchase?.claim !== "paid" || plan.plan.tier === "pro") withdrawSnack("pro-paid");
  // the setup and My Account say it themselves; elsewhere a quiet note leads to adding an account
  if (waiting && !useSetup.getState().open) {
    snack(t("pro.paid.title"), { id: "pro-paid", duration: 10_000, background: true, action: { label: t("pro.paid.confirm"), onClick: () => setApp({ dialog: "addAccount" }) } });
  }
}

/** Is it paid yet? Asked of Terno's server only while a purchase is waiting (the backend says nothing otherwise). */
export function checkPurchase(): Promise<string | null> {
  return run(() => client.call("plan.claimStatus", {}), applyPlan);
}

/**
 * Plan 343: the page after paying for Pro brought Terno forward (`terno://pro`): the purchase is asked about now (a
 * window already in front hears no focus). Plan 344 (and Codex's review of 343, #1, #2, #6): nothing opens for it, so
 * no dialog or form in progress is replaced; Pro starts by itself and its welcome says so.
 */
export function proLinkOpened(): void {
  void checkPurchase();
}

/** A code to the Terno account's address (plan 320: the owner's unless another is given); where it went, or why not. */
export async function sendCode(email?: string): Promise<{ email: string; device?: true } | { error: string }> {
  try {
    return await client.call("plan.sendCode", email ? { email } : {});
  } catch (error) {
    return { error: said(error) };
  }
}

/**
 * Plan 304: while this window's code field is open, the backend watches the owner's mailbox (Spam included) for the code
 * just sent, and `onCode` hears it. The listener is attached before the watch starts (a code already there comes at
 * once); `stop` removes the listener and ends this window's watch. Says whether anything is being watched for (a code
 * kept in the dev outbox isn't mailed: the field is typed).
 */
export function watchCode(onCode: (code: string) => void, onWatching: (watching: boolean) => void): () => void {
  let live = true;
  // Codex review #6: the backend says when the watch is over (expired, replaced, the owner changed, the code taken)
  let over = false;
  const off = client.on("proCode", ({ code }) => {
    if (!live) return;
    if (code === null) {
      over = true;
      off();
      onWatching(false);
      return;
    }
    onCode(code);
  });
  client.call("plan.watchCode", {}).then(
    ({ watching }) => {
      // an end heard before this answer stands
      if (live && !over) onWatching(watching);
    },
    () => {
      if (live) onWatching(false);
    },
  );
  return () => {
    if (!live) return;
    live = false;
    off();
    void client.call("plan.stopCodeWatch", {}).catch(() => {});
  };
}

/** the code, for the address it was sent to (plan 320: the Terno account's, which may not be the owner's) */
export function verifyCode(code: string, email?: string): Promise<string | null> {
  return run(() => client.call("plan.verifyCode", { code, ...(email ? { email } : {}) }), applyPlan);
}

/** Plan 320, the one-code design (A): the 8 digits another device shows, after a code went to another address */
export function deviceCode(code: string): Promise<string | null> {
  return run(() => client.call("plan.deviceCode", { code }), applyPlan);
}

/** Plan 320 §3.5: Sign out of Terno. This Mac leaves the Terno account (and unpairs); its mail and purchases stay. */
export function signOutOfTerno(): Promise<string | null> {
  return run(() => client.call("plan.signOut", {}), applyPlan);
}

export function openPortal(): Promise<string | null> {
  return run(() => client.call("plan.portal", {}));
}

export function consentToTernoAi(consent: boolean): Promise<string | null> {
  return run(() => client.call("plan.consentAi", { consent }), applyPlan);
}

/**
 * Plan 308: Terno's plans, read when a Pro screen opens (setup's Pro step, My Account). The backend reads at most hourly
 * and never without a server; a read that fails keeps what's shown, so nothing is said.
 */
export function readPlans(): void {
  void run(() => client.call("plan.catalog", {}), applyPlan);
}

/** Plan 308: Upgrade to a higher plan; why not, else null (the plan comes back as the new one). */
export function changePlan(tier: string, revision: number, interval: "month" | "year", price: Price | null): Promise<string | null> {
  return run(() => client.call("plan.change", { tier, revision, interval, ...(price ? { price } : {}) }), applyPlan);
}

/** Plan 308: the upgrade prompt's ×, away for a month. */
export function dismissUpgradePrompt(): Promise<string | null> {
  return run(() => client.call("plan.dismissHint", {}), applyPlan);
}
