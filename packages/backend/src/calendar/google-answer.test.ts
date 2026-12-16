// Plan 475 §6.1: a Gmail invitation answered from its card once the account's Google calendar is connected, end to end
// against a synthetic Google: the event found by its UID (an occurrence by its original start), only the guest's own
// response sent under the event's etag with the organizer told, the card showing Google's answer, and no email sent.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { invitationRevision, type InvitationView } from "@terno/core";
import { invite } from "@terno/core/ics-fixtures";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import type { GmailConnectResult, ProviderRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "../backend";

const NOW = Date.UTC(2027, 0, 20);
const TEST_GOOGLE = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };
const SCOPES = ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];
const ME = "sam@gmail.com";
const identity = { email: ME, name: "Sam", sub: "google-subject", emailVerified: true, refreshToken: "r", grantedScopes: SCOPES };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

type Ev = Record<string, unknown> & { id: string; etag: string; iCalUID: string };
interface Call { method: string; path: string; query: URLSearchParams; ifMatch: string | null; body: Record<string, unknown> | null }

/** A synthetic Google Calendar: one primary calendar holding the invitations Google put there, versioned by etag. */
async function fakeGoogle() {
  const events = new Map<string, Ev>();
  /** a series' unchanged occurrences: never listed, only expanded by events.instances (and answerable by id) */
  const expanded = new Map<string, Ev>();
  const calls: Call[] = [];
  let version = 0;
  /** the next patch finds the event changed in Google meanwhile (a 412) */
  let raceNextPatch = false;
  let refuse = false;
  /** the next lookup by UID waits until released */
  let held: Promise<void> | null = null;
  const stamp = () => `"${++version}"`;
  const read = (req: IncomingMessage) => new Promise<string>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const text = await read(req);
    const call: Call = { method: req.method!, path: url.pathname, query: url.searchParams, ifMatch: (req.headers["if-match"] as string | undefined) ?? null, body: text ? JSON.parse(text) : null };
    calls.push(call);
    res.setHeader("content-type", "application/json");
    const send = (status: number, body: unknown) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    const path = url.pathname.replace(/^\/calendar\/v3/, "");
    if (path === "/users/me/calendarList") return send(200, { items: [{ id: ME, summary: "Sam", timeZone: "UTC", accessRole: "owner", primary: true, selected: true }] });
    const m = /^\/calendars\/[^/]+\/events(?:\/([^/]+)(\/instances)?)?$/.exec(path);
    if (!m) return send(404, {});
    if (refuse && req.method !== "GET") return send(403, { error: { errors: [{ reason: "insufficientPermissions" }] } });
    if (!m[1]) {
      const uid = url.searchParams.get("iCalUID");
      if (uid !== null && held) { const wait = held; held = null; await wait; }
      return send(200, { items: [...events.values()].filter((e) => uid === null || e.iCalUID === uid), nextSyncToken: `s${version}`, timeZone: "UTC" });
    }
    const box = events.has(decodeURIComponent(m[1])) ? events : expanded;
    const was = box.get(decodeURIComponent(m[1]));
    if (!was) return send(404, { error: { errors: [{ reason: "notFound" }] } });
    if (m[2]) return send(200, { items: [...events.values(), ...expanded.values()].filter((e) => e.recurringEventId === was.id) });
    if (req.method === "GET") return send(200, was);
    if (raceNextPatch) { raceNextPatch = false; box.set(was.id, { ...was, etag: stamp() }); }
    if (call.ifMatch && call.ifMatch !== box.get(was.id)!.etag) return send(412, { error: { errors: [{ reason: "conditionNotMet" }] } });
    if (req.method === "PATCH") {
      const body = call.body as { attendeesOmitted?: boolean; attendees?: { email: string; responseStatus: string }[] };
      // a guest's own response: only their entry changes (attendeesOmitted)
      const attendees = (box.get(was.id)!.attendees as { email: string }[]).map((a) => { const mine = body.attendees?.find((b) => b.email === a.email); return mine ? { ...a, responseStatus: mine.responseStatus } : a; });
      const next = { ...box.get(was.id)!, attendees, etag: stamp() } as Ev;
      // an occurrence answered on its own becomes one of the series' exceptions
      expanded.delete(was.id);
      events.set(was.id, next);
      return send(200, next);
    }
    send(405, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise((r) => server.close(() => r())));
  const guests = [{ email: "ana.ruiz@example.org", organizer: true, responseStatus: "accepted" }, { email: ME, self: true, responseStatus: "needsAction" }];
  return {
    root: `http://127.0.0.1:${(server.address() as AddressInfo).port}/calendar/v3`,
    events, calls,
    patches: () => calls.filter((c) => c.method === "PATCH"),
    /** an invitation Google put in the calendar (its iCalUID the invitation's UID) */
    add: (e: Record<string, unknown> & { id: string; iCalUID: string }, unchanged = false) => (unchanged ? expanded : events).set(e.id, { status: "confirmed", summary: "Planning", organizer: { email: "ana.ruiz@example.org" }, attendees: guests, start: { dateTime: "2027-03-01T10:00:00Z" }, end: { dateTime: "2027-03-01T11:00:00Z" }, ...e, etag: stamp() }),
    raceNextPatch: () => (raceNextPatch = true),
    holdLookup: () => { let release!: () => void; held = new Promise((r) => (release = r)); return release; },
    refuse: () => (refuse = true),
  };
}

async function setup() {
  const google = await fakeGoogle();
  /** a token asked for after `after` more are given waits for `release` (one being fetched while the user disconnects) */
  let tokenHold: { after: number; waiting: boolean; open: Promise<void> } | null = null;
  const token = async () => {
    if (tokenHold && tokenHold.after-- === 0) {
      tokenHold.waiting = true;
      await tokenHold.open;
    }
    return "lent";
  };
  const holdToken = (after: number) => {
    let release!: () => void;
    const hold = { after, waiting: false, open: new Promise<void>((r) => (release = r)) };
    tokenHold = hold;
    return { release, waiting: () => hold.waiting };
  };
  const providers: ProviderRegistry = {
    create: () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {}, authorization: { token, invalidate() {} } }),
    async verifyImap() {},
    connectGmail: async () => identity as GmailConnectResult,
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-gcal-answer-"));
  const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "test.db"), version: "test", cipher: plaintextCipher, providers, openExternal: async () => {}, now: () => NOW, autoSync: false, googleCalendarRoot: google.root });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "w", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => { await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  const account = await client.call("accounts.connectGmail", {});
  await client.call("settings.update", { calendarEnabled: true });
  const connect = async () => {
    await client.call("calendar.connect", { accountId: account.id });
    await until(async () => (await client.call("calendar.state", {})).calendars.some((x) => x.source === "google"));
    await backend.calendar.remote.sync(account.id, true);
  };
  const deliver = async (id: string, ics: string) => {
    const bytes = new TextEncoder().encode(ics);
    await backend.store.sync.ingest([msg({ accountId: account.id, providerMsgId: id, rfcMessageId: `${id}@x`, subject: "Invitation: Planning", from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Sam", email: ME }], date: NOW - 3_600_000, hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: bytes.length, bytes }] })], { applyFilters: false, now: NOW, classifier: null });
    return (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === id)!.threadId as number;
  };
  const read = async (threadId: number) => (await client.call("invitations.read", { threadId }))[0]!;
  const answer = (v: InvitationView, threadId: number, a: "accepted" | "tentative" | "declined") =>
    client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: a });
  const sends = async () => (await backend.store.debug.snapshot()).ops.filter((x) => x.kind === "send");
  return { backend, client, google, account, connect, deliver, read, answer, sends, holdToken };
}

const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
};

const ATTENDEE = [`ATTENDEE;CN=Sam;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${ME}`];

describe("answering a Gmail invitation in its connected Google calendar (plan 475 §6.1)", () => {
  it("the guest's own response goes to the event Google holds, under its etag, the organizer told; the card shows it; no email", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    t.google.add({ id: "other", iCalUID: "other@example.org" });
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    // not connected: details only, as plan 464 left it
    expect(await t.read(threadId)).toMatchObject({ route: "google-calendar", canAnswer: false });
    await t.connect();
    const v = await t.read(threadId);
    expect(v).toMatchObject({ route: "google-calendar", status: "open", canAnswer: true, answer: null, delivery: null });

    const etag = t.google.events.get("g1")!.etag;
    const after = await t.answer(v, threadId, "accepted");
    const [patch] = t.google.patches();
    expect(patch).toMatchObject({ path: expect.stringMatching(/\/events\/g1$/), ifMatch: etag, body: { attendeesOmitted: true, attendees: [{ email: ME, responseStatus: "accepted" }] } });
    expect(patch!.query.get("sendUpdates")).toBe("all");
    expect(t.google.patches()).toHaveLength(1);
    expect(after).toMatchObject({ answer: "accepted", canAnswer: true });
    expect(await t.sends()).toEqual([]);

    // changed: the card follows Google's copy, never the email's NEEDS-ACTION
    expect(await t.answer(after, threadId, "declined")).toMatchObject({ answer: "declined" });
    expect((await t.read(threadId)).answer).toBe("declined");
    expect(await t.sends()).toEqual([]);
  });

  it("one occurrence's invitation answers that occurrence, found by its original start", async () => {
    const t = await setup();
    t.google.add({ id: "s", iCalUID: "weekly@example.org", recurrence: ["RRULE:FREQ=WEEKLY"] });
    t.google.add({ id: "s_20270308T100000Z", iCalUID: "weekly@example.org", recurringEventId: "s", originalStartTime: { dateTime: "2027-03-08T10:00:00Z" }, start: { dateTime: "2027-03-08T10:00:00Z" }, end: { dateTime: "2027-03-08T11:00:00Z" } });
    t.google.add({ id: "s_20270315T100000Z", iCalUID: "weekly@example.org", recurringEventId: "s", originalStartTime: { dateTime: "2027-03-15T10:00:00Z" }, start: { dateTime: "2027-03-15T10:00:00Z" }, end: { dateTime: "2027-03-15T11:00:00Z" } });
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "weekly@example.org", recurrenceId: ":20270315T100000Z", start: ":20270315T100000Z", end: ":20270315T110000Z", attendees: ATTENDEE }));
    const v = await t.read(threadId);
    expect(v.canAnswer).toBe(true);
    await t.answer(v, threadId, "tentative");
    expect(t.google.patches().map((c) => c.path)).toEqual([expect.stringMatching(/\/events\/s_20270315T100000Z$/)]);
    expect((await t.read(threadId)).answer).toBe("tentative");

    // an occurrence Google hasn't changed is found among the series' instances
    t.google.add({ id: "s_20270322T100000Z", iCalUID: "weekly@example.org", recurringEventId: "s", originalStartTime: { dateTime: "2027-03-22T10:00:00Z" }, start: { dateTime: "2027-03-22T10:00:00Z" }, end: { dateTime: "2027-03-22T11:00:00Z" } }, true);
    const other = await t.deliver("m2", invite({ uid: "weekly@example.org", recurrenceId: ":20270322T100000Z", start: ":20270322T100000Z", end: ":20270322T110000Z", attendees: ATTENDEE }));
    await t.answer(await t.read(other), other, "declined");
    expect(t.google.patches().map((c) => c.path).at(-1)).toMatch(/\/events\/s_20270322T100000Z$/);
    expect((await t.read(other)).answer).toBe("declined");
    // the other occurrence keeps its own answer
    expect((await t.read(threadId)).answer).toBe("tentative");
  });

  it("a cancelled occurrence is never answered, even when Google still lists it among the instances (Astra's stage 2 review #8)", async () => {
    const t = await setup();
    t.google.add({ id: "s", iCalUID: "weekly@example.org", recurrence: ["RRULE:FREQ=WEEKLY"] });
    t.google.add({ id: "s_20270322T100000Z", iCalUID: "weekly@example.org", recurringEventId: "s", status: "cancelled", originalStartTime: { dateTime: "2027-03-22T10:00:00Z" } }, true);
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "weekly@example.org", recurrenceId: ":20270322T100000Z", start: ":20270322T100000Z", end: ":20270322T110000Z", attendees: ATTENDEE }));
    await expect(t.answer(await t.read(threadId), threadId, "accepted")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(t.google.patches()).toEqual([]);
  });

  it("reports submission even when the calendar is hidden and readback has no answer", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    await t.connect();
    const calendar = (await t.backend.store.calendar.calendars()).find((c) => c.source === "google")!;
    await t.backend.store.calendar.updateCalendar(calendar.id, { visible: false, now: NOW });
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    expect(await t.answer(await t.read(threadId), threadId, "accepted")).toMatchObject({ outcome: "submitted" });
    expect(t.google.patches()).toHaveLength(1);
  });

  it.each(["revoked", "conflict", "answered"] as const)("an agent's response stops at a changed permission or version (%s)", async (what) => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    await t.connect();
    await t.client.call("settings.update", { agents: { enabled: true, access: "send" } });
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    const v = await t.read(threadId);
    const { messageId, attachmentId, uid, recurrenceId, sequence, stamp } = v;
    const release = t.google.holdLookup();
    const answering = t.backend.server.invoke("invitations.answer", { threadId, messageId, attachmentId, uid, recurrenceId, sequence, stamp, answer: "accepted", expectedRevision: invitationRevision(threadId, v) }, { clientId: "agent", origin: "mcp" });
    await until(async () => t.google.calls.some((c) => c.query.get("iCalUID") !== null));
    if (what === "revoked") await t.client.call("settings.update", { agents: { access: "read" } });
    else if (what === "answered") t.google.add({ id: "g1", iCalUID: "plan-1@example.org", attendees: [{ email: ME, self: true, responseStatus: "declined" }] });
    else t.google.raceNextPatch();
    release();
    await expect(answering).rejects.toMatchObject({ code: what === "revoked" ? "FORBIDDEN" : "STALE" });
    expect(t.google.patches()).toHaveLength(what === "conflict" ? 1 : 0);
  });

  it("disconnected while the invitation is looked up: nothing is sent, and the disconnect stands (Astra's stage 2 review #7)", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    const v = await t.read(threadId);
    const release = t.google.holdLookup();
    const answering = t.answer(v, threadId, "accepted");
    await until(async () => t.google.calls.some((c) => c.query.get("iCalUID") !== null));
    await t.client.call("calendar.disconnect", { accountId: t.account.id });
    release();
    await expect(answering).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(t.google.patches()).toEqual([]);
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "none" });
  });

  it("disconnected while the answer's token is fetched: nothing is sent (Astra's verification #9)", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    const v = await t.read(threadId);
    // the lookup's token is given; the answer's waits
    const hold = t.holdToken(1);
    const answering = t.answer(v, threadId, "accepted");
    await until(async () => hold.waiting());
    await t.client.call("calendar.disconnect", { accountId: t.account.id });
    hold.release();
    await expect(answering).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(t.google.patches()).toEqual([]);
  });

  it("an event the user organizes isn't answered as a guest, whoever else is in it (Astra's verification #7)", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org", organizer: { email: ME, self: true } });
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    await expect(t.answer(await t.read(threadId), threadId, "accepted")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(t.google.patches()).toEqual([]);
  });

  it("an event changed in Google between the read and the answer is read again and answered once more", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    t.google.raceNextPatch();
    expect(await t.answer(await t.read(threadId), threadId, "accepted")).toMatchObject({ answer: "accepted" });
    expect(t.google.patches()).toHaveLength(2);
  });

  it("an invitation Google hasn't put in the calendar is refused in plain words, nothing sent anywhere", async () => {
    const t = await setup();
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "not-there@example.org", attendees: ATTENDEE }));
    await expect(t.answer(await t.read(threadId), threadId, "accepted")).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining("isn’t in your Google calendar") });
    expect(t.google.patches()).toEqual([]);
    expect(await t.sends()).toEqual([]);
  });

  it("a calendar permission withdrawn in Google refuses the answer and the calendar, never mail", async () => {
    const t = await setup();
    t.google.add({ id: "g1", iCalUID: "plan-1@example.org" });
    await t.connect();
    const threadId = await t.deliver("m1", invite({ uid: "plan-1@example.org", attendees: ATTENDEE }));
    t.google.refuse();
    const mail = await t.backend.store.accounts.get(t.account.id);
    await expect(t.answer(await t.read(threadId), threadId, "accepted")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await t.client.call("calendar.state", {})).connections[0]).toMatchObject({ grant: "refused" });
    expect(await t.backend.store.accounts.get(t.account.id)).toEqual(mail);
    // refused: the card is details only again
    expect(await t.read(threadId)).toMatchObject({ canAnswer: false });
  });
});
