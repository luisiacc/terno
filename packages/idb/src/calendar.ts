// Plan 475: the calendar's tables on IndexedDB, like SQL's (packages/db/src/calendar.ts; the rules are the store's).
// The memory mirror's indexes are equality maps, so a short instance is kept under its start's UTC day (`day`) and a
// range reads the days it spans (one more before: a short instance lasts at most a day); long ones are few, read whole.
import { LONG_SPAN_MS, type CalendarRow, type CalendarRows, type EventRow, type InstanceRow } from "@terno/store";
import { T, type Ctx } from "./mail";

const DAY = 86_400_000;
const dayOf = (ms: number) => Math.floor(ms / DAY);
const strip = <R extends Record<string, unknown>>(r: R, extra: readonly string[]): R => {
  const out = { ...r };
  for (const k of extra) delete out[k];
  return out;
};

export function idbCalendarRows(c: Ctx): CalendarRows {
  const cals = () => T(c, "cal_calendars");
  const events = () => T(c, "cal_events");
  const instances = () => T(c, "cal_instances");
  const instance = (r: InstanceRow) => ({ ...r, day: r.long ? null : dayOf(r.start_ms) });
  const out = (r: Record<string, unknown>) => strip(r, ["day"]) as unknown as InstanceRow;
  return {
    calendars: () => [...cals().all()].map((r) => ({ ...r }) as unknown as CalendarRow).sort((a, b) => a.position - b.position || a.id - b.id),
    calendar: (id) => cals().get(id) as unknown as CalendarRow | undefined,
    insertCalendar: (r) => {
      const row = { ...r, id: null } as unknown as Record<string, unknown>;
      cals().insert(row);
      return row.id as number;
    },
    putCalendar: (r) => { cals().put({ ...r } as unknown as Record<string, unknown>); },
    deleteCalendar: (id) => { cals().delete(id); },
    event: (id) => events().get(id) as unknown as EventRow | undefined,
    eventByKey: (calendarId, uid, recurrenceId) => events().by("key", calendarId, uid, recurrenceId)[0] as unknown as EventRow | undefined,
    eventsByUid: (calendarId, uid) => (events().by("uid", calendarId, uid) as unknown as EventRow[]).sort((a, b) => (a.recurrence_id < b.recurrence_id ? -1 : a.recurrence_id > b.recurrence_id ? 1 : 0)),
    eventByRemote: (calendarId, remoteId) => events().by("remote", calendarId, remoteId)[0] as unknown as EventRow | undefined,
    eventsOfMessages: (ids, limit) => (ids.flatMap((id) => events().by("fk_source_message_id", id)) as unknown as EventRow[]).sort((a, b) => b.id - a.id).slice(0, limit),
    scanEvents(calendarId, limit) {
      const table = events();
      const keys = table.keysBy("fk_calendar_id", calendarId);
      return () => {
        const rows: EventRow[] = [];
        while (rows.length < limit) {
          const key = keys.next();
          if (key.done) break;
          const row = table.rows.get(key.value);
          if (row?.calendar_id === calendarId) rows.push(row as unknown as EventRow);
        }
        return rows;
      };
    },
    eventKeys: (calendarId) => (events().by("fk_calendar_id", calendarId) as unknown as EventRow[]).map((e) => ({ id: e.id, uid: e.uid, recurrence_id: e.recurrence_id, remote_id: e.remote_id })).sort((a, b) => a.id - b.id),
    insertEvent: (r) => {
      const row = { ...r, id: null } as unknown as Record<string, unknown>;
      events().insert(row);
      return row.id as number;
    },
    putEvent: (r) => { events().put({ ...r } as unknown as Record<string, unknown>); },
    deleteEvent: (id) => { events().delete(id); },
    seriesBefore: (beforeMs, limit) => (events().by("series") as unknown as EventRow[])
      .filter((e) => (e.expanded_to === null || e.expanded_to < beforeMs) && (e.until_ms === null || e.until_ms > (e.expanded_to ?? 0)))
      .sort((a, b) => (a.expanded_to ?? -Infinity) - (b.expanded_to ?? -Infinity) || a.id - b.id)
      .slice(0, limit),
    replaceInstances: (eventId, rows) => {
      for (const r of instances().by("fk_event_id", eventId)) instances().deleteRow(r);
      for (const r of rows) instances().put(instance(r));
    },
    addInstances: (rows) => { for (const r of rows) if (!instances().has(r.event_id, r.occurrence_key)) instances().put(instance(r)); },
    instancesIn: (fromMs, toMs) => {
      const hits: InstanceRow[] = [];
      for (let d = dayOf(fromMs - LONG_SPAN_MS); d <= dayOf(toMs); d++) for (const r of instances().by("day", d)) hits.push(out(r));
      for (const r of instances().by("long", 1)) if (r.end_ms as number > fromMs && (r.start_ms as number) < toMs) hits.push(out(r));
      return hits;
    },
  };
}
