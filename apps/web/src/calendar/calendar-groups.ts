// Plan 484. Resolve siblings before visibility or destination filters so that hiding a calendar never recolors another.
import { extraColor } from "@terno/client/calendar/colors";
import { t } from "@terno/i18n";
import { CATEGORY_COLORS, categoryColor, nextColor, type Account, type CalendarInfo } from "@terno/core";

type Owner = Pick<Account, "id" | "email" | "displayName" | "color">;
export type DisplayCalendar = CalendarInfo & { accountName?: string; rowName: string; label: string };

// Reserve generated names too. A calendar can already be named “Projects (2)”.
function uniqueName(used: Map<string, number>, base: string) {
  let ordinal = used.get(base) ?? 1;
  let name = base;
  while (used.has(name)) name = `${base} (${++ordinal})`;
  used.set(base, ordinal);
  if (name !== base) used.set(name, 1);
  return name;
}

export function presentCalendars(calendars: readonly CalendarInfo[], accounts: readonly Owner[]): DisplayCalendar[] {
  const owners = new Map(accounts.map((a) => [a.id, a]));
  const names = new Map<string, number>();
  for (const a of accounts) names.set(a.displayName, (names.get(a.displayName) ?? 0) + 1);
  const colors = new Map<number, Set<string>>();
  const siblings = new Map<number | null, number>();
  for (const c of calendars) {
    siblings.set(c.accountId, (siblings.get(c.accountId) ?? 0) + 1);
    if (c.accountId === null) continue;
    const taken = colors.get(c.accountId) ?? new Set<string>();
    if ((c.primary || c.color) && !(c.color && extraColor(c.color))) taken.add(categoryColor(c.color ?? owners.get(c.accountId)?.color));
    colors.set(c.accountId, taken);
  }
  const labels = new Map<number | null, Map<string, number>>();
  return calendars.map((c) => {
    const owner = c.accountId === null ? undefined : owners.get(c.accountId);
    const accountName = owner && (owner.displayName && names.get(owner.displayName) === 1 ? owner.displayName : owner.email);
    const base = c.primary && c.name === accountName && siblings.get(c.accountId)! > 1 ? t("calendar.primary") : c.name;
    const used = labels.get(c.accountId) ?? new Map<string, number>();
    const rowName = uniqueName(used, base);
    labels.set(c.accountId, used);
    if (!owner) return { ...c, color: c.color || "cyan", rowName, label: rowName };
    const taken = colors.get(owner.id)!;
    if (taken.size === CATEGORY_COLORS.length) taken.clear();
    const color = c.color || (c.primary ? owner.color : nextColor([...taken]));
    if (!extraColor(color)) taken.add(color);
    const label = c.primary && c.name === accountName && rowName === base ? accountName : `${rowName} · ${accountName}`;
    return { ...c, accountName, color, rowName, label };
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
    name: rows.length === 1 && rows[0]!.accountName === rows[0]!.rowName && !rows[0]!.shared ? undefined : rows[0]!.accountName,
    calendars: rows.sort((a, b) => Number(b.primary) - Number(a.primary) || Number(!!a.shared) - Number(!!b.shared)),
  }));
}
