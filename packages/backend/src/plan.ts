import { checkoutUrlAllowed, FREE_PLAN, PRO_MONTHLY, type PlanState } from "@terno/core";
import type { BackendCore } from "./core";

/**
 * Plan 297: this install's plan and offer, in one place. Free until plan 50's verified token exists (that token
 * replaces the plan here and nothing else); the offer is available only where a checkout is configured and allowed.
 */
export function planState(b: Pick<BackendCore, "options">): PlanState {
  const url = b.options.proOffer?.checkoutUrl;
  if (!url || !checkoutUrlAllowed(url)) return FREE_PLAN;
  return { plan: { tier: "free" }, offer: { available: true, monthly: { ...PRO_MONTHLY } } };
}
