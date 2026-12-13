import { t } from "@terno/i18n";
import { reconcileSettings } from "~/lib/appearance";
import { applyPlan } from "~/lib/pro-account";
import { openSettings } from "~/lib/settings-place";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { getApp, setApp } from "~/state/app";

/** how long the simulated checkout stays open before it's paid (the owner: "after a few seconds") */
export const PAY_AFTER_MS = 3000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** what `find` returns once it's there, polled each frame's worth of time, or null after `ms` */
async function waitFor<T>(find: () => T | null, ms: number): Promise<T | null> {
  for (const end = Date.now() + ms; ; await sleep(50)) {
    const found = find();
    if (found || Date.now() >= end) return found;
  }
}

let running = false;

/**
 * Plan 345: Dev Stuff → Simulate a Pro Purchase, on a dev run whose Pro server is its local stand-in. Settings → My
 * Account opens, Get Pro is clicked as a person would, and a few seconds later the stand-in marks that checkout paid;
 * Pro then starts by plan 344's path (Terno AI on, the welcome over Settings). One at a time; what stops it is said.
 */
export async function simulatePurchase(): Promise<void> {
  if (running) return;
  running = true;
  const stop = (reason: string) => void snack(t("dev.purchase.failed", { reason }), { id: "dev-purchase" });
  try {
    if (!(await client.call("dev.standIn", {})).on) return stop(t("dev.purchase.noStandIn"));
    const s = getApp();
    if (s.plan.plan.tier === "pro") return stop(t("dev.purchase.alreadyPro"));
    // Dev mode's own Pro AI hides Get Pro (the app already runs as Pro would): off, so the purchase is the real one
    if (s.devAi && s.settings?.devAi) setApp({ settings: reconcileSettings(await client.call("settings.update", { devAi: false })) });
    openSettings("account");
    // a checkout already open (Get Pro from Ask's offer, plan 432: My Account then shows no Get Pro) is the one paid
    if (getApp().plan.purchase?.claim !== "pending") {
      const button = await waitFor(() => document.querySelector<HTMLButtonElement>('[data-testid="plan-get-pro"]:not([disabled])'), 5000);
      if (!button) return stop(t("dev.purchase.noButton"));
      button.click();
      // the checkout made and kept (its line shows: "Your checkout is open…"), then paid a few seconds later
      if (!(await waitFor(() => (getApp().plan.purchase?.claim === "pending" ? true : null), 15_000))) return stop(t("dev.purchase.noCheckout"));
    }
    await sleep(PAY_AFTER_MS);
    applyPlan(await client.call("dev.simulatePayment", {}));
  } catch (error) {
    stop(error instanceof Error ? error.message : String(error));
  } finally {
    running = false;
  }
}
