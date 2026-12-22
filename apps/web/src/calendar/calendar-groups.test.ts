import { CALENDAR_COLORS } from "@terno/client/calendar/colors";
import { calendarColor } from "@terno/client/calendar/format";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import type { CalendarInfo } from "@terno/core";
import { expect, it } from "vitest";
import { calendarGroups, presentCalendars } from "./calendar-groups";

const account = { id: 1, email: "one@example.test", displayName: "Studio", color: "cyan" } as const;
const main: CalendarInfo = { id: 11, accountId: 1, name: "Work", source: "google", color: null, primary: true, visible: true, writable: true };

it("uses IDs for grouping, distinguishes duplicate account names and keeps the order given", () => {
  const calendars = presentCalendars([
    { ...main, id: 13, name: "Team", primary: false, shared: true },
    { ...main, id: 21, accountId: 2, source: "graph" },
    main,
    { ...main, id: 12, name: "Projects", primary: false, visible: false, color: "brown" },
    { ...main, id: 31, accountId: null, source: "local" },
    { ...main, id: 32, accountId: null, source: "local", name: "Old" },
  ], [account, { ...account, id: 2, email: "two@example.test" }]);
  const groups = calendarGroups(calendars);
  expect(groups.map((g) => g.calendars.map((c) => c.id))).toEqual([[13, 11, 12], [21], [31], [32]]);
  expect(calendars.map((c) => c.id)).toEqual([13, 21, 11, 12, 31, 32]);
  expect(calendars.map((c) => c.label)).toEqual(["Team · one@example.test", "Work · two@example.test", "Work · one@example.test", "Projects · one@example.test", "Work", "Old"]);
  expect(groups[0]!.calendars.map((c) => c.color)).toEqual(["violet", "cyan", "brown"]);
  // one of no account is a row of its own, wherever it stands
  expect(groups.map((g) => g.key)).toEqual([1, 2, -31, -32]);
});

it("keeps duplicate sibling names distinct even with the localized primary label and a hidden sibling", () => {
  setLocale("en", en);
  const rows = presentCalendars([
    { ...main, name: "Studio" },
    { ...main, id: 12, name: "Primary calendar", primary: false },
    { ...main, id: 13, name: "Projects", primary: false, visible: false },
    { ...main, id: 14, name: "Projects", primary: false },
  ], [account]);
  expect(rows.map((c) => c.rowName)).toEqual(["Primary calendar", "Primary calendar (2)", "Projects", "Projects (2)"]);
  expect(rows[3]!.label).toBe("Projects (2) · Studio");
});

it("a new order changes no calendar's color or name (plan 534)", () => {
  const rows = [main, { ...main, id: 12, name: "Projects", primary: false }, { ...main, id: 13, name: "Projects", primary: false }, { ...main, id: 14, name: "Team", primary: false, shared: true }];
  const seen = (list: CalendarInfo[]) => presentCalendars(list, [account]).map((c) => [c.id, c.rowName, c.color]).sort();
  expect(seen([rows[3]!, rows[2]!, rows[0]!, rows[1]!])).toEqual(seen(rows));
});

it("preserves automatic sibling colors across manual overrides", () => {
  const rows = [main, { ...main, id: 12, primary: false }, { ...main, id: 13, primary: false }];
  const colors = (index: number) => presentCalendars(rows.map((c, i) => i === index ? { ...c, color: "cobalt" } : c), [account]).map((c) => c.color);
  expect(colors(0).slice(1)).toEqual(colors(-1).slice(1));
  expect(colors(1)[2]).toBe(colors(-1)[2]);
});

it("keeps all 24 calendar colors distinct without changing the automatic colors of siblings", () => {
  expect(new Set(CALENDAR_COLORS).size).toBe(24);
  for (const color of CALENDAR_COLORS) {
    const [first, second] = presentCalendars([{ ...main, color }, { ...main, id: 12, primary: false }], [account]);
    expect(calendarColor(first, [])).toBe(color);
    expect(second!.color).toBe("brown");
  }
  expect(calendarColor({ ...main, color: "unrecognized" }, [])).toBe("slate");
});
