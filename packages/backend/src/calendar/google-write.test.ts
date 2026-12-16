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
  const stamp = () => `"${++version}"`;
  const read = (req: IncomingMessage) => new Promise<string>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const text = await read(req);
    const call: Call = { method: req.method!, path: url.pathname, query: url.searchParams, ifMatch: (req.headers["if-match"] as string | undefined) ?? null, body: text ? JSON.parse(text) : null };
    calls.push(call);
    res.setHeader("content-type", "application/json");
    const send = (status: number, body: unknown) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    if (down && req.method !== "GET") return send(503, { error: { errors: [{ reason: "backendError" }] } });
    const path = url.pathname.replace(/^\/calendar\/v3/, "");
    if (path === "/users/me/calendarList") return send(200, { items: [{ id: "sam@gmail.com", summary: "Sam", timeZone: "UTC", accessRole: "owner", primary: true, selected: true }] });
    const m = /^\/calendars\/[^/]+\/events(?:\/([^/]+))?$/.exec(path);
    if (!m) return send(404, {});
    const id = m[1] ? decodeURIComponent(m[1]) : null;
    if (!id && req.method === "GET") return send(200, { items: [...events.values()], nextSyncToken: `s${version}`, timeZone: "UTC" });
    if (!id && req.method === "POST") {
      const body = call.body as Ev;
      if (events.has(body.id)) return send(409, { error: { errors: [{ reason: "duplicate" }] } });
      const made: Ev = { ...body, iCalUID: `${body.id}@google.com`, etag: stamp(), status: "confirmed" };
      events.set(made.id, made);
      if (loseNextInsert) { loseNextInsert = false; return send(500, {}); }
      return send(200, made);
    }
    const was = id ? events.get(id) : undefined;
    if (!was) return send(404, { error: { errors: [{ reason: "notFound" }] } });
    if (call.ifMatch && call.ifMatch !== was.etag) return send(412, { error: { errors: [{ reason: "conditionNotMet" }] } });
    if (req.method === "GET") return send(200, was);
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
  const sync = async () => {
    await client.call("calendar.refresh", {});
    await backend.calendar.remote.sync(account.id, true);
  };
  return { backend, client, google, account, calendarId, draft, titles, sync };
}

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
};

describe("changing a connected Google calendar (plan 475 stage 2)", () => {
  it("an event made here is inserted under its own id, telling nobody; read back it's the same event, never two", async () => {
    const t = await setup();
    const { event } = await t.client.call("calendar.save", { draft: t.draft() });
    await until(async () => t.google.events.size === 1);
    const insert = t.google.writes()[0]!;
    expect(insert).toMatchObject({ method: "POST", body: expect.objectContaining({ summary: "Design review" }) });
    expect(insert.query.get("sendUpdates")).toBe("none");
    expect(insert.body).not.toHaveProperty("iCalUID");
    await t.sync();
    await t.sync();
    expect(await t.titles()).toEqual(["Design review"]);
    const row = (await t.backend.store.calendar.event(event.id))!;
    expect(row).toMatchObject({ remoteId: insert.body!.id, uid: `${insert.body!.id}@google.com` });
    expect(t.google.writes()).toHaveLength(1);
  });

  it("an insert whose answer was lost is found under its id on the retry, not made twice", async () => {
    const t = await setup();
    t.google.loseNextInsert();
    await t.client.call("calendar.save", { draft: t.draft() });
    await until(async () => t.google.writes().length === 1);
    await t.sync();
    expect(t.google.events.size).toBe(1);
    expect(t.google.writes().map((c) => c.method)).toEqual(["POST", "POST"]);
    expect(await t.titles()).toEqual(["Design review"]);
    // linked to the one Google has: nothing more waits, and nothing more is sent
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    await t.sync();
    expect(t.google.writes()).toHaveLength(2);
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
    t.google.add({ id: "e1", summary: "Board", start: { dateTime: "2027-02-01T09:00:00Z" }, end: { dateTime: "2027-02-01T10:00:00Z" }, organizer: { email: "sam@gmail.com", self: true }, attendees: [{ email: "sam@gmail.com", self: true, responseStatus: "accepted" }, { email: "kim@example.com", responseStatus: "needsAction" }] });
    await t.sync();
    const id = (await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 2) }))[0]!.eventId;
    expect((await t.client.call("calendar.event", { id }))!.writable).toBe(false);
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
});
