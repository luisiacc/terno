import { appleVia, followTransactions } from "@terno/client/apple-purchase";
import { useEffect } from "react";
import { AppState } from "react-native";
import { appStore } from "../../modules/terno-iap";
import { useClient } from "../client-context";

/**
 * Plan 372 (revision 10): the App Store's transactions, followed at the app's root for your mailbox (the sample mail
 * buys nothing). Every transaction StoreKit hasn't finished goes to Terno's server now and each time the app comes to
 * the front (one an outage kept goes again); each one Transaction.updates brings (a renewal, Ask to Buy approved, a
 * purchase on another device) goes as it comes. StoreKit finishes one only on the server's final word.
 */
export function StoreWatch() {
  const client = useClient();
  useEffect(() => {
    if (!appStore) return;
    const follow = followTransactions(appStore, appleVia(client));
    void follow.drain();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void follow.drain();
    });
    return () => {
      sub.remove();
      follow.stop();
    };
  }, [client]);
  return null;
}
