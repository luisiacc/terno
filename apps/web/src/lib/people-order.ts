import { PEOPLE_OPEN_ORDERS, type PeopleOpenOrder } from "@terno/core";

/** Plan 354: Open's order, remembered on this device (the default isn't stored). */
const STORAGE_KEY = "terno:people-order";
export const DEFAULT_PEOPLE_ORDER: PeopleOpenOrder = "longest";

/** The stored order; anything unreadable is the default. */
export function loadPeopleOrder(storage: Pick<Storage, "getItem"> | null = local()): PeopleOpenOrder {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return PEOPLE_OPEN_ORDERS.find((o) => o === raw) ?? DEFAULT_PEOPLE_ORDER;
  } catch {
    return DEFAULT_PEOPLE_ORDER;
  }
}

export function savePeopleOrder(order: PeopleOpenOrder, storage: Pick<Storage, "setItem" | "removeItem"> | null = local()): void {
  try {
    if (order === DEFAULT_PEOPLE_ORDER) storage?.removeItem(STORAGE_KEY);
    else storage?.setItem(STORAGE_KEY, order);
  } catch {
    // private mode: remembered for this session only
  }
}

/** localStorage, if this context has one (reading the global itself can throw) */
function local(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
