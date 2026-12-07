import { IdbMailStore } from "@terno/idb";
import { IDBFactory } from "fake-indexeddb";
import { onCleanup } from "./fixtures";

/**
 * The web's store for plan 320's tests: IndexedDB (fake-indexeddb, a factory of its own). Apart from the fixtures, and
 * out of the backend's own type check (no DOM there): apps/cloud's tests check it.
 */
export async function openIdbStore(): Promise<IdbMailStore> {
  const store = await IdbMailStore.open({ name: `terno-sync-${crypto.randomUUID()}`, factory: new IDBFactory(), instantSearch: false, platform: { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) } });
  onCleanup(() => void store.close());
  return store;
}
