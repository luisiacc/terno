import { describe, expect, it } from "vitest";
import type { CalendarEvent, EventTime } from "./model";
import { type ExpandCursor, expandSeries, prepareSeries } from "./recurrence";

declare const console: { log(...args: unknown[]): void };

const ZONES = ["America/New_York", "Europe/Madrid", "Asia/Tokyo", "Australia/Sydney", "America/Los_Angeles", "Europe/London"];
const RULES = [
  "FREQ=DAILY",
  "FREQ=DAILY;INTERVAL=2;COUNT=400",
  "FREQ=WEEKLY;BYDAY=MO,WE,FR",
  "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20290101T000000Z",
  "FREQ=MONTHLY;BYDAY=-1FR",
  "FREQ=MONTHLY;BYMONTHDAY=1,15;COUNT=60",
  "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2",
  "FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR",
  "FREQ=WEEKLY",
];

function series(i: number): CalendarEvent {
  const zone = ZONES[i % ZONES.length]!;
  const allDay = i % 11 === 0;
  // started anywhere in the last eight years, so forever rules have a long past to skip
  const startDay = new Date(Date.UTC(2018, 0, 1) + (i * 6151 % 2900) * 86_400_000).toISOString().slice(0, 10);
  const start: EventTime = allDay ? { kind: "date", date: startDay } : { kind: "zoned", local: `${startDay}T${String(8 + (i % 10)).padStart(2, "0")}:30:00`, zone };
  const end: EventTime = allDay ? { kind: "date", date: new Date(Date.parse(startDay) + 86_400_000).toISOString().slice(0, 10) } : { kind: "zoned", local: `${startDay}T${String(9 + (i % 10)).padStart(2, "0")}:15:00`, zone };
  return {
    id: `e${i}`, calendarId: "c", uid: `u${i}`, recurrenceId: null, start, end,
    recurrence: { rrule: RULES[i % RULES.length]!, rdates: [], exdates: i % 3 === 0 ? [{ ...start }] : [] },
    status: "confirmed", busy: true, title: "", location: null, description: null, organizer: null, attendees: [], alerts: [],
    sequence: 0, stampMs: null, remoteId: null, etag: null, extra: {},
  };
}

/**
 * Plan 475 §4: the backend fills a −1 year to +2 years horizon in the slicer's slices. 500 series (daily, weekly, monthly
 * and yearly, some forever, some started years ago, in six zones and some all day) expand within budget, each call of the
 * default step budget well inside the 8 ms a slice may take.
 */
describe("expanding a mailbox's series", () => {
  it("500 series over −1y/+2y: total ≤ 400 ms, every resumable step ≤ 8 ms (median of 5 runs)", () => {
    const now = Date.UTC(2026, 11, 15);
    const from = now - 365 * 86_400_000;
    const to = now + 2 * 365 * 86_400_000;
    const all = Array.from({ length: 500 }, (_, i) => series(i));
    const runs: { total: number; worst: number; calls: number; instances: number }[] = [];
    for (let r = 0; r < 5; r++) {
      let worst = 0;
      let calls = 0;
      let instances = 0;
      const t0 = performance.now();
      for (const master of all) {
        const ready = prepareSeries({ master, overrides: [] });
        if (ready.kind !== "prepared") throw new Error(`unsupported ${master.recurrence?.rrule}`);
        let cursor: ExpandCursor | null = null;
        do {
          const s = performance.now();
          const b = expandSeries(ready, from, to, { cursor });
          worst = Math.max(worst, performance.now() - s);
          if (b.kind !== "ok") throw new Error("unsupported");
          instances += b.instances.length;
          cursor = b.cursor;
          calls++;
        } while (cursor);
      }
      runs.push({ total: performance.now() - t0, worst, calls, instances });
    }
    // the first run is cold: each zone's offsets are read from Intl a year at a time as the walk reaches it
    const cold = runs[0]!;
    const worstStep = Math.max(...runs.map((r) => r.worst));
    runs.sort((a, b) => a.total - b.total);
    const median = runs[2]!;
    console.log(`[recurrence] 500 series, −1y/+2y: ${median.instances} instances in ${median.calls} calls, median total ${median.total.toFixed(1)} ms (cold ${cold.total.toFixed(1)} ms), slowest step ${worstStep.toFixed(2)} ms (cold run's ${cold.worst.toFixed(2)} ms)`);
    expect(median.instances).toBeGreaterThan(100_000);
    expect(median.total).toBeLessThan(400);
    expect(worstStep).toBeLessThan(8);
  });
});
