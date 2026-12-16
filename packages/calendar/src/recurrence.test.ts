import { describe, expect, it } from "vitest";
import type { CalendarEvent, EventTime, Instance } from "./model";
import { type ExpandCursor, expandAll, expandSeries, occurrenceKey, parseRule, prepareSeries } from "./recurrence";
import { zoneTimeline } from "./zone-time";

const NY = "America/New_York";
const MADRID = "Europe/Madrid";

function local(compact: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?$/.exec(compact)!;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}`;
}

const zoned = (compact: string, zone = NY): EventTime => ({ kind: "zoned", local: local(compact), zone });

function event(start: EventTime, end: EventTime, rrule: string | null, more: Partial<CalendarEvent> & { exdates?: EventTime[]; rdates?: EventTime[] } = {}): CalendarEvent {
  const { exdates = [], rdates = [], ...rest } = more;
  return {
    id: "e1", calendarId: "c", uid: "u1", recurrenceId: null, start, end,
    recurrence: rrule || exdates.length || rdates.length ? { rrule, rdates, exdates } : null,
    status: "confirmed", busy: true, title: "t", location: null, description: null, organizer: null,
    attendees: [], alerts: [], sequence: 0, stampMs: null, remoteId: null, etag: null, extra: {}, ...rest,
  };
}

/** A New York series starting at `dtstart` (09:00 local, an hour long), as RFC 5545's examples are. */
function nySeries(dtstart: string, rrule: string, exdates: string[] = []): CalendarEvent {
  const s = { kind: "zoned", local: local(dtstart), zone: NY } as const;
  const wall = Date.parse(`${s.local}Z`) + 3_600_000;
  return event(s, { kind: "zoned", local: new Date(wall).toISOString().slice(0, 19), zone: NY }, rrule, { exdates: exdates.map((x) => zoned(x)) });
}

/** Each instance's wall clock in `zone`, `YYYY-MM-DD HH:MM`. */
function walls(list: readonly Instance[], zone = NY): string[] {
  const tl = zoneTimeline(zone)!;
  return list.map((i) => new Date(tl.wallAt(i.startMs)).toISOString().slice(0, 16).replace("T", " "));
}

const ms = (iso: string) => Date.parse(iso);

function expanded(master: CalendarEvent, from = "1990-01-01T00:00:00Z", to = "2010-01-01T00:00:00Z"): Instance[] {
  const r = expandAll({ master, overrides: [] }, ms(from), ms(to));
  if (!Array.isArray(r)) throw new Error(`unsupported: ${r.reason} ${r.detail}`);
  return r;
}

/** `days("1997-09", 2, 3)` → ["1997-09-02 09:00", "1997-09-03 09:00"] */
const days = (month: string, ...ds: number[]) => ds.map((d) => `${month}-${String(d).padStart(2, "0")} 09:00`);
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

describe("RFC 5545 §3.8.5.3, every example", () => {
  const cases: { name: string; dtstart: string; rrule: string; exdates?: string[]; take?: number; to?: string; expect: string[] }[] = [
    { name: "daily for 10 occurrences", dtstart: "19970902T090000", rrule: "FREQ=DAILY;COUNT=10", expect: days("1997-09", ...range(2, 11)) },
    { name: "daily until December 24, 1997", dtstart: "19970902T090000", rrule: "FREQ=DAILY;UNTIL=19971224T000000Z", expect: [...days("1997-09", ...range(2, 30)), ...days("1997-10", ...range(1, 31)), ...days("1997-11", ...range(1, 30)), ...days("1997-12", ...range(1, 23))] },
    { name: "every other day, forever", dtstart: "19970902T090000", rrule: "FREQ=DAILY;INTERVAL=2", to: "1997-12-04T00:00:00Z", expect: [...days("1997-09", 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30), ...days("1997-10", 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30), ...days("1997-11", 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29), ...days("1997-12", 1, 3)] },
    { name: "every 10 days, 5 occurrences", dtstart: "19970902T090000", rrule: "FREQ=DAILY;INTERVAL=10;COUNT=5", expect: [...days("1997-09", 2, 12, 22), ...days("1997-10", 2, 12)] },
    { name: "every day in January for 3 years (YEARLY)", dtstart: "19980101T090000", rrule: "FREQ=YEARLY;UNTIL=20000131T140000Z;BYMONTH=1;BYDAY=SU,MO,TU,WE,TH,FR,SA", expect: [...days("1998-01", ...range(1, 31)), ...days("1999-01", ...range(1, 31)), ...days("2000-01", ...range(1, 31))] },
    { name: "every day in January for 3 years (DAILY)", dtstart: "19980101T090000", rrule: "FREQ=DAILY;UNTIL=20000131T140000Z;BYMONTH=1", expect: [...days("1998-01", ...range(1, 31)), ...days("1999-01", ...range(1, 31)), ...days("2000-01", ...range(1, 31))] },
    { name: "weekly for 10 occurrences", dtstart: "19970902T090000", rrule: "FREQ=WEEKLY;COUNT=10", expect: [...days("1997-09", 2, 9, 16, 23, 30), ...days("1997-10", 7, 14, 21, 28), ...days("1997-11", 4)] },
    { name: "weekly until December 24, 1997", dtstart: "19970902T090000", rrule: "FREQ=WEEKLY;UNTIL=19971224T000000Z", expect: [...days("1997-09", 2, 9, 16, 23, 30), ...days("1997-10", 7, 14, 21, 28), ...days("1997-11", 4, 11, 18, 25), ...days("1997-12", 2, 9, 16, 23)] },
    { name: "every other week, forever", dtstart: "19970902T090000", rrule: "FREQ=WEEKLY;INTERVAL=2;WKST=SU", to: "1998-02-18T00:00:00Z", expect: [...days("1997-09", 2, 16, 30), ...days("1997-10", 14, 28), ...days("1997-11", 11, 25), ...days("1997-12", 9, 23), ...days("1998-01", 6, 20), ...days("1998-02", 3, 17)] },
    { name: "Tuesday and Thursday for five weeks (UNTIL)", dtstart: "19970902T090000", rrule: "FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH", expect: [...days("1997-09", 2, 4, 9, 11, 16, 18, 23, 25, 30), ...days("1997-10", 2)] },
    { name: "Tuesday and Thursday for five weeks (COUNT)", dtstart: "19970902T090000", rrule: "FREQ=WEEKLY;COUNT=10;WKST=SU;BYDAY=TU,TH", expect: [...days("1997-09", 2, 4, 9, 11, 16, 18, 23, 25, 30), ...days("1997-10", 2)] },
    { name: "every other week on Monday, Wednesday and Friday until December 24", dtstart: "19970901T090000", rrule: "FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000Z;WKST=SU;BYDAY=MO,WE,FR", expect: [...days("1997-09", 1, 3, 5, 15, 17, 19, 29), ...days("1997-10", 1, 3, 13, 15, 17, 27, 29, 31), ...days("1997-11", 10, 12, 14, 24, 26, 28), ...days("1997-12", 8, 10, 12, 22)] },
    { name: "every other week on Tuesday and Thursday, 8 occurrences", dtstart: "19970902T090000", rrule: "FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH", expect: [...days("1997-09", 2, 4, 16, 18, 30), ...days("1997-10", 2, 14, 16)] },
    { name: "monthly on the first Friday, 10 occurrences", dtstart: "19970905T090000", rrule: "FREQ=MONTHLY;COUNT=10;BYDAY=1FR", expect: [...days("1997-09", 5), ...days("1997-10", 3), ...days("1997-11", 7), ...days("1997-12", 5), ...days("1998-01", 2), ...days("1998-02", 6), ...days("1998-03", 6), ...days("1998-04", 3), ...days("1998-05", 1), ...days("1998-06", 5)] },
    { name: "monthly on the first Friday until December 24", dtstart: "19970905T090000", rrule: "FREQ=MONTHLY;UNTIL=19971224T000000Z;BYDAY=1FR", expect: [...days("1997-09", 5), ...days("1997-10", 3), ...days("1997-11", 7), ...days("1997-12", 5)] },
    { name: "every other month on the first and last Sunday, 10 occurrences", dtstart: "19970907T090000", rrule: "FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU", expect: [...days("1997-09", 7, 28), ...days("1997-11", 2, 30), ...days("1998-01", 4, 25), ...days("1998-03", 1, 29), ...days("1998-05", 3, 31)] },
    { name: "monthly on the second-to-last Monday for 6 months", dtstart: "19970922T090000", rrule: "FREQ=MONTHLY;COUNT=6;BYDAY=-2MO", expect: [...days("1997-09", 22), ...days("1997-10", 20), ...days("1997-11", 17), ...days("1997-12", 22), ...days("1998-01", 19), ...days("1998-02", 16)] },
    { name: "monthly on the third-to-last day, forever", dtstart: "19970928T090000", rrule: "FREQ=MONTHLY;BYMONTHDAY=-3", to: "1998-03-01T00:00:00Z", expect: [...days("1997-09", 28), ...days("1997-10", 29), ...days("1997-11", 28), ...days("1997-12", 29), ...days("1998-01", 29), ...days("1998-02", 26)] },
    { name: "monthly on the 2nd and 15th, 10 occurrences", dtstart: "19970902T090000", rrule: "FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15", expect: [...days("1997-09", 2, 15), ...days("1997-10", 2, 15), ...days("1997-11", 2, 15), ...days("1997-12", 2, 15), ...days("1998-01", 2, 15)] },
    { name: "monthly on the first and last day, 10 occurrences", dtstart: "19970930T090000", rrule: "FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1", expect: [...days("1997-09", 30), ...days("1997-10", 1, 31), ...days("1997-11", 1, 30), ...days("1997-12", 1, 31), ...days("1998-01", 1, 31), ...days("1998-02", 1)] },
    { name: "every 18 months on the 10th to 15th, 10 occurrences", dtstart: "19970910T090000", rrule: "FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15", expect: [...days("1997-09", 10, 11, 12, 13, 14, 15), ...days("1999-03", 10, 11, 12, 13)] },
    { name: "every Tuesday, every other month", dtstart: "19970902T090000", rrule: "FREQ=MONTHLY;INTERVAL=2;BYDAY=TU", to: "1998-04-01T00:00:00Z", expect: [...days("1997-09", 2, 9, 16, 23, 30), ...days("1997-11", 4, 11, 18, 25), ...days("1998-01", 6, 13, 20, 27), ...days("1998-03", 3, 10, 17, 24, 31)] },
    { name: "yearly in June and July, 10 occurrences", dtstart: "19970610T090000", rrule: "FREQ=YEARLY;COUNT=10;BYMONTH=6,7", expect: [1997, 1998, 1999, 2000, 2001].flatMap((y) => [...days(`${y}-06`, 10), ...days(`${y}-07`, 10)]) },
    { name: "every other year in January, February and March, 10 occurrences", dtstart: "19970310T090000", rrule: "FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3", expect: [...days("1997-03", 10), ...[1999, 2001, 2003].flatMap((y) => [...days(`${y}-01`, 10), ...days(`${y}-02`, 10), ...days(`${y}-03`, 10)])] },
    { name: "every third year on the 1st, 100th and 200th day, 10 occurrences", dtstart: "19970101T090000", rrule: "FREQ=YEARLY;INTERVAL=3;COUNT=10;BYYEARDAY=1,100,200", expect: [...days("1997-01", 1), ...days("1997-04", 10), ...days("1997-07", 19), ...days("2000-01", 1), ...days("2000-04", 9), ...days("2000-07", 18), ...days("2003-01", 1), ...days("2003-04", 10), ...days("2003-07", 19), ...days("2006-01", 1)] },
    { name: "every 20th Monday of the year, forever", dtstart: "19970519T090000", rrule: "FREQ=YEARLY;BYDAY=20MO", to: "2000-01-01T00:00:00Z", expect: [...days("1997-05", 19), ...days("1998-05", 18), ...days("1999-05", 17)] },
    { name: "Monday of week number 20, forever", dtstart: "19970512T090000", rrule: "FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO", to: "2000-01-01T00:00:00Z", expect: [...days("1997-05", 12), ...days("1998-05", 11), ...days("1999-05", 17)] },
    { name: "every Thursday in March, forever", dtstart: "19970313T090000", rrule: "FREQ=YEARLY;BYMONTH=3;BYDAY=TH", to: "2000-01-01T00:00:00Z", expect: [...days("1997-03", 13, 20, 27), ...days("1998-03", 5, 12, 19, 26), ...days("1999-03", 4, 11, 18, 25)] },
    { name: "every Thursday in June, July and August, forever", dtstart: "19970605T090000", rrule: "FREQ=YEARLY;BYDAY=TH;BYMONTH=6,7,8", to: "2000-01-01T00:00:00Z", expect: [...days("1997-06", 5, 12, 19, 26), ...days("1997-07", 3, 10, 17, 24, 31), ...days("1997-08", 7, 14, 21, 28), ...days("1998-06", 4, 11, 18, 25), ...days("1998-07", 2, 9, 16, 23, 30), ...days("1998-08", 6, 13, 20, 27), ...days("1999-06", 3, 10, 17, 24), ...days("1999-07", 1, 8, 15, 22, 29), ...days("1999-08", 5, 12, 19, 26)] },
    { name: "every Friday the 13th, forever (DTSTART excluded)", dtstart: "19970902T090000", rrule: "FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13", exdates: ["19970902T090000"], to: "2001-01-01T00:00:00Z", expect: [...days("1998-02", 13), ...days("1998-03", 13), ...days("1998-11", 13), ...days("1999-08", 13), ...days("2000-10", 13)] },
    { name: "the first Saturday after the first Sunday, forever", dtstart: "19970913T090000", rrule: "FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13", to: "1998-07-01T00:00:00Z", expect: [...days("1997-09", 13), ...days("1997-10", 11), ...days("1997-11", 8), ...days("1997-12", 13), ...days("1998-01", 10), ...days("1998-02", 7), ...days("1998-03", 7), ...days("1998-04", 11), ...days("1998-05", 9), ...days("1998-06", 13)] },
    { name: "U.S. Presidential Election day, forever", dtstart: "19961105T090000", rrule: "FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8", to: "2005-01-01T00:00:00Z", expect: [...days("1996-11", 5), ...days("2000-11", 7), ...days("2004-11", 2)] },
    { name: "the third of Tuesday, Wednesday or Thursday, for 3 months", dtstart: "19970904T090000", rrule: "FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3", expect: [...days("1997-09", 4), ...days("1997-10", 7), ...days("1997-11", 6)] },
    { name: "the second-to-last weekday of the month", dtstart: "19970929T090000", rrule: "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2", to: "1998-04-01T00:00:00Z", expect: [...days("1997-09", 29), ...days("1997-10", 30), ...days("1997-11", 27), ...days("1997-12", 30), ...days("1998-01", 29), ...days("1998-02", 26), ...days("1998-03", 30)] },
    // RFC 5545 erratum 3883: the example's UNTIL (17:00Z, 13:00 EDT) contradicts its own 15:00; 21:00Z is the intended 17:00 EDT
    { name: "every 3 hours from 9:00 to 17:00 on one day", dtstart: "19970902T090000", rrule: "FREQ=HOURLY;INTERVAL=3;UNTIL=19970902T210000Z", expect: ["1997-09-02 09:00", "1997-09-02 12:00", "1997-09-02 15:00"] },
    { name: "every 15 minutes for 6 occurrences", dtstart: "19970902T090000", rrule: "FREQ=MINUTELY;INTERVAL=15;COUNT=6", expect: ["09:00", "09:15", "09:30", "09:45", "10:00", "10:15"].map((t) => `1997-09-02 ${t}`) },
    { name: "every hour and a half for 4 occurrences", dtstart: "19970902T090000", rrule: "FREQ=MINUTELY;INTERVAL=90;COUNT=4", expect: ["09:00", "10:30", "12:00", "13:30"].map((t) => `1997-09-02 ${t}`) },
    { name: "every 20 minutes from 9:00 to 16:40 every day (DAILY)", dtstart: "19970902T090000", rrule: "FREQ=DAILY;BYHOUR=9,10,11,12,13,14,15,16;BYMINUTE=0,20,40", to: "1997-09-04T04:00:00Z", expect: ["1997-09-02", "1997-09-03"].flatMap((d) => range(9, 16).flatMap((h) => [0, 20, 40].map((m) => `${d} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`))) },
    { name: "every 20 minutes from 9:00 to 16:40 every day (MINUTELY)", dtstart: "19970902T090000", rrule: "FREQ=MINUTELY;INTERVAL=20;BYHOUR=9,10,11,12,13,14,15,16", to: "1997-09-04T04:00:00Z", expect: ["1997-09-02", "1997-09-03"].flatMap((d) => range(9, 16).flatMap((h) => [0, 20, 40].map((m) => `${d} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`))) },
    { name: "WKST makes a difference (MO)", dtstart: "19970805T090000", rrule: "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO", expect: days("1997-08", 5, 10, 19, 24) },
    { name: "WKST makes a difference (SU)", dtstart: "19970805T090000", rrule: "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU", expect: days("1997-08", 5, 17, 19, 31) },
    { name: "an invalid date (February 30) is ignored", dtstart: "20070115T090000", rrule: "FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5", expect: [...days("2007-01", 15, 30), ...days("2007-02", 15), ...days("2007-03", 15, 30)] },
  ];

  it.each(cases)("$name", (c) => {
    const got = expanded(nySeries(c.dtstart, c.rrule, c.exdates), "1990-01-01T00:00:00Z", c.to ?? "2010-01-01T00:00:00Z");
    expect(walls(got)).toEqual(c.expect);
  });

  it("the HOURLY example as written stops at its UNTIL (13:00 EDT)", () => {
    expect(walls(expanded(nySeries("19970902T090000", "FREQ=HOURLY;INTERVAL=3;UNTIL=19970902T170000Z")))).toEqual(["1997-09-02 09:00", "1997-09-02 12:00"]);
  });

  it("every occurrence keeps 09:00 on the wall across the DST change (EDT → EST is a UTC hour later)", () => {
    const got = expanded(nySeries("19970902T090000", "FREQ=WEEKLY;COUNT=10"));
    expect(new Date(got[0]!.startMs).toISOString()).toBe("1997-09-02T13:00:00.000Z");
    expect(new Date(got[9]!.startMs).toISOString()).toBe("1997-11-04T14:00:00.000Z");
    expect(got.every((i) => i.endMs - i.startMs === 3_600_000)).toBe(true);
  });
});

describe("zones: gaps and folds", () => {
  it("America/New_York spring gap: 02:30 doesn't exist, it moves forward to 03:30 EDT", () => {
    const master = event(zoned("20240309T023000"), zoned("20240309T033000"), "FREQ=DAILY;COUNT=3");
    const got = expanded(master, "2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z");
    expect(walls(got)).toEqual(["2024-03-09 02:30", "2024-03-10 03:30", "2024-03-11 02:30"]);
    expect(new Date(got[1]!.startMs).toISOString()).toBe("2024-03-10T07:30:00.000Z");
  });

  it("America/New_York autumn fold: 01:30 happens twice, the first (EDT) is the occurrence", () => {
    const master = event(zoned("20241102T013000"), zoned("20241102T020000"), "FREQ=DAILY;COUNT=3");
    const got = expanded(master, "2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z");
    expect(got.map((i) => new Date(i.startMs).toISOString())).toEqual(["2024-11-02T05:30:00.000Z", "2024-11-03T05:30:00.000Z", "2024-11-04T06:30:00.000Z"]);
  });

  it("Europe/Madrid: a weekly 09:00 keeps its wall time over both changes", () => {
    const master = event(zoned("20240320T090000", MADRID), zoned("20240320T100000", MADRID), "FREQ=WEEKLY;UNTIL=20241106T235959Z");
    const got = expanded(master, "2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z");
    expect(walls(got, MADRID).every((w) => w.endsWith("09:00"))).toBe(true);
    const iso = got.map((i) => new Date(i.startMs).toISOString());
    expect(iso[0]).toBe("2024-03-20T08:00:00.000Z"); // CET
    expect(iso[2]).toBe("2024-04-03T07:00:00.000Z"); // CEST from March 31
    expect(iso.at(-1)).toBe("2024-11-06T08:00:00.000Z"); // CET again from October 27
  });

  it("Europe/Madrid gap: 02:15 on 31 March 2024 is 03:15 CEST", () => {
    const master = event(zoned("20240330T021500", MADRID), zoned("20240330T030000", MADRID), "FREQ=DAILY;COUNT=2");
    const got = expanded(master, "2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z");
    expect(walls(got, MADRID)).toEqual(["2024-03-30 02:15", "2024-03-31 03:15"]);
  });

  it("an hour-long event keeps its exact length when the clock changes during it", () => {
    const master = event(zoned("20241102T013000"), zoned("20241102T023000"), "FREQ=DAILY;COUNT=2");
    const got = expanded(master, "2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z");
    expect(got.map((i) => i.endMs - i.startMs)).toEqual([3_600_000, 3_600_000]);
  });
});

describe("all-day, floating, EXDATE, RDATE, overrides", () => {
  const date = (d: string): EventTime => ({ kind: "date", date: d });

  it("an all-day weekly series: dates at midnight, a day long, short (≤ 24 h)", () => {
    const got = expanded(event(date("2024-01-01"), date("2024-01-02"), "FREQ=WEEKLY;COUNT=3"), "2023-01-01T00:00:00Z", "2025-01-01T00:00:00Z");
    expect(got.map((i) => new Date(i.startMs).toISOString().slice(0, 10))).toEqual(["2024-01-01", "2024-01-08", "2024-01-15"]);
    expect(got.every((i) => i.allDay && !i.long && i.endMs - i.startMs === 86_400_000)).toBe(true);
    expect(got.map((i) => i.occurrenceKey)).toEqual(["20240101", "20240108", "20240115"]);
  });

  it("an all-day series placed in the viewer's zone (floatingZone) starts at their midnight", () => {
    const r = expandAll({ master: event(date("2024-07-01"), date("2024-07-04"), "FREQ=YEARLY;COUNT=2"), overrides: [] }, ms("2024-01-01T00:00:00Z"), ms("2026-01-01T00:00:00Z"), { floatingZone: MADRID });
    expect(Array.isArray(r)).toBe(true);
    const got = r as Instance[];
    expect(new Date(got[0]!.startMs).toISOString()).toBe("2024-06-30T22:00:00.000Z");
    expect(got[0]!.long).toBe(true); // three days
  });

  it("COUNT counts excluded occurrences (EXDATE removes, it doesn't extend)", () => {
    const master = event(zoned("20240101T100000"), zoned("20240101T110000"), "FREQ=DAILY;COUNT=5", { exdates: [zoned("20240102T100000"), { kind: "zoned", local: "2024-01-04T15:00:00", zone: "UTC" }] });
    expect(walls(expanded(master, "2023-01-01T00:00:00Z", "2025-01-01T00:00:00Z"))).toEqual(["2024-01-01 10:00", "2024-01-03 10:00", "2024-01-05 10:00"]);
  });

  it("UNTIL in UTC on a floating series compares the occurrence placed in its floating zone", () => {
    const master = event({ kind: "floating", local: "2024-01-01T09:00:00" }, { kind: "floating", local: "2024-01-01T10:00:00" }, "FREQ=DAILY;UNTIL=20240103T090000Z");
    const inUtc = expandAll({ master, overrides: [] }, ms("2023-01-01T00:00:00Z"), ms("2025-01-01T00:00:00Z")) as Instance[];
    expect(inUtc).toHaveLength(3);
    // in New York 09:00 is 14:00Z: the third is past UNTIL
    const inNy = expandAll({ master, overrides: [] }, ms("2023-01-01T00:00:00Z"), ms("2025-01-01T00:00:00Z"), { floatingZone: NY }) as Instance[];
    expect(inNy).toHaveLength(2);
  });

  it("a floating UNTIL compares wall times; a DATE UNTIL includes its whole day", () => {
    const floating = event(zoned("20240101T090000"), zoned("20240101T100000"), "FREQ=DAILY;UNTIL=20240103T090000");
    expect(expanded(floating, "2023-01-01T00:00:00Z", "2025-01-01T00:00:00Z")).toHaveLength(3);
    const byDate = event(zoned("20240101T090000"), zoned("20240101T100000"), "FREQ=DAILY;UNTIL=20240103");
    expect(expanded(byDate, "2023-01-01T00:00:00Z", "2025-01-01T00:00:00Z")).toHaveLength(3);
  });

  it("RDATE adds occurrences (once, even when the rule has them too); DTSTART counts even off the rule", () => {
    const master = event(zoned("20240102T090000"), zoned("20240102T100000"), "FREQ=WEEKLY;BYDAY=MO;COUNT=3", { rdates: [zoned("20240110T090000"), zoned("20240108T090000")] });
    // DTSTART (a Tuesday) + two Mondays = COUNT 3; the RDATE on the 8th is a Monday already there
    expect(walls(expanded(master, "2023-01-01T00:00:00Z", "2025-01-01T00:00:00Z"))).toEqual(["2024-01-02 09:00", "2024-01-08 09:00", "2024-01-10 09:00", "2024-01-15 09:00"]);
  });

  it("an override replaces its occurrence (matched by instant, whatever zone its RECURRENCE-ID names); a cancelled one removes it", () => {
    const master = event(zoned("20240101T090000"), zoned("20240101T100000"), "FREQ=DAILY;COUNT=4");
    const moved = { ...event(zoned("20240102T150000"), zoned("20240102T160000"), null), id: "o1", recurrenceId: { kind: "zoned", local: "2024-01-02T14:00:00", zone: "UTC" } as EventTime };
    const cancelled = { ...event(zoned("20240103T090000"), zoned("20240103T100000"), null), id: "o2", status: "cancelled" as const, recurrenceId: zoned("20240103T090000") };
    const r = expandAll({ master, overrides: [moved, cancelled] }, ms("2023-01-01T00:00:00Z"), ms("2025-01-01T00:00:00Z")) as Instance[];
    expect(r.map((i) => [i.eventId, walls([i])[0]])).toEqual([["e1", "2024-01-01 09:00"], ["o1", "2024-01-02 15:00"], ["e1", "2024-01-04 09:00"]]);
    expect(r[1]!.occurrenceKey).toBe(occurrenceKey(zoned("20240102T090000")));
  });

  it("an override moved into the range shows even when its original occurrence is outside it", () => {
    const master = event(zoned("20240101T090000"), zoned("20240101T100000"), "FREQ=DAILY;COUNT=10");
    const moved = { ...event(zoned("20240301T090000"), zoned("20240301T100000"), null), id: "o1", recurrenceId: zoned("20240105T090000") };
    const r = expandAll({ master, overrides: [moved] }, ms("2024-02-01T00:00:00Z"), ms("2024-04-01T00:00:00Z")) as Instance[];
    expect(r.map((i) => i.eventId)).toEqual(["o1"]);
  });

  it("overrides without their series (an invitation to one occurrence) expand on their own", () => {
    const only = { ...event(zoned("20240105T090000"), zoned("20240105T100000"), null), recurrenceId: zoned("20240105T090000") };
    expect(expandAll({ master: null, overrides: [only] }, ms("2024-01-01T00:00:00Z"), ms("2024-02-01T00:00:00Z"))).toHaveLength(1);
  });

  it("a single event is one instance, when it overlaps the half-open range", () => {
    const single = event(zoned("20240105T090000"), zoned("20240105T100000"), null);
    expect(expandAll({ master: single, overrides: [] }, ms("2024-01-05T14:00:00Z"), ms("2024-01-05T15:00:00Z"))).toHaveLength(1);
    expect(expandAll({ master: single, overrides: [] }, ms("2024-01-05T15:00:00Z"), ms("2024-01-06T00:00:00Z"))).toHaveLength(0);
    expect(expandAll({ master: single, overrides: [] }, ms("2024-01-05T00:00:00Z"), ms("2024-01-05T14:00:00Z"))).toHaveLength(0);
  });

  it("an occurrence that started before the range but runs into it is in it", () => {
    const long = event(zoned("20240101T090000"), zoned("20240103T090000"), "FREQ=WEEKLY");
    const r = expandAll({ master: long, overrides: [] }, ms("2024-03-05T00:00:00Z"), ms("2024-03-05T01:00:00Z")) as Instance[];
    expect(walls(r)).toEqual(["2024-03-04 09:00"]);
    expect(r[0]!.long).toBe(true);
  });
});

describe("bounded and resumable", () => {
  const daily = event(zoned("20200101T090000"), zoned("20200101T093000"), "FREQ=DAILY");

  it("a daily-forever series over a 3-year range: every day, in small slices that resume exactly", () => {
    const from = ms("2025-01-01T00:00:00Z");
    const to = ms("2028-01-01T00:00:00Z");
    const ready = prepareSeries({ master: daily, overrides: [] });
    if (ready.kind !== "prepared") throw new Error("unsupported");
    const all: Instance[] = [];
    let cursor: ExpandCursor | null = null;
    let calls = 0;
    do {
      const b = expandSeries(ready, from, to, { cursor, maxSteps: 100 });
      if (b.kind !== "ok") throw new Error("unsupported");
      expect(b.steps).toBeLessThanOrEqual(100 + 10);
      all.push(...b.instances);
      cursor = b.cursor;
      calls++;
    } while (cursor && calls < 1000);
    expect(cursor).toBeNull();
    expect(all).toHaveLength(365 * 3);
    expect(new Set(all.map((i) => i.occurrenceKey)).size).toBe(all.length);
    expect(calls).toBeGreaterThan(10);
    // it skipped the five years before the range rather than walking them (≈ 88 calls if it had)
    expect(calls).toBeLessThan(40);
  });

  it("a rule that never matches (February 30) ends where the range ends", () => {
    const never = event(zoned("20240101T090000"), zoned("20240101T100000"), "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30");
    expect(walls(expanded(never, "2024-01-01T00:00:00Z", "2124-01-01T00:00:00Z"))).toEqual(["2024-01-01 09:00"]);
  });

  it("a tiny budget still makes progress every call", () => {
    const yearly = event(zoned("20240101T090000"), zoned("20240101T100000"), "FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3");
    let cursor: ExpandCursor | null = null;
    const got: Instance[] = [];
    let calls = 0;
    do {
      const b = expandSeries({ master: yearly, overrides: [] }, ms("2020-01-01T00:00:00Z"), ms("2030-01-01T00:00:00Z"), { cursor, maxSteps: 1 });
      if (b.kind !== "ok") throw new Error("unsupported");
      got.push(...b.instances);
      cursor = b.cursor;
    } while (cursor && ++calls < 100);
    expect(walls(got.sort((a, b) => a.startMs - b.startMs))).toEqual(["2024-01-01 09:00", "2024-12-31 09:00", "2025-12-31 09:00"]);
  });

  it("unsupported and invalid rules are typed results, never throws", () => {
    for (const [rule, reason] of [
      ["FREQ=SECONDLY", "frequency"],
      ["FREQ=FORTNIGHTLY", "rule"],
      ["INTERVAL=2", "rule"],
      ["FREQ=DAILY;BYMONTH=13", "rule"],
      ["FREQ=DAILY;BYDAY=0MO", "rule"],
      ["FREQ=DAILY;COUNT=0", "rule"],
      ["FREQ=DAILY;UNTIL=20240230", "rule"],
      ["FREQ=YEARLY;RSCALE=CHINESE", "part"],
      ["FREQ=DAILY;FOO=1", "rule"],
      ["garbage", "rule"],
    ] as const) {
      const r = expandSeries({ master: event(zoned("20240101T090000"), zoned("20240101T100000"), rule), overrides: [] }, 0, ms("2030-01-01T00:00:00Z"));
      expect(r.kind, rule).toBe("unsupported");
      expect(r.kind === "unsupported" && r.reason, rule).toBe(reason);
    }
    const hourlyOnDates = expandSeries({ master: event({ kind: "date", date: "2024-01-01" }, { kind: "date", date: "2024-01-02" }, "FREQ=HOURLY"), overrides: [] }, 0, 1e13);
    expect(hourlyOnDates.kind === "unsupported" && hourlyOnDates.reason).toBe("frequency");
    const badZone = expandSeries({ master: event({ kind: "zoned", local: "2024-01-01T09:00:00", zone: "Mars/Olympus" }, zoned("20240101T100000"), "FREQ=DAILY"), overrides: [] }, 0, 1e13);
    expect(badZone.kind === "unsupported" && badZone.reason).toBe("zone");
  });

  it("parseRule reads every part", () => {
    expect(parseRule("FREQ=MONTHLY;INTERVAL=2;COUNT=5;BYDAY=2MO,-1FR,SU;BYMONTHDAY=-1,15;BYSETPOS=1,-1;WKST=SU;BYHOUR=9;BYMINUTE=30;BYSECOND=0;X-NAME=1")).toMatchObject({
      freq: "MONTHLY", interval: 2, count: 5, wkst: 0, byDay: [{ n: 2, weekday: 1 }, { n: -1, weekday: 5 }, { n: 0, weekday: 0 }], byMonthDay: [-1, 15], bySetPos: [1, -1], byHour: [9], byMinute: [30], bySecond: [0],
    });
    expect(parseRule("FREQ=YEARLY;BYWEEKNO=-1;BYYEARDAY=-366;BYMONTH=12;UNTIL=20241231T235959Z")).toMatchObject({ byWeekNo: [-1], byYearDay: [-366], byMonth: [12], until: { kind: "utc", ms: ms("2024-12-31T23:59:59Z") } });
  });

  it("BYWEEKNO counts weeks that start in the previous year (ISO week 1 of 2026 starts 29 Dec 2025)", () => {
    const w1 = event(zoned("20250101T090000"), zoned("20250101T100000"), "FREQ=YEARLY;BYWEEKNO=1;BYDAY=MO");
    expect(walls(expanded(w1, "2025-01-01T00:00:00Z", "2027-01-01T00:00:00Z"))).toEqual(["2025-01-01 09:00", "2025-12-29 09:00"]);
    const last = event(zoned("20200101T090000"), zoned("20200101T100000"), "FREQ=YEARLY;BYWEEKNO=-1;BYDAY=TH");
    // the last ISO week of 2020 is week 53 (Thursday 31 December)
    expect(walls(expanded(last, "2020-01-01T00:00:00Z", "2021-06-01T00:00:00Z"))).toEqual(["2020-01-01 09:00", "2020-12-31 09:00"]);
  });
});
