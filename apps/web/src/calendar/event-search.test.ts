import type { CalendarInstance } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { viewRange } from "@terno/client/calendar/view";
import { afterEach, expect, it } from "vitest";
import { findEvents, RESULT_LIMIT } from "./event-search";

const visible = new Map([[1, "Studio"]]);
const today = +new Date(2027, 0, 4);
const { days } = viewRange("month", today, 0);
const event = (day: number): CalendarInstance => ({
  eventId: 1, occurrenceKey: String(day), calendarId: 1, title: "Room 5", location: "Café",
  startMs: +new Date(2027, 0, day, 17), endMs: +new Date(2027, 0, day, 18), allDay: false,
  recurring: true, myAnswer: null, status: "confirmed", busy: true,
});

afterEach(() => setLocale("en", en));

it("matches dates independently of time and title, including Spanish and recurring siblings", () => {
  const events = [event(4), event(5), event(15)];
  const search = (query: string) => findEvents(events, visible, days, today, query);
  expect(search("January 5")).toEqual([events[1]]);
  expect(search("cafe tomorrow")).toEqual([events[1]]);
  expect(search("Studio Room")).toEqual(events);
  setLocale("es", es);
  expect(search("5 de enero")).toEqual([events[1]]);
  expect(search("miercoles")).toEqual([]);
  expect(search("lunes")).toEqual([events[0]]);
});

it("stops at the limit even with a dense month of multi-day events and matches their exclusive ends", () => {
  const span = { ...event(1), startMs: Date.UTC(2027, 0, 1), endMs: Date.UTC(2027, 0, 31), allDay: true };
  const events = Array.from({ length: 1000 }, (_, eventId) => ({ ...span, eventId }));
  let reads = 0;
  for (const i of events) Object.defineProperty(i, "startMs", { get: () => { reads++; return span.startMs; } });
  expect(findEvents(events, visible, days, today, "January 30")).toHaveLength(RESULT_LIMIT);
  expect(reads).toBe(RESULT_LIMIT);
  expect(findEvents([span], visible, days, today, "January 31")).toEqual([]);
});
