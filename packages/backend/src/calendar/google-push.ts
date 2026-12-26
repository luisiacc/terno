// Plan 475 stage 2: the changes made here to a Google account's events, sent to Google before its calendars are read
// (remote.ts runs both, one account at a time). Only what Google documents is relied on:
// - an insert names its event by an id Terno chose (the row's), so a retry that finds it taken (409) reads it back;
// - a change or delete goes under the etag last read (If-Match): a 412 means it changed in Google since, and the user's
//   edit waits as a conflict instead of overwriting it (https://developers.google.com/workspace/calendar/api/guides/version-resources);
// - one occurrence is found among the series' instances by its original start (events.instances), then changed itself;
// - guests are never told: only events without guests are changed here (service.ts), and every write says sendUpdates=none.
// Google's answer to a write is written back as a sync would write it, unless the row changed again meanwhile: then only
// its Google id and etag are kept, and it's sent again.

import type { RemoteAnswer } from "./remote";
import type { Attendee, CalendarEvent } from "@terno/calendar/model";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { selfAnswer, eventToGoogle, googleEventId, timeFromGoogle, type GoogleEvent } from "@terno/calendar/google";
import type { CalendarRecord, EventRecord } from "@terno/store";
import { engineEvent } from "./expand";
import { GoogleCalendarError, type GoogleCalendarApi } from "./google-api";
import { adoptGoogleEvent, googleAlertsOf, syncCalendarList, type GoogleSyncHost } from "./google-sync";
import type { CalendarOutbox } from "./outbox";
import { NowShared, pushChanges, REFUSED_AS_IS, Waiting, type PushDriver, type SendContext } from "./push";
import { instantOf } from "./times";

const DAY_MS = 86_400_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored row as the model's event Google's mapping writes: its guests and Google's own fields as the sync kept them. */
export function modelOf(e: EventRecord): CalendarEvent {
  const attendees: Attendee[] = (Array.isArray(e.detail.attendees) ? e.detail.attendees : []).flatMap((a): Attendee[] =>
    isObject(a) && typeof a.email === "string" ? [{ email: a.email, name: typeof a.name === "string" ? a.name : null, answer: (a.answer as Attendee["answer"]) ?? "needs-action", role: (a.role as Attendee["role"]) ?? "required", rsvp: false }] : [],
  );
  const model = engineEvent(e);
  const email = Array.isArray(e.detail.emailAlerts) ? e.detail.emailAlerts : [];
  for (const minutesBefore of email) if (Number.isInteger(minutesBefore)) model.alerts.push({ action: "email", minutesBefore });
  return { ...model, attendees, extra: { ...(isObject(e.detail.google) && e.detail.google), ...model.extra } };
}

/** The id an event made here is inserted under: its own, so a retry never makes it twice. */
const insertIdOf = (e: EventRecord): string => (typeof e.detail.googleInsertId === "string" ? e.detail.googleInsertId : googleEventId(e.syncId)) ?? googleEventId(crypto.randomUUID())!;

const failure = (e: unknown) => (e instanceof GoogleCalendarError ? e.failure : null);

/** Whether Google's copy has anyone but the calendar's owner in it: guests, or another organizer (service.ts's rule, there). */
function shared(g: GoogleEvent, cal: CalendarRecord): boolean {
  const me = (email: unknown) => typeof email === "string" && email.toLowerCase() === cal.remoteId?.toLowerCase();
  const attendees = Array.isArray(g.attendees) ? g.attendees : [];
  if (attendees.some((a) => isObject(a) && a.self !== true && !me(a.email))) return true;
  const org = g.organizer;
  return isObject(org) && org.self !== true && typeof org.email === "string" && !me(org.email);
}

/** Whether someone other than the calendar's owner organizes Google's copy: an invitation of theirs (verification #7). */
function organizedByOthers(g: GoogleEvent, cal: CalendarRecord): boolean {
  const org = g.organizer;
  return isObject(org) && org.self !== true && typeof org.email === "string" && org.email.toLowerCase() !== cal.remoteId?.toLowerCase();
}

/** What waits for this Google account is sent (push.ts has the order and the acknowledgements). */
export function pushGoogle(host: GoogleSyncHost, accountId: number, api: GoogleCalendarApi, outbox: CalendarOutbox, signal?: AbortSignal): Promise<boolean> {
  const store = host.store.calendar;
  const driver: PushDriver<GoogleEvent> = {
    source: "google",
    send: (cal, row, c) => send(api, cal, row, store, c, signal),
    read: async (cal, remoteId) => {
      try {
        return await api.event(cal.remoteId!, remoteId, signal);
      } catch (error) {
        if (["notFound", "gone"].includes(failure(error) ?? "")) return null;
        throw error;
      }
    },
    remove: async (cal, d) => {
      try {
        await api.remove(cal.remoteId!, d.remoteId, d.etag, "none", signal);
        return false;
      } catch (error) {
        // gone already: done; changed in Google since: Google's version stays
        const f = failure(error);
        if (f !== "notFound" && f !== "gone" && f !== "conflict") throw error;
        return f === "conflict";
      }
    },
    // a new event made here is inserted under Terno's own id: it's found by that id
    madeKey: (row) => insertIdOf(row),
    findMade: async (cal, key) => {
      try {
        return { found: await api.event(cal.remoteId!, key, signal), complete: true };
      } catch (error) {
        if (["notFound", "gone"].includes(failure(error) ?? "")) return { found: null, complete: true };
        throw error;
      }
    },
    shared: (cal, g) => shared(g, cal),
    reread: async (cal) => {
      const fresh = await host.store.calendar.calendar(cal.id);
      if (fresh) await host.store.calendar.updateCalendar(cal.id, { sync: { ...fresh.sync, syncToken: null }, now: host.now() });
    },
    adopt: (cal, g, uid) => adoptGoogleEvent(host, cal, g, uid),
    relist: async () => {
      await syncCalendarList(host, accountId, api, signal);
    },
    identity: (g) => ({ remoteId: g.id ?? null, etag: g.etag ?? null, uid: typeof g.iCalUID === "string" && g.iCalUID ? g.iCalUID : null }),
    cancelled: (g) => g.status === "cancelled",
    baseline: googleAlertsOf,
    again: (detail) => ({ ...detail, googleInsertId: googleEventId(host.uuid()) }),
    classify: (error) => {
      const f = failure(error);
      // Google refusing this event's change as it is (a 400), or an occurrence whose time can't be read: kept as a Terno
      // event, the account's sync going on (Astra's Outlook review #9, plan 575)
      if (f === "bad" && error instanceof GoogleCalendarError && (REFUSED_AS_IS.has(error.status) || error.reason === "occurrence")) return "kept";
      // its organizer's to change (a reason Google documents), or a calendar that may be read-only now
      if (f === "forbidden") return error instanceof GoogleCalendarError && error.reason === "forbiddenForNonOrganizer" ? "kept" : "denied";
      return f === "conflict" ? "conflict" : f === "notFound" || f === "gone" ? "gone" : null;
    },
  };
  return pushChanges(host, accountId, outbox, driver);
}

/**
 * A row as the body Google is sent: never its guests (only events without them change here, and a list sent replaces
 * Google's), its reminders only once changed here (Google's own, its defaults or email ones, stay as they are), and a
 * rule taken off a series cleared (a patch keeps any field it isn't sent). Astra's stage 2 review #3 and #10.
 */
function bodyOf(row: EventRecord, cal: CalendarRecord, patch: boolean, series?: EventRecord): GoogleEvent {
  const body = eventToGoogle(modelOf(row), cal.zone);
  delete body.attendees;
  // an occurrence changed on its own for the first time has its series' reminders (Astra's verification #6)
  const read = row.detail.googleAlerts ?? series?.detail.googleAlerts;
  const email = row.detail.googleEmailAlerts ?? series?.detail.googleEmailAlerts ?? [];
  if (read !== undefined && JSON.stringify(row.detail.alerts ?? []) === JSON.stringify(read) &&
      JSON.stringify(row.detail.emailAlerts ?? []) === JSON.stringify(email)) delete body.reminders;
  if (row.recurrenceId === "" && !body.recurrence) body.recurrence = [];
  if (patch) delete body.iCalUID;
  return body;
}

/** One row sent: a new event inserted, a known one patched, an occurrence patched as its own instance. */
async function send(api: GoogleCalendarApi, cal: CalendarRecord, row: EventRecord, store: GoogleSyncHost["store"]["calendar"], c: SendContext, signal?: AbortSignal): Promise<GoogleEvent> {
  const calendarId = cal.remoteId!;
  /**
   * Google's copy now (kept over Google's, or found already made): refused if it has guests now, gone if it was deleted
   * (a cancelled copy, or one without a version, is never written over: Astra's verification #7)
   */
  const current = async (remoteId: string) => {
    const there = await api.event(calendarId, remoteId, signal);
    if (there.status === "cancelled" || !there.etag) throw new GoogleCalendarError("gone", 410, "cancelled");
    if (shared(there, cal)) throw new NowShared(there);
    return there;
  };
  const patch = async (remoteId: string, etag: string | null) => api.patch(calendarId, remoteId, bodyOf(row, cal, true), c.forced ? (await current(remoteId)).etag! : etag, "none", signal);
  if (row.recurrenceId === "") {
    if (row.etag !== null && row.remoteId) return patch(row.remoteId, row.etag);
    const id = insertIdOf(row);
    try {
      return await api.insert(calendarId, { ...bodyOf(row, cal, false), id }, "none", signal);
    } catch (error) {
      if (failure(error) !== "duplicate") throw error;
      // a retry of one that went (its answer lost): it's there under Terno's id. Unchanged here since it went, Google's
      // copy is the answer (an edit made there since stays, Astra's verification #3); changed here since, the row as it
      // is now goes over it (that edit is never lost to the older copy, review #2)
      const there = await current(id);
      if (c.retried) return there;
      return api.patch(calendarId, id, bodyOf(row, cal, true), there.etag!, "none", signal);
    }
  }
  if (row.remoteId && row.etag !== null) return patch(row.remoteId, row.etag);
  // an occurrence changed on its own for the first time: found among the series' instances by its original start
  const series = (await store.eventsByUid(row.calendarId, row.uid)).find((e) => e.recurrenceId === "") ?? null;
  if (!series?.remoteId || series.etag === null) throw new Waiting();
  const at = instantOf((row.detail.recurrenceTime as EventRecord["start"] | undefined) ?? row.start);
  if (at === null) throw new GoogleCalendarError("bad", 0, "occurrence");
  const instances = await api.instances(calendarId, series.remoteId, { fromMs: at - DAY_MS, toMs: at + 2 * DAY_MS, signal });
  // a live one, with its version: a cancelled one is never changed back (review #8)
  const inst = instances.find((i) => {
    const t = timeFromGoogle(i.originalStartTime, cal.zone);
    return i.status !== "cancelled" && !!i.etag && t !== null && instantOf(t) === at;
  });
  // not among them (the series changed in Google since): the user chooses, as for any change made elsewhere; kept over
  // Google's, it's gone there (kept as a Terno event)
  if (!inst?.id) throw new GoogleCalendarError(c.forced ? "gone" : "conflict", c.forced ? 410 : 412, "occurrence");
  if (shared(inst, cal)) throw new NowShared(inst);
  return api.patch(calendarId, inst.id, bodyOf(row, cal, true, series), inst.etag ?? null, "none", signal);
}

/** An invitation's answer, as the guest's own response in Google's copy of the event (plan 475 §6.1). */
export interface GoogleAnswer {
  beforeSend?: RemoteAnswer["beforeSend"];
  /** the invitation's UID (Google keeps it as the event's iCalUID) */
  uid: string;
  /** the occurrence answered, as an instant (null: the series, or a single event) */
  occurrenceMs: number | null;
  /** the account's attendee address, as the invitation names it */
  you: string;
  answer: "accepted" | "tentative" | "declined";
}

const RESPONSE = { accepted: "accepted", tentative: "tentative", declined: "declined" } as const;

/**
 * Answers an invitation in the account's Google calendar: only the user's own response is sent (`attendeesOmitted`, the
 * documented way for a guest to answer), under the event's etag, and the organizer told as Google tells them. The event
 * is found by its UID, one occurrence by its original start; anything but exactly one match refuses (`notFound`), never
 * a guess. Google's answer is written to the mirror (the caller runs that inside `host.write`).
 */
export async function answerOnGoogle(host: GoogleSyncHost, cal: CalendarRecord, api: GoogleCalendarApi, a: GoogleAnswer, signal?: AbortSignal): Promise<GoogleEvent> {
  const calendarId = cal.remoteId!;
  const find = async (): Promise<GoogleEvent> => {
    const found = (await api.byICalUID(calendarId, a.uid, signal)).filter((g) => g.status !== "cancelled");
    if (a.occurrenceMs === null) {
      const singles = found.filter((g) => !g.recurringEventId);
      if (singles.length !== 1) throw new GoogleCalendarError("notFound", 404, "invitation");
      return singles[0]!;
    }
    const at = a.occurrenceMs;
    const original = (g: GoogleEvent) => {
      const t = timeFromGoogle(g.originalStartTime, cal.zone);
      return t !== null && instantOf(t) === at;
    };
    const changed = found.filter((g) => g.recurringEventId && original(g));
    if (changed.length === 1) return changed[0]!;
    const series = found.filter((g) => !g.recurringEventId && Array.isArray(g.recurrence));
    if (changed.length || series.length !== 1 || !series[0]!.id) throw new GoogleCalendarError("notFound", 404, "invitation");
    // never a cancelled one (Google lists those too, with no version): only a live occurrence is answered (review #8)
    const instances = (await api.instances(calendarId, series[0]!.id, { fromMs: at - DAY_MS, toMs: at + 2 * DAY_MS, signal })).filter((g) => g.status !== "cancelled" && original(g));
    if (instances.length !== 1) throw new GoogleCalendarError("notFound", 404, "invitation");
    return instances[0]!;
  };
  const body: GoogleEvent = { attendeesOmitted: true, attendees: [{ email: a.you, responseStatus: RESPONSE[a.answer] }] };
  for (let attempt = 0; ; attempt++) {
    const event = await find();
    // the user's own invitation, as Google has it now: they're among its guests, someone else organizes it, and it has a version
    const you = a.you.toLowerCase();
    const guest = Array.isArray(event.attendees) && event.attendees.some((x) => isObject(x) && (x.self === true || (typeof x.email === "string" && x.email.toLowerCase() === you)));
    if (!event.id || !event.etag || !guest || !organizedByOthers(event, cal)) throw new GoogleCalendarError("notFound", 404, "invitation");
    if (a.beforeSend) await a.beforeSend(selfAnswer(event));
    // disconnected (or Calendar turned off) while it was found: nothing is sent (review #7)
    if (!host.live()) throw new GoogleCalendarError("refused", 0, "disconnected");
    try {
      // the organizer hears of it, as answering in Google Calendar tells them
      return await api.patch(calendarId, event.id, body, event.etag ?? null, "all", signal);
    } catch (error) {
      // changed in Google between the read and the answer: read again, once
      if (failure(error) === "conflict" && a.beforeSend) throw new RpcError("STALE", L("invitation.refused.changed"));
      if (failure(error) === "conflict" && attempt === 0) continue;
      throw error;
    }
  }
}
