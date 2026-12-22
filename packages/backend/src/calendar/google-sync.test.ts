import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GoogleCalendarEntry, GoogleEvent } from "@terno/calendar/google";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "../backend";
import { GoogleCalendarError, type EventsPage, type GoogleCalendarApi } from "./google-api";
import { googleAdapter, syncCalendarList, syncEvents, type GoogleSyncHost } from "./google-sync";

const NOW = Date.UTC(2027, 0, 1, 12);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** Google, scripted: the calendar list, and each events read answered by the next page given (what it was asked, kept). */
function google(o: { list?: GoogleCalendarEntry[][]; pages?: (Partial<EventsPage> | GoogleCalendarError)[] }) {
  const asked: { syncToken?: string | null; pageToken?: string | null }[] = [];
  const lists = [...(o.list ?? [])];
  const pages = [...(o.pages ?? [])];
  const api: GoogleCalendarApi = {
    async calendarList(pageToken) {
      const items = lists.shift() ?? [];
      return { items, nextPageToken: lists.length && !pageToken ? "more" : null };
    },
    async events(_id, q) {
      asked.push({ syncToken: q.syncToken ?? null, pageToken: q.pageToken ?? null });
      const p = pages.shift();
      if (!p) throw new Error("no more pages");
      if (p instanceof GoogleCalendarError) throw p;
      return { items: [], nextPageToken: null, nextSyncToken: null, timeZone: "Europe/Madrid", defaultReminders: [], ...p };
    },
    event: async () => ({}),
    insert: async () => ({}),
    patch: async () => ({}),
    remove: async () => {},
    instances: async () => [],
    byICalUID: async () => [],
  };
  return { api, asked, more: (...p: (Partial<EventsPage> | GoogleCalendarError)[]) => pages.push(...p), lists: (...l: GoogleCalendarEntry[][]) => lists.push(...l) };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-gcal-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => NOW, autoSync: false, iconTransport: null });
  await backend.store.ready;
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const account = createAccount(sqlDb(backend.store), { kind: "gmail", email: "sam@gmail.com", displayName: "Sam", color: "brown", providerConfig: {} }).id;
  let live = true;
  let n = 0;
  const host: GoogleSyncHost = { store: backend.store, now: () => NOW, uuid: () => `u${++n}`, yieldTurn: async () => {}, live: () => live, write: (fn) => fn() };
  const calendars = async () => (await backend.store.calendar.calendars()).filter((c) => c.source === "google");
  const range = async (calendarId: number, from = Date.UTC(2027, 0, 1), to = Date.UTC(2027, 1, 15)) => (await backend.store.calendar.range(from, to, [calendarId])).map((h) => [h.title, new Date(h.startMs).toISOString()]);
  return { backend, account, host, calendars, range, off: () => (live = false) };
}

const PRIMARY: GoogleCalendarEntry = { id: "sam@gmail.com", summary: "sam@gmail.com", timeZone: "Europe/Madrid", accessRole: "owner", primary: true, selected: true, defaultReminders: [{ method: "popup", minutes: 10 }] };
const madrid = (local: string) => ({ dateTime: `${local}:00+01:00`, timeZone: "Europe/Madrid" });
/** a weekly series on Mondays at 09:00 in Madrid, four times */
const series: GoogleEvent = { id: "wk", iCalUID: "wk@google.com", etag: '"1"', status: "confirmed", summary: "Standup", start: madrid("2027-01-04T09:00"), end: madrid("2027-01-04T09:30"), recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"], reminders: { useDefault: true } };
const moved: GoogleEvent = { id: "wk_20270111T080000Z", iCalUID: "wk@google.com", recurringEventId: "wk", originalStartTime: madrid("2027-01-11T09:00"), status: "confirmed", summary: "Standup, later", start: madrid("2027-01-11T11:00"), end: madrid("2027-01-11T11:30") };
/** a cancelled occurrence, as Google guarantees it: its id, its series and its original start alone */
const skipped: GoogleEvent = { id: "wk_20270118T080000Z", recurringEventId: "wk", originalStartTime: madrid("2027-01-18T09:00"), status: "cancelled" };
const lunch: GoogleEvent = { id: "l1", iCalUID: "l1@google.com", etag: '"7"', summary: "Lunch with Ana", start: madrid("2027-01-05T13:00"), end: madrid("2027-01-05T14:00"), reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 30 }, { method: "email", minutes: 60 }] }, attendees: [{ email: "ana@example.org", responseStatus: "accepted" }, { email: "sam@gmail.com", self: true, responseStatus: "tentative" }], conferenceData: { entryPoints: [{ uri: "https://meet.example/x" }] } };

describe("Google Calendar, mirrored (plan 475 stage 2)", () => {
  it("requires current manager access for sharing even when an omitted role retains the prior event access", async () => {
    const t = await setup();
    const g = google({ list: [[PRIMARY]] });
    const sync = () => syncCalendarList(t.host, t.account, g.api);
    await sync();
    expect((await t.calendars())[0]!.sync.canShare).toBe(true);
    g.lists([{ ...PRIMARY, accessRole: undefined }]);
    expect(await sync()).toBe(true);
    expect((await t.calendars())[0]).toMatchObject({ access: "owner", sync: { canShare: false } });
    g.lists([{ ...PRIMARY, accessRole: "writer" }]);
    await sync();
    expect((await t.calendars())[0]).toMatchObject({ access: "writer", sync: { canShare: false } });
  });

  it("the calendar list: added as Google shows them, renamed ones followed, removed ones dropped with their events; a list cut short drops nothing", async () => {
    const t = await setup();
    const g = google({ list: [[PRIMARY, { id: "team@group.calendar.google.com", summary: "Team", accessRole: "reader", selected: false }, { id: "gone", deleted: true }]] });
    expect(await syncCalendarList(t.host, t.account, g.api)).toBe(true);
    expect((await t.calendars()).map((c) => [c.remoteId, c.name, c.access, c.primary, c.visible, c.zone])).toEqual([
      ["sam@gmail.com", "sam@gmail.com", "owner", true, true, "Europe/Madrid"],
      ["team@group.calendar.google.com", "Team", "reader", false, false, null],
    ]);
    const team = (await t.calendars())[1]!;
    await t.backend.store.calendar.saveEvent({ syncId: "e", calendarId: team.id, uid: "x", remoteId: "x", start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-06" }, allDay: true, firstMs: Date.UTC(2027, 0, 5), title: "Offsite", now: NOW }, [{ occurrenceKey: "x", startMs: Date.UTC(2027, 0, 5), endMs: Date.UTC(2027, 0, 6), allDay: true }], null);
    // the user hides the primary in Terno: Google's list read again doesn't show it
    await t.backend.store.calendar.updateCalendar((await t.calendars())[0]!.id, { visible: false, now: NOW });
    // a list cut short (a second page not read) never drops what it didn't reach
    await syncCalendarList(t.host, t.account, { ...g.api, calendarList: async () => ({ items: [PRIMARY], nextPageToken: "more" }) });
    expect(await t.calendars()).toHaveLength(2);
    // read whole: Team gone (with its event), the primary renamed
    g.lists([{ ...PRIMARY, summaryOverride: "Me" }]);
    expect(await syncCalendarList(t.host, t.account, g.api)).toBe(true);
    expect((await t.calendars()).map((c) => [c.name, c.visible])).toEqual([["Me", false]]);
    expect(await t.backend.store.calendar.event(1)).toBeNull();
    // the same again: nothing changed
    g.lists([{ ...PRIMARY, summaryOverride: "Me" }]);
    expect(await syncCalendarList(t.host, t.account, g.api)).toBe(false);
  });

  it("a first read: series with their moved and cancelled occurrences (in any page order), single events, answers, alerts and Google's own fields; then the sync token", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    const [cal] = await t.calendars();
    // the occurrences come a page before their series
    const g = google({ pages: [{ items: [moved, skipped], nextPageToken: "p2" }, { items: [series, lunch], nextSyncToken: "s1" }] });
    expect(await syncEvents(t.host, cal!, g.api)).toMatchObject({ full: true, more: false });
    expect(g.asked).toEqual([{ syncToken: null, pageToken: null }, { syncToken: null, pageToken: "p2" }]);
    expect(await t.range(cal!.id)).toEqual([
      ["Standup", "2027-01-04T08:00:00.000Z"],
      ["Lunch with Ana", "2027-01-05T12:00:00.000Z"],
      ["Standup, later", "2027-01-11T10:00:00.000Z"],
      ["Standup", "2027-01-25T08:00:00.000Z"],
    ]);
    const l = (await t.backend.store.calendar.eventByRemote(cal!.id, "l1"))!;
    expect(l).toMatchObject({ uid: "l1@google.com", etag: '"7"', myAnswer: "tentative", detail: { alerts: [30], attendees: [{ email: "ana@example.org", answer: "accepted" }, { email: "sam@gmail.com" }], google: { conferenceData: { entryPoints: [{ uri: "https://meet.example/x" }] } } } });
    // the series' alerts are the calendar's (useDefault)
    expect((await t.backend.store.calendar.eventByRemote(cal!.id, "wk"))!.detail.alerts).toEqual([10]);
    expect((await t.backend.store.calendar.calendar(cal!.id))!.sync).toMatchObject({ syncToken: "s1" });
  });

  it("then only what changed: an event deleted (its id alone), an occurrence cancelled, a title changed; a 410 reads it all again and what's gone goes", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    const g = google({ pages: [{ items: [series, lunch], nextSyncToken: "s1" }] });
    await syncEvents(t.host, cal!, g.api);
    [cal] = await t.calendars();
    g.more({ items: [{ id: "l1", status: "cancelled" }, skipped, { ...moved, summary: "Standup, moved" }], nextSyncToken: "s2" });
    expect(await syncEvents(t.host, cal!, g.api)).toMatchObject({ full: false });
    expect(g.asked[1]).toEqual({ syncToken: "s1", pageToken: null });
    expect(await t.range(cal!.id)).toEqual([
      ["Standup", "2027-01-04T08:00:00.000Z"],
      ["Standup, moved", "2027-01-11T10:00:00.000Z"],
      ["Standup", "2027-01-25T08:00:00.000Z"],
    ]);
    // the token spent: everything again; the series is all Google has now
    [cal] = await t.calendars();
    g.more(new GoogleCalendarError("gone", 410, "fullSyncRequired"), { items: [{ ...series, recurrence: ["RRULE:FREQ=WEEKLY;COUNT=2"] }], nextSyncToken: "s3" });
    expect(await syncEvents(t.host, cal!, g.api)).toMatchObject({ full: true });
    expect(g.asked.slice(2)).toEqual([{ syncToken: "s2", pageToken: null }, { syncToken: null, pageToken: null }]);
    expect(await t.range(cal!.id)).toEqual([["Standup", "2027-01-04T08:00:00.000Z"]]);
    expect((await t.backend.store.calendar.eventKeys(cal!.id)).map((k) => k.remoteId)).toEqual(["wk"]);
    expect((await t.backend.store.calendar.calendar(cal!.id))!.sync).toMatchObject({ syncToken: "s3" });
  });

  it("a sync cut off keeps the token it had (its pages are read again), and nothing is written once Calendar is off", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    const [cal] = await t.calendars();
    const g = google({ pages: [{ items: [lunch], nextPageToken: "p2" }, new GoogleCalendarError("server", 503, null)] });
    await expect(syncEvents(t.host, cal!, g.api)).rejects.toMatchObject({ failure: "server" });
    expect((await t.backend.store.calendar.calendar(cal!.id))!.sync.syncToken ?? null).toBeNull();
    t.off();
    g.more({ items: [series], nextSyncToken: "s1" });
    expect(await syncEvents(t.host, cal!, g.api)).toMatchObject({ changed: 0, more: true });
    expect(await t.backend.store.calendar.eventByRemote(cal!.id, "wk")).toBeNull();
  });

  it("an event that stops repeating drops its changed occurrences; a single event read twice is one row", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    const g = google({ pages: [{ items: [series, moved, lunch], nextSyncToken: "s1" }] });
    await syncEvents(t.host, cal!, g.api);
    [cal] = await t.calendars();
    const { recurrence: _r, ...single } = series;
    g.more({ items: [{ ...single, summary: "Once" }, { ...lunch, summary: "Lunch, again" }], nextSyncToken: "s2" });
    await syncEvents(t.host, cal!, g.api);
    expect(await t.range(cal!.id)).toEqual([["Once", "2027-01-04T08:00:00.000Z"], ["Lunch, again", "2027-01-05T12:00:00.000Z"]]);
    expect(await t.backend.store.calendar.eventKeys(cal!.id)).toHaveLength(2);
  });

  it("one shared calendar no longer readable leaves the account's others coming in; a missing permission is the account's (plan 532)", async () => {
    const t = await setup();
    const shared = (id: string): GoogleCalendarEntry => ({ id, summary: id, timeZone: "UTC", accessRole: "reader", selected: true });
    let reason = "forbidden";
    const asked: string[] = [];
    const live = googleAdapter((async (url: string) => {
      const at = decodeURIComponent(new URL(url).pathname);
      asked.push(at);
      if (at.endsWith("/calendarList")) return Response.json({ items: [PRIMARY, shared("team"), shared("club")] });
      if (at.includes("/team/")) return Response.json({ error: { errors: [{ reason }] } }, { status: 403 });
      return Response.json({ items: at.includes("/club/") ? [lunch] : [], nextSyncToken: "s1", timeZone: "UTC" });
    }) as typeof globalThis.fetch, "https://google.test/v3");
    const sync = () => live.sync(t.host, t.account, { token: async () => "t", invalidate() {} }, new AbortController().signal);
    expect(await sync()).toEqual({ changed: true, more: false });
    const [, team, club] = await t.calendars();
    expect(team!.sync.mirrorReady).toBe(false);
    expect((await t.range(club!.id)).map(([title]) => title)).toEqual(["Lunch with Ana"]);
    reason = "insufficientPermissions";
    await expect(sync()).rejects.toMatchObject({ failure: "refused" });
  });
});
