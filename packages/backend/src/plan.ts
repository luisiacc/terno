import type { PlanState } from "@terno/core";
import type { BackendCore } from "./core";

/**
 * Plan 297, plan 298: this install's plan and offer, in one place. Pro only by an entitlement Terno's server signed,
 * verified here on every read; the offer only where a server is configured (`cloud/pro.ts`).
 */
export function planState(b: Pick<BackendCore, "pro">): Promise<PlanState> {
  return b.pro.state();
}
