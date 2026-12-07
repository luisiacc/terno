import type { MailStore } from "@terno/store";
import { NO_SYNC, type SyncChanges } from "./sync/changes";
import { OFFER_DISMISSED, type DismissedValue } from "./sync/kinds/choices-values";

/** a learned filter's key (`from:…`, `list:…`, `domain:…`): longer is nothing the proposer makes */
export const OFFER_KEY_MAX = 600;

/**
 * Plan 115's "No thanks" on a filter offer: never offered again. Plan 348: the dismissal is a synced record
 * (`offerDismissed`), written with it; `remote`: another device's, applied as it said when, nothing pushed.
 */
export async function dismissOffer(h: { store: MailStore; sync?: SyncChanges }, key: string, at: number, o: { remote?: boolean } = {}): Promise<void> {
  if (!key || key.length > OFFER_KEY_MAX) throw new TypeError("not an offer's key");
  const sync = h.sync ?? NO_SYNC;
  const change = o.remote ? null : await sync.change(OFFER_DISMISSED, key, { dismissed: true, at } satisfies DismissedValue);
  await h.store.learning.dismiss(key, at, change);
  if (change) sync.changed();
}
