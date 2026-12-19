// Plan 475: a family's rows (a series' master and its changed occurrences, or one event) written with their instances,
// as every writer of the calendar does it: the user's edits, files, invitations and a provider's sync.

import type { CalendarStore, EventInput, EventRecord, EventSave } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import { EXPANDED_ALL, expand, firstHorizon } from "./expand";
import { instantOf } from "./times";

/** The stored event as a save's input (what isn't changing kept as it is). */
export function inputOf(e: EventRecord, now: number): EventInput {
  return {
    id: e.id,
    syncId: e.syncId,
    calendarId: e.calendarId,
    remoteId: e.remoteId,
    uid: e.uid,
    recurrenceId: e.recurrenceId,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    firstMs: e.firstMs,
    rrule: e.rrule,
    untilMs: e.untilMs,
    status: e.status === "unknown" ? undefined : e.status,
    myAnswer: e.myAnswer === "unknown" ? undefined : e.myAnswer,
    busy: e.busy,
    title: e.title,
    location: e.location,
    organizer: e.organizer,
    etag: e.etag,
    sequence: e.sequence,
    sourceMessageId: e.sourceMessageId,
    detail: e.detail,
    now,
  };
}

/**
 * A save's input as the record it will be, for the expander before the store gives it an id. Stand-in ids are distinct
 * (0 a new master, below 0 its overrides): instances are told apart by event, so two sharing one would swap rows.
 */
export function asRecord(input: EventInput, id: number): EventRecord {
  return {
    id,
    syncId: input.syncId,
    calendarId: input.calendarId,
    remoteId: input.remoteId ?? null,
    uid: input.uid,
    recurrenceId: input.recurrenceId ?? "",
    start: input.start,
    end: input.end,
    allDay: input.allDay,
    firstMs: input.firstMs,
    rrule: input.rrule ?? null,
    untilMs: input.untilMs ?? null,
    expandedTo: null,
    status: input.status ?? "confirmed",
    myAnswer: input.myAnswer ?? null,
    busy: input.busy !== false,
    title: input.title,
    location: input.location ?? null,
    organizer: input.organizer ?? null,
    etag: input.etag ?? null,
    sequence: input.sequence ?? 0,
    sourceMessageId: input.sourceMessageId ?? null,
    detail: input.detail ?? {},
    createdAt: input.now,
    updatedAt: input.now,
  };
}

/** A save with its instances: a series expanded around its overrides' slots up to its first horizon; `lone`, an override's own. */
export function withInstances(input: EventInput, overrides: readonly EventRecord[], now: number, lone = false, onUnsupported?: () => never): EventSave {
  const me = asRecord(input, input.id ?? 0);
  const r = lone ? expand(null, [me], -8.64e15, EXPANDED_ALL) : expand(me, overrides, me.firstMs, firstHorizon(me, now));
  if (!r && onUnsupported) onUnsupported();
  // a rule this build can't expand: its first occurrence alone, never nothing
  if (!r) return { input, instances: [{ occurrenceKey: "first", startMs: me.firstMs, endMs: Math.max(me.firstMs, instantOf(me.end) ?? me.firstMs), allDay: me.allDay }], expandedTo: EXPANDED_ALL };
  return { input, instances: r.byEvent.get(me.id) ?? [], expandedTo: lone ? null : r.expandedTo };
}

/**
 * A series read from a file, an invitation or a provider, written over what's stored of it (by calendar, UID and
 * RECURRENCE-ID): the master expanded around the slots of every change it has, stored ones as well as read ones (a stored
 * one stays); a lone change re-expands the stored master.
 */
export async function writeSeries(store: CalendarStore, master: EventInput | null, overrides: readonly EventInput[], stored: readonly EventRecord[], now: number, dropped: readonly number[] = []): Promise<void> {
  const storedMaster = stored.find((e) => e.recurrenceId === "") ?? null;
  const read = new Set(overrides.map((o) => o.recurrenceId));
  const slots = [...overrides.map((o, i) => asRecord(o, -1 - i)), ...stored.filter((e) => e.recurrenceId !== "" && !read.has(e.recurrenceId))];
  const series = master ?? (storedMaster?.rrule ? inputOf(storedMaster, now) : null);
  const saves = series ? [withInstances(series, slots, now)] : [];
  saves.push(...overrides.map((o) => withInstances(o, [], now, true)));
  await store.writeEvents(saves, dropped);
}

/** Stage 5: a Terno calendar's id, the same on every device: one per IMAP account address, and the one of no account. */
export const ternoCalendarId = (email: string | null): string => `terno:${email === null ? "" : normalizeAddress(email)}`;
const EXTRA = /^extra:[^:]+:terno:/;
export const isExtraCalendar = (id: string): boolean => EXTRA.test(id);
export const extraCalendarId = (parent: string, uuid: string): string => `extra:${uuid}:${parent}`;
export const ternoCalendarEmail = (syncId: string): string | null => {
  const base = syncId.replace(EXTRA, "terno:");
  return base.startsWith("terno:") && base.length > 6 ? base.slice(6) : null;
};
