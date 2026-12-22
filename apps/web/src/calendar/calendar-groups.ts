// Plan 484. Resolve siblings before visibility or destination filters so that hiding a calendar never recolors another.
import { t } from "@terno/i18n";
import { CATEGORY_COLORS, type Account, type CalendarInfo } from "@terno/core";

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
  // Allocate automatic colors and "(2)" names in the order calendars were added, before applying overrides, so editing
  // or moving one row never shifts another (plan 534).
  const added = calendars.toSorted((a, b) => a.id - b.id);
  const siblings = new Map<number | null, number>();
  const slots = new Map<number, { owned: number; shared: number }>();
  for (const c of calendars) {
    siblings.set(c.accountId, (siblings.get(c.accountId) ?? 0) + 1);
    if (c.accountId === null) continue;
    const slot = slots.get(c.accountId) ?? { owned: 0, shared: 0 };
    if (c.primary) slot.owned = CATEGORY_COLORS.indexOf(owners.get(c.accountId)?.color ?? "slate") + 1;
    else if (!c.shared) slot.shared++;
    slots.set(c.accountId, slot);
  }
  for (const slot of slots.values()) slot.shared += slot.owned;
  const labels = new Map<number | null, Map<string, number>>();
  const presented = new Map(added.map((c) => [c.id, present(c)]));
  return calendars.map((c) => presented.get(c.id)!);

  function present(c: CalendarInfo): DisplayCalendar {
    const owner = c.accountId === null ? undefined : owners.get(c.accountId);
    const accountName = owner && (owner.displayName && names.get(owner.displayName) === 1 ? owner.displayName : owner.email);
    const base = c.primary && c.name === accountName && siblings.get(c.accountId)! > 1 ? t("calendar.primary") : c.name;
    const used = labels.get(c.accountId) ?? new Map<string, number>();
    const rowName = uniqueName(used, base);
    labels.set(c.accountId, used);
    if (!owner) return { ...c, color: c.color || "cyan", rowName, label: rowName };
    const slot = slots.get(owner.id)!;
    const automatic = c.primary ? owner.color : CATEGORY_COLORS[(c.shared ? slot.shared++ : slot.owned++) % CATEGORY_COLORS.length]!;
    const color = c.color || automatic;
    const label = c.primary && c.name === accountName && rowName === base ? accountName : `${rowName} · ${accountName}`;
    return { ...c, accountName, color, rowName, label };
  }
}

/** The accounts' calendars together, in the order given (the backend's, plan 534); one of no account stands by itself. */
export function calendarGroups(calendars: readonly DisplayCalendar[]) {
  const groups = new Map<number, DisplayCalendar[]>();
  for (const c of calendars) {
    const key = c.accountId ?? -c.id;
    const group = groups.get(key) ?? [];
    group.push(c);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, rows]) => ({
    key,
    id: rows[0]!.accountId,
    // A single calendar named after its account already identifies it.
    name: rows.length === 1 && rows[0]!.accountName === rows[0]!.rowName && !rows[0]!.shared ? undefined : rows[0]!.accountName,
    calendars: rows,
  }));
}
