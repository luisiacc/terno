// Plan 475 stage 2: changes made here to a connected Google calendar reach Google, end to end against a synthetic Google
// that keeps events and checks If-Match as Google documents: inserted under Terno's own id (a retry never doubles it),
// changed and deleted under the etag last read, a 412 kept as a conflict for the user to choose, an event with guests
// left to Google's own app, and an edit made while Google is unreachable kept until it goes.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { CalendarEventDraft } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import type { GmailConnectResult, ProviderRegistry } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "../backend";

const TEST_GOOGLE = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const SCOPES = ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];
const identity = { email: "sam@gmail.com", name: "Sam", sub: "google-subject", emailVerified: true, refreshToken: "r", grantedScopes: SCOPES };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

type Ev = Record<string, unknown> & { id: string; etag: string };
interface Call { method: string; path: string; query: URLSearchParams; ifMatch: string | null; body: Record<string, unknown> | null }

/** A synthetic Google Calendar with one calendar, its events kept and versioned. */
async function fakeGoogle() {
  const events = new Map<string, Ev>();
  const calls: Call[] = [];
  let version = 0;
  let down = false;
  /** the next insert is stored but its answer lost (a 500) */
  let loseNextInsert = false;
  /** inserts refused (a 503) while the rest works */
  let refuseInserts = false;
  /** the next patch refused as invalid (a 400) */
  let badNextPatch = false;
  /** writes of this method refused with this, every time (plan 575: a refusal that never changes) */
  let refusal: { method: string; status: number; reason: string; once?: boolean } | null = null;
  /** what the user may do in the calendar, as Google's list says */
  let role = "owner";
  /** the calendar deleted in Google: gone from the list, its events not found */
  let calendarGone = false;
  let incremental = false;
  /** a series' occurrences as events.instances lists them, unchanged ones too (events.list never gives those) */
  const occurrences = new Map<string, Ev[]>();
  /** the calendar gone from the user's list alone (no longer shared with them): its events still answer */
  let unlisted = false;
  /** writes of this method wait for the gate to open */
  let gate: { method: string; open: Promise<void> } | null = null;
  const stamp = () => `"${++version}"`;
  const read = (req: IncomingMessage) => new Promise<string>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const text = await read(req);
    const call: Call = { method: req.method!, path: url.pathname, query: url.searchParams, ifMatch: (req.headers["if-match"] as string | undefined) ?? null, body: text ? JSON.parse(text) : null };
    calls.push(call);
    if (gate && gate.method === req.method) await gate.open;
    res.setHeader("content-type", "application/json");
    const send = (status: number, body: unknown) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    if (down && req.method !== "GET") return send(503, { error: { errors: [{ reason: "backendError" }] } });
    const path = url.pathname.replace(/^\/calendar\/v3/, "");
    if (path === "/users/me/calendarList" && (calendarGone || unlisted)) return send(200, { items: [] });
    if (calendarGone) return send(404, { error: { errors: [{ reason: "notFound" }] } });
    if (path === "/users/me/calendarList") return send(200, { items: [{ id: "sam@gmail.com", summary: "Sam", timeZone: "UTC", accessRole: role, primary: true, selected: true }] });
    const series = /^\/calendars\/[^/]+\/events\/([^/]+)\/instances$/.exec(path);
    if (series) return send(200, { items: occurrences.get(decodeURIComponent(series[1]!)) ?? [] });
    const m = /^\/calendars\/[^/]+\/events(?:\/([^/]+))?$/.exec(path);
    if (!m) return send(404, {});
    const id = m[1] ? decodeURIComponent(m[1]) : null;
    // under a sync token, only what changed since (where a test asks for that)
    const since = incremental ? Number(/^s(\d+)$/.exec(url.searchParams.get("syncToken") ?? "")?.[1] ?? 0) : 0;
    if (!id && req.method === "GET") return send(200, { items: [...events.values()].filter((e) => Number(e.etag.replaceAll('"', "")) > since), nextSyncToken: `s${version}`, timeZone: "UTC" });
    if (!id && req.method === "POST") {
      if (refuseInserts) return send(503, { error: { errors: [{ reason: "backendError" }] } });
      const body = call.body as Ev;
      if (events.has(body.id)) return send(409, { error: { errors: [{ reason: "duplicate" }] } });
      const made: Ev = { ...body, iCalUID: `${body.id}@google.com`, etag: stamp(), status: "confirmed" };
      events.set(made.id, made);
      if (loseNextInsert) { loseNextInsert = false; return send(500, {}); }
      return send(200, made);
    }
    const was = id ? (events.get(id) ?? [...occurrences.values()].flat().find((e) => e.id === id)) : undefined;
    if (!was) return send(404, { error: { errors: [{ reason: "notFound" }] } });
    if (call.ifMatch && call.ifMatch !== was.etag) return send(412, { error: { errors: [{ reason: "conditionNotMet" }] } });
    if (req.method === "GET") return send(200, was);
    if (refusal && refusal.method === req.method) {
      const { status, reason, once } = refusal;
      if (once) refusal = null;
      return send(status, { error: { errors: [{ reason }] } });
    }
    if (req.method === "PATCH" && badNextPatch) { badNextPatch = false; return send(400, { error: { errors: [{ reason: "invalid" }] } }); }
    if (req.method === "PATCH") { const next = { ...was, ...call.body, id: was.id, iCalUID: was.iCalUID, etag: stamp() } as Ev; events.set(was.id, next); return send(200, next); }
    if (req.method === "DELETE") { events.delete(was.id); res.statusCode = 204; return res.end(); }
    send(405, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise((r) => server.close(() => r())));
  return {
    root: `http://127.0.0.1:${(server.address() as AddressInfo).port}/calendar/v3`,
    events, calls,
    writes: () => calls.filter((c) => c.method !== "GET"),
    /** an edit made in Google itself */
    edit: (id: string, patch: Record<string, unknown>) => events.set(id, { ...events.get(id)!, ...patch, etag: stamp() }),
    add: (e: Record<string, unknown> & { id: string }) => events.set(e.id, { iCalUID: `${e.id}@google.com`, status: "confirmed", ...e, etag: stamp() }),
    down: (d: boolean) => (down = d),
    loseNextInsert: () => (loseNextInsert = true),
    refuseInserts: (r: boolean) => (refuseInserts = r),
    badNextPatch: () => (badNextPatch = true),
    refuse: (method: string, status: number, reason: string, once = false) => (refusal = { method, status, reason, once }),
    unlist: () => (unlisted = true),
    incremental: () => (incremental = true),
    occurrence: (seriesId: string, e: Record<string, unknown> & { id: string }) => occurrences.set(seriesId, [...(occurrences.get(seriesId) ?? []), { status: "confirmed", recurringEventId: seriesId, ...e, etag: stamp() }]),
    role: (r: string) => (role = r),
    removeCalendar: () => (calendarGone = true),
    /** writes of this method wait until the returned function is called */
    hold: (method: string) => {
      let open!: () => void;
      gate = { method, open: new Promise<void>((r) => (open = r)) };
      return () => { gate = null; open(); };
    },
  };
}

async function setup() {
  const google = await fakeGoogle();
  const providers: ProviderRegistry = {
    create: () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, authorization: { token: async () => "lent", invalidate() {} } }),
    async verifyImap() {},
    connectGmail: async () => identity as GmailConnectResult,
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-gcal-write-"));
  const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "test.db"), version: "test", cipher: plaintextCipher, providers, openExternal: async () => {}, now: () => Date.UTC(2027, 0, 20), autoSync: false, googleCalendarRoot: google.root });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "w", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => { await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  const account = await client.call("accounts.connectGmail", {});
  await client.call("settings.update", { calendarEnabled: true });
  await client.call("calendar.connect", { accountId: account.id });
  await until(async () => (await client.call("calendar.state", {})).calendars.some((x) => x.source === "google"));
  const calendarId = (await client.call("calendar.state", {})).calendars.find((x) => x.source === "google")!.id;
  const draft = (d: Partial<CalendarEventDraft> = {}): CalendarEventDraft => ({ calendarId, title: "Design review", start: { kind: "zoned", local: "2027-02-01T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-01T10:00", zone: "UTC" }, allDay: false, ...d });
  const titles = async () => (await client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) })).map((i) => i.title);
  const running = (backend.calendar.remote as unknown as { running: Map<number, Promise<void>> }).running;
  /** a whole sync of the account that starts now: the one running (and any it asked for again) ends first */
  const sync = async () => {
    await client.call("calendar.refresh", {});
    for (let i = 0; i < 50 && running.size; i++) await Promise.all(running.values()).then(() => new Promise((r) => setTimeout(r, 5)));
    await backend.calendar.remote.sync(account.id, true);
  };
  const settled = async () => {
    for (let i = 0; i < 50 && running.size; i++) await Promise.all(running.values()).then(() => new Promise((r) => setTimeout(r, 5)));
  };
  const range = () => client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) });
  return { backend, client, google, account, calendarId, draft, titles, sync, settled, range };
}

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
};

describe("changing a connected Google calendar (plan 475 stage 2)", () => {
  it("an event made here is inserted under its own id, telling nobody; read back it's the same event, never two", async () => {
    const t = await setup();
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ notes: "Agenda", meetingUrl: "https://zoom.us/j/123" }) });
    await until(async () => t.google.events.size === 1);
    const insert = t.google.writes()[0]!;
    expect(insert).toMatchObject({ method: "POST", body: expect.objectContaining({ summary: "Design review", description: "Agenda\n\nMeeting link: https://zoom.us/j/123" }) });
    expect(insert.query.get("sendUpdates")).toBe("none");
    expect(insert.body).not.toHaveProperty("iCalUID");
    await t.sync();
    await t.sync();
    expect(await t.titles()).toEqual(["Design review"]);
    const row = (await t.backend.store.calendar.event(event.id))!;
    expect(row).toMatchObject({ remoteId: insert.body!.id, uid: `${insert.body!.id}@google.com` });
    expect(t.google.writes()).toHaveLength(1);
    expect(await t.client.call("calendar.event", { id: event.id })).toMatchObject({ meetingUrl: "https://zoom.us/j/123", notes: "Agenda" });
  });

  it("an insert whose answer was lost is found under its id on the retry, not made twice, and an edit made there since stays (Astra's verification #3)", async () => {
    const t = await setup();
    t.google.loseNextInsert();
    await t.client.call("calendar.save", { draft: t.draft() });
    await until(async () => t.google.writes().length === 1);
    // the user changes it in Google before the retry: the row here is as it was sent, so Google's copy is the answer
    const made = [...t.google.events.keys()][0]!;
    t.google.edit(made, { summary: "Design review, moved room" });
    await t.sync();
    expect(t.google.events.size).toBe(1);
    expect(t.google.writes().map((c) => c.method)).toEqual(["POST", "POST"]);
    expect(t.google.events.get(made)!.summary).toBe("Design review, moved room");
    expect(await t.titles()).toEqual(["Design review, moved room"]);
    // linked to the one Google has: nothing more waits, and nothing more is sent
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], tried: [] });
    await t.sync();
    expect(t.google.writes()).toHaveLength(2);
  });

  it("an event deleted here while its lost insert may have gone is looked for under its id and deleted in Google (Astra's Outlook review #6)", async () => {
    const t = await setup();
    t.google.loseNextInsert();
    const { event } = await t.client.call("calendar.save", { draft: t.draft() });
    await until(async () => t.google.writes().length === 1);
    await t.settled();
    expect(t.google.events.size).toBe(1);
    await t.client.call("calendar.delete", { id: event.id });
    await t.settled();
    await t.sync();
    expect(t.google.events.size).toBe(0);
    expect(await t.titles()).toEqual([]);
  });

  it("a change Google refuses as it is (a 400) is kept as a Terno event, and the account syncs on (Astra's Outlook review #9)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.range()).find((h) => h.title === "Standup")!.eventId;
    t.google.badNextPatch();
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine" }) });
    await t.settled();
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    const kept = (await t.range()).find((h) => h.title === "Mine")!;
    expect((await t.backend.store.calendar.calendar(kept.calendarId))!.source).toBe("local");
    expect((await t.titles()).sort()).toEqual(["Mine", "Standup"]);
  });

  // plan 575: each of these refusals used to stop the account's every later change and read, for good
  it.each([
    { status: 422, reason: "invalid", role: "owner" },
    { status: 413, reason: "uploadTooLarge", role: "owner" },
    { status: 403, reason: "forbiddenForNonOrganizer", role: "owner" },
    { status: 403, reason: "forbidden", role: "reader" },
  ])("a change Google refuses for good ($status $reason, now $role) is kept as a Terno event, and what's behind it goes on", async ({ status, reason, role }) => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.range()).find((h) => h.title === "Standup")!.eventId;
    t.google.refuse("PATCH", status, reason);
    t.google.role(role);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine" }) });
    await t.settled();
    t.google.add({ id: "e2", summary: "Added in Google", start: { dateTime: "2027-02-01T11:00:00Z" }, end: { dateTime: "2027-02-01T11:15:00Z" } });
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    const kept = (await t.range()).find((h) => h.title === "Mine")!;
    expect((await t.backend.store.calendar.calendar(kept.calendarId))!.source).toBe("local");
    expect((await t.titles()).sort()).toEqual(["Added in Google", "Mine", "Standup"]);
  });

  it("plan 575: a delete Google refuses for good brings its copy back, and the account syncs on", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    t.google.refuse("DELETE", 403, "forbidden");
    t.google.role("reader");
    await t.client.call("calendar.delete", { id: (await t.range())[0]!.eventId });
    await t.settled();
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).deletes).toEqual([]);
    expect(await t.titles()).toEqual(["Standup"]);
  });

  it("Codex's code review: an edit made while the version before it is being refused still goes", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.range())[0]!.eventId;
    const release = t.google.hold("PATCH");
    t.google.refuse("PATCH", 422, "invalid", true);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Refused" }) });
    await until(async () => t.google.writes().length === 1);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Newer" }) });
    release();
    await t.settled();
    await t.sync();
    expect(t.google.events.get("e1")!.summary).toBe("Newer");
    expect(await t.titles()).toEqual(["Newer"]);
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
  });

  it("Codex's code review: one occurrence's change refused leaves no hole in its series", async () => {
    const t = await setup();
    t.google.incremental();
    t.google.add({ id: "s1", summary: "Weekly", start: { dateTime: "2027-02-01T09:00:00Z", timeZone: "UTC" }, end: { dateTime: "2027-02-01T10:00:00Z", timeZone: "UTC" }, recurrence: ["RRULE:FREQ=WEEKLY;COUNT=3"] });
    t.google.occurrence("s1", { id: "s1_2", summary: "Weekly", originalStartTime: { dateTime: "2027-02-08T09:00:00Z" }, start: { dateTime: "2027-02-08T09:00:00Z" }, end: { dateTime: "2027-02-08T10:00:00Z" } });
    await t.sync();
    const range = () => t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 20) });
    const before = await range();
    expect(before.map((h) => h.title)).toEqual(["Weekly", "Weekly", "Weekly"]);
    const second = before[1]!;
    t.google.refuse("PATCH", 422, "invalid");
    await t.client.call("calendar.save", { id: second.eventId, occurrenceKey: second.occurrenceKey, scope: "this", draft: t.draft({ title: "Mine", start: { kind: "zoned", local: "2027-02-08T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-08T10:00", zone: "UTC" } }) });
    await t.settled();
    expect(t.google.writes().at(-1)).toMatchObject({ method: "PATCH", path: expect.stringContaining("s1_2") });
    // shown as its series has it at once, before Google is read again
    expect((await range()).map((h) => h.title).sort()).toEqual(["Mine", "Weekly", "Weekly", "Weekly"]);
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    expect((await range()).map((h) => h.title).sort()).toEqual(["Mine", "Weekly", "Weekly", "Weekly"]);
  });

  it("Codex's code review: a delete refused because its calendar went is done with, and the account syncs on", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.range())[0]!.eventId;
    const release = t.google.hold("DELETE");
    t.google.refuse("DELETE", 403, "forbidden");
    await t.client.call("calendar.delete", { id });
    await until(async () => t.google.writes().length === 1);
    t.google.unlist();
    release();
    await t.settled();
    expect((await t.backend.calendar.outbox.read()).deletes).toEqual([]);
    const state = await t.client.call("calendar.state", {});
    expect(state.calendars.some((c) => c.source === "google")).toBe(false);
    // (nothing failed: the pass read on to its end)
    expect((t.backend.calendar.remote as unknown as { trouble: Map<number, string> }).trouble.size).toBe(0);
  });

  it("plan 575: a 403 in a calendar the user can still change isn't the event's: the change waits, never moved aside", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.range())[0]!.eventId;
    t.google.refuse("PATCH", 403, "accessNotConfigured");
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine" }) });
    await t.settled();
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([id]);
    expect(await t.titles()).toEqual(["Mine"]);
  });

  it("an edit made after an insert whose answer was lost is what Google ends with, never the older copy (Astra's stage 2 review #2)", async () => {
    const t = await setup();
    t.google.loseNextInsert();
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "A" }) });
    await until(async () => t.google.writes().length === 1);
    await t.client.call("calendar.save", { id: event.id, draft: t.draft({ title: "B" }) });
    await t.sync();
    expect([...t.google.events.values()].map((e) => e.summary)).toEqual(["B"]);
    expect(await t.titles()).toEqual(["B"]);
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
  });

  it("a new copy is made before the old one goes: a failing insert leaves the delete waiting (Astra's stage 2 review #4)", async () => {
    const t = await setup();
    t.google.add({ id: "old", summary: "Old", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const old = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    t.google.refuseInserts(true);
    await t.client.call("calendar.save", { draft: t.draft({ title: "New" }) });
    await t.client.call("calendar.delete", { id: old });
    // the push the change asked for, and one more, both done
    const settled = () => (t.backend.calendar.remote as unknown as { running: Map<number, unknown> }).running.size === 0;
    await until(async () => settled() && t.google.calls.some((c) => c.method === "POST"));
    await t.sync();
    await until(async () => settled());
    expect(t.google.events.has("old")).toBe(true);
    t.google.refuseInserts(false);
    await t.sync();
    await until(async () => settled());
    expect(t.google.events.has("old")).toBe(false);
    expect([...t.google.events.values()].map((e) => e.summary)).toEqual(["New"]);
  });

  it("an event moved to a Terno calendar leaves Google's identity behind, and is deleted there (Astra's stage 2 review #4)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    const local = (await t.client.call("calendar.state", {})).calendars.find((c) => c.source === "local")!.id;
    const { event } = await t.client.call("calendar.save", { id, draft: t.draft({ calendarId: local, title: "Standup", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    expect(await t.backend.store.calendar.event(event.id)).toMatchObject({ calendarId: local, remoteId: null, etag: null });
    await until(async () => !t.google.events.has("e1"));
    await t.sync();
    expect(await t.titles()).toEqual(["Standup"]);
  });

  it("a patch sends no guests and leaves Google's reminders alone; a series made single has its rule cleared (Astra's stage 2 review #3, #10)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" }, reminders: { useDefault: true } });
    t.google.add({ id: "s1", summary: "Weekly", start: { dateTime: "2027-02-02T09:00:00Z" }, end: { dateTime: "2027-02-02T09:15:00Z" }, recurrence: ["RRULE:FREQ=WEEKLY"] });
    await t.sync();
    const hits = await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 3) });
    const e1 = hits.find((h) => h.title === "Standup")!.eventId;
    await t.client.call("calendar.save", { id: e1, draft: t.draft({ title: "Standup, renamed", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => t.google.events.get("e1")!.summary === "Standup, renamed");
    const patch = t.google.writes().find((c) => c.method === "PATCH")!;
    expect(patch.body).not.toHaveProperty("attendees");
    expect(patch.body).not.toHaveProperty("reminders");
    expect(t.google.events.get("e1")!.reminders).toEqual({ useDefault: true });

    const s1 = hits.find((h) => h.title === "Weekly")!.eventId;
    await t.client.call("calendar.save", { id: s1, scope: "all", draft: t.draft({ title: "Weekly", start: { kind: "zoned", local: "2027-02-02T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-02T09:15", zone: "UTC" }, repeat: null }) });
    await until(async () => t.google.writes().filter((c) => c.method === "PATCH").length === 2);
    expect(t.google.writes().filter((c) => c.method === "PATCH")[1]!.body).toMatchObject({ recurrence: [] });
  });

  it("guests added in Google meanwhile: Keep mine doesn't write over them, Google's copy comes back read-only and the user's is kept as a Terno event (Astra's stage 2 review #3, verification #2)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    t.google.edit("e1", { summary: "Standup with Kim", attendees: [{ email: "sam@gmail.com", self: true, responseStatus: "accepted" }, { email: "kim@example.com", responseStatus: "needsAction" }] });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    await t.client.call("calendar.resolve", { id, keep: "mine" });
    await until(async () => (await t.titles()).sort().join() === "Mine,Standup with Kim");
    expect(t.google.writes().filter((c) => c.method === "PATCH")).toHaveLength(1);
    const hits = await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) });
    const mine = (await t.backend.store.calendar.event(hits.find((h) => h.title === "Mine")!.eventId))!;
    expect((await t.backend.store.calendar.calendar(mine.calendarId))!.source).toBe("local");
    expect(mine).toMatchObject({ remoteId: null, etag: null });
    expect(t.google.events.get("e1")!.attendees).toHaveLength(2);
    expect((await t.client.call("calendar.event", { id }))).toMatchObject({ writable: false, conflict: false });
  });

  it("removing the account removes its Google calendars from this device, a change that hadn't gone kept (Astra's stage 2 review #11)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    t.google.add({ id: "e2", summary: "Lunch", start: { dateTime: "2027-02-01T12:00:00Z" }, end: { dateTime: "2027-02-01T13:00:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) })).find((h) => h.title === "Standup")!.eventId;
    t.google.down(true);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Offline edit", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await t.client.call("accounts.remove", { id: t.account.id });
    await until(async () => (await t.client.call("calendar.state", {})).calendars.every((c) => c.source === "local"));
    expect(await t.titles()).toEqual(["Offline edit"]);
  });

  it("read in the background only with a change to send or an alert in the next day (Astra's stage 2 review #12)", async () => {
    const t = await setup();
    const wants = () => (t.backend.calendar as unknown as { wantsBackground(id: number): Promise<boolean> }).wantsBackground(t.account.id);
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-01-20T09:00:00Z" }, end: { dateTime: "2027-01-20T09:15:00Z" }, reminders: { useDefault: false, overrides: [] } });
    await t.sync();
    expect(await wants()).toBe(false);
    t.google.edit("e1", { reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] } });
    await t.sync();
    expect(await wants()).toBe(true);
    t.google.edit("e1", { reminders: { useDefault: false, overrides: [] } });
    await t.sync();
    expect(await wants()).toBe(false);
    // an event a day and a half away whose alert comes a day before it: due within the day (Astra's verification #10)
    t.google.add({ id: "e2", summary: "Flight", start: { dateTime: "2027-01-21T06:00:00Z" }, end: { dateTime: "2027-01-21T09:00:00Z" }, reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 1440 }] } });
    await t.sync();
    expect(await wants()).toBe(true);
    t.google.edit("e2", { reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] } });
    await t.sync();
    expect(await wants()).toBe(false);
    // a conflict waits for the user, not for a read
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 0, 20), toMs: Date.UTC(2027, 0, 21) })).find((h) => h.title === "Standup")!.eventId;
    t.google.edit("e1", { summary: "Theirs" });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine", start: { kind: "zoned", local: "2027-01-20T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-01-20T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    expect(await wants()).toBe(false);
    t.google.down(true);
    await t.client.call("calendar.save", { draft: t.draft({ title: "Later" }) });
    expect(await wants()).toBe(true);
  });

  it("disconnecting keeps a change that hadn't reached Google in the Terno calendar (Astra's stage 2 review #5)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    t.google.down(true);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Offline edit", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    const { state, kept } = await t.client.call("calendar.disconnect", { accountId: t.account.id });
    expect(kept).toBe(1);
    expect(state.calendars.map((c) => c.source)).toEqual(["local"]);
    expect(await t.titles()).toEqual(["Offline edit"]);
    expect(await t.backend.calendar.outbox.read()).toEqual({ saves: [], deletes: [], conflicts: [], forced: [], theirs: [], tried: [], unmade: [] });
  });

  it("Use Google's for one occurrence leaves another occurrence's waiting change to go (Astra's stage 2 review #9)", async () => {
    const t = await setup();
    t.google.add({ id: "s1", summary: "Weekly", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" }, recurrence: ["RRULE:FREQ=DAILY;COUNT=3"] });
    t.google.add({ id: "s1_mon", summary: "Weekly (Mon)", recurringEventId: "s1", originalStartTime: { dateTime: "2027-02-01T09:00:00Z" }, start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    t.google.add({ id: "s1_tue", summary: "Weekly (Tue)", recurringEventId: "s1", originalStartTime: { dateTime: "2027-02-02T09:00:00Z" }, start: { dateTime: "2027-02-02T09:00:00Z" }, end: { dateTime: "2027-02-02T09:15:00Z" } });
    await t.sync();
    const rows = await t.backend.store.calendar.eventsByUid(t.calendarId, (await t.backend.store.calendar.eventByRemote(t.calendarId, "s1"))!.uid);
    const mon = rows.find((r) => r.remoteId === "s1_mon")!.id, tue = rows.find((r) => r.remoteId === "s1_tue")!.id;
    t.google.edit("s1_mon", { summary: "Theirs (Mon)" });
    await t.client.call("calendar.save", { id: mon, scope: "this", draft: t.draft({ title: "Mine (Mon)", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id: mon }))!.conflict);
    t.google.down(true);
    await t.client.call("calendar.save", { id: tue, scope: "this", draft: t.draft({ title: "Mine (Tue)", start: { kind: "zoned", local: "2027-02-02T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-02T09:15", zone: "UTC" } }) });
    await t.client.call("calendar.resolve", { id: mon, keep: "theirs" });
    expect((await t.backend.calendar.outbox.read()).saves).toContain(tue);
    t.google.down(false);
    await t.sync();
    await t.sync();
    expect(t.google.events.get("s1_tue")!.summary).toBe("Mine (Tue)");
    expect((await t.backend.store.calendar.event(mon))!.title).toBe("Theirs (Mon)");
    expect((await t.backend.store.calendar.event(tue))!.title).toBe("Mine (Tue)");
  });

  it("a change and a delete go under the etag last read", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const etag = t.google.events.get("e1")!.etag;
    const hit = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!;
    await t.client.call("calendar.save", { id: hit.eventId, draft: t.draft({ title: "Standup, longer", end: { kind: "zoned", local: "2027-02-01T09:30", zone: "UTC" } }) });
    await until(async () => t.google.events.get("e1")!.summary === "Standup, longer");
    expect(t.google.writes()[0]).toMatchObject({ method: "PATCH", ifMatch: etag });
    const after = t.google.events.get("e1")!.etag;
    await t.client.call("calendar.delete", { id: hit.eventId });
    await until(async () => !t.google.events.has("e1"));
    expect(t.google.writes()[1]).toMatchObject({ method: "DELETE", ifMatch: after });
    expect(t.google.writes()[1]!.query.get("sendUpdates")).toBe("none");
  });

  it("changed in Google since: the edit waits as a conflict; Keep mine sends it over, Use Google's brings theirs back", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    t.google.edit("e1", { summary: "Standup (moved room)" });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    expect(t.google.events.get("e1")!.summary).toBe("Standup (moved room)");
    // a read meanwhile never writes theirs over the edit
    await t.sync();
    expect(await t.titles()).toEqual(["Mine"]);
    await t.client.call("calendar.resolve", { id, keep: "mine" });
    await until(async () => t.google.events.get("e1")!.summary === "Mine");
    expect((await t.client.call("calendar.event", { id }))!.conflict).toBe(false);

    t.google.edit("e1", { summary: "Theirs" });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine again", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    await t.client.call("calendar.resolve", { id, keep: "theirs" });
    await until(async () => (await t.titles()).join() === "Theirs");
    expect(t.google.events.get("e1")!.summary).toBe("Theirs");
  });

  it("an event with guests is Google's to change: shown read-only and refused", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Board", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T10:00:00Z" }, organizer: { email: "sam@gmail.com", self: true }, conferenceData: { entryPoints: [{ entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" }] }, attendees: [{ email: "sam@gmail.com", self: true, responseStatus: "accepted" }, { email: "kim@example.com", optional: true, responseStatus: "needsAction" }] });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    expect(await t.client.call("calendar.event", { id })).toMatchObject({
      writable: false, meetLink: "https://meet.google.com/abc-defg-hij",
      attendees: [{ answer: "accepted" }, { email: "kim@example.com", optional: true, answer: "needsAction" }],
    });
    await expect(t.client.call("calendar.save", { id, draft: t.draft({ title: "x" }) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(t.client.call("calendar.delete", { id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(t.client.call("calendar.save", { draft: t.draft({ guests: [{ email: "kim@example.com", name: null }] }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(t.google.writes()).toEqual([]);
  });

  it("Google unreachable: the edit shows and stays, a read doesn't undo it, and it goes once Google answers", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    t.google.down(true);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Offline edit", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => t.google.writes().length === 1);
    await t.sync();
    expect(await t.titles()).toEqual(["Offline edit"]);
    expect(t.google.events.get("e1")!.summary).toBe("Standup");
    t.google.down(false);
    await t.sync();
    expect(t.google.events.get("e1")!.summary).toBe("Offline edit");
    expect(await t.titles()).toEqual(["Offline edit"]);
  });

  it("Undo of a delete that already went makes the event again in Google", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    const { undo } = await t.client.call("calendar.delete", { id });
    await until(async () => !t.google.events.has("e1"));
    expect(await t.client.call("calendar.undo", { token: undo! })).toBe(true);
    await until(async () => [...t.google.events.values()].some((e) => e.summary === "Standup"));
    await t.sync();
    expect(await t.titles()).toEqual(["Standup"]);
  });

  it("an undone delete waiting behind another change is never sent (Astra's verification #5)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    t.google.add({ id: "e2", summary: "Lunch", start: { dateTime: "2027-02-01T12:00:00Z" }, end: { dateTime: "2027-02-01T13:00:00Z" } });
    await t.sync();
    const hits = await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) });
    // the delete waits (Google unreachable), then a change goes ahead of it and is held there
    t.google.down(true);
    const { undo } = await t.client.call("calendar.delete", { id: hits.find((h) => h.title === "Lunch")!.eventId });
    await until(async () => t.google.calls.some((c) => c.method === "DELETE"));
    t.google.down(false);
    const release = t.google.hold("PATCH");
    await t.client.call("calendar.save", { id: hits.find((h) => h.title === "Standup")!.eventId, draft: t.draft({ title: "Standup, longer", end: { kind: "zoned", local: "2027-02-01T09:30", zone: "UTC" } }) });
    await until(async () => t.google.calls.some((c) => c.method === "PATCH"));
    // the delete is undone while the change goes: it never goes after it
    expect(await t.client.call("calendar.undo", { token: undo! })).toBe(true);
    release();
    await t.sync();
    await t.sync();
    expect(t.google.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
    expect(t.google.events.get("e2")!.summary).toBe("Lunch");
    expect(t.google.events.get("e1")!.summary).toBe("Standup, longer");
    expect((await t.titles()).sort()).toEqual(["Lunch", "Standup, longer"]);
  });

  it("a reminder changed and set back while the change went still reaches Google (Astra's verification #6)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" }, reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    const at = { end: { kind: "zoned" as const, local: "2027-02-01T09:15", zone: "UTC" } };
    const release = t.google.hold("PATCH");
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Standup", ...at, alerts: [20] }) });
    await until(async () => t.google.calls.some((c) => c.method === "PATCH"));
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Standup", ...at, alerts: [10] }) });
    release();
    await until(async () => t.google.writes().length === 2);
    await t.sync();
    expect(t.google.events.get("e1")!.reminders).toMatchObject({ overrides: [{ method: "popup", minutes: 10 }] });
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
  });

  it("Keep mine over an event deleted in Google makes it again there (Astra's verification #7)", async () => {
    const t = await setup();
    t.google.add({ id: "e1", summary: "Standup", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" } });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    t.google.edit("e1", { status: "cancelled" });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    await t.client.call("calendar.resolve", { id, keep: "mine" });
    await until(async () => [...t.google.events.values()].some((e) => e.summary === "Mine" && e.id !== "e1"));
    // the cancelled copy was never written over
    expect(t.google.writes().filter((c) => c.method === "PATCH" && c.path.endsWith("/e1"))).toHaveLength(1);
    expect(t.google.events.get("e1")!.status).toBe("cancelled");
  });

  it("a calendar deleted in Google with a new event waiting: the event is kept as a Terno event, and nothing stays stuck (Astra's verification #8)", async () => {
    const t = await setup();
    t.google.removeCalendar();
    await t.client.call("calendar.save", { draft: t.draft({ title: "Made here" }) });
    await until(async () => (await t.client.call("calendar.state", {})).calendars.every((c) => c.source === "local"));
    await t.sync();
    expect(await t.titles()).toEqual(["Made here"]);
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], tried: [] });
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ trouble: null });
  });

  it("Use Google's on a series Google deleted keeps an occurrence's change that hadn't gone, as a Terno event (Astra's verification #1)", async () => {
    const t = await setup();
    t.google.add({ id: "s1", summary: "Weekly", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T09:15:00Z" }, recurrence: ["RRULE:FREQ=DAILY;COUNT=3"] });
    t.google.add({ id: "s1_tue", summary: "Weekly (Tue)", recurringEventId: "s1", originalStartTime: { dateTime: "2027-02-02T09:00:00Z" }, start: { dateTime: "2027-02-02T09:00:00Z" }, end: { dateTime: "2027-02-02T09:15:00Z" } });
    await t.sync();
    const master = (await t.backend.store.calendar.eventByRemote(t.calendarId, "s1"))!;
    const tue = (await t.backend.store.calendar.eventByRemote(t.calendarId, "s1_tue"))!.id;
    t.google.edit("s1", { summary: "Theirs" });
    await t.client.call("calendar.save", { id: master.id, scope: "all", draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id: master.id }))!.conflict);
    t.google.down(true);
    await t.client.call("calendar.save", { id: tue, scope: "this", draft: t.draft({ title: "Mine (Tue)", start: { kind: "zoned", local: "2027-02-02T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-02T09:15", zone: "UTC" } }) });
    // the occurrence's change tried and refused (Google unreachable): it waits when the series is settled
    await until(async () => t.google.calls.some((c) => c.method === "PATCH" && c.path.endsWith("/s1_tue")));
    t.google.events.delete("s1");
    t.google.events.delete("s1_tue");
    await t.client.call("calendar.resolve", { id: master.id, keep: "theirs" });
    // Google's copy read back (reads still go): the series is gone, the occurrence's change kept
    await until(async () => (await t.backend.calendar.outbox.read()).theirs.length === 0);
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    t.google.down(false);
    await t.sync();
    await until(async () => (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 4) })).length === 1);
    const hits = await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 4) });
    expect(hits.map((h) => h.title)).toEqual(["Mine (Tue)"]);
    expect((await t.backend.store.calendar.calendar((await t.backend.store.calendar.event(hits[0]!.eventId))!.calendarId))!.source).toBe("local");
    expect(t.google.events.size).toBe(0);
  });
});

it("round trips private, free time and mixed email and popup reminders in Google patches", async () => {
  const t = await setup();
  t.google.add({ id: "example", summary: "Clinic", visibility: "private", transparency: "transparent",
    start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T10:00:00Z" },
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }, { method: "email", minutes: 1440 }] } });
  await t.sync();
  const id = (await t.range())[0]!.eventId;
  expect(await t.client.call("calendar.event", { id })).toMatchObject({ visibility: "private", busy: false, emailAlerts: [1440], alerts: [15] });
  await t.client.call("calendar.save", { id, draft: t.draft({ title: "New time", busy: false, visibility: "public", alerts: [5, 90] }) });
  await until(async () => t.google.events.get("example")?.summary === "New time");
  expect(t.google.events.get("example")).toMatchObject({ visibility: "public", transparency: "transparent",
    reminders: { overrides: [{ method: "popup", minutes: 5 }, { method: "popup", minutes: 90 }, { method: "email", minutes: 1440 }] } });
});
