import type { EventInput, InstanceInput } from "../calendar";
import type { MailStore } from "../mail-store";

const H = 3_600_000;
const DAY = 24 * H;
const NOW = 1_800_000_000_000;
/** the workload's first day (a Monday), at midnight UTC */
export const CALENDAR_LOAD_START = Date.UTC(2027, 0, 4);
const DAYS = 730;

const input = (calendarId: number, uid: string, title: string, firstMs: number, e: Partial<EventInput> = {}): EventInput => ({
  syncId: uid,
  calendarId,
  uid,
  start: { kind: "zoned", local: "2027-01-04T09:00:00", zone: "UTC" },
  end: { kind: "zoned", local: "2027-01-04T10:00:00", zone: "UTC" },
  allDay: false,
  firstMs,
  title,
  now: NOW,
  ...e,
});

/**
 * Plan 475 §Performance: a heavy calendar over two years. The shown calendar holds 10,000 single events (about 14 a day),
 * 40 daily series (29,200 occurrences), a daily all-day series (the case that once filled the long set) and 50 week-long
 * trips; 20 hidden calendars hold 1,000 events each. About 60,000 instances in all. Written in batches, as an import does.
 */
export async function seedCalendarLoad(store: MailStore): Promise<{ shown: number; hidden: number[] }> {
  const shown = (await store.calendar.createCalendar({ syncId: "perf-shown", accountId: null, source: "local", name: "Work", now: NOW })).id;
  const hidden: number[] = [];
  for (let c = 0; c < 20; c++) hidden.push((await store.calendar.createCalendar({ syncId: `perf-hidden-${c}`, accountId: null, source: "local", name: `Hidden ${c}`, visible: false, now: NOW })).id);
  const saves: { input: EventInput; instances: InstanceInput[]; expandedTo: number | null }[] = [];
  const flush = async () => {
    if (saves.length) await store.calendar.writeEvents(saves.splice(0));
  };
  const single = async (calendarId: number, n: number, i: number) => {
    const startMs = CALENDAR_LOAD_START + Math.floor((i * DAYS * DAY) / n) + (8 + (i % 10)) * H;
    saves.push({ input: input(calendarId, `perf-${calendarId}-${i}`, `Meeting ${i}`, startMs), instances: [{ occurrenceKey: String(startMs), startMs, endMs: startMs + H, allDay: false }], expandedTo: null });
    if (saves.length >= 500) await flush();
  };
  for (let i = 0; i < 10_000; i++) await single(shown, 10_000, i);
  for (const c of hidden) for (let i = 0; i < 1_000; i++) await single(c, 1_000, i);
  await flush();
  const daily = (offsetMs: number, allDay: boolean): InstanceInput[] =>
    Array.from({ length: DAYS }, (_, d) => {
      const startMs = CALENDAR_LOAD_START + d * DAY + offsetMs;
      return { occurrenceKey: String(startMs), startMs, endMs: startMs + (allDay ? DAY : 30 * 60_000), allDay };
    });
  for (let s = 0; s < 40; s++) {
    saves.push({ input: input(shown, `perf-series-${s}`, `Standup ${s}`, CALENDAR_LOAD_START + (7 + s / 4) * H, { rrule: "RRULE:FREQ=DAILY" }), instances: daily((7 + s / 4) * H, false), expandedTo: CALENDAR_LOAD_START + DAYS * DAY });
    if (saves.length >= 5) await flush();
  }
  saves.push({ input: input(shown, "perf-all-day", "Out of office", CALENDAR_LOAD_START, { allDay: true, start: { kind: "date", date: "2027-01-04" }, end: { kind: "date", date: "2027-01-05" }, rrule: "RRULE:FREQ=DAILY" }), instances: daily(0, true), expandedTo: CALENDAR_LOAD_START + DAYS * DAY });
  for (let i = 0; i < 50; i++) {
    const startMs = CALENDAR_LOAD_START + i * 14 * DAY;
    saves.push({ input: input(shown, `perf-trip-${i}`, `Trip ${i}`, startMs, { allDay: true }), instances: [{ occurrenceKey: String(startMs), startMs, endMs: startMs + 7 * DAY, allDay: true }], expandedTo: null });
  }
  await flush();
  return { shown, hidden };
}

/** The best of three reads of a week and of a month's six weeks (List reads the same stretch) mid-workload (ms), and how many each found. */
export async function measureCalendarReads(store: MailStore): Promise<{ week: number; month: number; found: { week: number; month: number } }> {
  const mid = CALENDAR_LOAD_START + 52 * 7 * DAY;
  const reads = { week: [mid, mid + 7 * DAY], month: [mid, mid + 42 * DAY] } as const;
  const out = { week: Infinity, month: Infinity, found: { week: 0, month: 0 } };
  for (let round = 0; round < 3; round++) {
    for (const key of ["week", "month"] as const) {
      const [from, to] = reads[key];
      const started = performance.now();
      const hits = await store.calendar.range(from, to);
      out[key] = Math.min(out[key], performance.now() - started);
      out.found[key] = hits.length;
    }
  }
  return out;
}
