import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CALENDAR_LOAD_START, measureCalendarReads, seedCalendarLoad } from "@terno/store/conformance";
import { expect, it } from "vitest";
import { openDatabase } from "./index";
import { SqlMailStore } from "./sql-store";
import { BUDGET_MULTIPLIER } from "./test/perf";
import { copyMigrated } from "./test/helpers";

// plan 475 + plan 560: a week and a month read from ~60k instances (dense series, a daily all-day series, 20 hidden calendars)
// including 20 KB notes on the 40 daily series (unprotected and protected) and large structured attendee lists on visible singles
it("SQLite: Calendar's week and month reads over two heavy years stay within budget", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-cal-perf-"));
  const db = openDatabase(copyMigrated(join(dir, "s.db")));
  const store = new SqlMailStore(db);
  try {
    const { shown } = await seedCalendarLoad(store);
    const check = async (label: string) => {
      const r = await measureCalendarReads(store);
      // a week: ~100 singles, 280 standups, 7 all-day days and a trip; the month six times that
      expect(r.found.week, label).toBeGreaterThan(350);
      expect(r.found.month, label).toBeGreaterThan(6 * 350);
      expect(r.week, `${label}: a week's read (ms)`).toBeLessThanOrEqual(8 * BUDGET_MULTIPLIER);
      expect(r.month, `${label}: a month's read (ms)`).toBeLessThanOrEqual(25 * BUDGET_MULTIPLIER);
    };
    await check("standard");
    const notes = "x".repeat(20_000);
    db.run("UPDATE cal_events SET detail_json = ? WHERE uid GLOB 'perf-series-*'", JSON.stringify({ notes }));
    await check("20KB unprotected series");
    db.run("UPDATE cal_events SET detail_json = ? WHERE uid GLOB 'perf-series-*'", JSON.stringify({ notes, protection: { before: 15, after: 10, departure: false, kind: "busy" } }));
    await check("20KB protected series");
    const day = 24 * 3_600_000;
    const mid = CALENDAR_LOAD_START + 52 * 7 * day;
    const attendees = Array.from({ length: 200 }, (_, j) => ({ email: `person${j}@team.example`, name: `Person ${j}`, answer: "accepted", role: "required" }));
    db.run("UPDATE cal_events SET detail_json = ? WHERE calendar_id = ? AND uid GLOB 'perf-[0-9]*' AND first_ms >= ? AND first_ms < ?", JSON.stringify({ attendees }), shown, mid, mid + 42 * day);
    await check("200-attendee structured singles");
  } finally {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
