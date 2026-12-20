// Plan 475: the calendar's tables on SQLite (the rules are the store's, `@terno/store` calendar).
import { LONG_SPAN_MS, type CalendarRow, type CalendarRows, type EventRow, type InstanceRow } from "@terno/store";
import type { Db } from "./sqlite";

const CAL = "id, sync_id, account_id, source, remote_id, name, color, zone, access, is_primary, visible, position, sync_json, created_at, updated_at";
const EV_COLS = ["sync_id", "calendar_id", "remote_id", "uid", "recurrence_id", "start_json", "end_json", "all_day", "first_ms", "rrule", "until_ms", "expanded_to", "status", "my_answer", "busy", "title", "location", "organizer", "etag", "sequence", "source_message_id", "detail_json", "created_at", "updated_at"] as const;
const EV = `id, ${EV_COLS.join(", ")}`;
const INST = "event_id, occurrence_key, calendar_id, start_ms, end_ms, all_day, long";

const eventValues = (r: Omit<EventRow, "id">) => EV_COLS.map((c) => r[c]);

export function sqlCalendarRows(db: Db): CalendarRows {
  return {
    calendars: () => db.all<CalendarRow>(`SELECT ${CAL} FROM cal_calendars ORDER BY position, id`),
    calendar: (id) => db.get<CalendarRow>(`SELECT ${CAL} FROM cal_calendars WHERE id = ?`, id),
    insertCalendar: (r) => Number(db.run(
      "INSERT INTO cal_calendars (sync_id, account_id, source, remote_id, name, color, zone, access, is_primary, visible, position, sync_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      r.sync_id, r.account_id, r.source, r.remote_id, r.name, r.color, r.zone, r.access, r.is_primary, r.visible, r.position, r.sync_json, r.created_at, r.updated_at,
    ).lastInsertRowid),
    putCalendar: (r) => {
      db.run("UPDATE cal_calendars SET account_id = ?, name = ?, color = ?, zone = ?, access = ?, is_primary = ?, visible = ?, position = ?, sync_json = ?, remote_id = ?, updated_at = ? WHERE id = ?", r.account_id, r.name, r.color, r.zone, r.access, r.is_primary, r.visible, r.position, r.sync_json, r.remote_id, r.updated_at, r.id);
    },
    deleteCalendar: (id) => { db.run("DELETE FROM cal_calendars WHERE id = ?", id); },
    event: (id) => db.get<EventRow>(`SELECT ${EV} FROM cal_events WHERE id = ?`, id),
    eventByKey: (calendarId, uid, recurrenceId) => db.get<EventRow>(`SELECT ${EV} FROM cal_events WHERE calendar_id = ? AND uid = ? AND recurrence_id = ?`, calendarId, uid, recurrenceId),
    eventsByUid: (calendarId, uid) => db.all<EventRow>(`SELECT ${EV} FROM cal_events WHERE calendar_id = ? AND uid = ? ORDER BY recurrence_id`, calendarId, uid),
    eventByRemote: (calendarId, remoteId) => db.get<EventRow>(`SELECT ${EV} FROM cal_events WHERE calendar_id = ? AND remote_id = ?`, calendarId, remoteId),
    eventsOfMessages: (ids, limit) => db.all<EventRow>(`SELECT ${EV} FROM cal_events WHERE source_message_id IN (${ids.map(() => "?").join(",")}) ORDER BY id DESC LIMIT ?`, ...ids, limit),
    scanEvents(calendarId, limit) {
      let after = 0;
      return () => {
        const rows = db.all<EventRow>(`SELECT ${EV} FROM cal_events WHERE calendar_id = ? AND id > ? ORDER BY id LIMIT ?`, calendarId, after, limit);
        after = rows.at(-1)?.id ?? after;
        return rows;
      };
    },
    eventKeys: (calendarId) => db.all<Pick<EventRow, "id" | "uid" | "recurrence_id" | "remote_id">>("SELECT id, uid, recurrence_id, remote_id FROM cal_events WHERE calendar_id = ? ORDER BY id", calendarId),
    insertEvent: (r) => Number(db.run(`INSERT INTO cal_events (${EV_COLS.join(", ")}) VALUES (${EV_COLS.map(() => "?").join(",")})`, ...eventValues(r)).lastInsertRowid),
    putEvent: (r) => { db.run(`UPDATE cal_events SET ${EV_COLS.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`, ...eventValues(r), r.id); },
    deleteEvent: (id) => { db.run("DELETE FROM cal_events WHERE id = ?", id); },
    seriesBefore: (beforeMs, limit) => db.all<EventRow>(`SELECT ${EV} FROM cal_events WHERE rrule IS NOT NULL AND (expanded_to IS NULL OR expanded_to < ?) AND (until_ms IS NULL OR until_ms > COALESCE(expanded_to, 0)) ORDER BY expanded_to, id LIMIT ?`, beforeMs, limit),
    replaceInstances: (eventId, rows) => {
      db.run("DELETE FROM cal_instances WHERE event_id = ?", eventId);
      for (const r of rows) insertInstance(db, r);
    },
    addInstances: (rows) => { for (const r of rows) insertInstance(db, r, true); },
    instancesIn: (fromMs, toMs) => [
      ...db.all<InstanceRow>(`SELECT ${INST} FROM cal_instances WHERE long = 0 AND start_ms >= ? AND start_ms < ?`, fromMs - LONG_SPAN_MS, toMs),
      ...db.all<InstanceRow>(`SELECT ${INST} FROM cal_instances WHERE long = 1 AND end_ms > ? AND start_ms < ?`, fromMs, toMs),
    ],
  };
}

function insertInstance(db: Db, r: InstanceRow, orIgnore = false): void {
  db.run(`INSERT ${orIgnore ? "OR IGNORE " : ""}INTO cal_instances (${INST}) VALUES (?,?,?,?,?,?,?)`, r.event_id, r.occurrence_key, r.calendar_id, r.start_ms, r.end_ms, r.all_day, r.long);
}
