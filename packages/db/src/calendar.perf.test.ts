import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measureCalendarReads, seedCalendarLoad } from "@terno/store/conformance";
import { expect, it } from "vitest";
import { openDatabase } from "./index";
import { SqlMailStore } from "./sql-store";
import { BUDGET_MULTIPLIER } from "./test/perf";
import { copyMigrated } from "./test/helpers";

// plan 475: a week and a month read from ~60k instances (dense series, a daily all-day series, 20 hidden calendars)
// (measured 1.5 and 7 ms; the budgets about five times that), the hidden calendars' rows never costing the shown ones
it("SQLite: Calendar's week and month reads over two heavy years stay within budget", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-cal-perf-"));
  const store = new SqlMailStore(openDatabase(copyMigrated(join(dir, "s.db"))));
  try {
    await seedCalendarLoad(store);
    const r = await measureCalendarReads(store);
    // a week: ~100 singles, 280 standups, 7 all-day days and a trip; the month six times that
    expect(r.found.week).toBeGreaterThan(350);
    expect(r.found.month).toBeGreaterThan(6 * 350);
    expect(r.week, "a week's read (ms)").toBeLessThanOrEqual(8 * BUDGET_MULTIPLIER);
    expect(r.month, "a month's read (ms)").toBeLessThanOrEqual(25 * BUDGET_MULTIPLIER);
  } finally {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
