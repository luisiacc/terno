import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GraphCalendarEntry, GraphEvent } from "@terno/calendar/graph";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "../backend";
import { GraphCalendarError, type GraphCalendarApi, type GraphPage, type GraphWindow } from "./graph-api";
import { graphAdapter, graphMirrorEnd, syncGraphCalendars, syncGraphEvents, VIEW_EVERY_MS, windowAt } from "./graph-sync";
import type { GoogleSyncHost } from "./google-sync";

const NOW = Date.UTC(2027, 0, 1, 12);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Asked = { calendarId?: string; window?: GraphWindow; link?: string | null };
type Page = Partial<GraphPage<GraphEvent>> | GraphCalendarError;

/** Graph, scripted: the calendar list, and each delta or view read answered by the next page given (what it was asked, kept). */
function graph(o: { list?: GraphCalendarEntry[][]; pages?: Page[] }) {
  const asked: (Asked & { kind: "delta" | "view" })[] = [];
  const lists = [...(o.list ?? [])];
  const pages = [...(o.pages ?? [])];
  const next = (kind: "delta" | "view", q: Asked) => {
    asked.push({ kind, ...q });
    const p = pages.shift();
    if (!p) throw new Error("no more pages");
    if (p instanceof GraphCalendarError) throw p;
    return { items: [], next: null, delta: null, ...p };
  };
  const api: GraphCalendarApi = {
    async calendars(link) {
      const items = lists.shift() ?? [];
      return { items, next: lists.length && !link ? "more" : null, delta: null };
    },
    delta: async (q) => next("delta", { window: q.window, link: q.link ?? null }),
    view: async (calendarId, q) => next("view", { calendarId, window: q.window, link: q.link ?? null }),
    event: async () => ({}),
    create: async () => ({}),
    update: async () => ({}),
    remove: async () => {},
    instances: async () => [],
    eventOfMessage: async () => null,
    respond: async () => {},
  };
  return { api, asked, more: (...p: Page[]) => pages.push(...p), lists: (...l: GraphCalendarEntry[][]) => lists.push(...l) };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-graphcal-"));
  let now = NOW;
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => now, autoSync: false, iconTransport: null });
  await backend.store.ready;
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const account = createAccount(sqlDb(backend.store), { kind: "outlook", email: "sam@outlook.com", displayName: "Sam", color: "brown", providerConfig: {} }).id;
  let live = true;
  let n = 0;
  const host: GoogleSyncHost = { store: backend.store, now: () => now, uuid: () => `u${++n}`, yieldTurn: async () => {}, live: () => live, write: (fn) => fn() };
  const calendars = async () => (await backend.store.calendar.calendars()).filter((c) => c.source === "graph");
  const cal = async (remoteId = "def") => (await calendars()).find((c) => c.remoteId === remoteId)!;
  const range = async (calendarId: number, from = Date.UTC(2027, 0, 1), to = Date.UTC(2027, 1, 15)) => (await backend.store.calendar.range(from, to, [calendarId])).map((h) => [h.title, new Date(h.startMs).toISOString()]);
  return { backend, account, host, calendars, cal, range, off: () => (live = false), at: (ms: number) => (now = ms) };
}

const DEFAULT: GraphCalendarEntry = { id: "def", name: "Calendar", isDefaultCalendar: true, canEdit: true, owner: { name: "Sam", address: "sam@outlook.com" } };
const TEAM: GraphCalendarEntry = { id: "team", name: "Team", canEdit: false, owner: { address: "ana@example.org" } };
const utc = (local: string) => ({ dateTime: `${local}.0000000`, timeZone: "UTC" });
/** Graph's expansion of a weekly standup (made in Madrid, 09:00 there): two occurrences and an exception */
const occ = (id: string, day: string, extra: Partial<GraphEvent> = {}): GraphEvent => ({ id, changeKey: `ck-${id}`, type: "occurrence", seriesMasterId: "series-1", originalStart: `${day}T08:00:00Z`, originalStartTimeZone: "Romance Standard Time", subject: "Standup", start: utc(`${day}T08:00:00`), end: utc(`${day}T08:30:00`), ...extra });
const o1 = occ("o1", "2027-01-04");
const o2 = occ("o2", "2027-01-11", { type: "exception", subject: "Standup, later", start: utc("2027-01-11T10:00:00"), end: utc("2027-01-11T10:30:00") });
const o3 = occ("o3", "2027-01-18");
const lunch: GraphEvent = { id: "l1", iCalUId: "lunch-uid", changeKey: "ck1", type: "singleInstance", subject: "Lunch with Ana", start: utc("2027-01-05T12:00:00"), end: utc("2027-01-05T13:00:00"), originalStartTimeZone: "Romance Standard Time", isOrganizer: false, responseStatus: { response: "tentativelyAccepted" }, attendees: [{ type: "required", status: { response: "accepted" }, emailAddress: { address: "ana@example.org" } }], isReminderOn: true, reminderMinutesBeforeStart: 30, body: { contentType: "text", content: "Bring the plan" }, onlineMeeting: { joinUrl: "https://teams.example/x" } };

describe("Outlook calendars, mirrored (plan 475 stage 3)", () => {
  it("the window: a year back from the first of the month to two years on, the month its anchor", () => {
    expect(graphMirrorEnd("2027-01")).toBe(Date.UTC(2029, 0, 1));
    expect(graphMirrorEnd(undefined)).toBeUndefined();
    expect(graphMirrorEnd("2027-13")).toBeUndefined();
    expect(windowAt(Date.UTC(2027, 0, 17, 9))).toEqual({ anchor: "2027-01", window: { start: "2026-01-01T00:00:00.000Z", end: "2029-01-01T00:00:00.000Z" } });
  });

  it("the calendar list: the default and the user's own shown, one shared with them hidden, renamed ones followed, removed ones dropped; a list cut short drops nothing", async () => {
    const t = await setup();
    const g = graph({ list: [[DEFAULT, TEAM, { name: "no id" }]] });
    expect(await syncGraphCalendars(t.host, t.account, "sam@outlook.com", g.api)).toBe(true);
    expect((await t.calendars()).map((c) => [c.remoteId, c.name, c.access, c.primary, c.visible])).toEqual([
      ["def", "Calendar", "owner", true, true],
      ["team", "Team", "reader", false, false],
    ]);
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", { ...g.api, calendars: async () => ({ items: [DEFAULT], next: "more", delta: null }) });
    expect(await t.calendars()).toHaveLength(2);
    g.lists([{ ...DEFAULT, canShare: true }, { ...TEAM, canShare: true }]);
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", g.api);
    expect((await t.cal()).sync.canShare).toBe(true);
    expect((await t.cal("team")).sync.canShare).toBeFalsy();
    g.lists([DEFAULT]);
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", g.api);
    expect((await t.cal()).sync.canShare).toBeFalsy();
    g.lists([{ ...DEFAULT, name: "Mine" }]);
    expect(await syncGraphCalendars(t.host, t.account, "sam@outlook.com", g.api)).toBe(true);
    expect((await t.calendars()).map((c) => c.name)).toEqual(["Mine"]);
    g.lists([{ ...DEFAULT, name: "Mine" }]);
    expect(await syncGraphCalendars(t.host, t.account, "sam@outlook.com", g.api)).toBe(false);
  });

  it("the default calendar's first read: the window by delta, occurrences in their series, single events with answers, alerts, notes and Graph's fields; then the delta link", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const g = graph({ pages: [{ items: [o1, o2], next: "https://graph.test/v1.0/next1" }, { items: [lunch, o3], delta: "https://graph.test/v1.0/delta1" }] });
    expect(await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).toMatchObject({ full: true, more: false });
    expect(g.asked).toEqual([{ kind: "delta", window: windowAt(NOW).window, link: null }, { kind: "delta", window: undefined, link: "https://graph.test/v1.0/next1" }]);
    const c = await t.cal();
    expect(await t.range(c.id)).toEqual([
      ["Standup", "2027-01-04T08:00:00.000Z"],
      ["Lunch with Ana", "2027-01-05T12:00:00.000Z"],
      ["Standup, later", "2027-01-11T10:00:00.000Z"],
      ["Standup", "2027-01-18T08:00:00.000Z"],
    ]);
    // a series as Graph expands it: each occurrence its own row of series-1, never a master Terno expands
    expect((await t.backend.store.calendar.eventsByUid(c.id, "series-1")).map((e) => [e.recurrenceId, e.rrule, e.remoteId])).toEqual([["20270104T080000Z", null, "o1"], ["20270111T080000Z", null, "o2"], ["20270118T080000Z", null, "o3"]]);
    expect(await t.backend.store.calendar.eventByRemote(c.id, "l1")).toMatchObject({ uid: "lunch-uid", etag: "ck1", myAnswer: "tentative", start: { kind: "zoned", local: "2027-01-05T13:00:00", zone: "Europe/Paris" }, detail: { notes: "Bring the plan", alerts: [30], attendees: [{ email: "ana@example.org", answer: "accepted" }], graph: { onlineMeeting: { joinUrl: "https://teams.example/x" } } } });
    expect(c.sync).toEqual({ anchor: "2027-01", mirrorReady: true, deltaLink: "https://graph.test/v1.0/delta1" });
  });

  it("then only what changed: removed (deleted or out of the window) and changed; an unchanged changeKey writes nothing; an expired link reads the window again and sweeps", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const g = graph({ pages: [{ items: [o1, o2, lunch], delta: "https://graph.test/v1.0/delta1" }] });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    g.more({ items: [{ id: "l1", "@removed": { reason: "deleted" } }, { ...o2, changeKey: "ck-o2b", subject: "Standup, moved" }, { ...o1, subject: "ignored: same changeKey" }], delta: "https://graph.test/v1.0/delta2" });
    expect(await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).toMatchObject({ full: false, changed: 2 });
    expect(g.asked[1]).toEqual({ kind: "delta", window: undefined, link: "https://graph.test/v1.0/delta1" });
    const c = await t.cal();
    expect(await t.range(c.id)).toEqual([["Standup", "2027-01-04T08:00:00.000Z"], ["Standup, moved", "2027-01-11T10:00:00.000Z"]]);
    // the link spent: the window again; o1 is all Graph has now
    g.more(new GraphCalendarError("gone", 410, null), { items: [o1], delta: "https://graph.test/v1.0/delta3" });
    expect(await syncGraphEvents(t.host, c, g.api, { isDefault: true })).toMatchObject({ full: true });
    expect(g.asked.slice(2).map((a) => a.link ?? "window")).toEqual(["https://graph.test/v1.0/delta2", "window"]);
    expect((await t.backend.store.calendar.eventKeys(c.id)).map((k) => k.remoteId)).toEqual(["o1"]);
    expect((await t.cal()).sync).toMatchObject({ deltaLink: "https://graph.test/v1.0/delta3" });
  });

  it("a new month moves the window: read whole again from its start, what's left behind goes", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const g = graph({ pages: [{ items: [o1, lunch], delta: "https://graph.test/v1.0/delta1" }] });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    t.at(Date.UTC(2027, 1, 2));
    g.more({ items: [lunch], delta: "https://graph.test/v1.0/delta2" });
    expect(await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).toMatchObject({ full: true });
    expect(g.asked[1]).toEqual({ kind: "delta", window: { start: "2026-02-01T00:00:00.000Z", end: "2029-02-01T00:00:00.000Z" }, link: null });
    expect((await t.backend.store.calendar.eventKeys((await t.cal()).id)).map((k) => k.remoteId)).toEqual(["l1"]);
    expect((await t.cal()).sync).toMatchObject({ anchor: "2027-02" });
  });

  it("another calendar: its window by calendarView, read whole at most every few minutes, swept each time", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT, TEAM]] }).api);
    const g = graph({ pages: [{ items: [lunch], next: "https://graph.test/v1.0/v2" }, { items: [o1] }] });
    expect(await syncGraphEvents(t.host, await t.cal("team"), g.api, { isDefault: false })).toMatchObject({ full: true, changed: 2 });
    expect(g.asked.map((a) => [a.kind, a.calendarId, a.link])).toEqual([["view", "team", null], ["view", "team", "https://graph.test/v1.0/v2"]]);
    expect((await t.cal("team")).sync).toEqual({ anchor: "2027-01", mirrorReady: false, readAt: NOW });
    // soon after: nothing read
    t.at(NOW + VIEW_EVERY_MS - 1);
    expect(await syncGraphEvents(t.host, await t.cal("team"), g.api, { isDefault: false })).toMatchObject({ changed: 0 });
    expect(g.asked).toHaveLength(2);
    t.at(NOW + VIEW_EVERY_MS);
    g.more({ items: [o1] });
    await syncGraphEvents(t.host, await t.cal("team"), g.api, { isDefault: false });
    expect((await t.backend.store.calendar.eventKeys((await t.cal("team")).id)).map((k) => k.remoteId)).toEqual(["o1"]);
  });

  it("a sync cut off keeps the link it had (its pages are read again), and nothing is written once Calendar is off", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const g = graph({ pages: [{ items: [lunch], next: "https://graph.test/v1.0/next1" }, new GraphCalendarError("server", 503, null)] });
    await expect(syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).rejects.toMatchObject({ failure: "server" });
    expect((await t.cal()).sync.deltaLink ?? null).toBeNull();
    t.off();
    g.more({ items: [o1], delta: "https://graph.test/v1.0/delta1" });
    expect(await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).toMatchObject({ changed: 0, more: true });
    expect(await t.backend.store.calendar.eventByRemote((await t.cal()).id, "o1")).toBeNull();
  });

  it("a window bigger than one pass goes on where it stopped, never from its first page, and sweeps with all it saw (Astra's stage 2 review #12)", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const one = (i: number): GraphEvent => ({ ...lunch, id: `e${i}`, iCalUId: `uid-${i}`, changeKey: `ck-${i}`, subject: `Event ${i}` });
    const pages: Page[] = Array.from({ length: 101 }, (_, i) => (i < 100 ? { items: [one(i)], next: `https://graph.test/v1.0/next${i + 1}` } : { items: [one(i)], delta: "https://graph.test/v1.0/delta1" }));
    const g = graph({ pages });
    expect(await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).toMatchObject({ more: true });
    expect(g.asked).toHaveLength(100);
    expect(await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true })).toMatchObject({ full: true, more: false });
    expect(g.asked.at(-1)).toMatchObject({ link: "https://graph.test/v1.0/next100" });
    expect(g.asked).toHaveLength(101);
    expect((await t.backend.store.calendar.eventKeys((await t.cal()).id)).length).toBe(101);
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/delta1");
  });

  it("Calendar turned off while the last page is written: its delta link isn't kept", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const g = graph({ pages: [{ items: [lunch], delta: "https://graph.test/v1.0/delta1" }] });
    await syncGraphEvents({ ...t.host, yieldTurn: async () => void t.off() }, await t.cal(), g.api, { isDefault: true });
    expect((await t.cal()).sync.deltaLink ?? null).toBeNull();
  });

  it("the adapter: a shared calendar the user can't read any more is skipped, the default's refusal refuses the calendar; failures read as the coordinator reads them", async () => {
    const t = await setup();
    const adapter = graphAdapter((async () => { throw new Error("not used"); }) as typeof fetch);
    expect(adapter).toMatchObject({ provider: "outlook", accountKind: "outlook", refreshScopes: ["Calendars.ReadWrite"] });
    expect(adapter.failure(new GraphCalendarError("refused", 403, "ErrorAccessDenied"))).toEqual({ kind: "refused" });
    expect(adapter.failure(new GraphCalendarError("quota", 429, null, 5000))).toEqual({ kind: "quota", retryAfterMs: 5000 });
    expect(adapter.failure(new GraphCalendarError("auth", 401, null))).toEqual({ kind: "auth" });
    expect(adapter.failure(new Error("x"))).toEqual({ kind: "other" });
    // the adapter end to end on a scripted Graph: the list, then the default by delta and a shown shared one by view
    const routes = new Map<string, () => Response>([
      ["/v1.0/me/calendars", () => Response.json({ value: [DEFAULT, { ...TEAM, owner: { address: "sam@outlook.com" } }] })],
      ["/v1.0/me/calendarView/delta", () => Response.json({ value: [lunch], "@odata.deltaLink": "https://graph.test/v1.0/me/calendarView/delta?$deltatoken=d" })],
      ["/v1.0/me/calendars/team/calendarView", () => Response.json({ error: { code: "ErrorAccessDenied" } }, { status: 403 })],
    ]);
    const fetch = (async (url: string) => routes.get(new URL(url).pathname)!()) as typeof globalThis.fetch;
    const live = graphAdapter(fetch, "https://graph.test/v1.0");
    const tokens = { token: async () => "t", invalidate() {} };
    expect(await live.sync(t.host, t.account, tokens, new AbortController().signal)).toEqual({ changed: true, more: false });
    expect(await t.backend.store.calendar.eventByRemote((await t.cal()).id, "l1")).not.toBeNull();
    const team = await t.cal("team");
    expect(team.sync.mirrorReady).toBe(false);
    await t.backend.store.calendar.updateCalendar(team.id, { sync: { ...team.sync, mirrorReady: true }, now: NOW });
    expect((await live.sync(t.host, t.account, tokens, new AbortController().signal)).changed).toBe(true);
    expect((await t.cal("team")).sync.mirrorReady).toBe(false);
    routes.set("/v1.0/me/calendarView/delta", () => Response.json({ error: { code: "ErrorAccessDenied" } }, { status: 403 }));
    await expect(live.sync(t.host, t.account, tokens, new AbortController().signal)).rejects.toMatchObject({ failure: "refused" });
  });

  it("plan 556: batches 120 occurrences into 3 write transactions, and 120 unchanged view poll occurrences do 0 writeEvents and 4 host.write calls", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT, TEAM]] }).api);
    const items: GraphEvent[] = Array.from({ length: 120 }, (_, i) => {
      const s = Math.floor(i / 30);
      const day = new Date(Date.UTC(2027, 0, 1 + (i % 30) * 7)).toISOString().slice(0, 10);
      const h = String(8 + s).padStart(2, "0");
      const h2 = String(9 + s).padStart(2, "0");
      return {
        id: `occ-${i}`, changeKey: `ck-${i}`, type: "occurrence", seriesMasterId: `series-${s}`,
        originalStart: `${day}T${h}:00:00Z`, originalStartTimeZone: "UTC",
        subject: `Standup ${s}`, start: utc(`${day}T${h}:00:00`), end: utc(`${day}T${h2}:00:00`),
      };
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
    const g = graph({ pages: [{ items, delta: "https://graph.test/v1.0/delta1" }] });
    const res = await syncGraphEvents(host, await t.cal(), g.api, { isDefault: true });
    expect(res).toEqual({ changed: 120, full: true, more: false });
    expect(writeEvents).toBe(3);
    expect(hostWrites).toBe(4); // 3 chunks + 1 final sweep/deltaLink write
    expect(sqliteTx).toBe(4); // 3 writeEvents + 1 updateCalendar
    expect(yields).toBe(3);
    expect(await calStore.eventKeys((await t.cal()).id)).toHaveLength(120);
    expect(await calStore.eventsByUid((await t.cal()).id, "series-0")).toHaveLength(30);

    // Seed non-default team calendar, then poll unchanged after VIEW_EVERY_MS
    const gv = graph({ pages: [{ items }, { items }] });
    await syncGraphEvents(t.host, await t.cal("team"), gv.api, { isDefault: false });
    t.at(NOW + VIEW_EVERY_MS);
    writeEvents = 0; hostWrites = 0; sqliteTx = 0; yields = 0;
    const pollRes = await syncGraphEvents(host, await t.cal("team"), gv.api, { isDefault: false });
    expect(pollRes).toEqual({ changed: 0, full: true, more: false });
    expect(writeEvents).toBe(0);
    expect(hostWrites).toBe(4); // 3 chunks + 1 final sweep/readAt write
    expect(sqliteTx).toBe(1); // 1 updateCalendar for readAt
    expect(yields).toBe(3);
    expect(await calStore.eventKeys((await t.cal("team")).id)).toHaveLength(120);
  });

  it("plan 556: same-UID / same-slot collisions and stored rrule master produce identical rows and instances", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const cal = await t.cal();
    // 1. Seed a stored recurring master (as adoptGraphEvent does right after pushing a seriesMaster)
    await t.backend.store.calendar.saveEvent(
      {
        syncId: "m1", calendarId: cal.id, remoteId: "series-1", uid: "series-1", recurrenceId: "",
        start: { kind: "zoned", local: "2027-01-04T09:00:00", zone: "Europe/Madrid" },
        end: { kind: "zoned", local: "2027-01-04T09:30:00", zone: "Europe/Madrid" },
        allDay: false, firstMs: Date.UTC(2027, 0, 4, 8), rrule: "FREQ=WEEKLY;COUNT=3", untilMs: null,
        title: "Standup", now: NOW,
      },
      [
        { occurrenceKey: "20270104T080000Z", startMs: Date.UTC(2027, 0, 4, 8), endMs: Date.UTC(2027, 0, 4, 8, 30), allDay: false },
        { occurrenceKey: "20270111T080000Z", startMs: Date.UTC(2027, 0, 11, 8), endMs: Date.UTC(2027, 0, 11, 8, 30), allDay: false },
        { occurrenceKey: "20270118T080000Z", startMs: Date.UTC(2027, 0, 18, 8), endMs: Date.UTC(2027, 0, 18, 8, 30), allDay: false },
      ],
      Number.MAX_SAFE_INTEGER,
    );
    // Incremental delta with two occurrences of series-1 (while storedMaster still exists), plus cancel+recreate of same slot
    await t.backend.store.calendar.updateCalendar(cal.id, { sync: { anchor: "2027-01", deltaLink: "https://graph.test/v1.0/d0", mirrorReady: true }, now: NOW });
    const g = graph({
      pages: [{
        items: [
          o1,
          o2,
          // Duplicate slot with a different Graph id
          { ...o3, id: "o3a", subject: "First o3" },
          { ...o3, id: "o3b", subject: "Second o3" },
        ],
        delta: "https://graph.test/v1.0/d1",
      }],
    });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    // Master must exclude all 3 overridden slots (no duplicate instances at 08:00 on Jan 11!)
    expect(await t.range(cal.id)).toEqual([
      ["Standup", "2027-01-04T08:00:00.000Z"],
      ["Standup, later", "2027-01-11T10:00:00.000Z"],
      ["Second o3", "2027-01-18T08:00:00.000Z"],
    ]);
    // Now delete o1 and recreate its slot in the same delta page
    g.more({
      items: [
        { id: "o1", "@removed": { reason: "deleted" } },
        { ...o1, id: "o1-reborn", subject: "Standup reborn" },
      ],
      delta: "https://graph.test/v1.0/d2",
    });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    expect(await t.range(cal.id)).toEqual([
      ["Standup reborn", "2027-01-04T08:00:00.000Z"],
      ["Standup, later", "2027-01-11T10:00:00.000Z"],
      ["Second o3", "2027-01-18T08:00:00.000Z"],
    ]);
  });

  it("plan 556: large stored recurring master flushes early when instance cap is reached", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const cal = await t.cal();
    await t.backend.store.calendar.saveEvent(
      {
        syncId: "big-m", calendarId: cal.id, remoteId: "big-series", uid: "big-series", recurrenceId: "",
        start: { kind: "zoned", local: "2027-01-01T08:00:00", zone: "UTC" },
        end: { kind: "zoned", local: "2027-01-01T08:30:00", zone: "UTC" },
        allDay: false, firstMs: Date.UTC(2027, 0, 1, 8), rrule: "FREQ=DAILY;COUNT=600", untilMs: null,
        title: "Daily", now: NOW,
      },
      [],
      null,
    );
    let writeEvents = 0;
    let yields = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    const host: GoogleSyncHost = { ...t.host, yieldTurn: async () => { yields++; } };
    const bigOcc: GraphEvent = {
      id: "big-o1", changeKey: "ck-b1", type: "occurrence", seriesMasterId: "big-series",
      originalStart: "2027-01-01T08:00:00Z", originalStartTimeZone: "UTC",
      subject: "Daily 1", start: utc("2027-01-01T08:00:00"), end: utc("2027-01-01T08:30:00"),
    };
    const singles: GraphEvent[] = Array.from({ length: 4 }, (_, i) => ({
      ...lunch, id: `sg-${i}`, iCalUId: `sg-${i}`, changeKey: `ck-sg-${i}`, subject: `Single ${i}`,
    }));
    // 5 items total (< 40), but bigOcc re-expands big-series (599 instances >= 500) so it flushes early before the singles
    await syncGraphEvents(host, cal, graph({ pages: [{ items: [bigOcc, ...singles], delta: "https://graph.test/v1.0/d1" }] }).api, { isDefault: true });
    expect(writeEvents).toBe(3); // [bigOcc] -> flush; [4 singles] -> flush; final full sweep removes big-m (not in seen)
    expect(yields).toBe(2);
  });

  it("plan 556: held events are skipped without dropping neighbors, and host.live() false stops cleanly without advancing deltaLink", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const makeEv = (i: number, title = `Ev ${i}`, ck = `ck-${i}`): GraphEvent => ({
      ...lunch, id: `g-${i}`, iCalUId: `g-${i}`, changeKey: ck, subject: title,
    });
    await syncGraphEvents(t.host, await t.cal(), graph({ pages: [{ items: [makeEv(2, "Local 2", "old2"), makeEv(5, "Local 5", "old5")], delta: "https://graph.test/v1.0/d0" }] }).api, { isDefault: true });
    const heldRemotes = new Set(["g-2", "g-5"]);
    let writeEvents = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    const page10 = Array.from({ length: 10 }, (_, i) => makeEv(i, `Remote ${i}`, `new-${i}`));
    await syncGraphEvents(
      { ...t.host, held: async (_rows, _calId, remoteId) => remoteId !== null && heldRemotes.has(remoteId) },
      await t.cal(),
      graph({ pages: [{ items: page10, delta: "https://graph.test/v1.0/d1" }] }).api,
      { isDefault: true },
    );
    const c = await t.cal();
    expect(writeEvents).toBe(1);
    expect((await calStore.eventByRemote(c.id, "g-2"))!.title).toBe("Local 2");
    expect((await calStore.eventByRemote(c.id, "g-5"))!.title).toBe("Local 5");
    expect((await calStore.eventByRemote(c.id, "g-0"))!.title).toBe("Remote 0");
    expect((await calStore.eventByRemote(c.id, "g-9"))!.title).toBe("Remote 9");
    expect(c.sync.deltaLink).toBe("https://graph.test/v1.0/d0");

    // host.live() turns false after first chunk of an 80-event page: stops cleanly without advancing deltaLink
    let live = true;
    let chunks = 0;
    writeEvents = 0;
    const page80 = Array.from({ length: 80 }, (_, i) => makeEv(100 + i, `Batch ${i}`, `b-${i}`));
    const res = await syncGraphEvents(
      { ...t.host, live: () => live, yieldTurn: async () => { if (++chunks === 1) live = false; } },
      await t.cal(),
      graph({ pages: [{ items: page80, delta: "https://graph.test/v1.0/d2" }] }).api,
      { isDefault: true },
    );
    expect(res).toMatchObject({ changed: 40, more: true });
    expect(writeEvents).toBe(1);
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/d0");
    expect(await calStore.eventByRemote(c.id, "g-100")).not.toBeNull();
    expect(await calStore.eventByRemote(c.id, "g-140")).toBeNull();
  });

  it("plan 556 (Codex): duplicate slots without a stored rrule master flush via touchedKeys and preserve row identity", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const cal = await t.cal();
    // No stored master: two distinct Graph IDs sharing (series-1, 20270118T080000Z) must flush between them
    const g = graph({
      pages: [{
        items: [
          o1,
          { ...o3, id: "o3a", changeKey: "ck-a", subject: "First o3" },
          { ...o3, id: "o3b", changeKey: "ck-b", subject: "Second o3" },
        ],
        delta: "https://graph.test/v1.0/d1",
      }],
    });
    let writeEvents = 0;
    const calStore = t.backend.store.calendar;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    await syncGraphEvents(t.host, cal, g.api, { isDefault: true });
    expect(writeEvents).toBe(2); // [o1, o3a] flushed before o3b
    const rows = await calStore.eventsByUid(cal.id, "series-1");
    expect(rows.map((r) => [r.recurrenceId, r.remoteId, r.title])).toEqual([
      ["20270104T080000Z", "o1", "Standup"],
      ["20270118T080000Z", "o3b", "Second o3"],
    ]);
    expect(await calStore.eventByRemote(cal.id, "o3a")).toBeNull();
  });

  it("plan 556 (Codex): caches family snapshot per chunk when updating many occurrences of one series", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT]] }).api);
    const makeSeries = (ckPrefix: string): GraphEvent[] => Array.from({ length: 120 }, (_, i) => {
      const day = new Date(Date.UTC(2027, 0, 1 + i * 7)).toISOString().slice(0, 10);
      return {
        id: `big-${i}`, changeKey: `${ckPrefix}-${i}`, type: "occurrence", seriesMasterId: "big-series",
        originalStart: `${day}T08:00:00Z`, originalStartTimeZone: "UTC",
        subject: `Standup ${ckPrefix}`, start: utc(`${day}T08:00:00`), end: utc(`${day}T08:30:00`),
      };
    });
    const g = graph({ pages: [{ items: makeSeries("v1"), delta: "https://graph.test/v1.0/d1" }] });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    // Update 40 occurrences of the 120-row series in one chunk: eventsByUid should be called once, not 40 times
    const calStore = t.backend.store.calendar;
    const origByUid = calStore.eventsByUid.bind(calStore);
    let byUidCalls = 0;
    calStore.eventsByUid = (...args) => { byUidCalls++; return origByUid(...args); };
    g.more({ items: makeSeries("v2").slice(0, 40), delta: "https://graph.test/v1.0/d2" });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    expect(byUidCalls).toBe(1);
    expect((await calStore.eventByRemote((await t.cal()).id, "big-39"))!.title).toBe("Standup v2");

    // Updating 1 occurrence across 12 distinct 100-row series hits CHUNK_DECODED_ROWS (1000) and flushes early
    const multiSeries = (ck: string, perSeries: number): GraphEvent[] => Array.from({ length: 12 }, (_, s) =>
      Array.from({ length: perSeries }, (_, k) => {
        const day = new Date(Date.UTC(2027, 0, 1 + k * 2)).toISOString().slice(0, 10);
        return {
          id: `ms-${s}-${k}`, changeKey: `${ck}-${s}-${k}`, type: "occurrence", seriesMasterId: `ms-series-${s}`,
          originalStart: `${day}T08:00:00Z`, originalStartTimeZone: "UTC",
          subject: `MS ${s} ${ck}`, start: utc(`${day}T08:00:00`), end: utc(`${day}T08:30:00`),
        };
      }),
    ).flat();
    g.more({ items: multiSeries("v1", 100), delta: "https://graph.test/v1.0/d3" });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    let writeEvents = 0;
    const origWrite = calStore.writeEvents.bind(calStore);
    calStore.writeEvents = (...args) => { writeEvents++; return origWrite(...args); };
    // 12 items (< 40), but each series decodes 100 rows -> 10 series hit 1000 decoded rows and flush before the last 2
    g.more({ items: multiSeries("v2", 1), delta: "https://graph.test/v1.0/d4" });
    await syncGraphEvents(t.host, await t.cal(), g.api, { isDefault: true });
    expect(writeEvents).toBe(2);
  });

  it("plan 556 (Codex): isolates deterministic validation failure, keeps transient failure atomic, guards rekey holds and final lock cancellation", async () => {
    const t = await setup();
    await syncGraphCalendars(t.host, t.account, "sam@outlook.com", graph({ list: [[DEFAULT, TEAM]] }).api);
    const calStore = t.backend.store.calendar;
    await syncGraphEvents(t.host, await t.cal(), graph({ pages: [{ items: [lunch, o1], delta: "https://graph.test/v1.0/d0" }] }).api, { isDefault: true });

    // Deterministic validation failure (40,000-char body stored twice in detail_json > 64 KiB) after delete + valid event
    const validEv: GraphEvent = { ...lunch, id: "ok1", iCalUId: "ok1", changeKey: "ck-ok1", subject: "Valid" };
    const oversized: GraphEvent = { ...lunch, id: "bad1", iCalUId: "bad1", changeKey: "ck-bad1", subject: "Huge", body: { contentType: "text", content: "x".repeat(40_000) } };
    await expect(
      syncGraphEvents(t.host, await t.cal(), graph({ pages: [{ items: [{ id: "l1", "@removed": { reason: "deleted" } }, validEv, oversized], delta: "https://graph.test/v1.0/d1" }] }).api, { isDefault: true }),
    ).rejects.toThrow();
    const c = await t.cal();
    expect(await calStore.eventByRemote(c.id, "l1")).toBeNull();
    expect(await calStore.eventByRemote(c.id, "ok1")).not.toBeNull();
    expect(await calStore.eventByRemote(c.id, "bad1")).toBeNull();
    expect(c.sync.deltaLink).toBe("https://graph.test/v1.0/d0");

    // Source-row hold on UID rekey: held old row must not be deleted and deltaLink must stay d0
    const o1Row = (await calStore.eventByRemote(c.id, "o1"))!;
    const rekeyUid: GraphEvent = { ...lunch, id: "o1", iCalUId: "new-uid", changeKey: "ck-rekey1", subject: "Rekeyed" };
    await syncGraphEvents(
      { ...t.host, held: async (rows) => rows.some((r) => r.id === o1Row.id) },
      await t.cal(),
      graph({ pages: [{ items: [rekeyUid], delta: "https://graph.test/v1.0/d1b" }] }).api,
      { isDefault: true },
    );
    expect(await calStore.eventByRemote(c.id, "o1")).toMatchObject({ id: o1Row.id, uid: "series-1" });
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/d0");

    // Same-UID recurrence slot rekey: old slot is dropped so unique remote_id succeeds cleanly
    const rekeySlot: GraphEvent = { ...o1, changeKey: "ck-slot2", originalStart: "2027-01-05T08:00:00Z", start: utc("2027-01-05T08:00:00"), end: utc("2027-01-05T08:30:00") };
    await syncGraphEvents(t.host, await t.cal(), graph({ pages: [{ items: [rekeySlot], delta: "https://graph.test/v1.0/d2" }] }).api, { isDefault: true });
    expect((await calStore.eventsByUid(c.id, "series-1")).map((r) => [r.recurrenceId, r.remoteId])).toEqual([["20270105T080000Z", "o1"]]);
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/d2");

    // Transient failure on 2nd writeEvents stays atomic (no replay) and retry succeeds
    const origWrite = calStore.writeEvents.bind(calStore);
    let calls = 0;
    let failSecond = true;
    calStore.writeEvents = (saves, remove) => {
      calls++;
      if (failSecond && calls === 2) return Promise.reject(new Error("transient io"));
      return origWrite(saves, remove);
    };
    const page80: GraphEvent[] = Array.from({ length: 80 }, (_, i) => ({
      ...lunch, id: `tr-${i}`, iCalUId: `tr-${i}`, changeKey: `ck-tr-${i}`, subject: `T ${i}`,
    }));
    await expect(syncGraphEvents(t.host, await t.cal(), graph({ pages: [{ items: page80, delta: "https://graph.test/v1.0/d3" }] }).api, { isDefault: true })).rejects.toThrow("transient io");
    expect(calls).toBe(2);
    expect(await calStore.eventByRemote(c.id, "tr-0")).not.toBeNull();
    expect(await calStore.eventByRemote(c.id, "tr-40")).toBeNull();
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/d2");
    failSecond = false;
    await syncGraphEvents(t.host, await t.cal(), graph({ pages: [{ items: page80, delta: "https://graph.test/v1.0/d3" }] }).api, { isDefault: true });
    expect(await calStore.eventByRemote(c.id, "tr-79")).not.toBeNull();
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/d3");

    // Cancellation while awaiting the final sweep host.write lock skips sweep and preserves deltaLink
    let live = true;
    let writes = 0;
    const cancelHost: GoogleSyncHost = {
      ...t.host,
      live: () => live,
      write: async (fn) => {
        if (++writes === 2) live = false;
        return fn();
      },
    };
    const r = await syncGraphEvents(cancelHost, { ...(await t.cal()), sync: { anchor: "2027-01", deltaLink: null } }, graph({ pages: [{ items: [page80[0]!], delta: "https://graph.test/v1.0/d4" }] }).api, { isDefault: true });
    expect(r.more).toBe(true);
    expect(await calStore.eventByRemote(c.id, "tr-79")).not.toBeNull();
    expect((await t.cal()).sync.deltaLink).toBe("https://graph.test/v1.0/d3");

    // Non-default view poll with a held occurrence keeps readAt null
    await syncGraphEvents(
      { ...t.host, held: async (_rows, _calId, remoteId) => remoteId === "o1" },
      await t.cal("team"),
      graph({ pages: [{ items: [o1, o2] }] }).api,
      { isDefault: false },
    );
    expect((await t.cal("team")).sync.readAt).toBeNull();
  });
});
