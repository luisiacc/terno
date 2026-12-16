// Plan 475 stage 2: the changes made here to a Google account's events, sent to Google before its calendars are read
// (remote.ts runs both, one account at a time). Only what Google documents is relied on:
// - an insert names its event by an id Terno chose (the row's), so a retry that finds it taken (409) reads it back;
// - a change or delete goes under the etag last read (If-Match): a 412 means it changed in Google since, and the user's
//   edit waits as a conflict instead of overwriting it (https://developers.google.com/workspace/calendar/api/guides/version-resources);
// - one occurrence is found among the series' instances by its original start (events.instances), then changed itself;
// - guests are never told: only events without guests are changed here (service.ts), and every write says sendUpdates=none.
// Google's answer to a write is written back as a sync would write it, unless the row changed again meanwhile: then only
// its Google id and etag are kept, and it's sent again.

import type { Attendee, CalendarEvent } from "@terno/calendar/model";
import { eventToGoogle, googleEventId, timeFromGoogle, type GoogleEvent } from "@terno/calendar/google";
import type { CalendarRecord, EventRecord } from "@terno/store";
import { engineEvent } from "./expand";
import { inputOf } from "./family";
import { GoogleCalendarError, type GoogleCalendarApi } from "./google-api";
import { adoptGoogleEvent, type GoogleSyncHost } from "./google-sync";
import { rowPrint, type CalendarOutbox } from "./outbox";
import { instantOf } from "./times";

const DAY_MS = 86_400_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored row as the model's event Google's mapping writes: its guests and Google's own fields as the sync kept them. */
export function modelOf(e: EventRecord): CalendarEvent {
  const attendees: Attendee[] = (Array.isArray(e.detail.attendees) ? e.detail.attendees : []).flatMap((a): Attendee[] =>
    isObject(a) && typeof a.email === "string" ? [{ email: a.email, name: typeof a.name === "string" ? a.name : null, answer: (a.answer as Attendee["answer"]) ?? "needs-action", role: (a.role as Attendee["role"]) ?? "required", rsvp: false }] : [],
  );
  return { ...engineEvent(e), attendees, extra: isObject(e.detail.google) ? e.detail.google : {} };
}

/** The id an event made here is inserted under: its own, so a retry never makes it twice. */
const insertIdOf = (e: EventRecord): string => (typeof e.detail.googleInsertId === "string" ? e.detail.googleInsertId : googleEventId(e.syncId)) ?? googleEventId(crypto.randomUUID())!;

/** Not sent yet: its series isn't at Google yet (it goes first, and this on the next pass). */
class Waiting extends Error {}

const failure = (e: unknown) => (e instanceof GoogleCalendarError ? e.failure : null);

/**
 * What waits for this account is sent. True when anything here changed (a write's answer, a conflict). A failure that
 * isn't the event's own (the network, quota, a refusal) stops the push and is the sync's to report.
 */
export async function pushGoogle(host: GoogleSyncHost, accountId: number, api: GoogleCalendarApi, outbox: CalendarOutbox, signal?: AbortSignal): Promise<boolean> {
  const store = host.store.calendar;
  const all = new Map((await store.calendars()).map((c) => [c.id, c]));
  const mine = (calendarId: number): CalendarRecord | null | undefined => {
    const c = all.get(calendarId);
    // gone, or no longer Google's: nothing to send (null); another account's: not this push's (undefined)
    if (!c || c.source !== "google" || !c.remoteId) return null;
    return c.accountId === accountId ? c : undefined;
  };
  let changed = false;
  const o = await outbox.read();

  for (const d of o.deletes) {
    const cal = mine(d.calendarId);
    if (cal === undefined) continue;
    if (!host.live()) return changed;
    if (cal) {
      try {
        await api.remove(cal.remoteId!, d.remoteId, d.etag, "none", signal);
      } catch (error) {
        // gone already: done; changed in Google since: Google's version stays (the next read brings it back)
        if (!["notFound", "gone", "conflict"].includes(failure(error) ?? "")) throw error;
        if (failure(error) === "conflict") changed = true;
      }
    }
    await outbox.update((x) => ({ ...x, deletes: x.deletes.filter((y) => !(y.calendarId === d.calendarId && y.remoteId === d.remoteId)) }));
  }

  const rows = (await Promise.all(o.saves.filter((id) => !o.conflicts.includes(id)).map((id) => store.event(id).then((e) => ({ id, e })))));
  // a series before its occurrences: theirs are found among its instances at Google
  rows.sort((a, b) => Number((a.e?.recurrenceId ?? "") !== "") - Number((b.e?.recurrenceId ?? "") !== ""));
  for (const { id, e: row } of rows) {
    if (!host.live()) return changed;
    const cal = row ? mine(row.calendarId) : null;
    if (cal === undefined) continue;
    if (!row || !cal) {
      await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id) }));
      continue;
    }
    let sending: EventRecord = row;
    let g: GoogleEvent | null = null;
    for (let attempt = 0; attempt < 2 && !g; attempt++) {
      try {
        g = await send(api, cal, sending, store, o.forced.includes(id), signal);
      } catch (error) {
        if (error instanceof Waiting) break;
        const f = failure(error);
        if (f === "conflict") {
          await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id), conflicts: [...new Set([...x.conflicts, id])] }));
          changed = true;
          break;
        }
        if (attempt === 0 && (f === "notFound" || f === "gone") && sending.etag !== null && sending.recurrenceId === "") {
          // deleted in Google since it was read (an Undo of a delete that went): made again there under a new id
          const again = await host.write(async () => {
            const now = await store.event(id);
            if (!now) return null;
            await store.saveEvent({ ...inputOf(now, host.now()), remoteId: null, etag: null, detail: { ...now.detail, googleInsertId: googleEventId(host.uuid()) } }, "keep", now.expandedTo);
            return store.event(id);
          });
          if (!again) break;
          sending = again;
          continue;
        }
        throw error;
      }
    }
    if (!g) continue;
    const answer = g;
    const print = rowPrint(sending);
    const done = await host.write(async () => {
      const now = await store.event(id);
      if (!now) {
        // deleted here while it went: deleted there too
        if (answer.id) await outbox.update((x) => ({ ...x, deletes: [...x.deletes, { calendarId: cal.id, remoteId: answer.id!, etag: answer.etag ?? null }] }));
        return true;
      }
      // an event made here is named as Google named it (its UID), the whole family with it
      let uid = now.uid;
      if (now.recurrenceId === "" && typeof answer.iCalUID === "string" && answer.iCalUID && answer.iCalUID !== now.uid) {
        uid = answer.iCalUID;
        for (const r of await store.eventsByUid(cal.id, now.uid)) await store.saveEvent({ ...inputOf(r, host.now()), uid }, "keep", r.expandedTo);
      }
      if (rowPrint(now) === print) {
        await adoptGoogleEvent(host, cal, answer, uid);
        return true;
      }
      // changed again meanwhile: linked to Google's copy, and sent again as it is now
      const fresh = (await store.event(id))!;
      await store.saveEvent({ ...inputOf(fresh, host.now()), remoteId: answer.id ?? fresh.remoteId, etag: answer.etag ?? fresh.etag }, "keep", fresh.expandedTo);
      return false;
    });
    if (done) await outbox.update((x) => ({ ...x, saves: x.saves.filter((s) => s !== id), forced: x.forced.filter((s) => s !== id) }));
    changed = true;
  }
  return changed;
}

/** One row sent: a new event inserted, a known one patched, an occurrence patched as its own instance. */
async function send(api: GoogleCalendarApi, cal: CalendarRecord, row: EventRecord, store: GoogleSyncHost["store"]["calendar"], forced: boolean, signal?: AbortSignal): Promise<GoogleEvent> {
  const calendarId = cal.remoteId!;
  const body = eventToGoogle(modelOf(row), cal.zone);
  // kept over Google's copy (the user's choice): under the version Google has now
  const etagNow = async (remoteId: string, etag: string | null) => (forced ? ((await api.event(calendarId, remoteId, signal)).etag ?? null) : etag);
  if (row.recurrenceId === "") {
    if (row.etag !== null && row.remoteId) return api.patch(calendarId, row.remoteId, body, await etagNow(row.remoteId, row.etag), "none", signal);
    const id = insertIdOf(row);
    try {
      return await api.insert(calendarId, { ...body, id }, "none", signal);
    } catch (error) {
      // a retry of one that went (its answer lost): it's there under Terno's id
      if (failure(error) === "duplicate") return api.event(calendarId, id, signal);
      throw error;
    }
  }
  if (row.remoteId && row.etag !== null) return api.patch(calendarId, row.remoteId, body, await etagNow(row.remoteId, row.etag), "none", signal);
  // an occurrence changed on its own for the first time: found among the series' instances by its original start
  const series = (await store.eventsByUid(row.calendarId, row.uid)).find((e) => e.recurrenceId === "") ?? null;
  if (!series?.remoteId || series.etag === null) throw new Waiting();
  const at = instantOf((row.detail.recurrenceTime as EventRecord["start"] | undefined) ?? row.start);
  if (at === null) throw new GoogleCalendarError("bad", 0, "occurrence");
  const instances = await api.instances(calendarId, series.remoteId, { fromMs: at - DAY_MS, toMs: at + 2 * DAY_MS, signal });
  const inst = instances.find((i) => {
    const t = timeFromGoogle(i.originalStartTime, cal.zone);
    return t !== null && instantOf(t) === at;
  });
  // not among them (the series changed in Google since): the user chooses, as for any change made elsewhere
  if (!inst?.id) throw new GoogleCalendarError("conflict", 412, "occurrence");
  return api.patch(calendarId, inst.id, body, inst.etag ?? null, "none", signal);
}

/** An invitation's answer, as the guest's own response in Google's copy of the event (plan 475 §6.1). */
export interface GoogleAnswer {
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
    const instances = (await api.instances(calendarId, series[0]!.id, { fromMs: at - DAY_MS, toMs: at + 2 * DAY_MS, signal })).filter(original);
    if (instances.length !== 1) throw new GoogleCalendarError("notFound", 404, "invitation");
    return instances[0]!;
  };
  const body: GoogleEvent = { attendeesOmitted: true, attendees: [{ email: a.you, responseStatus: RESPONSE[a.answer] }] };
  for (let attempt = 0; ; attempt++) {
    const event = await find();
    if (!event.id) throw new GoogleCalendarError("notFound", 404, "invitation");
    try {
      // the organizer hears of it, as answering in Google Calendar tells them
      return await api.patch(calendarId, event.id, body, event.etag ?? null, "all", signal);
    } catch (error) {
      // changed in Google between the read and the answer: read again, once
      if (failure(error) === "conflict" && attempt === 0) continue;
      throw error;
    }
  }
}
