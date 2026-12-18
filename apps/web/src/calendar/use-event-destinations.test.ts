// @vitest-environment jsdom
import type { Account, CalendarEventDraft } from "@terno/core";
import { act, createElement, memo } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { calendarGroups, type DisplayCalendar } from "./calendar-groups";
import { useEventDestinations } from "./use-event-destinations";

it("keeps the grouped menu stable while typing and updates it when scheduling limits change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const accounts = [{ id: 1, kind: "imap" }, { id: 2, kind: "imap" }] as Account[];
  const calendars = Array.from({ length: 100 }, (_, id): DisplayCalendar => ({
    id, accountId: id % 10, name: String(id), label: String(id), rowName: String(id),
    color: null, visible: true, primary: false, writable: id > 0, source: id % 2 ? "google" : "graph",
  }));
  for (const id of [1, 2, 11]) calendars[id]!.source = "local";
  const menus: number[] = [];
  const Options = memo(({ rows }: { rows: DisplayCalendar[] }) => {
    menus.push(calendarGroups(rows).flatMap((g) => g.calendars).length);
    return null;
  });
  const Editor = ({ draft, invited }: { draft: CalendarEventDraft; invited?: number }) => {
    const { destinations } = useEventDestinations(calendars, accounts, draft, invited);
    if (invited) expect(destinations.map((c) => c.id)).toEqual([1, 11]);
    return createElement(Options, { rows: destinations });
  };
  const root = createRoot(document.createElement("div"));
  const draft: CalendarEventDraft = { calendarId: 1, title: "A", allDay: true, start: { kind: "date", date: "2027-01-01" }, end: { kind: "date", date: "2027-01-02" } };
  try {
    for (const patch of [{}, { title: "AB" }, { notes: "Notes" }, { emailAlerts: [10] }])
      await act(async () => root.render(createElement(Editor, { draft: { ...draft, ...patch } })));
    await act(async () => root.render(createElement(Editor, { draft, invited: 1 })));
    expect(menus).toEqual([99, 48, 2]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
