import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { measureCalendarReads, seedCalendarLoad } from "@terno/store/conformance";
import { expect, it } from "vitest";
import { IdbMailStore } from "./index";
const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");

const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((resolve) => setTimeout(resolve, 0)) };

// plan 475: the same reads as SQLite's, and a reopen that reads none of it until Calendar is used (cold first read timed)
it("IDB: Calendar's week and month reads over two heavy years stay within budget; a reopen leaves them on disk until used", async () => {
  const factory = new IDBFactory();
  const first = await IdbMailStore.open({ name: "cal-perf", factory, platform, instantSearch: false });
  await first.whenLoaded();
  await seedCalendarLoad(first);
  await first.close();
  const store = await IdbMailStore.open({ name: "cal-perf", factory, platform, instantSearch: false });
  try {
    await store.whenLoaded();
    expect(store.calendarInMemory).toBe(false);
    const started = performance.now();
    await store.calendar.calendars();
    const cold = performance.now() - started;
    const r = await measureCalendarReads(store);
    expect(r.found.week).toBeGreaterThan(350);
    expect(r.found.month).toBeGreaterThan(6 * 350);
    expect(r.week, "a week's read (ms)").toBeLessThanOrEqual(8 * MULT);
    expect(r.month, "a month's read (ms)").toBeLessThanOrEqual(25 * MULT);
    expect(cold, "the first read after a reopen (ms)").toBeLessThanOrEqual(1500 * MULT);
  } finally {
    await store.close();
  }
}, 300_000);
