import { rangeRows, type CalendarRows, type EventInput, type InstanceInput } from "@terno/store";
import { describe, expect, it, vi } from "vitest";
import { sqlCalendarRows } from "./calendar";
import { SqlMailStore } from "./sql-store";
import { testDb } from "./test/helpers";

const NOW = 1_800_000_000_000;
const H = 3_600_000;
const DAY = 24 * H;
const T0 = Date.UTC(2027, 2, 1, 9);

const ev = (calendarId: number, over: Partial<EventInput> = {}): EventInput => ({
  syncId: `ev-${Math.random()}`,
  calendarId,
  uid: over.uid ?? `uid-${Math.random()}`,
  start: { kind: "zoned", local: "2027-03-01T09:00:00", zone: "UTC" },
  end: { kind: "zoned", local: "2027-03-01T10:00:00", zone: "UTC" },
  allDay: false,
  firstMs: T0,
  title: "Event",
  now: NOW,
  ...over,
});

const inst = (startMs: number, endMs: number, key = String(startMs), allDay = false): InstanceInput => ({
  occurrenceKey: key,
  startMs,
  endMs,
  allDay,
});

describe("calendar range SQL batching and projection (plan 560)", () => {
  it("reads 150 distinct events in 3 SQL statements, transfers detail_json only for protected events, and fetches recurring events once", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const cal = await store.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Work", now: NOW });
    const hidden = await store.calendar.createCalendar({ syncId: "c2", accountId: null, source: "local", name: "Hidden", visible: false, now: NOW });
    const pad = "x".repeat(10_000);
    const protection = { before: 15, after: 10, departure: false, kind: "busy" as const };
    const protectedSingleBytes = Buffer.byteLength(JSON.stringify({ notes: pad, protection }));

    await store.calendar.writeEvents([
      ...Array.from({ length: 150 }, (_, i) => {
        const startMs = T0 + i * 4 * H;
        return {
          input: ev(cal.id, {
            syncId: `s-${i}`,
            uid: `u-${i}`,
            firstMs: startMs,
            title: `Event ${i}`,
            detail: i === 0 ? { notes: pad, protection } : { notes: pad },
          }),
          instances: [inst(startMs, startMs + H)],
          expandedTo: null,
        };
      }),
      // hidden calendar event in the same window must not be returned or copy detail_json
      {
        input: ev(hidden.id, { syncId: "h-0", uid: "uh-0", title: "Hidden", detail: { notes: pad, protection } }),
        instances: [inst(T0 + H, T0 + 2 * H)],
        expandedTo: null,
      },
    ]);

    const measure = async (fromMs: number, toMs: number, calendarIds?: readonly number[]) => {
      let statements = 0;
      let detailBytes = 0;
      const origAll = db.all.bind(db);
      const origGet = db.get.bind(db);
      const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...params) => {
        statements++;
        const rows = origAll(sql, ...params) as Record<string, unknown>[];
        for (const r of rows) {
          if (typeof r.detail_json === "string") detailBytes += Buffer.byteLength(r.detail_json);
          if (typeof r.protection_json === "string") detailBytes += Buffer.byteLength(r.protection_json);
        }
        return rows;
      });
      const getSpy = vi.spyOn(db, "get").mockImplementation((sql, ...params) => {
        statements++;
        const r = origGet(sql, ...params) as Record<string, unknown> | undefined;
        if (r && typeof r.detail_json === "string") detailBytes += Buffer.byteLength(r.detail_json);
        if (r && typeof r.protection_json === "string") detailBytes += Buffer.byteLength(r.protection_json);
        return r;
      });
      try {
        const hits = await store.calendar.range(fromMs, toMs, calendarIds);
        return { hits, statements, detailBytes };
      } finally {
        allSpy.mockRestore();
        getSpy.mockRestore();
      }
    };

    const explicit = await measure(T0, T0 + 30 * DAY, [cal.id]);
    expect(explicit.hits).toHaveLength(150);
    expect(explicit.statements).toBe(3); // 2 bounded partial-index instance queries + 1 batched event lookup
    // only the single protected event's detail_json crosses SQLite (10,082 B vs 1,501,870 B)
    expect(explicit.detailBytes).toBe(protectedSingleBytes);
    expect(explicit.hits[0]?.protection).toEqual(protection);
    expect(explicit.hits.slice(1).every((h) => !Object.hasOwn(h, "protection"))).toBe(true);

    const visible = await measure(T0, T0 + 30 * DAY, undefined);
    expect(visible.hits).toHaveLength(150);
    expect(visible.statements).toBe(4); // 1 cal_calendars + 2 instance arms + 1 batched event lookup
    expect(visible.detailBytes).toBe(protectedSingleBytes);

    // empty range executes only the 2 instance arms (skips batched event query)
    const emptyRange = await measure(T0 + 60 * DAY, T0 + 90 * DAY, [cal.id]);
    expect(emptyRange.hits).toEqual([]);
    expect(emptyRange.statements).toBe(2);
    expect(emptyRange.detailBytes).toBe(0);

    // protected recurring series with 30 occurrences transfers detail_json ONCE (20,082 B, not 30x)
    const seriesCal = await store.calendar.createCalendar({ syncId: "c3", accountId: null, source: "local", name: "Series", now: NOW });
    const seriesDetail = { notes: "y".repeat(20_000), protection };
    await store.calendar.saveEvent(
      ev(seriesCal.id, { syncId: "rec-1", uid: "rec-1", title: "Daily", rrule: "RRULE:FREQ=DAILY", detail: seriesDetail }),
      Array.from({ length: 30 }, (_, d) => inst(T0 + d * DAY, T0 + d * DAY + H, `d-${d}`)),
      T0 + 30 * DAY,
    );
    const recurring = await measure(T0, T0 + 30 * DAY, [seriesCal.id]);
    expect(recurring.hits).toHaveLength(30);
    expect(recurring.statements).toBe(3);
    expect(recurring.detailBytes).toBe(Buffer.byteLength(JSON.stringify(seriesDetail)));
    expect(recurring.hits.every((h) => h.recurring && h.protection?.kind === "busy")).toBe(true);

    // empty calendarIds executes zero SQL queries
    const emptyExplicit = await measure(T0, T0 + 30 * DAY, []);
    expect(emptyExplicit.hits).toEqual([]);
    expect(emptyExplicit.statements).toBe(0);
    expect(emptyExplicit.detailBytes).toBe(0);

    // all calendars hidden executes only the calendar visibility lookup, zero instance/event queries
    await store.calendar.updateCalendar(cal.id, { visible: false, now: NOW + 1 });
    await store.calendar.updateCalendar(seriesCal.id, { visible: false, now: NOW + 1 });
    const allHidden = await measure(T0, T0 + 30 * DAY, undefined);
    expect(allHidden.hits).toEqual([]);
    expect(allHidden.statements).toBe(1);
    expect(allHidden.detailBytes).toBe(0);
  });

  it("uses bounded cal_instances_short, cal_instances_long, and cal_events PK lookup before and after ANALYZE", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const shown = await store.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Work", now: NOW });
    const hidden = await store.calendar.createCalendar({ syncId: "c2", accountId: null, source: "local", name: "Hidden", visible: false, now: NOW });

    const saves = [];
    for (let i = 0; i < 400; i++) {
      const startMs = T0 + (i - 100) * 6 * H;
      saves.push({
        input: ev(i % 2 === 0 ? shown.id : hidden.id, { syncId: `s-${i}`, uid: `u-${i}`, firstMs: startMs, title: `Short ${i}` }),
        instances: [inst(startMs, startMs + H)],
        expandedTo: null,
      });
    }
    for (let i = 0; i < 20; i++) {
      const startMs = T0 + (i - 5) * 3 * DAY;
      saves.push({
        input: ev(shown.id, { syncId: `l-${i}`, uid: `ul-${i}`, firstMs: startMs, title: `Long ${i}`, allDay: true }),
        instances: [inst(startMs, startMs + 5 * DAY, `l-${i}`, true)],
        expandedTo: null,
      });
    }
    await store.calendar.writeEvents(saves);

    const checkPlans = async (label: string) => {
      const queries: { sql: string; params: unknown[] }[] = [];
      const origAll = db.all.bind(db);
      const spy = vi.spyOn(db, "all").mockImplementation((sql, ...params) => {
        queries.push({ sql, params });
        return origAll(sql, ...params);
      });
      try {
        const hits = await store.calendar.range(T0, T0 + 14 * DAY, [shown.id]);
        expect(hits.length, label).toBeGreaterThan(0);
      } finally {
        spy.mockRestore();
      }
      expect(queries, label).toHaveLength(3);
      const plans = queries.map((q) =>
        db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...(q.params as (string | number | null)[])).map((r) => r.detail).join(" | "),
      );
      // short arm must bound BOTH lower and upper start_ms on cal_instances_short (never an unbounded historical scan)
      expect(plans[0], `${label} short`).toMatch(/USING INDEX cal_instances_short \(start_ms>\? AND start_ms<\?\)/);
      expect(plans[0], `${label} short`).not.toMatch(/SCAN cal_instances\b/);
      // long arm must bound end_ms on cal_instances_long
      expect(plans[1], `${label} long`).toMatch(/USING INDEX cal_instances_long \(end_ms>\?\)/);
      expect(plans[1], `${label} long`).not.toMatch(/SCAN cal_instances\b/);
      // batched event query must drive from json_each into cal_events INTEGER PRIMARY KEY
      expect(plans[2], `${label} events`).toMatch(/SEARCH e USING INTEGER PRIMARY KEY \(rowid=\?\)/);
      expect(plans[2], `${label} events`).not.toMatch(/SCAN (e|cal_events)\b/);
    };

    await checkPlans("before ANALYZE");
    db.exec("ANALYZE");
    await checkPlans("after ANALYZE");
  });

  it("matches the fallback path exactly across zero-length, long, cancelled, unknown enum, malformed JSON, protection, recurrence and tie-break order", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const cal = await store.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Work", now: NOW });
    const hidden = await store.calendar.createCalendar({ syncId: "c2", accountId: null, source: "local", name: "Hidden", visible: false, now: NOW });
    const fromMs = T0;
    const toMs = T0 + 7 * DAY;

    const protection = { before: 10, after: 5, departure: true, kind: "focus" as const };
    const eZeroBefore = await store.calendar.saveEvent(ev(cal.id, { title: "Zero before" }), [inst(fromMs - 1, fromMs - 1, "zb")], null);
    const eZeroAtStart = await store.calendar.saveEvent(ev(cal.id, { title: "Zero at start" }), [inst(fromMs, fromMs, "zs")], null);
    const eZeroInside = await store.calendar.saveEvent(ev(cal.id, { title: "Zero inside" }), [inst(fromMs + H, fromMs + H, "zi")], null);
    const eZeroAtEnd = await store.calendar.saveEvent(ev(cal.id, { title: "Zero at end" }), [inst(toMs, toMs, "ze")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Ends at start" }), [inst(fromMs - H, fromMs, "es")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Exact 24h overlapping" }), [inst(fromMs - DAY + 1, fromMs + 1, "d1")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Long overlapping" }), [inst(fromMs - 5 * DAY, fromMs + 2 * DAY, "lg", true)], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Cancelled", status: "cancelled" }), [inst(fromMs + 2 * H, fromMs + 3 * H, "cn")], null);
    const eUnknown = await store.calendar.saveEvent(ev(cal.id, { title: "Unknown enums" }), [inst(fromMs + 2 * H, fromMs + 3 * H, "uk")], null);
    const eBadJson = await store.calendar.saveEvent(ev(cal.id, { title: "Malformed json" }), [inst(fromMs + 3 * H, fromMs + 4 * H, "bj")], null);
    const eBadProtJson = await store.calendar.saveEvent(ev(cal.id, { title: "Malformed protection json" }), [inst(fromMs + 3 * H, fromMs + 4 * H, "bp")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Protected", detail: { notes: "héllo 世界 🚀", protection } }), [inst(fromMs + 4 * H, fromMs + 5 * H, "pr")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Stringified protection", detail: { protection: JSON.stringify(protection) } }), [inst(fromMs + 4 * H, fromMs + 5 * H, "sp")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Invalid protection shape", detail: { protection: { before: -1 } } }), [inst(fromMs + 4 * H, fromMs + 5 * H, "ip")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "NUL protection key", detail: { ["protection\u0000x"]: protection } }), [inst(fromMs + 4 * H, fromMs + 5 * H, "np")], null);
    const eDeepProt = await store.calendar.saveEvent(ev(cal.id, { title: "Deep nested protection" }), [inst(fromMs + 4 * H, fromMs + 5 * H, "dp")], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Series master", rrule: "RRULE:FREQ=DAILY", location: "Room 1", busy: false, myAnswer: "tentative" }), [
      inst(fromMs + 5 * H, fromMs + 6 * H, "k-b"),
      inst(fromMs + 5 * H, fromMs + 6 * H, "k-a"),
    ], null);
    await store.calendar.saveEvent(ev(cal.id, { title: "Series override", recurrenceId: "20270301T140000Z" }), [inst(fromMs + 5 * H, fromMs + 7 * H, "ov")], null);
    await store.calendar.saveEvent(ev(hidden.id, { title: "Hidden event" }), [inst(fromMs + H, fromMs + 2 * H, "hd")], null);

    // inject unknown enum values, malformed detail_json, and >1000-depth JSON directly in SQLite
    db.run("UPDATE cal_events SET status = 'rescheduled', my_answer = 'maybe' WHERE id = ?", eUnknown.id);
    db.run("UPDATE cal_events SET detail_json = '{not valid json' WHERE id = ?", eBadJson.id);
    db.run(`UPDATE cal_events SET detail_json = '{"protection": broken' WHERE id = ?`, eBadProtJson.id);
    db.run("UPDATE cal_events SET detail_json = ? WHERE id = ?", `{"deep":${"[".repeat(1001)}1${"]".repeat(1001)},"protection":${JSON.stringify(protection)}}`, eDeepProt.id);

    const sqlRows = sqlCalendarRows(db);
    expect(sqlRows.rangeBatch).toBeTypeOf("function");
    const fallbackRows = { ...sqlRows, rangeBatch: undefined };

    for (const ids of [undefined, [cal.id], [hidden.id], [cal.id, hidden.id], [cal.id, cal.id], [] as number[]]) {
      const batched = rangeRows(sqlRows, fromMs, toMs, ids);
      const fallback = rangeRows(fallbackRows, fromMs, toMs, ids);
      expect(batched).toEqual(fallback);
      expect(batched.map((h) => Object.keys(h).sort())).toEqual(fallback.map((h) => Object.keys(h).sort()));
    }

    const hits = await store.calendar.range(fromMs, toMs);
    const titles = hits.map((h) => h.title);
    expect(titles).not.toContain("Zero before");
    expect(titles).not.toContain("Zero at end");
    expect(titles).not.toContain("Ends at start");
    expect(titles).not.toContain("Cancelled");
    expect(titles).not.toContain("Hidden event");
    expect(titles).toContain("Zero at start");
    expect(titles).toContain("Zero inside");
    expect(titles).toContain("Exact 24h overlapping");
    expect(titles).toContain("Long overlapping");
    expect(hits.find((h) => h.eventId === eZeroBefore.id)).toBeUndefined();
    expect(hits.find((h) => h.eventId === eZeroAtStart.id)).toMatchObject({ startMs: fromMs, endMs: fromMs });
    expect(hits.find((h) => h.eventId === eZeroInside.id)).toMatchObject({ startMs: fromMs + H, endMs: fromMs + H });
    expect(hits.find((h) => h.eventId === eZeroAtEnd.id)).toBeUndefined();
    expect(hits.find((h) => h.eventId === eUnknown.id)).toMatchObject({ status: "unknown", myAnswer: "unknown" });
    expect(hits.find((h) => h.title === "Protected")).toMatchObject({ protection });
    expect(Object.hasOwn(hits.find((h) => h.title === "Protected")!, "protection")).toBe(true);
    expect(hits.find((h) => h.title === "Deep nested protection")).toMatchObject({ protection });
    // absent, malformed, stringified, NUL-key, and invalid protection shapes omit the property cleanly on both paths
    for (const title of ["Malformed json", "Malformed protection json", "Stringified protection", "NUL protection key", "Invalid protection shape"]) {
      const hit = hits.find((h) => h.title === title)!;
      expect(hit, title).toBeDefined();
      expect(Object.hasOwn(hit, "protection"), title).toBe(false);
    }
    expect(hits.find((h) => h.title === "Series master")).toMatchObject({ recurring: true, location: "Room 1", busy: false, myAnswer: "tentative" });
    expect(hits.find((h) => h.title === "Series override")).toMatchObject({ recurring: true });
    // same startMs tie-break: longer endMs first, then occurrenceKey ascending
    const at5h = hits.filter((h) => h.startMs === fromMs + 5 * H);
    expect(at5h.map((h) => [h.title, h.occurrenceKey])).toEqual([
      ["Series override", "ov"],
      ["Series master", "k-a"],
      ["Series master", "k-b"],
    ]);
  });

  it("enforces final tie-breakers (eventId, occurrenceKey) even when rows arrive in reverse order", () => {
    const db = testDb();
    const base = sqlCalendarRows(db);
    const reversed: CalendarRows = {
      ...base,
      rangeBatch: () => ({
        instances: [
          { event_id: 20, occurrence_key: "k-b", calendar_id: 1, start_ms: T0, end_ms: T0 + H, all_day: 0 },
          { event_id: 20, occurrence_key: "k-a", calendar_id: 1, start_ms: T0, end_ms: T0 + H, all_day: 0 },
          { event_id: 10, occurrence_key: "k-z", calendar_id: 1, start_ms: T0, end_ms: T0 + H, all_day: 0 },
          { event_id: 10, occurrence_key: "k-a", calendar_id: 1, start_ms: T0, end_ms: T0 + H, all_day: 0 },
        ],
        events: [
          { id: 20, title: "E20", location: null, status: "confirmed", my_answer: null, busy: 1, rrule: null, recurrence_id: "", protection_json: null },
          { id: 10, title: "E10", location: null, status: "confirmed", my_answer: null, busy: 1, rrule: null, recurrence_id: "", protection_json: null },
        ],
      }),
    };
    const hits = rangeRows(reversed, T0, T0 + DAY, [1]);
    expect(hits.map((h) => [h.eventId, h.occurrenceKey])).toEqual([
      [10, "k-a"],
      [10, "k-z"],
      [20, "k-a"],
      [20, "k-b"],
    ]);
  });

  it("projects alerts and demoSample only when options.alerts is true, keeps UI range untouched, and matches fallback parity (plan 564)", async () => {
    const db = testDb();
    const store = new SqlMailStore(db);
    const cal = await store.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Work", now: NOW });
    const pad = "x".repeat(10_000);
    const protection = { before: 15, after: 10, departure: true, kind: "busy" as const };

    const eCustom = await store.calendar.saveEvent(ev(cal.id, { title: "Custom alerts", detail: { notes: pad, alerts: [0, 15, -5, 1.5, "10", null] } }), [inst(T0, T0 + H, "a1")], null);
    const eMuted = await store.calendar.saveEvent(ev(cal.id, { title: "Muted alerts", detail: { notes: pad, alerts: [] } }), [inst(T0 + H, T0 + 2 * H, "a2")], null);
    const ePlain = await store.calendar.saveEvent(ev(cal.id, { title: "Plain notes", detail: { notes: pad } }), [inst(T0 + 2 * H, T0 + 3 * H, "a3")], null);
    const eDemo = await store.calendar.saveEvent(ev(cal.id, { title: "Demo sample", detail: { notes: pad, demoSample: true, alerts: [10] } }), [inst(T0 + 3 * H, T0 + 4 * H, "a4")], null);
    const eDemoOnly = await store.calendar.saveEvent(ev(cal.id, { title: "Demo truthy only", detail: { notes: pad, demoSample: "yes" } }), [inst(T0 + 3 * H + 30 * 60_000, T0 + 4 * H, "a4b")], null);
    const eDemoFalse = await store.calendar.saveEvent(ev(cal.id, { title: "Demo false", detail: { notes: pad, demoSample: false, alerts: [5] } }), [inst(T0 + 4 * H, T0 + 5 * H, "a5")], null);
    const eProt = await store.calendar.saveEvent(ev(cal.id, { title: "Protected", detail: { notes: pad, protection } }), [inst(T0 + 5 * H, T0 + 6 * H, "a6")], null);
    const eDeclinedAlerts = await store.calendar.saveEvent(ev(cal.id, { title: "Declined alerts", myAnswer: "declined", detail: { notes: pad, alerts: [15] } }), [inst(T0 + 5 * H + 30 * 60_000, T0 + 6 * H, "a6b")], null);
    const eDeclinedProt = await store.calendar.saveEvent(ev(cal.id, { title: "Declined protected", myAnswer: "declined", detail: { notes: pad, alerts: [15], demoSample: true, protection } }), [inst(T0 + 5 * H + 45 * 60_000, T0 + 6 * H, "a6c")], null);
    const eNul = await store.calendar.saveEvent(ev(cal.id, { title: "NUL alerts key", detail: { notes: pad, ["alerts\u0000x"]: [10] } }), [inst(T0 + 6 * H, T0 + 7 * H, "a7")], null);
    const eBadAlerts = await store.calendar.saveEvent(ev(cal.id, { title: "Malformed alerts json" }), [inst(T0 + 7 * H, T0 + 8 * H, "a8")], null);
    const eDeepAlerts = await store.calendar.saveEvent(ev(cal.id, { title: "Deep nested alerts" }), [inst(T0 + 8 * H, T0 + 9 * H, "a9")], null);
    const eSeries = await store.calendar.saveEvent(ev(cal.id, { title: "Daily series", rrule: "RRULE:FREQ=DAILY", detail: { notes: pad, alerts: [20] } }), [
      inst(T0 + 9 * H, T0 + 10 * H, "s1"),
      inst(T0 + DAY + 9 * H, T0 + DAY + 10 * H, "s2"),
    ], null);

    db.run(`UPDATE cal_events SET detail_json = '{"alerts": [10' WHERE id = ?`, eBadAlerts.id);
    db.run("UPDATE cal_events SET detail_json = ? WHERE id = ?", `{"deep":${"[".repeat(1001)}1${"]".repeat(1001)},"alerts":[30]}`, eDeepAlerts.id);

    const measure = async (opts?: { alerts?: boolean }) => {
      let statements = 0;
      let detailBytes = 0;
      const queries: { sql: string; params: unknown[] }[] = [];
      const origAll = db.all.bind(db);
      const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...params) => {
        statements++;
        queries.push({ sql, params });
        const rows = origAll(sql, ...params) as Record<string, unknown>[];
        for (const r of rows) {
          if (typeof r.detail_json === "string") detailBytes += Buffer.byteLength(r.detail_json);
          if (typeof r.protection_json === "string") detailBytes += Buffer.byteLength(r.protection_json);
        }
        return rows;
      });
      try {
        const hits = await store.calendar.range(T0, T0 + 3 * DAY, [cal.id], opts);
        return { hits, statements, detailBytes, queries };
      } finally {
        allSpy.mockRestore();
      }
    };

    const rawBytes = (e: { id: number }) => Buffer.byteLength(db.get<{ detail_json: string }>("SELECT detail_json FROM cal_events WHERE id = ?", e.id)!.detail_json);

    // Normal UI range (both undefined and explicit { alerts: false }): ONLY protected events cross SQLite; no alerts/demoSample keys.
    const expectedUiBytes = rawBytes(eProt) + rawBytes(eDeclinedProt);
    for (const opts of [undefined, { alerts: false }]) {
      const ui = await measure(opts);
      expect(ui.statements).toBe(3);
      expect(ui.detailBytes).toBe(expectedUiBytes);
      for (const h of ui.hits) {
        expect(Object.hasOwn(h, "alerts")).toBe(false);
        expect(Object.hasOwn(h, "demoSample")).toBe(false);
      }
    }

    // Alerts range: Plain notes, NUL-key, and declined-without-protection events transfer 0 detail_json bytes; recurring series transfers detail_json ONCE.
    const al = await measure({ alerts: true });
    expect(al.statements).toBe(3);
    const expectedAlertBytes = [eCustom, eMuted, eDemo, eDemoOnly, eDemoFalse, eProt, eDeclinedProt, eBadAlerts, eDeepAlerts, eSeries]
      .reduce((sum, e) => sum + rawBytes(e), 0);
    expect(al.detailBytes).toBe(expectedAlertBytes);

    // EXPLAIN QUERY PLAN for RANGE_EVENTS_ALERTS_SQL probes cal_events via INTEGER PRIMARY KEY before and after ANALYZE.
    const checkEventPlan = () => {
      const q = al.queries[2]!;
      const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...(q.params as (string | number | null)[])).map((r) => r.detail).join(" | ");
      expect(plan).toMatch(/SEARCH e USING INTEGER PRIMARY KEY \(rowid=\?\)/);
      expect(plan).not.toMatch(/SCAN (e|cal_events)\b/);
    };
    checkEventPlan();
    db.exec("ANALYZE");
    checkEventPlan();

    // Exact parity (values + keys) between rangeBatch and fallback path with { alerts: true } and without.
    const sqlRows = sqlCalendarRows(db);
    const fallbackRows = { ...sqlRows, rangeBatch: undefined };
    for (const opts of [undefined, { alerts: false }, { alerts: true }]) {
      const batched = rangeRows(sqlRows, T0, T0 + 3 * DAY, [cal.id], opts);
      const fallback = rangeRows(fallbackRows, T0, T0 + 3 * DAY, [cal.id], opts);
      expect(batched).toEqual(fallback);
      expect(batched.map((h) => Object.keys(h).sort())).toEqual(fallback.map((h) => Object.keys(h).sort()));
    }

    const byId = (id: number) => al.hits.find((h) => h.eventId === id)!;
    expect(byId(eCustom.id).alerts).toEqual([0, 15]);
    expect(byId(eMuted.id).alerts).toEqual([]);
    expect(byId(ePlain.id).alerts).toEqual([]);
    expect(byId(eDemo.id)).toMatchObject({ alerts: [10], demoSample: true });
    expect(byId(eDemoOnly.id)).toMatchObject({ alerts: [], demoSample: true });
    expect(byId(eDemoFalse.id).alerts).toEqual([5]);
    expect(Object.hasOwn(byId(eDemoFalse.id), "demoSample")).toBe(false);
    expect(byId(eProt.id)).toMatchObject({ alerts: [], protection });
    expect(byId(eDeclinedAlerts.id).alerts).toEqual([]);
    expect(Object.hasOwn(byId(eDeclinedAlerts.id), "demoSample")).toBe(false);
    expect(byId(eDeclinedProt.id)).toMatchObject({ alerts: [], protection });
    expect(Object.hasOwn(byId(eDeclinedProt.id), "demoSample")).toBe(false);
    expect(byId(eNul.id).alerts).toEqual([]);
    expect(byId(eBadAlerts.id).alerts).toEqual([]);
    expect(byId(eDeepAlerts.id).alerts).toEqual([30]);
    expect(al.hits.filter((h) => h.eventId === eSeries.id).map((h) => h.alerts)).toEqual([[20], [20]]);
  });
});
