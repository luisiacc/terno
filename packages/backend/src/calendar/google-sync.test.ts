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

  it("plan 556: batches 120 events into ~3 write transactions and host.write locks", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    const [cal] = await t.calendars();
    const items: GoogleEvent[] = Array.from({ length: 120 }, (_, i) => {
      const day = new Date(Date.UTC(2027, 0, 1 + (i % 60))).toISOString().slice(0, 10);
      const h = String(9 + (i % 8)).padStart(2, "0");
      const h2 = String(10 + (i % 8)).padStart(2, "0");
      return { id: `ev-${i}`, iCalUID: `ev-${i}@google.com`, etag: `"e${i}"`, status: "confirmed", summary: `Event ${i}`, start: madrid(`${day}T${h}:00`), end: madrid(`${day}T${h2}:00`) };
    });
    await t.backend.ready;
    let writeEvents = 0;
    let hostWrites = 0;
    let sqliteTx = 0;
    let yields = 0;
    sqlDb(t.backend.store).onCommit(() => { sqliteTx++; });
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    const host: GoogleSyncHost = {
      ...t.host,
      write: async (fn) => { hostWrites++; return fn(); },
      yieldTurn: async () => { yields++; },
    };
    const g = google({ pages: [{ items, nextSyncToken: "s1" }] });
    const res = await syncEvents(host, cal!, g.api);
    expect(res).toEqual({ changed: 120, full: true, more: false });
    expect(writeEvents).toBe(3);
    expect(hostWrites).toBe(4); // 3 chunks + 1 final sweep/syncToken write
    expect(sqliteTx).toBe(4); // 3 writeEvents + 1 updateCalendar
    expect(yields).toBe(3);
    expect(await calStore.eventKeys(cal!.id)).toHaveLength(120);
    expect((await calStore.calendar(cal!.id))!.sync).toMatchObject({ syncToken: "s1" });
  });

  it("plan 556: same-UID collisions within a page (cancel+recreate, create+cancel, duplicate master, master+exception) match unbatched semantics", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    // Seed an existing event that will be cancelled and recreated in the same page
    await syncEvents(t.host, cal!, google({ pages: [{ items: [lunch], nextSyncToken: "s0" }] }).api);
    [cal] = await t.calendars();
    const recreated: GoogleEvent = { ...lunch, id: "l1-new", summary: "Lunch recreated" };
    const createThenCancel: GoogleEvent = { id: "tmp1", iCalUID: "tmp1@google.com", etag: '"1"', status: "confirmed", summary: "Temp", start: madrid("2027-01-06T09:00"), end: madrid("2027-01-06T10:00") };
    const dupMaster1: GoogleEvent = { id: "dup", iCalUID: "dup@google.com", etag: '"1"', status: "confirmed", summary: "First", start: madrid("2027-01-07T09:00"), end: madrid("2027-01-07T10:00") };
    const dupMaster2: GoogleEvent = { ...dupMaster1, etag: '"2"', summary: "Second" };
    const g = google({
      pages: [{
        items: [
          { id: "l1", status: "cancelled" },
          recreated,
          createThenCancel,
          { id: "tmp1", status: "cancelled" },
          dupMaster1,
          dupMaster2,
          series,
          moved,
          skipped,
        ],
        nextSyncToken: "s1",
      }],
    });
    await syncEvents(t.host, cal!, g.api);
    expect(await t.range(cal!.id)).toEqual([
      ["Standup", "2027-01-04T08:00:00.000Z"],
      ["Lunch recreated", "2027-01-05T12:00:00.000Z"],
      ["Second", "2027-01-07T08:00:00.000Z"],
      ["Standup, later", "2027-01-11T10:00:00.000Z"],
      ["Standup", "2027-01-25T08:00:00.000Z"],
    ]);
    expect(await t.backend.store.calendar.eventByRemote(cal!.id, "l1")).toBeNull();
    expect(await t.backend.store.calendar.eventByRemote(cal!.id, "l1-new")).toMatchObject({ title: "Lunch recreated" });
    expect(await t.backend.store.calendar.eventByRemote(cal!.id, "tmp1")).toBeNull();
    expect(await t.backend.store.calendar.eventByRemote(cal!.id, "dup")).toMatchObject({ title: "Second", etag: '"2"' });
  });

  it("plan 556: large recurring series flushes early when instance cap is reached", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    const [cal] = await t.calendars();
    const single = (i: number): GoogleEvent => ({
      id: `s-${i}`, iCalUID: `s-${i}@google.com`, etag: `"s${i}"`, status: "confirmed",
      summary: `Single ${i}`, start: madrid(`2027-01-0${1 + i}T09:00`), end: madrid(`2027-01-0${1 + i}T10:00`),
    });
    const bigDaily = (id: string): GoogleEvent => ({
      id, iCalUID: `${id}@google.com`, etag: '"1"', status: "confirmed", summary: `Daily ${id}`,
      start: madrid("2027-01-01T08:00"), end: madrid("2027-01-01T08:30"), recurrence: ["RRULE:FREQ=DAILY;COUNT=600"],
    });
    let writeEvents = 0;
    let yields = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    const host: GoogleSyncHost = { ...t.host, yieldTurn: async () => { yields++; } };
    // 13 items total (< 40), but two 600-instance daily series must each trigger an early flush
    const items = [single(0), single(1), bigDaily("d1"), bigDaily("d2"), single(2), single(3), single(4)];
    await syncEvents(host, cal!, google({ pages: [{ items, nextSyncToken: "s1" }] }).api);
    expect(writeEvents).toBe(3); // [s0, s1, d1] -> flush; [d2] -> flush; [s2, s3, s4] -> flush
    expect(yields).toBe(3);
    expect(await calStore.eventKeys(cal!.id)).toHaveLength(7);
  });

  it("plan 556: held events are skipped without dropping neighbors, and host.live() false stops cleanly without advancing syncToken", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    const ev = (i: number, title = `Ev ${i}`): GoogleEvent => ({
      id: `h-${i}`, iCalUID: `h-${i}@google.com`, etag: `"e${i}"`, status: "confirmed",
      summary: title, start: madrid(`2027-01-${String(1 + (i % 25)).padStart(2, "0")}T09:00`), end: madrid(`2027-01-${String(1 + (i % 25)).padStart(2, "0")}T10:00`),
    });
    await syncEvents(t.host, cal!, google({ pages: [{ items: [ev(2, "Local edit 2"), ev(5, "Local edit 5")], nextSyncToken: "s0" }] }).api);
    [cal] = await t.calendars();
    const heldRemotes = new Set(["h-2", "h-5"]);
    let writeEvents = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    const page10 = Array.from({ length: 10 }, (_, i) => ev(i, `Remote ${i}`));
    await syncEvents(
      { ...t.host, held: async (_rows, _calId, remoteId) => remoteId !== null && heldRemotes.has(remoteId) },
      cal!,
      google({ pages: [{ items: page10, nextSyncToken: "s1" }] }).api,
    );
    expect(writeEvents).toBe(1);
    expect((await calStore.eventByRemote(cal!.id, "h-2"))!.title).toBe("Local edit 2");
    expect((await calStore.eventByRemote(cal!.id, "h-5"))!.title).toBe("Local edit 5");
    expect((await calStore.eventByRemote(cal!.id, "h-0"))!.title).toBe("Remote 0");
    expect((await calStore.eventByRemote(cal!.id, "h-9"))!.title).toBe("Remote 9");
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s0");

    // Now test host.live() turning false after the first chunk of an 80-event page: stops cleanly without advancing syncToken
    [cal] = await t.calendars();
    let live = true;
    let chunks = 0;
    writeEvents = 0;
    const page80 = Array.from({ length: 80 }, (_, i) => ev(100 + i, `Batch ${i}`));
    const res = await syncEvents(
      {
        ...t.host,
        live: () => live,
        yieldTurn: async () => { if (++chunks === 1) live = false; },
      },
      cal!,
      google({ pages: [{ items: page80, nextSyncToken: "s2" }] }).api,
    );
    expect(res).toMatchObject({ changed: 40, more: true });
    expect(writeEvents).toBe(1);
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s0");
    expect(await calStore.eventByRemote(cal!.id, "h-100")).not.toBeNull();
    expect(await calStore.eventByRemote(cal!.id, "h-140")).toBeNull();
  });

  it("plan 556 (Codex): indirect child remote-ID collision on family deletion breaks chunk instead of deleting before save", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    await syncEvents(t.host, cal!, google({ pages: [{ items: [series, moved], nextSyncToken: "s0" }] }).api);
    [cal] = await t.calendars();
    // Event A claims moved's existing remoteId while master B (series) is cancelled on the same page.
    // Must flush A before deleting B so A hits SQLite's unique remote_id constraint rather than B+moved deleting first.
    const hijack: GoogleEvent = {
      id: moved.id!, iCalUID: "other-uid@google.com", etag: '"1"', status: "confirmed",
      summary: "Hijack", start: madrid("2027-01-06T09:00"), end: madrid("2027-01-06T10:00"),
    };
    await expect(syncEvents(t.host, cal!, google({ pages: [{ items: [hijack, { id: "wk", status: "cancelled" }], nextSyncToken: "s1" }] }).api)).rejects.toThrow(/UNIQUE/);
    expect(await t.backend.store.calendar.eventByRemote(cal!.id, "wk")).not.toBeNull();
    expect((await t.backend.store.calendar.calendar(cal!.id))!.sync.syncToken).toBe("s0");
  });

  it("plan 556 (Codex): orphan pass batches writes and guards remote-ID collisions", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    const orphans: GoogleEvent[] = Array.from({ length: 85 }, (_, i) => {
      const day = new Date(Date.UTC(2027, 0, 1 + (i % 50))).toISOString().slice(0, 10);
      return {
        id: `orph-${i}`, iCalUID: `orph-${i}@google.com`, recurringEventId: `missing-master-${i}`,
        originalStartTime: madrid(`${day}T09:00`), status: "confirmed", summary: `Orphan ${i}`,
        start: madrid(`${day}T10:00`), end: madrid(`${day}T11:00`),
      };
    });
    let writeEvents = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    await syncEvents(t.host, cal!, google({ pages: [{ items: orphans, nextSyncToken: "s1" }] }).api);
    expect(writeEvents).toBe(3); // 40 + 40 + 5
    expect(await calStore.eventKeys(cal!.id)).toHaveLength(85);

    // Two orphans with distinct UIDs claiming the same remoteId must flush between them (first commits, second rejects)
    [cal] = await t.calendars();
    const dupA: GoogleEvent = { id: "shared-r", iCalUID: "uid-a@g", recurringEventId: "m-a", originalStartTime: madrid("2027-01-05T09:00"), status: "confirmed", summary: "A", start: madrid("2027-01-05T09:00"), end: madrid("2027-01-05T10:00") };
    const dupB: GoogleEvent = { id: "shared-r", iCalUID: "uid-b@g", recurringEventId: "m-b", originalStartTime: madrid("2027-01-06T09:00"), status: "confirmed", summary: "B", start: madrid("2027-01-06T09:00"), end: madrid("2027-01-06T10:00") };
    await expect(syncEvents(t.host, cal!, google({ pages: [{ items: [dupA, dupB], nextSyncToken: "s2" }] }).api)).rejects.toThrow(/UNIQUE/);
    expect(await calStore.eventByRemote(cal!.id, "shared-r")).toMatchObject({ uid: "uid-a@g", title: "A" });
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s1");
  });

  it("plan 556 (Codex): sparse RRULEs cap per chunk and 499+2000 recurring series flush before combining", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    let writeEvents = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    // 7 sparse rules (each produces <=1 instance but spends expansion budget) must cap at CHUNK_RRULES = 3
    const sparse: GoogleEvent[] = Array.from({ length: 7 }, (_, i) => ({
      id: `sp-${i}`, iCalUID: `sp-${i}@g`, etag: '"1"', status: "confirmed", summary: `Sparse ${i}`,
      start: madrid("2027-01-01T08:00"), end: madrid("2027-01-01T08:30"),
      recurrence: ["RRULE:FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;BYHOUR=0;BYMINUTE=0"],
    }));
    await syncEvents(t.host, cal!, google({ pages: [{ items: sparse, nextSyncToken: "s1" }] }).api);
    expect(writeEvents).toBe(3); // 3 + 3 + 1

    // 499-instance series followed by 2000-instance series must flush before expanding the second (never 2499 in one tx)
    [cal] = await t.calendars();
    const txInstances: number[] = [];
    calStore.writeEvents = (saves, remove) => {
      txInstances.push(saves.reduce((n, s) => n + s.instances.length, 0));
      return origWrite(saves, remove);
    };
    const r499: GoogleEvent = { id: "r499", iCalUID: "r499@g", etag: '"1"', status: "confirmed", summary: "R499", start: madrid("2027-01-01T08:00"), end: madrid("2027-01-01T08:30"), recurrence: ["RRULE:FREQ=DAILY;COUNT=499"] };
    const r2000: GoogleEvent = { id: "r2000", iCalUID: "r2000@g", etag: '"1"', status: "confirmed", summary: "R2000", start: madrid("2027-01-01T09:00"), end: madrid("2027-01-01T09:30"), recurrence: ["RRULE:FREQ=DAILY;COUNT=2000"] };
    await syncEvents(t.host, cal!, google({ pages: [{ items: [r499, r2000], nextSyncToken: "s2" }] }).api);
    expect(txInstances).toEqual([499, 2000]);

    // Recurring-to-single transitions on stored recurring masters cap at CHUNK_RRULES = 3
    [cal] = await t.calendars();
    const tenRecurring: GoogleEvent[] = Array.from({ length: 10 }, (_, i) => ({
      id: `rs-${i}`, iCalUID: `rs-${i}@g`, etag: '"1"', status: "confirmed", summary: `RS ${i}`,
      start: madrid("2027-01-01T10:00"), end: madrid("2027-01-01T10:30"), recurrence: ["RRULE:FREQ=WEEKLY;COUNT=20"],
    }));
    await syncEvents(t.host, cal!, google({ pages: [{ items: tenRecurring, nextSyncToken: "s3" }] }).api);
    [cal] = await t.calendars();
    writeEvents = 0;
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    const tenSingle = tenRecurring.map(({ recurrence: _r, ...rest }) => ({ ...rest, etag: '"2"' }));
    await syncEvents(t.host, cal!, google({ pages: [{ items: tenSingle, nextSyncToken: "s4" }] }).api);
    expect(writeEvents).toBe(4); // 3 + 3 + 3 + 1
  });

  it("plan 556 (Codex): isolates deterministic validation failure, keeps transient failure atomic, and guards final lock cancellation", async () => {
    const t = await setup();
    await syncCalendarList(t.host, t.account, google({ list: [[PRIMARY]] }).api);
    let [cal] = await t.calendars();
    const calStore = t.backend.store.calendar;
    await syncEvents(t.host, cal!, google({ pages: [{ items: [lunch], nextSyncToken: "s0" }] }).api);
    [cal] = await t.calendars();

    // Deterministic validation failure (>64 KiB detail_json) after a delete and valid event: preceding ops commit, token stays s0
    const validEv: GoogleEvent = { id: "ok1", iCalUID: "ok1@g", etag: '"1"', status: "confirmed", summary: "Valid", start: madrid("2027-01-06T09:00"), end: madrid("2027-01-06T10:00") };
    const oversized: GoogleEvent = { id: "bad1", iCalUID: "bad1@g", etag: '"1"', status: "confirmed", summary: "Huge", description: "x".repeat(70_000), start: madrid("2027-01-07T09:00"), end: madrid("2027-01-07T10:00") };
    await expect(syncEvents(t.host, cal!, google({ pages: [{ items: [{ id: "l1", status: "cancelled" }, validEv, oversized], nextSyncToken: "s1" }] }).api)).rejects.toThrow();
    expect(await calStore.eventByRemote(cal!.id, "l1")).toBeNull();
    expect(await calStore.eventByRemote(cal!.id, "ok1")).not.toBeNull();
    expect(await calStore.eventByRemote(cal!.id, "bad1")).toBeNull();
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s0");

    // Transient failure on 2nd writeEvents stays atomic (no per-item replay) and retry completes cleanly
    const origWrite = calStore.writeEvents.bind(calStore);
    let calls = 0;
    let failSecond = true;
    calStore.writeEvents = (saves, remove) => {
      calls++;
      if (failSecond && calls === 2) return Promise.reject(new Error("transient io"));
      return origWrite(saves, remove);
    };
    const page80: GoogleEvent[] = Array.from({ length: 80 }, (_, i) => ({
      id: `tr-${i}`, iCalUID: `tr-${i}@g`, etag: '"1"', status: "confirmed", summary: `T ${i}`,
      start: madrid(`2027-01-${String(1 + (i % 25)).padStart(2, "0")}T09:00`), end: madrid(`2027-01-${String(1 + (i % 25)).padStart(2, "0")}T10:00`),
    }));
    await expect(syncEvents(t.host, cal!, google({ pages: [{ items: page80, nextSyncToken: "s2" }] }).api)).rejects.toThrow("transient io");
    expect(calls).toBe(2); // did NOT replay item by item
    expect(await calStore.eventByRemote(cal!.id, "tr-0")).not.toBeNull();
    expect(await calStore.eventByRemote(cal!.id, "tr-40")).toBeNull();
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s0");
    failSecond = false;
    await syncEvents(t.host, cal!, google({ pages: [{ items: page80, nextSyncToken: "s2" }] }).api);
    expect(await calStore.eventByRemote(cal!.id, "tr-79")).not.toBeNull();
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s2");

    // Cancellation while awaiting the final sweep host.write lock must not sweep or advance syncToken
    [cal] = await t.calendars();
    let live = true;
    let writes = 0;
    const cancelHost: GoogleSyncHost = {
      ...t.host,
      live: () => live,
      write: async (fn) => {
        // 1st write is the chunk (tr-0), 2nd write is the final sweep+token commit
        if (++writes === 2) live = false;
        return fn();
      },
    };
    const r = await syncEvents(cancelHost, { ...cal!, sync: { ...cal!.sync, syncToken: null } }, google({ pages: [{ items: [page80[0]!], nextSyncToken: "s3" }] }).api);
    expect(r.more).toBe(true);
    expect(await calStore.eventByRemote(cal!.id, "tr-79")).not.toBeNull(); // not swept
    expect((await calStore.calendar(cal!.id))!.sync.syncToken).toBe("s2"); // not advanced
  });
});
