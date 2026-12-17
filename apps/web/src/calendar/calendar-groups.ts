// Plan 484. Resolve siblings before visibility or destination filters so that hiding a calendar never recolors another.
import { CATEGORY_COLORS, categoryColor, nextColor, type Account, type CalendarInfo } from "@terno/core";

type Owner = Pick<Account, "id" | "email" | "displayName" | "color">;
export type DisplayCalendar = CalendarInfo & { accountName?: string; label: string };

export function presentCalendars(calendars: readonly CalendarInfo[], accounts: readonly Owner[]): DisplayCalendar[] {
  const owners = new Map(accounts.map((a) => [a.id, a]));
  const names = new Map<string, number>();
  for (const a of accounts) names.set(a.displayName, (names.get(a.displayName) ?? 0) + 1);
  const colors = new Map<number, Set<string>>();
  for (const c of calendars) {
    if (c.accountId === null) continue;
    const taken = colors.get(c.accountId) ?? new Set<string>();
    if (c.primary || c.color) taken.add(categoryColor(c.color ?? owners.get(c.accountId)?.color));
    colors.set(c.accountId, taken);
  }
  return calendars.map((c) => {
    const owner = c.accountId === null ? undefined : owners.get(c.accountId);
    if (!owner) return { ...c, color: c.color || "cyan", label: c.name };
    const accountName = owner.displayName && names.get(owner.displayName) === 1 ? owner.displayName : owner.email;
    const taken = colors.get(owner.id)!;
    if (taken.size === CATEGORY_COLORS.length) taken.clear();
    const color = c.color || (c.primary ? owner.color : nextColor([...taken]));
    taken.add(color);
    const label = c.name === accountName ? c.name : `${c.name} · ${accountName}`;
    return { ...c, accountName, color, label };
  });
}

export function calendarGroups(calendars: readonly DisplayCalendar[]) {
  const groups = new Map<number | null, DisplayCalendar[]>();
  for (const c of calendars) {
    const group = groups.get(c.accountId) ?? [];
    group.push(c);
    groups.set(c.accountId, group);
  }
  return Array.from(groups, ([id, rows]) => ({
    id,
    // A single calendar named after its account already identifies it.
    name: rows.length === 1 && rows[0]!.accountName === rows[0]!.name && !rows[0]!.shared ? undefined : rows[0]!.accountName,
    calendars: rows.sort((a, b) => Number(b.primary) - Number(a.primary) || Number(!!a.shared) - Number(!!b.shared)),
  }));
}
