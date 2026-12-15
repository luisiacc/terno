import type { AppleInterval, AppleOutcome, ApplePurchaseFlow } from "@terno/client/apple-purchase";
import type { Key } from "@terno/i18n";

/**
 * Plan 372 on the phone, shared by My Account and the onboarding's Terno Pro step (plan 386 §3): what an App Store action
 * came to, handed to the screen that started it once, when it ends. `useApplePurchase` (`use-apple-purchase.ts`) holds the
 * flow; this file is its framework-free half.
 */

/** what one Get Pro or Restore Purchases came to: an outcome, a failure in words, or neither (the sheet was closed) */
export interface AppleResult {
  outcome: AppleOutcome | null;
  error: string | null;
}

/**
 * Runs Get Pro or Restore Purchases and gives back what it came to, once, from the flow's own state: a flow disposed while
 * it ran (the screen's offer gone as the plan changed, plan 386 Astra's review 3) still answers. Get Pro buys the length
 * chosen (plan 461). Null when nothing ran
 * (one is already running, or the flow is disposed).
 */
export async function appleAct(flow: ApplePurchaseFlow, action: "buy" | "restore", interval: AppleInterval = "month"): Promise<AppleResult | null> {
  const before = flow.state();
  if (before.busy) return null;
  const running = action === "buy" ? flow.buy(interval) : flow.restore();
  // a flow that started publishes a new state at once (busy); one that didn't leaves it as it was
  if (flow.state() === before) return null;
  await running;
  const { outcome, error } = flow.state();
  return { outcome, error };
}

/** what each outcome of Get Pro or Restore Purchases says where the offer is; `pro` is said by each screen */
export const APPLE_OUTCOME_LINE = {
  pending: "mobile.pro.apple.pending",
  later: "mobile.pro.apple.later",
  linked: "mobile.pro.apple.linked",
  ended: "mobile.pro.apple.ended",
  none: "mobile.pro.apple.none",
  refused: "mobile.pro.apple.refused",
} as const satisfies Record<Exclude<AppleOutcome, "pro">, Key>;
