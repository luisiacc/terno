import type { MailStore } from "@terno/store";
import type { RecordsEngine } from "../engine";
import { CategoriesSync } from "../kinds/categories";
import { FilingsSync } from "../kinds/filings";
import { SyncThreads } from "../threads";

/**
 * Plan 321's categories, filters and a thread's categories on a test Mac's store, as the backend wires them (each command
 * records its change through the engine `records` names; another device's apply through the store's commands), without
 * the windows, the categorizer or forwarding.
 */
export function categoriesOn(store: MailStore, records: () => RecordsEngine | null, now: () => number = Date.now) {
  const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const threads = new SyncThreads({ store, engine: records, now, yieldTurn, log: () => {} });
  let filings!: FilingsSync;
  const categories = new CategoriesSync({
    store,
    sink: () => ({ records }),
    uuid: () => crypto.randomUUID(),
    now,
    categoriesChanged: async () => {},
    categoryDropped: () => {},
    rulesChanged: async () => {},
    categoryArrived: (syncId) => filings.categoryArrived(syncId),
    log: () => {},
  });
  filings = new FilingsSync({ store, engine: records, threads, now, yieldTurn, applied: () => {}, filed: () => {}, log: () => {} });
  const kinds = [...categories.adapters(), ...filings.adapters()];
  return { categories, filings, threads, kinds, stop: () => threads.stop() };
}
