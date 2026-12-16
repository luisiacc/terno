import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Backend, plaintextCipher } from "@terno/backend";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMcpServer } from "./server";
import type { CalendarEventView } from "@terno/core";
import { invite } from "@terno/core/ics-fixtures";
import { msg } from "@terno/store/conformance";
import { freeSlots } from "@terno/calendar/free";
import { zonedAt } from "@terno/calendar/zoned";
import { changedSpan, createSpan, instantOfTime, readWhen } from "./tools/calendar";

const MADRID = "Europe/Madrid";

describe("plan 475 stage 4: the times agents give", () => {
  it("reads a date, the user's local time, and a time with an offset, in the user's zone (summer time too)", () => {
    expect(readWhen("2027-03-01", MADRID)).toMatchObject({ date: "2027-03-01", ms: Date.UTC(2027, 1, 28, 23) });
    expect(readWhen("2027-07-01T14:30", MADRID).ms).toBe(Date.UTC(2027, 6, 1, 12, 30));
    expect(readWhen("2027-07-01T14:30:00.000+00:00", MADRID)).toMatchObject({ date: null, ms: Date.UTC(2027, 6, 1, 14, 30) });
    expect(readWhen("2027-07-01T12:30Z", MADRID).ms).toBe(Date.UTC(2027, 6, 1, 12, 30));
    expect(() => readWhen("next tuesday", MADRID)).toThrow(/isn't a date or time/);
    expect(() => readWhen("2027-02-30", MADRID)).toThrow();
  });

  it("finds free stretches inside each day's hours, around busy ones, weekdays only by default", () => {
    // Monday 2027-03-01 … Wednesday, Madrid (UTC+1): 09:00–18:00 is 08:00–17:00 UTC
    const at = (d: number, h: number, m = 0) => Date.UTC(2027, 2, d, h, m);
    const slots = freeSlots({ fromMs: at(1, 0), toMs: at(3, 0), busy: [{ startMs: at(1, 9), endMs: at(1, 10) }, { startMs: at(1, 9, 30), endMs: at(1, 11) }], minutes: 60, dayStart: 9 * 3_600_000, dayEnd: 18 * 3_600_000, weekends: false, zone: MADRID, max: 10 });
    expect(slots).toEqual([{ startMs: at(1, 8), endMs: at(1, 9) }, { startMs: at(1, 11), endMs: at(1, 17) }, { startMs: at(2, 8), endMs: at(2, 17) }]);
    // a weekend, and too short a gap
    expect(freeSlots({ fromMs: at(6, 0), toMs: at(8, 0), busy: [], minutes: 30, dayStart: 9 * 3_600_000, dayEnd: 18 * 3_600_000, weekends: false, zone: MADRID, max: 10 })).toEqual([]);
    expect(freeSlots({ fromMs: at(1, 8), toMs: at(1, 9), busy: [{ startMs: at(1, 8, 20), endMs: at(1, 8, 50) }], minutes: 30, dayStart: 9 * 3_600_000, dayEnd: 18 * 3_600_000, weekends: true, zone: MADRID, max: 10 })).toEqual([]);
  });
});

describe("plan 475 stage 4: spans (Astra's stage 4 review)", () => {
  const LA = "America/Los_Angeles";
  const view = (v: Partial<CalendarEventView>): CalendarEventView => ({ id: 1, calendarId: 1, uid: "u", recurrenceId: "", seriesId: null, title: "t", location: null, notes: null, allDay: false, repeat: null, rrule: null, status: "confirmed", myAnswer: null, busy: true, organizer: null, attendees: [], invites: null, canInvite: false, alerts: [], sourceMessageId: null, sourceThreadId: null, writable: true, conflict: false, deviceConflict: null, start: { kind: "date", date: "2027-01-01" }, end: { kind: "date", date: "2027-01-02" }, ...v });

  it("a change of length alone keeps the stored start and its zone (#3)", () => {
    const madrid = view({ start: { kind: "zoned", local: "2027-03-02T10:00", zone: MADRID }, end: { kind: "zoned", local: "2027-03-02T10:45", zone: MADRID } });
    const span = changedSpan(madrid, madrid, { minutes: 30 }, LA);
    expect(span).toEqual({ start: madrid.start, end: { kind: "zoned", local: "2027-03-02T10:30", zone: MADRID }, allDay: false });
    // a new start, in the user's zone, keeps the length
    const moved = changedSpan(madrid, madrid, { start: "2027-03-02T08:00" }, LA);
    expect(instantOfTime(moved.end, LA) - instantOfTime(moved.start, LA)).toBe(45 * 60_000);
    expect(moved.start).toEqual({ kind: "zoned", local: "2027-03-02T08:00", zone: LA });
  });

  it("an instant given with its offset in the hour the clocks go back is the one kept (#10)", () => {
    const at = Date.parse("2027-11-07T01:30:00-08:00");
    expect(zonedAt(at, LA)).toEqual({ kind: "zoned", local: "2027-11-07T09:30", zone: "UTC" });
    const span = createSpan({ start: "2027-11-07T01:30-08:00", minutes: 60 }, LA);
    expect([instantOfTime(span.start, LA), instantOfTime(span.end, LA)]).toEqual([at, at + 3_600_000]);
    // the first 01:30 (summer time) keeps the zone
    expect(zonedAt(Date.parse("2027-11-07T01:30:00-07:00"), LA)).toEqual({ kind: "zoned", local: "2027-11-07T01:30", zone: LA });
  });

  it("all-day ends are the last day, given and read (#7)", () => {
    expect(createSpan({ start: "2027-05-03", end: "2027-05-04" }, LA)).toMatchObject({ start: { date: "2027-05-03" }, end: { date: "2027-05-05" } });
    const twoDays = view({ start: { kind: "date", date: "2027-05-03" }, end: { kind: "date", date: "2027-05-05" }, allDay: true });
    expect(changedSpan(twoDays, twoDays, { end: "2027-05-04" }, LA).end).toEqual({ kind: "date", date: "2027-05-05" });
  });
});

describe("plan 475 stage 4: agents in the calendar", () => {
  let dir: string;
  let backend: Backend;
  let client: Client;
  let app: RpcClient;
  let account: number;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const raw = r.content[0]!.text;
    let json: any = null;
    try {
      json = JSON.parse(raw);
    } catch {
      /* a sentence */
    }
    return { isError: Boolean(r.isError), json, raw };
  };
  const settings = (p: Record<string, unknown>) => backend.server.invoke("settings.update", p as never, { clientId: "settings", origin: "renderer" });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "terno-mcp-cal-"));
    backend = new Backend({ dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, iconTransport: null });
    await backend.store.ready;
    account = createAccount(sqlDb(backend.store), { kind: "imap", email: "sam@example.com", displayName: "Sam", color: "brown", providerConfig: { imap: { host: "imap.example.com", port: 993, secure: true, user: "sam@example.com" }, smtp: { host: "smtp.example.com", port: 465, secure: true, user: "sam@example.com" } } }).id;
    await settings({ agents: { enabled: true, access: "read" } });
    const [ours, theirs] = createMemoryTransportPair();
    backend.connect(theirs, { clientId: "mcp-cal", origin: "mcp" });
    app = new RpcClient(ours);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createMcpServer(app).connect(a);
    client = new Client({ name: "test", version: "1" });
    await client.connect(b);
  });

  afterAll(async () => {
    app.close();
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("says Calendar is off, and where the user turns it on, until it is", async () => {
    const off = await call("list_events");
    expect(off.isError).toBe(true);
    expect(off.raw).toMatch(/Settings → Calendar → Use Calendar/);
    await settings({ calendarEnabled: true });
    const on = await call("list_calendars");
    expect(on.json.calendars).toEqual([expect.objectContaining({ name: expect.any(String), account: "sam@example.com", writable: true })]);
  });

  it("reads at Read only, changes nothing until Read and organize, then makes, moves, finds around and deletes an event, each undoable", async () => {
    const refused = await call("create_event", { title: "Dentist", start: "2027-03-01T10:00" });
    expect(refused.isError).toBe(true);
    expect(refused.raw).toMatch(/Read and organize/);
    await settings({ agents: { enabled: true, access: "organize" } });

    const made = await call("create_event", { title: "Dentist", start: "2027-03-01T10:00", minutes: 45, location: "Calle Mayor 3", alertsMinutesBefore: [30] });
    expect(made.isError).toBe(false);
    expect(made.json).toMatchObject({ eventId: expect.any(Number), start: expect.stringMatching(/^2027-03-01T10:00/), end: expect.stringMatching(/^2027-03-01T10:45/), calendarUndoId: expect.any(String) });
    // as the user sees it
    const [hit] = await backend.server.invoke("calendar.range", { fromMs: Date.UTC(2027, 1, 27), toMs: Date.UTC(2027, 2, 3) }, { clientId: "w", origin: "renderer" });
    expect(hit).toMatchObject({ eventId: made.json.eventId, title: "Dentist" });

    const listed = await call("list_events", { from: "2027-03-01", to: "2027-03-01", query: "dentist" });
    expect(listed.json.events).toEqual([expect.objectContaining({ eventId: made.json.eventId, title: "Dentist", location: "Calle Mayor 3", start: expect.stringMatching(/^2027-03-01T10:00/) })]);
    const got = await call("get_event", { eventId: made.json.eventId });
    expect(got.json).toMatchObject({ title: "Dentist", alertsMinutesBefore: [30], writable: true });

    // moved: its length kept
    const moved = await call("update_event", { eventId: made.json.eventId, start: "2027-03-01T15:00", notes: "bring the card" });
    expect(moved.json).toMatchObject({ start: expect.stringMatching(/^2027-03-01T15:00/), end: expect.stringMatching(/^2027-03-01T15:45/) });
    expect((await call("get_event", { eventId: made.json.eventId })).json).toMatchObject({ notes: "bring the card", location: "Calle Mayor 3" });

    const free = await call("find_free_time", { minutes: 60, from: "2027-03-01", to: "2027-03-01" });
    expect(free.json.free.map((s: { start: string; end: string }) => [s.start.slice(11, 16), s.end.slice(11, 16)])).toEqual([["09:00", "15:00"], ["15:45", "18:00"]]);

    // undone: back at 10:00; only the session's own tokens
    expect((await call("undo", { calendarUndoId: moved.json.calendarUndoId })).json).toEqual({ undone: true });
    expect((await call("get_event", { eventId: made.json.eventId })).json.start).toMatch(/^2027-03-01T10:00/);
    expect((await call("undo", { calendarUndoId: "not-mine" })).raw).toMatch(/only your own/);

    const gone = await call("delete_event", { eventId: made.json.eventId });
    expect(gone.json).toMatchObject({ deleted: true });
    expect((await call("list_events", { from: "2027-03-01", to: "2027-03-01" })).json.events).toEqual([]);
    expect((await call("undo", { calendarUndoId: gone.json.calendarUndoId })).json).toEqual({ undone: true });
    expect((await call("list_events", { from: "2027-03-01", to: "2027-03-01" })).json.events).toHaveLength(1);
  });

  it("a repeating event: its occurrences listed, a change asks which, one occurrence changed or deleted on its own", async () => {
    const made = await call("create_event", { title: "Standup", start: "2027-04-05T09:30", minutes: 15, repeat: { freq: "daily", count: 3 } });
    const listed = (await call("list_events", { from: "2027-04-05", to: "2027-04-07", query: "standup" })).json.events;
    expect(listed.map((e: { start: string }) => e.start.slice(0, 16))).toEqual(["2027-04-05T09:30", "2027-04-06T09:30", "2027-04-07T09:30"]);
    expect(listed.every((e: { repeats?: boolean }) => e.repeats)).toBe(true);
    expect((await call("update_event", { eventId: made.json.eventId, title: "Daily" })).raw).toMatch(/pass scope/);
    const second = listed[1];
    await call("update_event", { eventId: second.eventId, occurrenceKey: second.occurrenceKey, scope: "this", start: "2027-04-06T11:00" });
    await call("delete_event", { eventId: listed[2].eventId, occurrenceKey: listed[2].occurrenceKey, scope: "this" });
    const after = (await call("list_events", { from: "2027-04-05", to: "2027-04-07", query: "standup" })).json.events;
    expect(after.map((e: { start: string; end: string }) => [e.start.slice(0, 16), e.end.slice(11, 16)])).toEqual([["2027-04-05T09:30", "09:45"], ["2027-04-06T11:00", "11:15"]]);
  });

  it("an all-day event, given as dates", async () => {
    const made = await call("create_event", { title: "Offsite", start: "2027-05-10", end: "2027-05-11" });
    expect(made.json).toMatchObject({ start: "2027-05-10", end: "2027-05-11", allDay: true });
    expect((await call("list_events", { from: "2027-05-10", to: "2027-05-12", query: "offsite" })).json.events).toEqual([expect.objectContaining({ allDay: true, start: "2027-05-10", end: "2027-05-11" })]);
    // moved: two days still
    await call("update_event", { eventId: made.json.eventId, start: "2027-05-17" });
    expect((await call("get_event", { eventId: made.json.eventId })).json).toMatchObject({ start: "2027-05-17", end: "2027-05-18", allDay: true });
  });

  it("Astra's stage 4 review: two changes at once both stand; all-day days are the user's; a series changed from one occurrence keeps its own fields; stale keys and one occurrence's calendar are refused; email links are links", async () => {
    // #2
    const made = await call("create_event", { title: "Sync", start: "2027-06-01T10:00", minutes: 30 });
    await Promise.all([call("update_event", { eventId: made.json.eventId, title: "Sync (renamed)" }), call("update_event", { eventId: made.json.eventId, location: "Room 4" })]);
    expect((await call("get_event", { eventId: made.json.eventId })).json).toMatchObject({ title: "Sync (renamed)", location: "Room 4" });
    // #4: a June 8 holiday (a Tuesday) is June 8's, not June 7's, and keeps all of June 8 busy
    await call("create_event", { title: "Holiday", start: "2027-06-08" });
    const titles = async (from: string, to: string) => (await call("list_events", { from, to })).json.events.map((e: { title: string }) => e.title);
    expect(await titles("2027-06-07", "2027-06-07")).not.toContain("Holiday");
    expect(await titles("2027-06-08T17:00", "2027-06-08T18:00")).toContain("Holiday");
    expect((await call("find_free_time", { minutes: 30, from: "2027-06-08", to: "2027-06-08" })).json.free).toEqual([]);
    // #5: the second of three weekly ones moved to a room for 30 minutes; the series renamed from it
    const weekly = await call("create_event", { title: "Review", start: "2027-07-05T09:00", minutes: 45, repeat: { freq: "weekly", count: 3 } });
    const occ = (await call("list_events", { from: "2027-07-05", to: "2027-07-19", query: "review" })).json.events;
    await call("update_event", { eventId: weekly.json.eventId, occurrenceKey: occ[1].occurrenceKey, scope: "this", location: "Room B", minutes: 30 });
    const changed = (await call("list_events", { from: "2027-07-12", to: "2027-07-12", query: "review" })).json.events[0];
    await call("update_event", { eventId: changed.eventId, scope: "all", title: "Weekly review" });
    const after = (await call("list_events", { from: "2027-07-05", to: "2027-07-19", query: "review" })).json.events;
    expect(after.map((e: { title: string; location?: string; start: string; end: string }) => [e.title, e.location ?? null, e.end.slice(11, 16)])).toEqual([["Weekly review", null, "09:45"], ["Review", "Room B", "09:30"], ["Weekly review", null, "09:45"]]);
    // #6: an occurrence deleted, then named again
    await call("delete_event", { eventId: weekly.json.eventId, occurrenceKey: occ[2].occurrenceKey, scope: "this" });
    expect((await call("update_event", { eventId: weekly.json.eventId, occurrenceKey: occ[2].occurrenceKey, scope: "this", title: "Back?" })).raw).toMatch(/isn't in the series any more/);
    expect((await call("delete_event", { eventId: weekly.json.eventId, occurrenceKey: occ[2].occurrenceKey, scope: "this" })).raw).toMatch(/isn't in the series any more/);
    // #8
    expect((await call("update_event", { eventId: weekly.json.eventId, occurrenceKey: occ[0].occurrenceKey, scope: "this", repeat: null })).raw).toMatch(/can't move to another calendar or repeat on its own/);
    // #7: what get_event says, given back, changes nothing
    const days = await call("create_event", { title: "Trip", start: "2027-08-03", end: "2027-08-04" });
    const got = (await call("get_event", { eventId: days.json.eventId })).json;
    expect([got.start, got.end]).toEqual(["2027-08-03", "2027-08-04"]);
    await call("update_event", { eventId: days.json.eventId, start: got.start, end: got.end });
    expect((await call("get_event", { eventId: days.json.eventId })).json.end).toBe("2027-08-04");
    // #9: an event made from an email links to it as a terno:// link
    await backend.store.sync.ingest([msg({ accountId: account, providerMsgId: "m1", rfcMessageId: "standup.1@example.com", subject: "Standup", date: Date.now() - 3_600_000 })], { applyFilters: false, now: Date.now(), classifier: null });
    const messageId = (await backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "m1")!.id as number;
    const cal = (await call("list_calendars")).json.calendars[0].id;
    const linked = await backend.server.invoke("calendar.save", { draft: { calendarId: cal, title: "From mail", start: { kind: "date", date: "2027-09-01" }, end: { kind: "date", date: "2027-09-02" }, allDay: true, sourceMessageId: messageId } }, { clientId: "w", origin: "renderer" });
    expect((await call("get_event", { eventId: linked.event.id })).json.email).toMatch(/^terno:\/\//);
  });
  it("stage 6: guests are kept and told nobody until send_invitations, which needs Send; cancel tells them and deletes it", async () => {
    await settings({ agents: { enabled: true, access: "organize" } });
    const made = await call("create_event", { title: "Kickoff", start: "2027-05-03T10:00", guests: [{ email: "ana@example.org", name: "Ana" }] });
    expect(made.isError).toBe(false);
    expect((await call("get_event", { eventId: made.json.eventId })).json).toMatchObject({ guests: [{ email: "ana@example.org", name: "Ana", answer: "needsAction" }], invitations: "unsent", invitationsFrom: "sam@example.com" });
    const refused = await call("send_invitations", { eventId: made.json.eventId });
    expect(refused.isError).toBe(true);
    expect(refused.raw).toMatch(/press Send invitations/);
    expect((await call("send_invitations", { eventId: made.json.eventId, cancel: true })).isError).toBe(true);
    await settings({ agents: { enabled: true, access: "send" } });
    // it sends the revision it read, so a change elsewhere since is refused, never sent unseen (verification #9)
    const tell = vi.spyOn(backend.calendar, "tellGuests");
    expect((await call("send_invitations", { eventId: made.json.eventId })).json).toEqual({ sent: true, emails: 1 });
    expect(tell.mock.calls[0]![0]).toMatchObject({ id: made.json.eventId, revision: expect.stringMatching(/^[0-9a-f]{16}$/) });
    tell.mockRestore();
    expect((await call("send_invitations", { eventId: made.json.eventId })).json).toMatchObject({ sent: false });
    await call("update_event", { eventId: made.json.eventId, guests: [{ email: "ana@example.org" }, { email: "ben@example.org" }] });
    expect((await call("get_event", { eventId: made.json.eventId })).json.invitations).toBe("changed");
    expect((await call("send_invitations", { eventId: made.json.eventId })).json).toEqual({ sent: true, emails: 1 });
    // a series' guests change only for all of it (Astra's stage 6 review #5)
    const series = await call("create_event", { title: "Weekly", start: "2027-05-10T10:00", repeat: { freq: "weekly", count: 3 }, guests: [{ email: "ana@example.org" }] });
    const key = (await call("list_events", { from: "2027-05-17", to: "2027-05-17", query: "weekly" })).json.events[0].occurrenceKey;
    const one = await call("update_event", { eventId: series.json.eventId, scope: "this", occurrenceKey: key, guests: [] });
    expect(one.isError).toBe(true);
    expect(one.raw).toMatch(/scope 'all'/);
    expect((await call("send_invitations", { eventId: made.json.eventId, cancel: true })).json).toEqual({ cancelled: true, emails: 1 });
    expect((await call("get_event", { eventId: made.json.eventId })).isError).toBe(true);
  });

  it("reads the invitation in a thread, then answers only that revision with Send and Calendar on", async () => {
    const bytes = new TextEncoder().encode(invite({ start: ":20390301T100000Z", end: ":20390301T110000Z" }));
    const { touched: [threadId] } = await backend.store.sync.ingest([msg({
      accountId: account, from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" },
      to: [{ email: "sam@example.com", name: "Sam" }], hasAttachments: true,
      attachments: [{ filename: "invite.ics", mime: "text/calendar", bytes, size: bytes.length }],
    })], { now: Date.now(), classifier: null, applyFilters: false });
    await settings({ calendarEnabled: true, agents: { enabled: true, access: "read" } });
    const read = await call("list_invitations", { threadId });
    expect(read.json?.invitations).toEqual([expect.objectContaining({
      canAnswer: true, route: "email", organizer: expect.objectContaining({ email: "ana.ruiz@example.org" }), revision: expect.any(String),
    })]);
    const { messageId, revision } = read.json.invitations[0];
    const args = { threadId, messageId, revision, answer: "accepted", userAskedToSend: "Accept Ana's invitation" };
    await settings({ agents: { access: "organize" } });
    expect((await call("answer_invitation", args)).raw).toMatch(/answering.*send/i);
    await settings({ agents: { access: "send" } });
    expect((await call("answer_invitation", { ...args, revision: "0".repeat(16) })).raw).toMatch(/changed/);
    const current = (await app.call("invitations.read", { threadId: threadId! }))[0]!;
    const { attachmentId, uid, recurrenceId, sequence, stamp } = current;
    const change = { threadId: threadId!, messageId, attachmentId, uid, recurrenceId, sequence, stamp, answer: "declined" as const };
    await expect(app.call("invitations.answer", change)).rejects.toMatchObject({ code: "STALE" });
    const accepted = await call("answer_invitation", args);
    expect(accepted.json).toMatchObject({ answer: "accepted", route: "email", outcome: "queued" });
    const refreshed = (await call("list_invitations", { threadId })).json.invitations[0];
    expect((await call("answer_invitation", { ...args, revision: refreshed.revision })).json?.outcome).toBe("unchanged");
    await expect(app.call("invitations.answer", { ...change, expectedRevision: revision })).rejects.toMatchObject({ code: "STALE" });
    expect((await call("answer_invitation", { ...args, answer: "declined" })).raw).toMatch(/changed/);
    await settings({ calendarEnabled: false });
    expect((await call("list_invitations", { threadId })).raw).toMatch(/Settings → Calendar/);
    await expect(app.call("invitations.read", { threadId: threadId! })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
