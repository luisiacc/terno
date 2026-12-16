import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Backend, plaintextCipher } from "@terno/backend";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMcpServer } from "./server";
import { freeSlots, readWhen } from "./tools/calendar";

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

describe("plan 475 stage 4: agents in the calendar", () => {
  let dir: string;
  let backend: Backend;
  let client: Client;
  let app: RpcClient;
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
    createAccount(sqlDb(backend.store), { kind: "imap", email: "sam@example.com", displayName: "Sam", color: "brown", providerConfig: { imap: { host: "imap.example.com", port: 993, secure: true, user: "sam@example.com" }, smtp: { host: "smtp.example.com", port: 465, secure: true, user: "sam@example.com" } } });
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
    expect(made.json).toMatchObject({ start: "2027-05-10", end: "2027-05-12" });
    expect((await call("list_events", { from: "2027-05-10", to: "2027-05-12", query: "offsite" })).json.events).toEqual([expect.objectContaining({ allDay: true, start: "2027-05-10", end: "2027-05-11" })]);
    // moved: two days still
    await call("update_event", { eventId: made.json.eventId, start: "2027-05-17" });
    expect((await call("get_event", { eventId: made.json.eventId })).json).toMatchObject({ start: "2027-05-17", end: "2027-05-19", allDay: true });
  });
});
