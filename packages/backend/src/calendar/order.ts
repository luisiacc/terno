// Plan 534: the calendars' one order, in every list of them. Accounts as everywhere else; each one's own calendars, then
// the shared ones, by position. A calendar of no account stands where the user put it among the accounts.
import { inSlots } from "@terno/core";
import type { CalendarRecord } from "@terno/store";

/** A provider's calendars are placed from here on, in its list's order; one the user ordered is below. */
export const PROVIDER_ORDER = 1000;

type Placed = Pick<CalendarRecord, "id" | "accountId" | "primary" | "position">;

export function shownOrder<T extends Placed>(calendars: readonly T[], accountIds: readonly number[], shared: (c: T) => boolean): T[] {
  // the account's main calendar comes first until the user puts them in order
  const place = (c: T) => (c.primary && c.position >= PROVIDER_ORDER ? -1 : c.position);
  const byPlace = (a: T, b: T) => Number(shared(a)) - Number(shared(b)) || place(a) - place(b) || a.id - b.id;
  const loose = calendars.filter((c) => c.accountId === null || !accountIds.includes(c.accountId)).sort((a, b) => a.position - b.position || a.id - b.id);
  const out: T[] = [];
  for (const accountId of accountIds) {
    const own = calendars.filter((c) => c.accountId === accountId);
    if (!own.length) continue;
    const first = Math.min(...own.map((c) => c.position));
    while (loose.length && loose[0]!.position < first) out.push(loose.shift()!);
    out.push(...own.sort(byPlace));
  }
  return [...out, ...loose];
}

/**
 * What a window's new order makes of the whole: `ids` are the calendars it shows (a space's), `current` every one in the
 * order shown now. Accounts and each one's calendars take the places they hold among all; one gone meanwhile is left out.
 */
export function reordered(current: readonly Pick<Placed, "id" | "accountId">[], accountIds: readonly number[], ids: readonly number[]): { accounts: number[]; calendars: number[] } {
  const owner = new Map(current.map((c) => [c.id, c.accountId !== null && accountIds.includes(c.accountId) ? c.accountId : null]));
  const shown = [...new Set(ids)].filter((id) => owner.has(id));
  const accounts = inSlots(accountIds, [...new Set(shown.flatMap((id) => owner.get(id) ?? []))]);
  // A calendar of no account goes with the account it stands before; last in a space, right after the one above it.
  // With accounts and those as they were (a move within an account), it stays where it is among them all.
  const all = current.map((c) => c.id);
  const stands = (list: readonly number[]) => [...new Set(list.map((id) => owner.get(id) ?? `c${id}`))].join();
  const placed = new Set(shown);
  const same = stands(shown) === stands(all.filter((id) => placed.has(id)));
  const before = new Map<number | null, number[]>();
  for (const list of same ? [all] : [shown, all]) {
    for (const [i, id] of list.entries()) {
      if (owner.get(id) !== null || (!same && list === all && placed.has(id))) continue;
      const bound = (part: readonly number[]) => part.map((other) => owner.get(other)!).filter((account) => account !== null);
      const above = bound(list.slice(0, i)).at(-1);
      const account = bound(list.slice(i + 1))[0] ?? (above === undefined ? null : accounts.slice(accounts.indexOf(above) + 1).find((a) => bound(all).includes(a)) ?? null);
      before.set(account, [...(before.get(account) ?? []), id]);
    }
  }
  const calendars = accounts.flatMap((accountId) => {
    const mine = (list: readonly number[]) => list.filter((id) => owner.get(id) === accountId);
    return [...(before.get(accountId) ?? []), ...inSlots(mine([...owner.keys()]), mine(shown))];
  });
  return { accounts, calendars: [...calendars, ...(before.get(null) ?? [])] };
}
