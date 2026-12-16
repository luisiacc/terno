// Plan 475 stage 3: changes made here to a connected Outlook calendar reach Microsoft Graph, end to end against a
// synthetic Graph that keeps events and versions them by changeKey: made under Terno's transactionId (a retry never
// doubles it), each change or delete read first and refused as a conflict when Outlook changed it since, one occurrence
// changed or deleted alone, a series made here found again as Outlook's occurrences, and an invitation answered through
// the meeting message it came in.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { CalendarEventDraft } from "@terno/core";
import { invite } from "@terno/core/ics-fixtures";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import type { MicrosoftConnectResult, ProviderRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "../backend";

const TEST_MICROSOFT = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const SCOPES = ["openid", "profile", "email", "https://graph.microsoft.com/Mail.ReadWrite", "https://graph.microsoft.com/Mail.Send", "https://graph.microsoft.com/User.Read", "https://graph.microsoft.com/Calendars.ReadWrite"];
const ME = "sam@outlook.com";
const NOW = Date.UTC(2027, 0, 20);

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

type Ev = Record<string, unknown> & { id: string; changeKey: string };
interface Call { method: string; path: string; search: string; body: Record<string, unknown> | null }

const at = (iso: string) => ({ dateTime: iso.replace("Z", ".0000000"), timeZone: "UTC" });

/** A synthetic Graph with one (default) calendar, its events kept and versioned. */
async function fakeGraph() {
  const events = new Map<string, Ev>();
  const calls: Call[] = [];
  /** meeting messages: a message's id → the event it's about */
  const messages = new Map<string, string>();
  const made = new Map<string, string>();
  let version = 0;
  let down = false;
  let loseNextCreate = false;
  const stamp = () => `ck${++version}`;
  const read = (req: IncomingMessage) => new Promise<string>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const text = await read(req);
    const call: Call = { method: req.method!, path: url.pathname.replace(/^\/v1\.0/, ""), search: url.search, body: text ? JSON.parse(text) : null };
    calls.push(call);
    res.setHeader("content-type", "application/json");
    const send = (status: number, body?: unknown) => { res.statusCode = status; res.end(body === undefined ? "" : JSON.stringify(body)); };
    if (down && req.method !== "GET") return send(503, { error: { code: "ServiceUnavailable" } });
    const p = call.path;
    if (p === "/me/calendars") return send(200, { value: [{ id: "def", name: "Calendar", isDefaultCalendar: true, canEdit: true, owner: { address: ME } }] });
    // the window's events: single ones, occurrences and exceptions (never a series' master)
    if (p === "/me/calendarView/delta") return send(200, { value: [...events.values()].filter((e) => e.type !== "seriesMaster" && e.isCancelled !== true), "@odata.deltaLink": `${root}/me/calendarView/delta?$deltatoken=d${version}` });
    if (p === "/me/calendars/def/events" && req.method === "POST") {
      const body = call.body as Record<string, unknown>;
      const tx = body.transactionId as string;
      // the same transaction again: refused (what Graph answers isn't documented; Terno looks first, never relies on it)
      if (made.has(tx)) return send(409, { error: { code: "ErrorDuplicateTransactionId" } });
      const id = `ev${version + 1}`;
      const e: Ev = { ...body, id, iCalUId: `uid-${id}`, changeKey: stamp(), type: body.recurrence ? "seriesMaster" : "singleInstance", isOrganizer: true, organizer: { emailAddress: { address: ME } } };
      events.set(id, e);
      made.set(tx, id);
      if (loseNextCreate) { loseNextCreate = false; return send(500, {}); }
      return send(201, e);
    }
    if (p === "/me/calendars/def/calendarView") return send(200, { value: [...events.values()].filter((e) => e.type !== "seriesMaster" && e.isCancelled !== true) });
    const instances = /^\/me\/events\/([^/]+)\/instances$/.exec(p);
    if (instances) return send(200, { value: [...events.values()].filter((e) => e.seriesMasterId === instances[1]) });
    const respond = /^\/me\/events\/([^/]+)\/(accept|decline|tentativelyAccept)$/.exec(p);
    if (respond) {
      const e = events.get(respond[1]!);
      if (!e) return send(404, { error: { code: "ErrorItemNotFound" } });
      events.set(e.id, { ...e, responseStatus: { response: { accept: "accepted", decline: "declined", tentativelyAccept: "tentativelyAccepted" }[respond[2]!] }, changeKey: stamp() });
      return send(202);
    }
    const message = /^\/me\/messages\/([^/]+)$/.exec(p);
    if (message) {
      const eventId = messages.get(decodeURIComponent(message[1]!));
      return eventId ? send(200, { id: message[1], event: events.get(eventId) }) : send(404, { error: { code: "ErrorItemNotFound" } });
    }
    const one = /^\/me\/events\/([^/]+)$/.exec(p);
    const e = one ? events.get(decodeURIComponent(one[1]!)) : undefined;
    if (!e) return send(404, { error: { code: "ErrorItemNotFound" } });
    if (req.method === "GET") return send(200, e);
    if (req.method === "PATCH") { const next = { ...e, ...call.body, id: e.id, changeKey: stamp() } as Ev; events.set(e.id, next); return send(200, next); }
    if (req.method === "DELETE") { events.delete(e.id); return send(204); }
    send(405, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise((r) => server.close(() => r())));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1.0`;
  const add = (e: Record<string, unknown> & { id: string }) => events.set(e.id, { type: "singleInstance", iCalUId: `uid-${e.id}`, isOrganizer: true, organizer: { emailAddress: { address: ME } }, originalStartTimeZone: "UTC", ...e, changeKey: stamp() });
  return {
    root, events, calls, messages, add,
    writes: () => calls.filter((c) => c.method !== "GET"),
    /** an edit made in Outlook itself */
    edit: (id: string, patch: Record<string, unknown>) => events.set(id, { ...events.get(id)!, ...patch, changeKey: stamp() }),
    down: (d: boolean) => (down = d),
    loseNextCreate: () => (loseNextCreate = true),
  };
}

async function setup() {
  const graph = await fakeGraph();
  const providers: ProviderRegistry = {
    create: () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, authorization: { token: async () => "lent", invalidate() {} } }),
    async verifyImap() {},
    connectGmail: async () => { throw new Error("not Google"); },
    connectMicrosoft: async () => ({ email: ME, name: "Sam", refreshToken: "r", subject: "9188040d-6c67-4c5b-b112-36a304b66dad:00000000-0000-0000-0000-0000000000aa", tenant: "consumers", grantedScopes: SCOPES }) as MicrosoftConnectResult,
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-graphcal-write-"));
  const backend = new Backend({ microsoftClients: TEST_MICROSOFT, dbPath: join(dir, "test.db"), version: "test", cipher: plaintextCipher, providers, openExternal: async () => {}, now: () => NOW, autoSync: false, microsoftGraphRoot: graph.root });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "w", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => { await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  const account = await client.call("accounts.connectMicrosoft", {});
  await client.call("settings.update", { calendarEnabled: true });
  await client.call("calendar.connect", { accountId: account.id });
  await until(async () => (await client.call("calendar.state", {})).calendars.some((x) => x.source === "graph"));
  const calendarId = (await client.call("calendar.state", {})).calendars.find((x) => x.source === "graph")!.id;
  const running = (backend.calendar.remote as unknown as { running: Map<number, Promise<void>> }).running;
  const settled = async () => {
    for (let i = 0; i < 50 && running.size; i++) await Promise.all(running.values()).then(() => new Promise((r) => setTimeout(r, 5)));
  };
  /** a whole sync of the account that starts now: the one running ends first */
  const sync = async () => {
    await settled();
    await backend.calendar.remote.sync(account.id, true);
  };
  const draft = (d: Partial<CalendarEventDraft> = {}): CalendarEventDraft => ({ calendarId, title: "Design review", start: { kind: "zoned", local: "2027-02-01T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-01T10:00", zone: "UTC" }, allDay: false, ...d });
  const range = () => client.call("calendar.range", { fromMs: Date.UTC(2027, 1, 1), toMs: Date.UTC(2027, 1, 4) });
  const titles = async () => (await range()).map((i) => i.title);
  const idOf = async (title: string) => (await range()).find((h) => h.title === title)!.eventId;
  return { backend, client, graph, account, calendarId, draft, range, titles, idOf, sync, settled };
}

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
};

describe("changing a connected Outlook calendar (plan 475 stage 3)", () => {
  it("an event made here is created under its own transaction id, telling nobody; read back it's the same event, never two", async () => {
    const t = await setup();
    expect((await t.client.call("calendar.state", {})).calendars.find((c) => c.source === "graph")).toMatchObject({ writable: true });
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ notes: "Bring the numbers", alerts: [15] }) });
    await until(async () => t.graph.events.size === 1);
    const create = t.graph.writes()[0]!;
    expect(create).toMatchObject({ method: "POST", path: "/me/calendars/def/events", body: expect.objectContaining({ subject: "Design review", transactionId: expect.any(String), body: { contentType: "text", content: "Bring the numbers" }, isReminderOn: true, reminderMinutesBeforeStart: 15 }) });
    expect(create.body).not.toHaveProperty("attendees");
    await t.sync();
    await t.sync();
    expect(await t.titles()).toEqual(["Design review"]);
    expect(await t.backend.store.calendar.event(event.id)).toMatchObject({ remoteId: "ev1", uid: "uid-ev1" });
    expect(t.graph.writes()).toHaveLength(1);
  });

  it("a create whose answer was lost is found by its transaction id on the retry, never made twice; an edit made in Outlook since stays", async () => {
    const t = await setup();
    t.graph.loseNextCreate();
    await t.client.call("calendar.save", { draft: t.draft() });
    await until(async () => t.graph.writes().length === 1);
    t.graph.edit("ev1", { subject: "Design review, room 4" });
    await t.sync();
    expect(t.graph.writes().filter((c) => c.method === "POST")).toHaveLength(1);
    expect(t.graph.calls.some((c) => c.path === "/me/calendars/def/calendarView")).toBe(true);
    expect(t.graph.events.size).toBe(1);
    expect(await t.titles()).toEqual(["Design review, room 4"]);
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], tried: [] });
  });

  it("a create whose answer was lost, changed here since, goes over what was made", async () => {
    const t = await setup();
    t.graph.loseNextCreate();
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "A" }) });
    await until(async () => t.graph.writes().length === 1);
    await t.client.call("calendar.save", { id: event.id, draft: t.draft({ title: "B" }) });
    await t.sync();
    expect(t.graph.events.size).toBe(1);
    expect(t.graph.events.get("ev1")!.subject).toBe("B");
    expect(await t.titles()).toEqual(["B"]);
  });

  it("a change is read first and sends only what changed: no guests, notes or reminder left as Outlook has them", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z"), body: { contentType: "html", content: "<b>Agenda</b>" }, isReminderOn: true, reminderMinutesBeforeStart: 10 });
    await t.sync();
    const id = await t.idOf("Standup");
    const was = (await t.client.call("calendar.event", { id }))!;
    await t.client.call("calendar.save", { id, draft: { ...t.draft({ title: "Standup, longer", end: { kind: "zoned", local: "2027-02-01T09:30", zone: "UTC" } }), notes: was.notes ?? undefined, alerts: was.alerts } });
    await until(async () => t.graph.events.get("e1")!.subject === "Standup, longer");
    const patch = t.graph.writes().find((c) => c.method === "PATCH")!;
    expect(patch.path).toBe("/me/events/e1");
    for (const field of ["attendees", "body", "isReminderOn", "reminderMinutesBeforeStart", "recurrence"]) expect(patch.body).not.toHaveProperty(field);
    expect(t.graph.events.get("e1")!.body).toEqual({ contentType: "html", content: "<b>Agenda</b>" });
    // the notes and reminder changed: sent
    await t.client.call("calendar.save", { id, draft: { ...t.draft({ title: "Standup, longer", end: { kind: "zoned", local: "2027-02-01T09:30", zone: "UTC" } }), notes: "New agenda", alerts: [5] } });
    await until(async () => t.graph.writes().filter((c) => c.method === "PATCH").length === 2);
    expect(t.graph.writes().filter((c) => c.method === "PATCH")[1]!.body).toMatchObject({ body: { contentType: "text", content: "New agenda" }, isReminderOn: true, reminderMinutesBeforeStart: 5 });
  });

  it("changed in Outlook since: the edit waits as a conflict; Keep mine sends it over, Use Outlook's brings theirs back", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const id = await t.idOf("Standup");
    t.graph.edit("e1", { subject: "Standup (moved room)" });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    expect(t.graph.writes()).toEqual([]);
    await t.sync();
    expect(await t.titles()).toEqual(["Mine"]);
    await t.client.call("calendar.resolve", { id, keep: "mine" });
    await until(async () => t.graph.events.get("e1")!.subject === "Mine");
    t.graph.edit("e1", { subject: "Theirs" });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine again", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.client.call("calendar.event", { id }))!.conflict);
    await t.client.call("calendar.resolve", { id, keep: "theirs" });
    await until(async () => (await t.titles()).join() === "Theirs");
    expect(t.graph.events.get("e1")!.subject).toBe("Theirs");
  });

  it("a delete is read first: changed in Outlook since, Outlook's copy stays and comes back", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    t.graph.add({ id: "e2", subject: "Lunch", start: at("2027-02-01T12:00:00Z"), end: at("2027-02-01T13:00:00Z") });
    await t.sync();
    await t.client.call("calendar.delete", { id: await t.idOf("Standup") });
    await until(async () => !t.graph.events.has("e1"));
    t.graph.edit("e2", { location: { displayName: "Cafe" } });
    await t.client.call("calendar.delete", { id: await t.idOf("Lunch") });
    await t.settled();
    await t.sync();
    expect(t.graph.writes().filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/me/events/e1"]);
    expect(await t.titles()).toEqual(["Lunch"]);
  });

  it("one occurrence of an Outlook series is changed and deleted alone, its siblings as they are", async () => {
    const t = await setup();
    for (const [id, day] of [["o1", "01"], ["o2", "02"], ["o3", "03"]] as const) t.graph.add({ id, type: "occurrence", seriesMasterId: "m1", originalStart: `2027-02-${day}T09:00:00Z`, subject: "Daily", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`) });
    await t.sync();
    expect(await t.titles()).toEqual(["Daily", "Daily", "Daily"]);
    const second = (await t.range())[1]!;
    const view = (await t.client.call("calendar.event", { id: second.eventId, occurrenceKey: second.occurrenceKey }))!;
    expect(view).toMatchObject({ seriesId: null, rrule: null, writable: true });
    await t.client.call("calendar.save", { id: second.eventId, draft: t.draft({ title: "Daily (moved)", start: { kind: "zoned", local: "2027-02-02T10:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-02T10:15", zone: "UTC" } }) });
    await until(async () => t.graph.events.get("o2")!.subject === "Daily (moved)");
    expect(await t.titles()).toEqual(["Daily", "Daily (moved)", "Daily"]);
    await t.client.call("calendar.delete", { id: (await t.range())[2]!.eventId });
    await until(async () => !t.graph.events.has("o3"));
    await t.sync();
    expect(await t.titles()).toEqual(["Daily", "Daily (moved)"]);
    expect(t.graph.writes().map((c) => `${c.method} ${c.path}`)).toEqual(["PATCH /me/events/o2", "DELETE /me/events/o3"]);
  });

  it("a series made here goes with its rule and comes back as Outlook's occurrences", async () => {
    const t = await setup();
    await t.client.call("calendar.save", { draft: t.draft({ title: "Daily", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" }, repeat: { freq: "daily", interval: 1, count: 3 } }) });
    await until(async () => t.graph.events.size === 1);
    const master = [...t.graph.events.values()][0]!;
    expect(master).toMatchObject({ type: "seriesMaster", recurrence: { pattern: { type: "daily", interval: 1 }, range: { type: "numbered", numberOfOccurrences: 3 } } });
    // Outlook's occurrences of it, as a read gives them
    for (const day of ["01", "02", "03"]) t.graph.add({ id: `${master.id}_${day}`, type: "occurrence", seriesMasterId: master.id, originalStart: `2027-02-${day}T09:00:00Z`, subject: "Daily", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`) });
    await t.sync();
    await t.sync();
    expect(await t.titles()).toEqual(["Daily", "Daily", "Daily"]);
    const rows = await t.backend.store.calendar.eventsByUid(t.calendarId, master.id);
    expect(rows.map((r) => r.recurrenceId === "")).toEqual([false, false, false]);
  });

  it("a series Outlook can't hold as it is (an occurrence taken out before it went) is kept as a Terno event, never sent half", async () => {
    const t = await setup();
    t.graph.down(true);
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "Daily", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" }, repeat: { freq: "daily", interval: 1, count: 3 } }) });
    await until(async () => t.graph.writes().length === 1);
    await t.settled();
    const second = (await t.range())[1]!;
    await t.client.call("calendar.delete", { id: event.id, occurrenceKey: second.occurrenceKey, scope: "this" });
    t.graph.down(false);
    await t.sync();
    expect(t.graph.events.size).toBe(0);
    expect(await t.titles()).toEqual(["Daily", "Daily"]);
    const kept = (await t.range())[0]!;
    expect((await t.backend.store.calendar.calendar(kept.calendarId))!.source).toBe("local");
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], tried: [] });
  });

  it("Outlook unreachable: the edit shows and stays, a read doesn't undo it, and it goes once Outlook answers", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const id = await t.idOf("Standup");
    t.graph.down(true);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Offline edit", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await t.sync();
    expect(await t.titles()).toEqual(["Offline edit"]);
    t.graph.down(false);
    await t.sync();
    expect(t.graph.events.get("e1")!.subject).toBe("Offline edit");
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    // changed in Outlook too while the edit waits: a read leaves the edit as it is, and it waits as a conflict
    t.graph.down(true);
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Second edit", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    t.graph.edit("e1", { subject: "Theirs" });
    await t.sync();
    expect(await t.titles()).toEqual(["Second edit"]);
    t.graph.down(false);
    await t.sync();
    expect(await t.titles()).toEqual(["Second edit"]);
    expect((await t.client.call("calendar.event", { id }))!.conflict).toBe(true);
    expect(t.graph.events.get("e1")!.subject).toBe("Theirs");
  });

  it("guests added in Outlook meanwhile: the edit doesn't write over them, Outlook's copy comes back and the user's is kept as a Terno event", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const id = await t.idOf("Standup");
    t.graph.edit("e1", { subject: "Standup with Kim", attendees: [{ emailAddress: { address: "kim@example.com" }, type: "required", status: { response: "none" } }] });
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await until(async () => (await t.titles()).sort().join() === "Mine,Standup with Kim");
    expect(t.graph.writes().filter((c) => c.method === "PATCH")).toEqual([]);
    expect(await t.client.call("calendar.event", { id })).toMatchObject({ writable: false, conflict: false });
    const mine = (await t.range()).find((h) => h.title === "Mine")!;
    expect((await t.backend.store.calendar.calendar(mine.calendarId))!.source).toBe("local");
  });

  it("an event with guests is Outlook's to change: shown read-only and refused", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Review", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z"), attendees: [{ emailAddress: { address: "kim@example.com" }, type: "required", status: { response: "none" } }] });
    await t.sync();
    const id = await t.idOf("Review");
    expect(await t.client.call("calendar.event", { id })).toMatchObject({ writable: false });
    await expect(t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine" }) })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("an invitation is answered in Outlook through its meeting message, the organizer told, and the card shows Outlook's answer", async () => {
    const t = await setup();
    t.graph.add({ id: "inv", iCalUId: "plan-1@example.org", subject: "Planning", isOrganizer: false, organizer: { emailAddress: { address: "ana.ruiz@example.org" } }, responseStatus: { response: "notResponded" }, attendees: [{ emailAddress: { address: ME }, type: "required", status: { response: "notResponded" } }], start: at("2027-03-01T10:00:00Z"), end: at("2027-03-01T11:00:00Z") });
    t.graph.messages.set("graph-m1", "inv");
    await t.sync();
    const bytes = new TextEncoder().encode(invite({ uid: "plan-1@example.org", attendees: [`ATTENDEE;CN=Sam;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${ME}`] }));
    await t.backend.store.sync.ingest([msg({ accountId: t.account.id, providerMsgId: "graph-m1", rfcMessageId: "m1@x", subject: "Invitation: Planning", from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Sam", email: ME }], date: NOW - 3_600_000, hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: bytes.length, bytes }] })], { applyFilters: false, now: NOW, classifier: null });
    const threadId = (await t.backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === "graph-m1")!.threadId as number;
    const v = (await t.client.call("invitations.read", { threadId }))[0]!;
    expect(v).toMatchObject({ route: "outlook-calendar", canAnswer: true });
    await t.client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: "accepted" });
    const answer = t.graph.writes().find((c) => c.path.startsWith("/me/events/inv/"))!;
    expect(answer).toMatchObject({ method: "POST", path: "/me/events/inv/accept", body: { sendResponse: true } });
    await until(async () => (await t.client.call("invitations.read", { threadId }))[0]!.answer === "accepted");
    expect((await t.backend.store.debug.snapshot()).ops.filter((x) => x.kind === "send")).toEqual([]);
  });

  it("an event the user organizes isn't answered as a guest", async () => {
    const t = await setup();
    t.graph.add({ id: "own", subject: "Planning", start: at("2027-03-01T10:00:00Z"), end: at("2027-03-01T11:00:00Z") });
    t.graph.messages.set("graph-m1", "own");
    await t.sync();
    const bytes = new TextEncoder().encode(invite({ uid: "plan-1@example.org", attendees: [`ATTENDEE;CN=Sam;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${ME}`] }));
    await t.backend.store.sync.ingest([msg({ accountId: t.account.id, providerMsgId: "graph-m1", rfcMessageId: "m1@x", subject: "Invitation: Planning", from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Sam", email: ME }], date: NOW - 3_600_000, hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: bytes.length, bytes }] })], { applyFilters: false, now: NOW, classifier: null });
    const threadId = (await t.backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === "graph-m1")!.threadId as number;
    const v = (await t.client.call("invitations.read", { threadId }))[0]!;
    await expect(t.client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: "accepted" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(t.graph.writes()).toEqual([]);
  });
});
