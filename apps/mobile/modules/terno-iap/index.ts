import type { AppleStore, StoreProduct, StorePurchase, StoreTransaction } from "@terno/client/apple-purchase";
import { NativeModule, requireOptionalNativeModule } from "expo";

/**
 * Plan 372: the StoreKit 2 module (ios/TernoIapModule.swift) as `@terno/client/apple-purchase` needs it. Null where the
 * native side isn't there (Android, a build from before it): nothing is sold, and nothing waits for StoreKit.
 */
declare class TernoIapModule extends NativeModule<{ onTransaction: (transaction: StoreTransaction) => void }> {
  products(ids: string[]): Promise<StoreProduct[]>;
  purchase(id: string, token: string): Promise<StorePurchase>;
  unfinished(): Promise<StoreTransaction[]>;
  current(): Promise<StoreTransaction[]>;
  sync(): Promise<void>;
  finish(id: string): Promise<void>;
  showManageSubscriptions(): Promise<void>;
}

const native = requireOptionalNativeModule<TernoIapModule>("TernoIap");

export const appStore: (AppleStore & { showManageSubscriptions(): Promise<void> }) | null = native && {
  products: (ids) => native.products(ids),
  purchase: (id, token) => native.purchase(id, token),
  unfinished: () => native.unfinished(),
  current: () => native.current(),
  sync: () => native.sync(),
  finish: (id) => native.finish(id),
  showManageSubscriptions: () => native.showManageSubscriptions(),
  onTransaction(listener) {
    const subscription = native.addListener("onTransaction", listener);
    return () => subscription.remove();
  },
};
