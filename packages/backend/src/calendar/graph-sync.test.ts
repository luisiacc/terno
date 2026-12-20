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
});
