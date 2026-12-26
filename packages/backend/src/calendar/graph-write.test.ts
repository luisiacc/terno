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
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../backend";
import { inputOf } from "./family";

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
  /** the calendar deleted in Outlook: gone from the list, its views not found */
  let calendarGone = false;
  /** what Outlook's list says of changing the calendar, and whose it is */
  let canEdit = true;
  let owner = ME;
  /** requests answered with an error once ("METHOD path" → status and code) */
  const failOnce = new Map<string, { status: number; code: string }>();
  /** requests held until released ("METHOD path") */
  const holds = new Map<string, { reached: () => void; release: Promise<void> }>();
  const stamp = () => `ck${++version}`;
  const read = (req: IncomingMessage) => new Promise<string>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const text = await read(req);
    const call: Call = { method: req.method!, path: url.pathname.replace(/^\/v1\.0/, ""), search: url.search, body: text ? JSON.parse(text) : null };
    calls.push(call);
    res.setHeader("content-type", "application/json");
    const send = (status: number, body?: unknown) => { res.statusCode = status; res.end(body === undefined ? "" : JSON.stringify(body)); };
    const key = `${req.method} ${call.path}`;
    const held = holds.get(key);
    if (held) {
      holds.delete(key);
      held.reached();
      await held.release;
    }
    const fail = failOnce.get(key);
    if (fail) {
      failOnce.delete(key);
      return send(fail.status, { error: { code: fail.code } });
    }
    if (down && req.method !== "GET") return send(503, { error: { code: "ServiceUnavailable" } });
    const p = call.path;
    if (p === "/me/calendars") return send(200, { value: calendarGone ? [] : [{ id: "def", name: "Calendar", isDefaultCalendar: true, canEdit, owner: { address: owner } }] });
    if (calendarGone && p.startsWith("/me/calendar")) return send(404, { error: { code: "ErrorItemNotFound" } });
    // the window's events: single ones, occurrences and exceptions (never a series' master)
    // the window's events, then only what changed since the link was given (as Graph's delta: an event unchanged
    // there is never sent again)
    if (p === "/me/calendarView/delta") {
      const since = Number(/^d(\d+)$/.exec(url.searchParams.get("$deltatoken") ?? "")?.[1] ?? -1);
      const changedSince = (e: Ev) => Number(e.changeKey.slice(2)) > since;
      return send(200, { value: [...events.values()].filter((e) => e.type !== "seriesMaster" && e.isCancelled !== true && changedSince(e)), "@odata.deltaLink": `${root}/me/calendarView/delta?$deltatoken=d${version}` });
    }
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
    if (p === "/me/calendars/def/calendarView") {
      // only what overlaps the window asked for
      const from = Date.parse(url.searchParams.get("startDateTime") ?? ""), to = Date.parse(url.searchParams.get("endDateTime") ?? "");
      const ms = (t: unknown) => Date.parse(`${(t as { dateTime: string }).dateTime.slice(0, 19)}Z`);
      const inside = (e: Ev) => !Number.isFinite(from) || (ms(e.start) < to && ms(e.end) > from);
      return send(200, { value: [...events.values()].filter((e) => e.type !== "seriesMaster" && e.isCancelled !== true && inside(e)) });
    }
    const instances = /^\/me\/events\/([^/]+)\/instances$/.exec(p);
    if (instances) return send(200, { value: [...events.values()].filter((e) => e.seriesMasterId === instances[1]) });
    const respond = /^\/me\/events\/([^/]+)\/(accept|decline|tentativelyAccept)$/.exec(p);
    if (respond) {
      const e = events.get(respond[1]!);
      if (!e) return send(404, { error: { code: "ErrorItemNotFound" } });
      // a series' answer is its occurrences' too
      for (const x of [e, ...[...events.values()].filter((o) => o.seriesMasterId === e.id)]) events.set(x.id, { ...x, responseStatus: { response: { accept: "accepted", decline: "declined", tentativelyAccept: "tentativelyAccepted" }[respond[2]!] }, changeKey: stamp() });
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
    removeCalendar: () => (calendarGone = true),
    /** someone else's calendar now, shared to be read alone */
    readOnly: () => { canEdit = false; owner = "ana.ruiz@example.org"; },
    failOnce: (method: string, path: string, status: number, code: string) => failOnce.set(`${method} ${path}`, { status, code }),
    /** the next such request waits until `release` is called; `reached` resolves once it's there */
    hold: (method: string, path: string) => {
      let reached!: () => void, release!: () => void;
      const there = new Promise<void>((r) => (reached = r));
      holds.set(`${method} ${path}`, { reached, release: new Promise<void>((r) => (release = r)) });
      return { reached: there, release: () => release() };
    },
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
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ notes: "Bring the numbers", meetingUrl: "https://zoom.us/j/123", alerts: [15] }) });
    await until(async () => t.graph.events.size === 1);
    const create = t.graph.writes()[0]!;
    expect(create).toMatchObject({ method: "POST", path: "/me/calendars/def/events", body: expect.objectContaining({ subject: "Design review", transactionId: expect.any(String), body: { contentType: "text", content: "Bring the numbers\n\nMeeting link: https://zoom.us/j/123" }, isReminderOn: true, reminderMinutesBeforeStart: 15 }) });
    expect(create.body).not.toHaveProperty("attendees");
    await t.sync();
    await t.sync();
    expect(await t.titles()).toEqual(["Design review"]);
    expect(await t.backend.store.calendar.event(event.id)).toMatchObject({ remoteId: "ev1", uid: "uid-ev1" });
    expect(t.graph.writes()).toHaveLength(1);
    expect(await t.client.call("calendar.event", { id: event.id })).toMatchObject({ meetingUrl: "https://zoom.us/j/123", notes: "Bring the numbers" });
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
    const result = await t.client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: "accepted" });
    expect(result.outcome).toBe("submitted");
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

describe("Astra's review of Outlook writes (plan 475 stage 3)", () => {
  const nine = { start: { kind: "zoned" as const, local: "2027-02-01T09:00", zone: "UTC" }, end: { kind: "zoned" as const, local: "2027-02-01T10:00", zone: "UTC" }, allDay: false, firstMs: Date.UTC(2027, 1, 1, 9), now: NOW };
  const otherCalendar = (t: Awaited<ReturnType<typeof setup>>) => t.backend.store.calendar.createCalendar({ syncId: "google-cal", accountId: t.account.id, source: "google", remoteId: "other@example.com", name: "Google", now: NOW });
  const series = (t: Awaited<ReturnType<typeof setup>>, days: string[], extra: Record<string, unknown> = {}) => {
    for (const day of days) t.graph.add({ id: `o${day}`, type: "occurrence", seriesMasterId: "m1", originalStart: `2027-02-${day}T09:00:00Z`, subject: "Daily", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`), ...extra });
  };

  it("#1: an Outlook push leaves another provider's waiting changes alone", async () => {
    const t = await setup();
    const other = await otherCalendar(t);
    const row = await t.backend.store.calendar.saveEvent({ syncId: "s", calendarId: other.id, uid: "u@google", title: "Google's", ...nine }, [], null);
    const outbox = t.backend.calendar.outbox;
    await outbox.update((o) => ({ ...o, saves: [row.id], deletes: [{ calendarId: other.id, remoteId: "g1", etag: "e1" }] }));
    await t.sync();
    expect(await outbox.read()).toMatchObject({ saves: [row.id], deletes: [{ calendarId: other.id, remoteId: "g1" }] });
    expect(t.graph.writes()).toEqual([]);
  });

  it("#2: a move's old copy is deleted only once its new copy is made", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const store = t.backend.store.calendar;
    const was = (await store.event(await t.idOf("Standup")))!;
    const other = await otherCalendar(t);
    // as a move writes it: the new copy in the other calendar, the old one gone, in one change
    const moved = await store.saveEvent({ syncId: "s2", calendarId: other.id, uid: "u@google", title: "Standup", ...nine }, [], null);
    await store.writeEvents([], [was.id]);
    await t.backend.calendar.outbox.track([was], [moved], (id) => id === t.calendarId || id === other.id);
    await t.sync();
    expect(t.graph.events.has("e1")).toBe(true);
    expect(t.graph.writes()).toEqual([]);
    // made at its provider: the old copy goes
    await store.saveEvent({ ...inputOf(moved, NOW), remoteId: "made", etag: "v1" }, "keep", moved.expandedTo);
    await t.sync();
    expect(t.graph.events.has("e1")).toBe(false);
  });

  it("#3: a lost create changed here, its retry cut off before it went: the change still goes over what was made", async () => {
    const t = await setup();
    t.graph.loseNextCreate();
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "A" }) });
    await until(async () => t.graph.writes().length === 1);
    await t.settled();
    t.graph.failOnce("GET", "/me/calendars/def/calendarView", 503, "ServiceUnavailable");
    await t.client.call("calendar.save", { id: event.id, draft: t.draft({ title: "B" }) });
    await until(async () => t.graph.calls.some((c) => c.path === "/me/calendars/def/calendarView"));
    await t.settled();
    await t.sync();
    expect(t.graph.events.size).toBe(1);
    expect(t.graph.events.get("ev1")!.subject).toBe("B");
    expect(await t.titles()).toEqual(["B"]);
  });

  it("#4: a delete undone while Outlook's copy is read first never goes", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const read = t.graph.hold("GET", "/me/events/e1");
    const { undo } = await t.client.call("calendar.delete", { id: await t.idOf("Standup") });
    await read.reached;
    expect(await t.client.call("calendar.undo", { token: undo! })).toBe(true);
    read.release();
    await t.settled();
    await t.sync();
    expect(t.graph.writes()).toEqual([]);
    expect(t.graph.events.has("e1")).toBe(true);
    expect(await t.titles()).toEqual(["Standup"]);
  });

  it("#5: deleted here while a change went: the delete goes under Outlook's new version", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const id = await t.idOf("Standup");
    const patch = t.graph.hold("PATCH", "/me/events/e1");
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Renamed", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await patch.reached;
    await t.client.call("calendar.delete", { id });
    patch.release();
    await t.settled();
    await t.sync();
    await t.sync();
    expect(t.graph.events.has("e1")).toBe(false);
    expect((await t.backend.calendar.outbox.read()).deletes).toEqual([]);
  });

  it("#6: a new event deleted here while its lost create may have gone is looked for and deleted in Outlook", async () => {
    const t = await setup();
    t.graph.loseNextCreate();
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "A" }) });
    await until(async () => t.graph.writes().length === 1);
    await t.settled();
    expect(t.graph.events.size).toBe(1);
    await t.client.call("calendar.delete", { id: event.id });
    await t.settled();
    await t.sync();
    expect(t.graph.events.size).toBe(0);
    await t.sync();
    expect(await t.titles()).toEqual([]);
    expect((await t.backend.calendar.outbox.read()).unmade).toEqual([]);
  });

  it("#7: occurrences without their series conflict, settle and are kept each on their own", async () => {
    const t = await setup();
    series(t, ["01", "02", "03"]);
    await t.sync();
    const [one, two, three] = await t.range();
    t.graph.edit("o01", { subject: "Theirs 1" });
    t.graph.edit("o02", { subject: "Theirs 2" });
    for (const [h, title] of [[one!, "Mine 1"], [two!, "Mine 2"]] as const) {
      const day = h === one ? "01" : "02";
      await t.client.call("calendar.save", { id: h.eventId, draft: t.draft({ title, start: { kind: "zoned", local: `2027-02-${day}T09:00`, zone: "UTC" }, end: { kind: "zoned", local: `2027-02-${day}T09:15`, zone: "UTC" } }) });
    }
    await t.settled();
    await t.sync();
    expect((await t.client.call("calendar.event", { id: one!.eventId }))!.conflict).toBe(true);
    expect((await t.client.call("calendar.event", { id: three!.eventId }))!.conflict).toBe(false);
    await t.client.call("calendar.resolve", { id: one!.eventId, keep: "theirs" });
    await t.settled();
    await t.sync();
    expect((await t.client.call("calendar.event", { id: two!.eventId }))!.conflict).toBe(true);
    expect((await t.titles()).sort()).toEqual(["Daily", "Mine 2", "Theirs 1"]);
    // disconnected with that one waiting: only it is kept, never every occurrence
    expect(await t.client.call("calendar.disconnect", { accountId: t.account.id })).toMatchObject({ kept: 1 });
    expect(await t.titles()).toEqual(["Mine 2"]);
  });

  it("#8: a title changed sends only the title: oof, a second place and the reminder stay as Outlook has them", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Offsite", showAs: "oof", location: { displayName: "Lisbon" }, locations: [{ displayName: "Lisbon" }, { displayName: "Porto" }], start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T17:00:00Z") });
    await t.sync();
    const id = await t.idOf("Offsite");
    const was = (await t.client.call("calendar.event", { id }))!;
    await t.client.call("calendar.save", { id, draft: { calendarId: t.calendarId, title: "Offsite, day one", start: was.start, end: was.end, allDay: false, location: was.location ?? undefined, busy: was.busy, notes: was.notes ?? undefined, alerts: was.alerts } });
    await until(async () => t.graph.events.get("e1")!.subject === "Offsite, day one");
    expect(Object.keys(t.graph.writes().find((c) => c.method === "PATCH")!.body!)).toEqual(["subject"]);
    expect(t.graph.events.get("e1")).toMatchObject({ showAs: "oof", locations: [{ displayName: "Lisbon" }, { displayName: "Porto" }] });
  });

  it("#8: an online meeting is Outlook's to change (its joining details are in its notes)", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Teams sync", isOnlineMeeting: true, start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const id = await t.idOf("Teams sync");
    expect(await t.client.call("calendar.event", { id })).toMatchObject({ writable: false, meeting: true });
    await expect(t.client.call("calendar.save", { id, draft: t.draft({ title: "Mine" }) })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("#9: a change Outlook refuses as it is (an occurrence moved past the next) is kept as a Terno event, and the account syncs on", async () => {
    const t = await setup();
    series(t, ["01", "02"]);
    await t.sync();
    const [one] = await t.range();
    t.graph.failOnce("PATCH", "/me/events/o01", 400, "ErrorOccurrenceCrossingBoundary");
    await t.client.call("calendar.save", { id: one!.eventId, draft: t.draft({ title: "Daily (moved)", start: { kind: "zoned", local: "2027-02-02T11:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-02T11:15", zone: "UTC" } }) });
    await t.settled();
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    const kept = (await t.range()).find((h) => h.title === "Daily (moved)")!;
    expect((await t.backend.store.calendar.calendar(kept.calendarId))!.source).toBe("local");
    // the account's reads go on
    t.graph.edit("o02", { subject: "Daily, renamed in Outlook" });
    await t.sync();
    expect((await t.titles()).sort()).toEqual(["Daily", "Daily (moved)", "Daily, renamed in Outlook"]);
  });

  it.each([413, 422])("plan 575: a change Outlook refuses for good (a %i) is kept as a Terno event, and the account syncs on", async (status) => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    t.graph.failOnce("PATCH", "/me/events/e1", status, "ErrorInvalidRequest");
    await t.client.call("calendar.save", { id: await t.idOf("Standup"), draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await t.settled();
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    expect(t.graph.events.get("e1")!.subject).toBe("Standup");
    expect((await t.titles()).sort()).toEqual(["Mine", "Standup"]);
  });

  it("Codex's code review: a calendar that became read-only in Outlook (a 403) keeps the change as a Terno event, the account's calendars still connected", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    t.graph.readOnly();
    t.graph.failOnce("PATCH", "/me/events/e1", 403, "ErrorAccessDenied");
    await t.client.call("calendar.save", { id: await t.idOf("Standup"), draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await t.settled();
    await t.sync();
    expect((await t.backend.calendar.outbox.read()).saves).toEqual([]);
    expect((await t.titles()).sort()).toEqual(["Mine", "Standup"]);
    expect((await t.client.call("calendar.state", {})).calendars.some((c) => c.source === "graph")).toBe(true);
  });

  it("Codex's code review: a permission the account itself lost is still its own failure, the change kept waiting nowhere else", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const refused = vi.spyOn(t.backend.calendar.remote as unknown as { refused(id: number): Promise<void> }, "refused");
    t.graph.failOnce("PATCH", "/me/events/e1", 403, "ErrorAccessDenied");
    await t.client.call("calendar.save", { id: await t.idOf("Standup"), draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await t.settled();
    expect(refused).toHaveBeenCalledWith(t.account.id);
  });

  it("#10: a lost create moved here since is found where it was sent, never made twice", async () => {
    const t = await setup();
    t.graph.loseNextCreate();
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "A" }) });
    await until(async () => t.graph.writes().length === 1);
    await t.settled();
    await t.client.call("calendar.save", { id: event.id, draft: t.draft({ title: "A", start: { kind: "zoned", local: "2027-02-03T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-03T10:00", zone: "UTC" } }) });
    await t.settled();
    await t.sync();
    expect(t.graph.events.size).toBe(1);
    expect(t.graph.events.get("ev1")!.start).toMatchObject({ dateTime: "2027-02-03T09:00:00" });
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], conflicts: [] });
  });

  it("#11: a recurring Outlook invitation answered here shows the answer on its card", async () => {
    const t = await setup();
    const guest = { isOrganizer: false, organizer: { emailAddress: { address: "ana.ruiz@example.org" } }, responseStatus: { response: "notResponded" }, attendees: [{ emailAddress: { address: ME }, type: "required", status: { response: "notResponded" } }] };
    t.graph.add({ id: "m1", type: "seriesMaster", iCalUId: "weekly-1@example.org", subject: "Planning", ...guest, start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    series(t, ["01", "08"], { ...guest, subject: "Planning", iCalUId: "occurrence-uid" });
    t.graph.messages.set("graph-m1", "m1");
    await t.sync();
    const bytes = new TextEncoder().encode(invite({ uid: "weekly-1@example.org", start: ":20270201T090000Z", end: ":20270201T091500Z", rrule: "FREQ=WEEKLY;COUNT=2", attendees: [`ATTENDEE;CN=Sam;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${ME}`] }));
    await t.backend.store.sync.ingest([msg({ accountId: t.account.id, providerMsgId: "graph-m1", rfcMessageId: "m1@x", subject: "Invitation: Planning", from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Sam", email: ME }], date: NOW - 3_600_000, hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: bytes.length, bytes }] })], { applyFilters: false, now: NOW, classifier: null });
    const threadId = (await t.backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === "graph-m1")!.threadId as number;
    const v = (await t.client.call("invitations.read", { threadId }))[0]!;
    await t.client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: "accepted" });
    await t.settled();
    await t.sync();
    await until(async () => (await t.client.call("invitations.read", { threadId }))[0]!.answer === "accepted");
  });

  it("#12: deleting one occurrence of a long Outlook series reads its family a bounded number of times", async () => {
    const t = await setup();
    const days = Array.from({ length: 28 }, (_, i) => String(i + 1).padStart(2, "0"));
    series(t, days);
    await t.sync();
    const store = t.backend.store.calendar;
    const real = store.eventsByUid.bind(store);
    let reads = 0;
    store.eventsByUid = (calendarId, uid) => { reads++; return real(calendarId, uid); };
    try {
      const [one] = await t.range();
      await t.client.call("calendar.delete", { id: one!.eventId });
    } finally {
      store.eventsByUid = real;
    }
    expect(reads).toBeLessThan(8);
  });
});

describe("Astra's verification of the Outlook review's fixes (plan 475 stage 3)", () => {
  const otherCalendar = (t: Awaited<ReturnType<typeof setup>>) => t.backend.store.calendar.createCalendar({ syncId: "google-cal", accountId: t.account.id, source: "google", remoteId: "other@example.com", name: "Google", now: NOW });
  const nine = { start: { kind: "zoned" as const, local: "2027-02-01T09:00", zone: "UTC" }, end: { kind: "zoned" as const, local: "2027-02-01T10:00", zone: "UTC" }, allDay: false, firstMs: Date.UTC(2027, 1, 1, 9), now: NOW };
  const lostCreate = async (t: Awaited<ReturnType<typeof setup>>, draft = t.draft({ title: "A" })) => {
    t.graph.loseNextCreate();
    const { event } = await t.client.call("calendar.save", { draft });
    await until(async () => t.graph.writes().length === 1);
    await t.settled();
    return event;
  };

  it("#1: a lost create that has guests in Outlook by now is never deleted from here (its guests would be told it's cancelled)", async () => {
    const t = await setup();
    const event = await lostCreate(t);
    t.graph.edit("ev1", { attendees: [{ emailAddress: { address: "kim@example.com" }, type: "required", status: { response: "none" } }] });
    await t.client.call("calendar.delete", { id: event.id });
    await t.settled();
    await t.sync();
    expect(t.graph.events.has("ev1")).toBe(true);
    expect(t.graph.writes().filter((c) => c.method === "DELETE")).toEqual([]);
    expect((await t.backend.calendar.outbox.read()).unmade).toEqual([]);
  });

  it("#2: a lost create deleted and undone stays in Outlook, linked again", async () => {
    const t = await setup();
    const event = await lostCreate(t);
    const { undo } = await t.client.call("calendar.delete", { id: event.id });
    expect(await t.client.call("calendar.undo", { token: undo! })).toBe(true);
    await t.settled();
    await t.sync();
    await t.sync();
    expect(t.graph.events.has("ev1")).toBe(true);
    expect(await t.titles()).toEqual(["A"]);
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ unmade: [], saves: [] });
  });

  it("#3: a move made while a change went still waits for its new copy", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const store = t.backend.store.calendar;
    const id = await t.idOf("Standup");
    const patch = t.graph.hold("PATCH", "/me/events/e1");
    await t.client.call("calendar.save", { id, draft: t.draft({ title: "Renamed", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await patch.reached;
    const was = (await store.event(id))!;
    const other = await otherCalendar(t);
    const moved = await store.saveEvent({ syncId: "s2", calendarId: other.id, uid: "u@google", title: "Renamed", ...nine }, [], null);
    await store.writeEvents([], [was.id]);
    await t.backend.calendar.outbox.track([was], [moved], (c) => c === t.calendarId || c === other.id);
    patch.release();
    await t.settled();
    await t.sync();
    expect(t.graph.events.has("e1")).toBe(true);
    expect((await t.backend.calendar.outbox.read()).deletes).toMatchObject([{ remoteId: "e1", after: [moved.id] }]);
  });

  it("#3: a lost create moved to another calendar stays in Outlook until its new copy is made", async () => {
    const t = await setup();
    const event = await lostCreate(t);
    const store = t.backend.store.calendar;
    const was = (await store.event(event.id))!;
    const other = await otherCalendar(t);
    const moved = await store.saveEvent({ syncId: "s2", calendarId: other.id, uid: "u@google", title: "A", ...nine }, [], null);
    await store.writeEvents([], [was.id]);
    await t.backend.calendar.outbox.track([was], [moved], (c) => c === t.calendarId || c === other.id);
    await t.sync();
    expect(t.graph.events.has("ev1")).toBe(true);
    expect((await t.backend.calendar.outbox.read()).unmade).toMatchObject([{ calendarId: t.calendarId, after: [moved.id] }]);
  });

  it("#3: a move's new copy moved on again: the old copy waits for where it went", async () => {
    const t = await setup();
    const store = t.backend.store.calendar;
    const outbox = t.backend.calendar.outbox;
    const other = await otherCalendar(t);
    const provider = (c: number) => c === t.calendarId || c === other.id;
    const source = await store.saveEvent({ syncId: "s1", calendarId: t.calendarId, uid: "u1", remoteId: "e1", etag: "ck1", title: "X", ...nine }, [], null);
    const first = await store.saveEvent({ syncId: "s2", calendarId: other.id, uid: "u2", title: "X", ...nine }, [], null);
    await outbox.track([source], [first], provider);
    const second = await store.saveEvent({ syncId: "s3", calendarId: other.id, uid: "u3", title: "X", ...nine }, [], null);
    await outbox.track([first], [second], provider);
    expect((await outbox.read()).deletes).toMatchObject([{ remoteId: "e1", after: [second.id] }]);
  });

  it("#4: a calendar found by another account's sync while this push ran keeps its waiting deletes", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const patch = t.graph.hold("PATCH", "/me/events/e1");
    await t.client.call("calendar.save", { id: await t.idOf("Standup"), draft: t.draft({ title: "Renamed", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await patch.reached;
    const other = await otherCalendar(t);
    await t.backend.calendar.outbox.update((o) => ({ ...o, deletes: [...o.deletes, { calendarId: other.id, remoteId: "g1", etag: "x" }] }));
    patch.release();
    await t.settled();
    expect((await t.backend.calendar.outbox.read()).deletes).toMatchObject([{ calendarId: other.id, remoteId: "g1" }]);
  });

  it("#5: Keep mine over an event that became an online meeting in Outlook keeps the user's version as a Terno event", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    const id = await t.idOf("Standup");
    t.graph.edit("e1", { subject: "Theirs" });
    await t.client.call("calendar.save", { id, draft: { ...t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }), notes: "my notes" } });
    await until(async () => !!(await t.client.call("calendar.event", { id }))?.conflict);
    // made an online meeting in Outlook before the user chose
    t.graph.edit("e1", { isOnlineMeeting: true, body: { contentType: "html", content: "<a>Join</a>" } });
    await t.client.call("calendar.resolve", { id, keep: "mine" });
    await t.settled();
    await t.sync();
    expect(t.graph.writes().filter((c) => c.method === "PATCH")).toEqual([]);
    expect(t.graph.events.get("e1")!.body).toEqual({ contentType: "html", content: "<a>Join</a>" });
    const mine = (await t.range()).find((h) => h.title === "Mine")!;
    expect((await t.backend.store.calendar.calendar(mine.calendarId))!.source).toBe("local");
  });

  for (const keep of ["mine", "theirs"] as const) {
    it(`#6: an occurrence of a series made here, changed before the series went, settles with ${keep === "mine" ? "Keep mine" : "Use Outlook's"} after its series is read as occurrences`, async () => {
      const t = await setup();
      t.graph.down(true);
      const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "Daily", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" }, repeat: { freq: "daily", interval: 1, count: 3 } }) });
      await t.settled();
      const second = (await t.range())[1]!;
      await t.client.call("calendar.save", { id: event.id, occurrenceKey: second.occurrenceKey, scope: "this", draft: t.draft({ title: "Daily (later)", start: { kind: "zoned", local: "2027-02-02T11:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-02-02T11:15", zone: "UTC" } }) });
      await t.settled();
      t.graph.down(false);
      await t.sync();
      // the series made; Outlook's occurrences of it appear
      const master = [...t.graph.events.values()].find((e) => e.type === "seriesMaster")!;
      for (const day of ["01", "02", "03"]) t.graph.add({ id: `${master.id}_${day}`, type: "occurrence", seriesMasterId: master.id, originalStart: `2027-02-${day}T09:00:00Z`, subject: "Daily", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`) });
      await t.sync();
      const override = (await t.backend.calendar.outbox.read()).conflicts[0]!;
      expect(override).toBeDefined();
      await t.client.call("calendar.resolve", { id: override, keep });
      // Use Outlook's: the change of it goes at once, never left showing until the next read
      if (keep === "theirs") expect(await t.titles()).not.toContain("Daily (later)");
      await t.settled();
      await t.sync();
      await t.sync();
      expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], conflicts: [] });
      if (keep === "mine") expect(t.graph.events.get(`${master.id}_02`)!.subject).toBe("Daily (later)");
      else expect(await t.titles()).toEqual(["Daily", "Daily", "Daily"]);
    });
  }

  it("#7: a lost create's calendar deleted in Outlook: the look for it ends, and the account's sync goes on", async () => {
    const t = await setup();
    const event = await lostCreate(t);
    // gone in Outlook before the push that looks for it, which runs before any read of the list
    t.graph.removeCalendar();
    await t.client.call("calendar.delete", { id: event.id });
    await t.settled();
    expect((await t.backend.calendar.outbox.read()).unmade).toEqual([]);
    await t.sync();
    expect((await t.client.call("calendar.state", {})).calendars.some((c) => c.source === "graph")).toBe(false);
  });

  it("#8: a change Outlook refuses: the user's version kept as a Terno event, and Outlook's unchanged copy back beside it", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Standup", start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    await t.sync();
    t.graph.failOnce("PATCH", "/me/events/e1", 400, "ErrorInvalidRequest");
    await t.client.call("calendar.save", { id: await t.idOf("Standup"), draft: t.draft({ title: "Mine", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" } }) });
    await t.settled();
    await t.sync();
    expect((await t.titles()).sort()).toEqual(["Mine", "Standup"]);
  });

  it("#9: a lost series create is found through its series (the view lists only its occurrences), never made twice", async () => {
    const t = await setup();
    await lostCreate(t, t.draft({ title: "Daily", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" }, repeat: { freq: "daily", interval: 1, count: 2 } }));
    for (const day of ["01", "02"]) t.graph.add({ id: `ev1_${day}`, type: "occurrence", seriesMasterId: "ev1", originalStart: `2027-02-${day}T09:00:00Z`, subject: "Daily", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`) });
    await t.sync();
    await t.sync();
    expect(t.graph.writes().filter((c) => c.method === "POST")).toHaveLength(1);
    expect(await t.backend.calendar.outbox.read()).toMatchObject({ saves: [], tried: [] });
    expect((await t.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local").length).toBe(1);
    const local = (await t.client.call("calendar.state", {})).calendars.find((c) => c.source === "local")!;
    expect((await t.range()).filter((h) => h.calendarId === local.id)).toEqual([]);
  });

  it("#10: a row read before its baseline was kept sends only what changed against Outlook's copy as read now", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Offsite", showAs: "oof", location: { displayName: "Lisbon" }, start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T17:00:00Z") });
    await t.sync();
    const store = t.backend.store.calendar;
    const id = await t.idOf("Offsite");
    const row = (await store.event(id))!;
    await store.saveEvent({ ...inputOf(row, NOW), detail: { ...row.detail, graphRead: undefined } }, "keep", row.expandedTo);
    const was = (await t.client.call("calendar.event", { id }))!;
    await t.client.call("calendar.save", { id, draft: { calendarId: t.calendarId, title: "Offsite, day one", start: was.start, end: was.end, allDay: false, location: was.location ?? undefined, busy: was.busy, notes: was.notes ?? undefined, alerts: was.alerts } });
    await until(async () => t.graph.events.get("e1")!.subject === "Offsite, day one");
    expect(Object.keys(t.graph.writes().find((c) => c.method === "PATCH")!.body!)).toEqual(["subject"]);
  });

  it("#10: an all-day event's new days go in the zone Outlook made it in", async () => {
    const t = await setup();
    t.graph.add({ id: "e1", subject: "Holiday", isAllDay: true, originalStartTimeZone: "Pacific Standard Time", start: { dateTime: "2027-02-01T00:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2027-02-02T00:00:00.0000000", timeZone: "UTC" } });
    await t.sync();
    const id = await t.idOf("Holiday");
    const was = (await t.client.call("calendar.event", { id }))!;
    await t.client.call("calendar.save", { id, draft: { calendarId: t.calendarId, title: "Holiday", start: was.start, end: { kind: "date", date: "2027-02-03" }, allDay: true, location: was.location ?? undefined, busy: was.busy, notes: was.notes ?? undefined, alerts: was.alerts } });
    await until(async () => t.graph.writes().some((c) => c.method === "PATCH"));
    expect(t.graph.writes().find((c) => c.method === "PATCH")!.body).toMatchObject({ isAllDay: true, start: { timeZone: "Pacific Standard Time" }, end: { dateTime: "2027-02-03T00:00:00", timeZone: "Pacific Standard Time" } });
  });

  it("#10: a lost series create no longer repeating here is kept as a Terno event (Graph documents no way to take a rule away)", async () => {
    const t = await setup();
    const event = await lostCreate(t, t.draft({ title: "Daily", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" }, repeat: { freq: "daily", interval: 1, count: 2 } }));
    for (const day of ["01", "02"]) t.graph.add({ id: `ev1_${day}`, type: "occurrence", seriesMasterId: "ev1", originalStart: `2027-02-${day}T09:00:00Z`, subject: "Daily", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`) });
    await t.client.call("calendar.save", { id: event.id, scope: "all", draft: t.draft({ title: "Once", end: { kind: "zoned", local: "2027-02-01T09:15", zone: "UTC" }, repeat: null }) });
    await t.settled();
    await t.sync();
    expect(t.graph.writes().filter((c) => c.method === "PATCH")).toEqual([]);
    const once = (await t.range()).find((h) => h.title === "Once")!;
    expect((await t.backend.store.calendar.calendar(once.calendarId))!.source).toBe("local");
  });

  it("#11: a series answered here shows the series' answer, not an occurrence's own", async () => {
    const t = await setup();
    const guest = { isOrganizer: false, organizer: { emailAddress: { address: "ana.ruiz@example.org" } }, responseStatus: { response: "notResponded" }, attendees: [{ emailAddress: { address: ME }, type: "required", status: { response: "notResponded" } }] };
    t.graph.add({ id: "m1", type: "seriesMaster", iCalUId: "weekly-1@example.org", subject: "Planning", ...guest, start: at("2027-02-01T09:00:00Z"), end: at("2027-02-01T09:15:00Z") });
    for (const day of ["01", "08"]) t.graph.add({ id: `o${day}`, type: "occurrence", seriesMasterId: "m1", originalStart: `2027-02-${day}T09:00:00Z`, ...guest, subject: "Planning", start: at(`2027-02-${day}T09:00:00Z`), end: at(`2027-02-${day}T09:15:00Z`) });
    t.graph.messages.set("graph-m1", "m1");
    await t.sync();
    const bytes = new TextEncoder().encode(invite({ uid: "weekly-1@example.org", start: ":20270201T090000Z", end: ":20270201T091500Z", rrule: "FREQ=WEEKLY;COUNT=2", attendees: [`ATTENDEE;CN=Sam;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${ME}`] }));
    await t.backend.store.sync.ingest([msg({ accountId: t.account.id, providerMsgId: "graph-m1", rfcMessageId: "m1@x", subject: "Invitation: Planning", from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Sam", email: ME }], date: NOW - 3_600_000, hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: bytes.length, bytes }] })], { applyFilters: false, now: NOW, classifier: null });
    const threadId = (await t.backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === "graph-m1")!.threadId as number;
    const v = (await t.client.call("invitations.read", { threadId }))[0]!;
    await t.client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: "accepted" });
    await t.settled();
    // the first occurrence declined in Outlook itself
    t.graph.edit("o01", { responseStatus: { response: "declined" } });
    await t.sync();
    expect((await t.client.call("invitations.read", { threadId }))[0]!.answer).toBe("accepted");
  });

  it("#12: what's kept of a lost create stays small however often it's changed before it goes", async () => {
    const t = await setup();
    t.graph.down(true);
    const { event } = await t.client.call("calendar.save", { draft: t.draft({ title: "A" }) });
    await t.settled();
    for (let i = 0; i < 6; i++) {
      const day = String(i + 2).padStart(2, "0");
      await t.client.call("calendar.save", { id: event.id, draft: t.draft({ title: `A${i}`, start: { kind: "zoned", local: `2027-02-${day}T09:00`, zone: "UTC" }, end: { kind: "zoned", local: `2027-02-${day}T10:00`, zone: "UTC" } }) });
      await t.settled();
    }
    const [tried] = (await t.backend.calendar.outbox.read()).tried;
    expect(tried!.prints.length).toBeLessThanOrEqual(2);
    expect(tried!.spans.length).toBeLessThanOrEqual(4);
    expect(tried!.spans[0]).toEqual([Date.UTC(2027, 1, 1, 9), Date.UTC(2027, 1, 1, 10)]);
  });
});


it("does not move a private Terno event to Outlook without preserving its classification", async () => {
  const t = await setup();
  const local = await t.backend.store.calendar.createCalendar({ syncId: "local", source: "local", name: "Local", accountId: null, now: NOW });
  const { event } = await t.client.call("calendar.save", { draft: t.draft({ calendarId: local.id, visibility: "private" }) });
  await expect(t.client.call("calendar.save", { id: event.id, draft: t.draft() })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await t.backend.store.calendar.event(event.id)).toMatchObject({ calendarId: local.id });
});
