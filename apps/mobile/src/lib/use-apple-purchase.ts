import { APPLE_PRO_PRODUCT_ID, appleVia, createApplePurchase, type ApplePurchaseFlow, type ApplePurchaseState } from "@terno/client/apple-purchase";
import { useEffect, useState } from "react";
import { appStore } from "../../modules/terno-iap";
import { useClient } from "../client-context";
import { restoreMark } from "../host/expo";

/**
 * Plan 372: the App Store's purchase flow for this mailbox's client, on My Account and the onboarding's Terno Pro step
 * (plan 386 §3). Made in the effect, so a remount never keeps one already disposed; only while `active` (a screen that
 * shows StoreKit's price) and where StoreKit is. Its state is null until the product is read. An action's result goes to
 * the screen that started it through `appleAct`, even when the flow went meanwhile.
 */
export function useApplePurchase(active: boolean): { flow: ApplePurchaseFlow | null; state: ApplePurchaseState | null } {
  const client = useClient();
  const [state, setState] = useState<ApplePurchaseState | null>(null);
  const [flow, setFlow] = useState<ApplePurchaseFlow | null>(null);
  useEffect(() => {
    if (!active || !appStore) return;
    const made = createApplePurchase(appStore, appleVia(client), setState, { mark: restoreMark });
    setFlow(made);
    void made.load(APPLE_PRO_PRODUCT_ID);
    return () => {
      made.dispose();
      setFlow(null);
      setState(null);
    };
  }, [client, active]);
  return { flow, state };
}
