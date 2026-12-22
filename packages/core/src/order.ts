/** `list` in the order of `ids`; any not in it (new since) after them, as they were. */
export function orderBy<T extends { id: number }>(list: readonly T[], ids: readonly number[]): T[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  const known = list.filter((x) => at.has(x.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return [...known, ...list.filter((x) => !at.has(x.id))];
}

/**
 * Plan 326: a space shows some of the accounts: their new order goes into the places they hold among all of them (the
 * others stay where they are). The whole order is returned as it is.
 */
export function inSlots(all: readonly number[], shown: readonly number[]): number[] {
  const moving = new Set(shown);
  if (shown.length >= all.length || shown.length !== moving.size || !shown.every((id) => all.includes(id))) return [...shown];
  let next = 0;
  return all.map((id) => (moving.has(id) ? shown[next++]! : id));
}
