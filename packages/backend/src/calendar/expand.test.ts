import type { EventRecord } from "@terno/store";
import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ steps: 0 }));
vi.mock("@terno/calendar/recurrence", async (original) => {
  const real = await original<typeof import("@terno/calendar/recurrence")>();
  return {
    ...real,
    expandSeries: (...args: Parameters<typeof real.expandSeries>) => {
      const batch = real.expandSeries(...args);
      if (batch.kind === "ok") calls.steps += batch.steps;
      return batch;
    },
  };
});
const { expand, EXPAND_STEPS, EXPANDED_ALL } = await import("./expand");

const T0 = Date.UTC(2027, 0, 1, 9);
const master = (rrule: string): EventRecord => ({
  id: 7,
  syncId: "s",
  calendarId: 1,
  remoteId: null,
  uid: "u",
  recurrenceId: "",
  start: { kind: "zoned", local: "2027-01-01T09:00:00", zone: "UTC" },
  end: { kind: "zoned", local: "2027-01-01T10:00:00", zone: "UTC" },
  allDay: false,
  firstMs: T0,
  rrule,
  untilMs: null,
  expandedTo: null,
  status: "confirmed",
  myAnswer: null,
  busy: true,
  title: "",
  location: null,
  organizer: null,
  etag: null,
  sequence: 0,
  sourceMessageId: null,
  detail: {},
  createdAt: 0,
  updatedAt: 0,
});

describe("plan 475: expanding a series", () => {
  it("spends at most its budget on a sparse rule, however few instances it finds (Astra review #3)", () => {
    // every minute, kept only on Feb 29 at 09:00: ~1.4M periods walked per instance
    calls.steps = 0;
    const r = expand(master("RRULE:FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;BYHOUR=9;BYMINUTE=0;COUNT=5"), [], T0, EXPANDED_ALL);
    expect(r).not.toBeNull();
    expect(calls.steps).toBeLessThan(EXPAND_STEPS + 4096 * 2);
    // nothing found past DTSTART within the budget: written as far as it goes, and never offered again
    expect(r!.byEvent.get(7)?.map((i) => i.startMs)).toEqual([T0]);
  });

  it("stopped by its budget, a series is written to its last instance and goes on from there", () => {
    const daily = master("RRULE:FREQ=DAILY");
    const r = expand(daily, [], T0, T0 + 400 * 86_400_000, 120);
    const written = r!.byEvent.get(7)!;
    expect(written.length).toBeGreaterThan(1);
    expect(written.length).toBeLessThan(400);
    expect(r!.expandedTo).toBe(written.at(-1)!.startMs + 1);
    const next = expand(daily, [], r!.expandedTo, T0 + 400 * 86_400_000);
    expect(next!.byEvent.get(7)![0]!.startMs).toBe(written.at(-1)!.startMs + 86_400_000);
  });
});
