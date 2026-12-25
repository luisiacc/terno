import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CalendarEventDraft, CalendarState } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { msg } from "@terno/store/conformance";
import type { OpRow } from "@terno/store";
import { Backend, plaintextCipher } from "../backend";
import { deviceZone } from "./times";

const NOW = Date.UTC(2027, 0, 4, 12); // a Monday
const H = 3_600_000;
const DAY = 24 * H;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(o: { kinds?: ("imap" | "gmail")[]; on?: boolean; clock?: { now: number } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-calendar-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => o.clock?.now ?? NOW, autoSync: false, iconTransport: null });
  await backend.store.ready;
  const pair = (origin: "renderer" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: `${origin}-${Math.random()}`, origin });
    return new RpcClient(c);
  };
  const client = pair("renderer");
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const accounts = (o.kinds ?? ["imap"]).map((kind, i) => createAccount(sqlDb(backend.store), { kind, email: `sam${i}@example.com`, displayName: "Sam", color: "brown", providerConfig: {} }).id);
  const states: CalendarState[] = [];
  client.on("calendar", (s) => states.push(s));
  if (o.on !== false) await client.call("settings.update", { calendarEnabled: true });
  const calendarId = async () => (await client.call("calendar.state", {})).calendars[0]!.id;
  const draft = async (d: Partial<CalendarEventDraft> = {}): Promise<CalendarEventDraft> => ({
    calendarId: await calendarId(),
    title: "Design review",
    start: { kind: "zoned", local: "2027-01-05T09:00", zone: "Europe/Madrid" },
    end: { kind: "zoned", local: "2027-01-05T10:00", zone: "Europe/Madrid" },
    allDay: false,
    ...d,
  });
  const range = (fromMs: number, toMs: number) => client.call("calendar.range", { fromMs, toMs });
  const save = async (p: Parameters<typeof client.call<"calendar.save">>[1]) => (await client.call("calendar.save", p)).event;
  return { backend, client, pair, accounts, states, calendarId, draft, range, save };
}

const madrid = (local: string) => Date.parse(`${local}:00+01:00`); // winter: UTC+1

describe("Calendar on and off (plan 475)", () => {
  it("shows a hidden calendar alone in one refresh, scoped to the listed IDs", async () => {
    const t = await setup({ kinds: ["imap", "imap", "imap"] });
    const read = () => t.client.call("calendar.state", {});
    const [a, b] = (await read()).calendars;
    const ids = [a!.id, b!.id];
    await t.client.call("calendar.updateCalendar", { id: b!.id, visible: false, color: "cobalt" });
    const before = await read();
    await t.client.call("calendar.setVisibility", { ids, only: b!.id });
    const after = await read();
    expect(after.revision).toBe(before.revision + 1);
    expect(after.calendars.map((c) => c.visible)).toEqual([false, true, true]);
    expect(after.calendars[1]!.color).toBe("cobalt");
    expect(after.calendars.every((c) => !c.sharing)).toBe(true);
    await expect(t.client.call("calendar.setVisibility", { ids, only: 9999 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await read()).toEqual(after);
    await t.client.call("calendar.setVisibility", { ids, only: null });
    expect((await read()).calendars.map((c) => c.visible)).toEqual([true, true, true]);
  });

  it("shows a whole account within the listed calendars before hiding others", async () => {
    const t = await setup({ kinds: ["imap", "imap", "imap"] });
    const store = t.backend.store.calendar;
    const [first, second, outside] = await store.calendars();
    const accountId = second!.accountId!;
    const shared = await store.createCalendar({ syncId: "shared", accountId, source: "google", remoteId: "team", name: "Team", access: "reader", visible: false, now: NOW });
    await store.updateCalendar(second!.id, { visible: false, now: NOW });
    const ids = [first!.id, second!.id, shared.id];
    const read = () => t.client.call("calendar.state", {});
    const select = (id: number) => t.client.call("calendar.setVisibility", { ids, only: { accountId: id } });
    const before = await read();
    await expect(select(outside!.accountId!)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // A sync removed a sibling after the menu opened, leaving just one listed member.
    await expect(t.client.call("calendar.setVisibility", { ids: [first!.id, second!.id, 9999], only: { accountId } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await read()).toEqual(before);

    const update = store.updateCalendar.bind(store);
    const writes = vi.spyOn(store, "updateCalendar").mockImplementationOnce(update).mockRejectedValueOnce(new Error("write failed"));
    await expect(select(accountId)).rejects.toThrow();
    writes.mockRestore();
    const partial = await read();
    expect(partial.revision).toBe(before.revision + 1);
    expect(partial.calendars.find((c) => c.id === first!.id)?.visible).toBe(true);

    await select(accountId);
    const after = await read();
    expect(after.revision).toBe(partial.revision + 1);
    expect(after.calendars.filter((c) => c.visible).map((c) => c.id).sort()).toEqual([second!.id, shared.id, outside!.id].sort());
  });

  it("handles a full provider list and reads the calendars a bounded number of times", async () => {
    const t = await setup({ kinds: Array(12).fill("imap") });
    const only = await t.calendarId();
    const ids = Array.from({ length: 5000 }, (_, i) => i + 1);
    const reads = vi.spyOn(t.backend.store.calendar, "calendars");
    await t.client.call("calendar.setVisibility", { ids: ids.slice(0, 12), only });
    expect(reads.mock.calls.length).toBeLessThan(5);
    await t.client.call("calendar.setVisibility", { ids, only: null });
    expect(await t.client.call("calendar.range", { fromMs: NOW, toMs: NOW + DAY, calendarIds: ids })).toEqual([]);
  });

  it("is off until turned on: nothing to read, nothing made, and an agent finds it off too", async () => {
    const t = await setup({ on: false });
    expect(await t.client.call("calendar.state", {})).toMatchObject({ enabled: false, calendars: [] });
    await expect(t.range(NOW, NOW + DAY)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await t.backend.store.calendar.calendars()).toEqual([]);
    await t.client.call("settings.update", { agents: { enabled: true, access: "send" } });
    // plan 475 stage 4: an agent reads that it's off, and can neither read nor make events
    const agent = t.pair("mcp");
    expect(await agent.call("calendar.state", {})).toMatchObject({ enabled: false, calendars: [] });
    await expect(agent.call("calendar.range", { fromMs: NOW, toMs: NOW + DAY })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(agent.call("calendar.import", { calendarId: 1, ics: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("turned on, each IMAP account gets its Terno calendar and the windows hear of it; off and on again loses nothing", async () => {
    const t = await setup({ kinds: ["imap", "gmail", "imap"] });
    const state = await t.client.call("calendar.state", {});
    // each named as its account is in the sidebar (these accounts are all "Sam")
    expect(state.calendars.map((c) => [c.name, c.accountId, c.source, c.writable])).toEqual([
      ["Sam", t.accounts[0], "local", true],
      ["Sam", t.accounts[2], "local", true],
    ]);
    expect(t.states.at(-1)).toMatchObject({ enabled: true, calendars: state.calendars });
    const e = await t.save({ draft: await t.draft() });
    await t.client.call("settings.update", { calendarEnabled: false });
    expect(t.states.at(-1)).toMatchObject({ enabled: false, calendars: [] });
    await t.client.call("settings.update", { calendarEnabled: true });
    expect((await t.client.call("calendar.state", {})).calendars).toHaveLength(2);
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ title: "Design review" });
  });

  it("puts the calendars in a new order: the accounts follow everywhere, and Mail's own reorder moves them here (plan 534)", async () => {
    const t = await setup({ kinds: ["imap", "imap", "gmail", "imap"] });
    const [a, b, gmail, c] = t.accounts as [number, number, number, number];
    const orders: number[][] = [];
    t.client.on("accounts", (list) => orders.push(list.map((x) => x.id)));
    const read = async () => (await t.client.call("calendar.state", {})).calendars;
    const [first, second, third] = (await read()).map((x) => x.id) as [number, number, number];
    const [main] = await read();
    await t.client.call("calendar.createCalendar", { id: main!.id, key: main!.createKey!, name: "Trips" });
    const trips = (await read()).find((x) => x.name === "Trips")!.id;
    expect((await read()).map((x) => x.id)).toEqual([first, trips, second, third]);

    // within an account: no account moves, and the main calendar can be second
    await t.client.call("calendar.reorder", { ids: [trips, first, second, third] });
    expect((await read()).map((x) => x.id)).toEqual([trips, first, second, third]);
    expect(orders).toEqual([]);

    await t.client.call("calendar.reorder", { ids: [third, trips, first, second] });
    expect(t.states.at(-1)!.calendars.map((x) => x.id)).toEqual([third, trips, first, second]);
    // the Gmail account has no calendar here: it keeps its place
    expect(orders.at(-1)).toEqual([c, a, gmail, b]);
    expect((await t.backend.store.accounts.list()).map((x) => x.id)).toEqual([c, a, gmail, b]);

    await t.client.call("accounts.reorder", { ids: [b, a, gmail, c] });
    expect(t.states.at(-1)!.calendars.map((x) => x.id)).toEqual([second, trips, first, third]);
  });

  it("adds calendars to a standalone Terno account and limits management to the app", async () => {
    const t = await setup({ kinds: [] });
    const [primary] = (await t.client.call("calendar.state", {})).calendars;
    const target = { id: primary!.id, key: primary!.createKey!, name: "Trips" };
    await t.client.call("settings.update", { agents: { enabled: true, access: "send" } });
    const agent = t.pair("mcp");
    await expect(agent.call("calendar.createCalendar", target)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await t.client.call("calendar.createCalendar", target);
    const child = (await t.client.call("calendar.state", {})).calendars.find((c) => c.name === target.name)!;
    expect(child).toMatchObject({ accountId: null, primary: false, writable: true, visible: true });
    const remove = { id: child.id, key: child.deleteKey!, name: child.name };
    await expect(agent.call("calendar.deleteCalendar", remove)).rejects.toMatchObject({ code: "FORBIDDEN" });
    agent.close();
    await t.client.call("calendar.deleteCalendar", remove);
    expect((await t.client.call("calendar.state", {})).calendars).toEqual([primary]);
  });

  it("with no IMAP account, one calendar of its own", async () => {
    const t = await setup({ kinds: ["gmail"] });
    expect((await t.client.call("calendar.state", {})).calendars.map((c) => [c.name, c.accountId])).toEqual([["Calendar", null]]);
  });
});

describe("events (plan 475)", () => {
  it("includes only requested protection across view boundaries", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ protection: { before: 15, after: 15, kind: "busy", departure: false } }) });
    const fromMs = madrid("2027-01-05T10:00");
    const toMs = fromMs + 60_000;
    expect(await t.range(fromMs, toMs)).toEqual([]);
    expect(await t.client.call("calendar.range", { fromMs, toMs, includeProtection: true })).toMatchObject([{ eventId: e.id }]);
    expect(await t.client.call("calendar.range", { fromMs: fromMs + 900000, toMs: toMs + 900000, includeProtection: true })).toEqual([]);
  });

  it("an event keeps its time as written and is found by the instant it names; a floating time is pinned to the calendar's zone", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ location: " Room 4 ", notes: "Agenda", alerts: [10] }) });
    expect(e).toMatchObject({ title: "Design review", location: "Room 4", notes: "Agenda", alerts: [10], start: { kind: "zoned", local: "2027-01-05T09:00:00", zone: "Europe/Madrid" }, repeat: null, writable: true });
    expect(await t.range(madrid("2027-01-05T00:00"), madrid("2027-01-06T00:00"))).toEqual([expect.objectContaining({ eventId: e.id, startMs: madrid("2027-01-05T09:00"), endMs: madrid("2027-01-05T10:00"), recurring: false })]);
    const f = await t.save({ draft: await t.draft({ start: { kind: "floating", local: "2027-01-06T09:00" }, end: { kind: "floating", local: "2027-01-06T09:30" } }) });
    expect(f.start).toEqual({ kind: "zoned", local: "2027-01-06T09:00:00", zone: deviceZone() });
  });

  it("an all-day event is its dates, read at UTC midnight, its end the day after", async () => {
    const t = await setup();
    await t.save({ draft: await t.draft({ allDay: true, start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-07" } }) });
    expect(await t.range(Date.UTC(2027, 0, 4), Date.UTC(2027, 0, 11))).toEqual([expect.objectContaining({ allDay: true, startMs: Date.UTC(2027, 0, 5), endMs: Date.UTC(2027, 0, 7) })]);
  });

  it("refuses what isn't an event: an end before its start, a timed end on an all-day start", async () => {
    const t = await setup();
    await expect(t.client.call("calendar.save", { draft: await t.draft({ end: { kind: "zoned", local: "2027-01-05T08:00", zone: "Europe/Madrid" } }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(t.client.call("calendar.save", { draft: await t.draft({ allDay: true, start: { kind: "date", date: "2027-01-05" } }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(t.client.call("calendar.save", { draft: await t.draft({ start: { kind: "zoned", local: "2027-01-05T09:00", zone: "Mars/Olympus" } }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await t.range(NOW - DAY, NOW + 7 * DAY)).toEqual([]);
  });

  it("moves to another calendar, and is deleted", async () => {
    const t = await setup({ kinds: ["imap", "imap"] });
    const [a, b] = (await t.client.call("calendar.state", {})).calendars;
    const e = await t.save({ draft: await t.draft({ calendarId: a!.id }) });
    const moved = await t.save({ id: e.id, draft: await t.draft({ calendarId: b!.id }) });
    expect(moved).toMatchObject({ calendarId: b!.id, uid: e.uid });
    const week = await t.range(NOW, NOW + 7 * DAY);
    expect(week.map((i) => i.calendarId)).toEqual([b!.id]);
    await t.client.call("calendar.delete", { id: moved.id });
    expect(await t.range(NOW, NOW + 7 * DAY)).toEqual([]);
  });
});

describe("repeating events (plan 475)", () => {
  const weekly = { freq: "weekly" as const, interval: 1, weekdays: [2] };

  it("a weekly series shows each week; one occurrence moved or deleted on its own leaves the rest; a change to all keeps those", async () => {
    const t = await setup();
    const s = await t.save({ draft: await t.draft({ repeat: weekly }) });
    expect(s).toMatchObject({ repeat: { freq: "weekly", interval: 1, weekdays: [2] }, rrule: "FREQ=WEEKLY;BYDAY=TU" });
    const weeks = async () => (await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"))).map((i) => [i.title, new Date(i.startMs).toISOString()]);
    expect(await weeks()).toEqual([
      ["Design review", "2027-01-05T08:00:00.000Z"],
      ["Design review", "2027-01-12T08:00:00.000Z"],
      ["Design review", "2027-01-19T08:00:00.000Z"],
    ]);
    const [, second, third] = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    // the second, an hour later on its own: an override in its slot, never twice
    const o = await t.save({ id: s.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: await t.draft({ title: "Moved", start: { kind: "zoned", local: "2027-01-12T10:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T11:00", zone: "Europe/Madrid" } }) });
    // (it repeats as its series does: what its editor shows, and what "All" keeps)
    expect(o).toMatchObject({ recurrenceId: second!.occurrenceKey, title: "Moved", repeat: { freq: "weekly" } });
    await expect(t.save({ id: s.id, scope: "all", draft: await t.draft({ repeat: { freq: "daily", interval: 2 } }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // the third, deleted on its own
    await t.client.call("calendar.delete", { id: s.id, occurrenceKey: third!.occurrenceKey, scope: "this" });
    expect(await weeks()).toEqual([
      ["Design review", "2027-01-05T08:00:00.000Z"],
      ["Moved", "2027-01-12T09:00:00.000Z"],
    ]);
    // a new title for all: the moved one stays moved, the deleted one stays deleted
    await t.save({ id: s.id, scope: "all", draft: await t.draft({ title: "Review", repeat: weekly }) });
    expect(await weeks()).toEqual([
      ["Review", "2027-01-05T08:00:00.000Z"],
      ["Moved", "2027-01-12T09:00:00.000Z"],
    ]);
    // all moved an hour, from the first occurrence: the old occurrences' changes no longer name anything
    await t.save({ id: s.id, scope: "all", draft: await t.draft({ title: "Review", repeat: weekly, start: { kind: "zoned", local: "2027-01-05T11:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-05T12:00", zone: "Europe/Madrid" } }) });
    expect(await weeks()).toEqual([
      ["Review", "2027-01-05T10:00:00.000Z"],
      ["Review", "2027-01-12T10:00:00.000Z"],
      ["Review", "2027-01-19T10:00:00.000Z"],
    ]);
    expect(await t.client.call("calendar.event", { id: o.id })).toBeNull();
  });

  it("a series changed or deleted with no word of which occurrences (an editor that took it for one event) is refused, and nothing changes (Astra's review of stage 5's phone tab, #1)", async () => {
    const t = await setup();
    const one = await t.save({ draft: await t.draft() });
    // made repeating on another device (or window) while this one shows it as one event
    await t.save({ id: one.id, draft: await t.draft({ repeat: weekly }) });
    const before = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    expect(before).toHaveLength(3);
    await expect(t.client.call("calendar.delete", { id: one.id })).rejects.toMatchObject({ code: "STALE", message: "This event repeats now, after a change somewhere else. Try again to choose only this event or all of them." });
    await expect(t.client.call("calendar.save", { id: one.id, draft: await t.draft({ title: "Renamed" }) })).rejects.toMatchObject({ code: "STALE" });
    const [, second] = before;
    await expect(t.client.call("calendar.save", { id: one.id, occurrenceKey: second!.occurrenceKey, draft: await t.draft({ title: "Renamed" }) })).rejects.toMatchObject({ code: "STALE" });
    expect(await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"))).toEqual(before);
    // asked: as ever
    await t.client.call("calendar.delete", { id: one.id, occurrenceKey: second!.occurrenceKey, scope: "this" });
    expect(await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"))).toHaveLength(2);
  });

  it("a changed occurrence renamed for all keeps the series repeating, and its other changes (Astra review #4)", async () => {
    const t = await setup();
    const s = await t.save({ draft: await t.draft({ repeat: weekly }) });
    const [, second, third] = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    const o = await t.save({ id: s.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: await t.draft({ title: "Moved", start: { kind: "zoned", local: "2027-01-12T10:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T11:00", zone: "Europe/Madrid" } }) });
    // reopened (as the editor has it: the view's repeat sent back) and renamed for all
    const { id: _id, uid: _uid, recurrenceId: _r, rrule: _rr, status: _s, myAnswer: _m, organizer: _o, attendees: _a, sourceThreadId: _t, writable: _w, ...view } = o;
    const all = await t.client.call("calendar.save", { id: o.id, scope: "all", draft: { ...view, title: "Review", repeat: o.repeat } as CalendarEventDraft });
    expect(await t.client.call("calendar.event", { id: s.id })).toMatchObject({ title: "Review", rrule: "FREQ=WEEKLY;BYDAY=TU" });
    // the editor stays on the changed occurrence it was on (its own row, in its own time), never the series' first (Astra round 2 #7)
    expect(all.event).toMatchObject({ id: o.id, start: { local: "2027-01-12T10:00:00" } });
    expect(all.occurrenceKey).toBeNull();
    expect((await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"))).map((i) => i.occurrenceKey)).toContain(third!.occurrenceKey);
  });

  it("saved for all from a later occurrence, the editor stays on that occurrence in its new times; “this” needs an occurrence (Astra review #6)", async () => {
    const t = await setup();
    const s = await t.save({ draft: await t.draft({ repeat: weekly }) });
    const made = await t.client.call("calendar.save", { id: s.id, scope: "all", draft: await t.draft({ repeat: weekly, title: "Renamed" }) });
    expect(made.occurrenceKey).not.toBeNull();
    const [, second] = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    const r = await t.client.call("calendar.save", { id: s.id, occurrenceKey: second!.occurrenceKey, scope: "all", draft: await t.draft({ repeat: weekly, start: { kind: "zoned", local: "2027-01-12T11:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T12:00", zone: "Europe/Madrid" } }) });
    expect(r.event.start).toMatchObject({ local: "2027-01-12T11:00:00" });
    const now = await t.range(madrid("2027-01-12T00:00"), madrid("2027-01-13T00:00"));
    expect(r.occurrenceKey).toBe(now[0]!.occurrenceKey);
    await expect(t.client.call("calendar.delete", { id: s.id, scope: "this" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(t.client.call("calendar.save", { id: s.id, scope: "this", draft: await t.draft({ repeat: weekly }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"))).toHaveLength(3);
  });

  it("a change to all from a later occurrence moves the series by as much as that occurrence moved", async () => {
    const t = await setup();
    const s = await t.save({ draft: await t.draft({ repeat: weekly }) });
    const [, second] = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    const view = await t.client.call("calendar.event", { id: s.id, occurrenceKey: second!.occurrenceKey });
    expect(view!.start).toEqual({ kind: "zoned", local: "2027-01-12T09:00:00", zone: "Europe/Madrid" });
    await t.save({ id: s.id, occurrenceKey: second!.occurrenceKey, scope: "all", draft: await t.draft({ repeat: weekly, start: { kind: "zoned", local: "2027-01-12T09:30", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T10:30", zone: "Europe/Madrid" } }) });
    expect((await t.client.call("calendar.event", { id: s.id }))!.start).toEqual({ kind: "zoned", local: "2027-01-05T09:30:00", zone: "Europe/Madrid" });
  });

  it("moved to another calendar, a series takes its changed occurrences along, each once", async () => {
    const t = await setup({ kinds: ["imap", "imap"] });
    const [a, b] = (await t.client.call("calendar.state", {})).calendars;
    const s = await t.save({ draft: await t.draft({ calendarId: a!.id, repeat: weekly }) });
    const [, second] = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    await t.save({ id: s.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: await t.draft({ calendarId: a!.id, title: "Moved", start: { kind: "zoned", local: "2027-01-12T10:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T11:00", zone: "Europe/Madrid" } }) });
    await t.save({ id: s.id, scope: "all", draft: await t.draft({ calendarId: b!.id, repeat: weekly }) });
    expect((await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"))).map((i) => [i.title, i.calendarId, new Date(i.startMs).toISOString()])).toEqual([
      ["Design review", b!.id, "2027-01-05T08:00:00.000Z"],
      ["Moved", b!.id, "2027-01-12T09:00:00.000Z"],
      ["Design review", b!.id, "2027-01-19T08:00:00.000Z"],
    ]);
  });

  it("keeps the wall time across a daylight change, and a view years ahead extends the series", async () => {
    const t = await setup();
    await t.save({ draft: await t.draft({ repeat: { freq: "daily", interval: 1 } }) });
    // Madrid goes to summer time on 28 March 2027: 09:00 is 08:00 UTC before, 07:00 UTC after
    const [before, after] = await t.range(Date.UTC(2027, 2, 27), Date.UTC(2027, 2, 29));
    expect([new Date(before!.startMs).toISOString(), new Date(after!.startMs).toISOString()]).toEqual(["2027-03-27T08:00:00.000Z", "2027-03-28T07:00:00.000Z"]);
    // past the two years written at save
    const far = await t.range(Date.UTC(2031, 5, 1), Date.UTC(2031, 5, 8));
    expect(far).toHaveLength(7);
  });

  it("a series that ends: after a count, or on a day", async () => {
    const t = await setup();
    await t.save({ draft: await t.draft({ title: "Count", repeat: { freq: "daily", interval: 1, count: 3 } }) });
    await t.save({ draft: await t.draft({ title: "Until", repeat: { freq: "daily", interval: 2, until: "2027-01-09" } }) });
    const titles = (await t.range(madrid("2027-01-01T00:00"), madrid("2027-02-01T00:00"))).map((i) => `${i.title} ${new Date(i.startMs).getUTCDate()}`);
    expect(titles.filter((x) => x.startsWith("Count"))).toEqual(["Count 5", "Count 6", "Count 7"]);
    expect(titles.filter((x) => x.startsWith("Until"))).toEqual(["Until 5", "Until 7", "Until 9"]);
  });
});

describe("Undo (plan 475)", () => {
  const weekly = { freq: "weekly" as const, interval: 1, weekdays: [2] };
  const span = (t: { range: (a: number, b: number) => Promise<{ title: string; startMs: number }[]> }) => t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00")).then((r) => r.map((i) => `${i.title} ${new Date(i.startMs).toISOString().slice(5, 16)}`));

  it("takes back a new event, a change and a delete exactly", async () => {
    const t = await setup();
    const made = await t.client.call("calendar.save", { draft: await t.draft() });
    expect(await t.client.call("calendar.undo", { token: made.undo })).toBe(true);
    expect(await t.range(NOW, NOW + 7 * DAY)).toEqual([]);
    expect(await t.client.call("calendar.undo", { token: made.undo })).toBe(false);
    const e = await t.save({ draft: await t.draft() });
    const changed = await t.client.call("calendar.save", { id: e.id, draft: await t.draft({ title: "Renamed", notes: "x" }) });
    await t.client.call("calendar.undo", { token: changed.undo });
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ title: "Design review", notes: null });
    const gone = await t.client.call("calendar.delete", { id: e.id });
    await t.client.call("calendar.undo", { token: gone.undo! });
    expect((await t.range(NOW, NOW + 7 * DAY)).map((i) => i.title)).toEqual(["Design review"]);
  });

  it("takes back one occurrence deleted or changed on its own, and a whole series moved", async () => {
    const t = await setup();
    const s = await t.save({ draft: await t.draft({ repeat: weekly }) });
    const all = await span(t);
    const [, second, third] = await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-25T00:00"));
    const del = await t.client.call("calendar.delete", { id: s.id, occurrenceKey: third!.occurrenceKey, scope: "this" });
    await t.client.call("calendar.undo", { token: del.undo! });
    expect(await span(t)).toEqual(all);
    const moved = await t.client.call("calendar.save", { id: s.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: await t.draft({ title: "Moved", start: { kind: "zoned", local: "2027-01-12T10:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T11:00", zone: "Europe/Madrid" } }) });
    const withOverride = await span(t);
    await t.client.call("calendar.undo", { token: moved.undo });
    expect(await span(t)).toEqual(all);
    // redone, then the whole series an hour later (its change dropped) and taken back: the change is there again
    await t.save({ id: s.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: await t.draft({ title: "Moved", start: { kind: "zoned", local: "2027-01-12T10:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-12T11:00", zone: "Europe/Madrid" } }) });
    const later = await t.client.call("calendar.save", { id: s.id, scope: "all", draft: await t.draft({ repeat: weekly, start: { kind: "zoned", local: "2027-01-05T11:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-05T12:00", zone: "Europe/Madrid" } }) });
    expect(await span(t)).not.toEqual(withOverride);
    await t.client.call("calendar.undo", { token: later.undo });
    expect(await span(t)).toEqual(withOverride);
  });
});

describe("Undo after another change (plan 475)", () => {
  it("refuses rather than take back a change made since (another window's), and keeps a token a failed write didn't use (Astra review #7)", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft() });
    const mine = await t.client.call("calendar.save", { id: e.id, draft: await t.draft({ title: "Mine" }) });
    await t.pair("renderer").call("calendar.save", { id: e.id, draft: await t.draft({ title: "Theirs" }) });
    expect(await t.client.call("calendar.undo", { token: mine.undo })).toBe(false);
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ title: "Theirs" });
    // a read that writes a series further changes nothing a change made: its Undo still works
    const s = await t.save({ draft: await t.draft({ repeat: { freq: "weekly", interval: 1, weekdays: [2] } }) });
    const renamed = await t.client.call("calendar.save", { id: s.id, scope: "all", draft: await t.draft({ title: "Series", repeat: { freq: "weekly", interval: 1, weekdays: [2] } }) });
    await t.range(NOW + 900 * DAY, NOW + 930 * DAY);
    expect(await t.client.call("calendar.undo", { token: renamed.undo })).toBe(true);
  });
});

describe("alerts (plan 475)", () => {
  it("an event's alert is said once when it comes due (by its own timer), never while Calendar is off, never for a declined or past one (Astra review #12)", async () => {
    const clock = { now: madrid("2027-01-05T08:00") };
    const t = await setup({ clock });
    const notices: { kind?: string; subject: string; count: number }[] = [];
    vi.spyOn(t.backend.attention, "remind").mockImplementation((n) => void notices.push(n));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await t.save({ draft: await t.draft({ title: "Design review", alerts: [10] }) }); // 09:00, said at 08:50
      await t.save({ draft: await t.draft({ title: "No alert" }) });
      await t.backend.calendar.alerts();
      expect(notices).toEqual([]);
      clock.now = madrid("2027-01-05T08:50");
      await vi.advanceTimersByTimeAsync(50 * 60_000);
      await t.backend.calendar.alerts();
      expect(notices).toEqual([expect.objectContaining({ kind: "event", subject: "Design review", count: 1 })]);
      // looked at again: said once
      await t.backend.calendar.alerts();
      expect(notices).toHaveLength(1);
      // off: nothing read, no timer
      await t.save({ draft: await t.draft({ title: "Later", alerts: [0], start: { kind: "zoned", local: "2027-01-05T10:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-05T11:00", zone: "Europe/Madrid" } }) });
      await t.client.call("settings.update", { calendarEnabled: false });
      clock.now = madrid("2027-01-05T10:00");
      await vi.advanceTimersByTimeAsync(80 * 60_000);
      await t.backend.calendar.alerts();
      expect(notices).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a look still reading when Calendar goes off says nothing, and one reading when the backend stops arms no timer (Astra round 2 #10)", async () => {
    const clock = { now: madrid("2027-01-05T08:00") };
    const t = await setup({ clock });
    const notices: unknown[] = [];
    vi.spyOn(t.backend.attention, "remind").mockImplementation((n) => void notices.push(n));
    await t.save({ draft: await t.draft({ title: "Design review", alerts: [10] }) });
    await t.backend.calendar.alerts();
    clock.now = madrid("2027-01-05T08:55");
    // the look's read held until Calendar is off
    const range = t.backend.store.calendar.range.bind(t.backend.store.calendar);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const spy = vi.spyOn(t.backend.store.calendar, "range").mockImplementation(async (...a) => (await held, range(...a)));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const look = t.backend.calendar.alerts();
      await vi.waitFor(() => expect(spy).toHaveBeenCalled());
      await t.client.call("settings.update", { calendarEnabled: false });
      release();
      await look;
      expect(notices).toEqual([]);
      // on again, and the backend stops while a look writes how far it has looked: no timer is left behind
      spy.mockRestore();
      await t.client.call("settings.update", { calendarEnabled: true });
      await t.backend.calendar.alerts();
      clock.now += 60_000;
      const set = t.backend.store.settings.set.bind(t.backend.store.settings);
      let release2!: () => void;
      const held2 = new Promise<void>((r) => (release2 = r));
      const setSpy = vi.spyOn(t.backend.store.settings, "set").mockImplementation(async (...a) => (await held2, set(...a)));
      const second = t.backend.calendar.alerts();
      await vi.waitFor(() => expect(setSpy).toHaveBeenCalled());
      t.backend.calendar.stop();
      release2();
      await second.catch(() => {});
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("alertMoments and wantsBackground avoid per-event store.calendar.event N+1 queries and read detail_json only for alert/demoSample/protection events (plan 564)", async () => {
    const t = await setup({ kinds: ["gmail"] });
    const db = sqlDb(t.backend.store);
    const cal = await t.backend.store.calendar.createCalendar({
      syncId: "g-primary",
      accountId: t.accounts[0]!,
      source: "google",
      remoteId: "sam0@example.com",
      name: "Google",
      primary: true,
      visible: true,
      now: NOW,
    });
    const notes = "x".repeat(10_000);
    const protection = { before: 15, after: 10, departure: true, kind: "busy" as const };
    await t.backend.store.calendar.writeEvents(
      Array.from({ length: 100 }, (_, i) => {
        const startMs = NOW + 2 * DAY + i * 6 * H;
        const endMs = startMs + H;
        const localStart = new Date(startMs).toISOString().slice(0, 19);
        const localEnd = new Date(endMs).toISOString().slice(0, 19);
        const detail: Record<string, unknown> =
          i < 20 ? { notes, alerts: [15] }
          : i === 20 ? { notes, demoSample: true, alerts: [10] }
          : i === 21 ? { notes, protection }
          : { notes };
        return {
          input: {
            syncId: `n1-ev-${i}`,
            calendarId: cal.id,
            uid: `n1-uid-${i}@example.com`,
            start: { kind: "zoned" as const, local: localStart, zone: "UTC" },
            end: { kind: "zoned" as const, local: localEnd, zone: "UTC" },
            allDay: false,
            firstMs: startMs,
            title: `Event ${i}`,
            detail,
            now: NOW,
          },
          instances: [{ occurrenceKey: String(startMs), startMs, endMs, allDay: false }],
          expandedTo: null,
        };
      }),
    );

    const expectedDetailBytes =
      20 * Buffer.byteLength(JSON.stringify({ notes, alerts: [15] })) +
      Buffer.byteLength(JSON.stringify({ notes, demoSample: true, alerts: [10] })) +
      Buffer.byteLength(JSON.stringify({ notes, protection }));

    const measure = async <T>(fn: () => Promise<T>) => {
      let statements = 0;
      let detailBytes = 0;
      let eventCalls = 0;
      const origAll = db.all.bind(db);
      const origGet = db.get.bind(db);
      const origEvent = t.backend.store.calendar.event.bind(t.backend.store.calendar);
      const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...params) => {
        statements++;
        const rows = origAll(sql, ...params) as Record<string, unknown>[];
        for (const r of rows) {
          if (typeof r.detail_json === "string") detailBytes += Buffer.byteLength(r.detail_json);
          if (typeof r.protection_json === "string") detailBytes += Buffer.byteLength(r.protection_json);
        }
        return rows;
      });
      const getSpy = vi.spyOn(db, "get").mockImplementation((sql, ...params) => {
        statements++;
        const r = origGet(sql, ...params) as Record<string, unknown> | undefined;
        if (r && typeof r.detail_json === "string") detailBytes += Buffer.byteLength(r.detail_json);
        if (r && typeof r.protection_json === "string") detailBytes += Buffer.byteLength(r.protection_json);
        return r;
      });
      const evSpy = vi.spyOn(t.backend.store.calendar, "event").mockImplementation((id) => {
        eventCalls++;
        return origEvent(id);
      });
      try {
        const result = await fn();
        return { result, statements, detailBytes, eventCalls };
      } finally {
        allSpy.mockRestore();
        getSpy.mockRestore();
        evSpy.mockRestore();
      }
    };

    const svc = t.backend.calendar as unknown as {
      alertMoments(from: number, until: number): Promise<{ at: number; key: string; title: string; startMs: number; allDay: boolean }[]>;
      wantsBackground(accountId: number): Promise<boolean>;
    };
    // Drain the initial background alerts() triggered by settings.update({ calendarEnabled: true }) in setup().
    await t.backend.calendar.alerts();

    const am = await measure(() => svc.alertMoments(NOW, NOW + 21 * DAY));
    expect(am.result).toHaveLength(21); // 20 custom alerts + 1 departure protection (demoSample skipped)
    expect(am.eventCalls).toBe(0);
    expect(am.statements).toBe(5); // seriesToExtend + cal_calendars + 2 instance arms + 1 batched event query
    expect(am.detailBytes).toBe(expectedDetailBytes);

    const wb = await measure(() => svc.wantsBackground(t.accounts[0]!));
    expect(wb.result).toBe(false);
    expect(wb.eventCalls).toBe(0);
    expect(wb.statements).toBe(7); // cal_calendars + outbox.read + 2 empty first-day instance arms + 2 second-window arms + 1 batched event query
    expect(wb.detailBytes).toBe(expectedDetailBytes);

    // CalendarService.range() RPC must never leak alerts or demoSample on CalendarInstance wire objects
    const instances = await t.range(NOW, NOW + 30 * DAY);
    expect(instances).toHaveLength(100);
    for (const inst of instances) {
      expect(Object.hasOwn(inst, "alerts")).toBe(false);
      expect(Object.hasOwn(inst, "demoSample")).toBe(false);
    }
    expect(instances.find((i) => i.title === "Event 21")?.protection).toEqual(protection);

    // Early-exit check: an imminent reminder exits on the first-day window without copying days 2–29 payloads
    const imminentStart = NOW + 2 * H;
    const imminentDetail = { notes, alerts: [15] };
    await t.backend.store.calendar.saveEvent(
      {
        syncId: "n1-imminent",
        calendarId: cal.id,
        uid: "n1-imminent@example.com",
        start: { kind: "zoned", local: new Date(imminentStart).toISOString().slice(0, 19), zone: "UTC" },
        end: { kind: "zoned", local: new Date(imminentStart + H).toISOString().slice(0, 19), zone: "UTC" },
        allDay: false,
        firstMs: imminentStart,
        title: "Imminent",
        detail: imminentDetail,
        now: NOW,
      },
      [{ occurrenceKey: String(imminentStart), startMs: imminentStart, endMs: imminentStart + H, allDay: false }],
      null,
    );
    const wbEarly = await measure(() => svc.wantsBackground(t.accounts[0]!));
    expect(wbEarly.result).toBe(true);
    expect(wbEarly.eventCalls).toBe(0);
    expect(wbEarly.statements).toBe(4); // cal_calendars + 2 first-day instance arms + 1 batched event query (outbox cached)
    expect(wbEarly.detailBytes).toBe(Buffer.byteLength(JSON.stringify(imminentDetail)));

    // Declined events must transfer 0 detail_json bytes during reminder scans
    const declinedCal = await t.backend.store.calendar.createCalendar({
      syncId: "g-declined",
      accountId: t.accounts[0]!,
      source: "google",
      remoteId: "declined@example.com",
      name: "Declined",
      primary: false,
      visible: true,
      now: NOW,
    });
    await t.backend.store.calendar.updateCalendar(cal.id, { visible: false, now: NOW + 1 });
    await t.backend.store.calendar.writeEvents(
      Array.from({ length: 20 }, (_, i) => {
        const startMs = NOW + 2 * DAY + i * 6 * H;
        return {
          input: {
            syncId: `dec-${i}`,
            calendarId: declinedCal.id,
            uid: `dec-uid-${i}@example.com`,
            start: { kind: "zoned" as const, local: new Date(startMs).toISOString().slice(0, 19), zone: "UTC" },
            end: { kind: "zoned" as const, local: new Date(startMs + H).toISOString().slice(0, 19), zone: "UTC" },
            allDay: false,
            firstMs: startMs,
            title: `Declined ${i}`,
            myAnswer: "declined" as const,
            detail: { notes, alerts: [15] },
            now: NOW,
          },
          instances: [{ occurrenceKey: String(startMs), startMs, endMs: startMs + H, allDay: false }],
          expandedTo: null,
        };
      }),
    );
    const amDeclined = await measure(() => svc.alertMoments(NOW, NOW + 21 * DAY));
    expect(amDeclined.result).toEqual([]);
    expect(amDeclined.detailBytes).toBe(0);
    const wbDeclined = await measure(() => svc.wantsBackground(t.accounts[0]!));
    expect(wbDeclined.result).toBe(false);
    expect(wbDeclined.detailBytes).toBe(0);
  });

  it("alertMoments and wantsBackground preserve exact reminder parity across custom, muted, default, all-day, demoSample, departure protection, max lead cap, and malformed detail_json (plan 564)", async () => {
    const t = await setup({ kinds: ["gmail"] });
    const db = sqlDb(t.backend.store);
    const cal = await t.backend.store.calendar.createCalendar({
      syncId: "g-parity",
      accountId: t.accounts[0]!,
      source: "google",
      remoteId: "sam0@example.com",
      name: "Google",
      primary: true,
      visible: true,
      now: NOW,
    });
    const add = (title: string, startMs: number, detail: Record<string, unknown>, extra: { allDay?: boolean; myAnswer?: "declined" | "accepted" } = {}) => {
      const endMs = extra.allDay ? startMs + DAY : startMs + H;
      const start = extra.allDay ? { kind: "date" as const, date: new Date(startMs).toISOString().slice(0, 10) } : { kind: "zoned" as const, local: new Date(startMs).toISOString().slice(0, 19), zone: "UTC" };
      const end = extra.allDay ? { kind: "date" as const, date: new Date(endMs).toISOString().slice(0, 10) } : { kind: "zoned" as const, local: new Date(endMs).toISOString().slice(0, 19), zone: "UTC" };
      return t.backend.store.calendar.saveEvent(
        { syncId: `p-${title}`, calendarId: cal.id, uid: `p-${title}@x`, start, end, allDay: !!extra.allDay, firstMs: startMs, title, myAnswer: extra.myAnswer ?? null, detail, now: NOW },
        [{ occurrenceKey: String(startMs), startMs, endMs, allDay: !!extra.allDay }],
        null,
      );
    };

    const svc = t.backend.calendar as unknown as {
      alertMoments(from: number, until: number): Promise<{ at: number; key: string; title: string; startMs: number; allDay: boolean }[]>;
      wantsBackground(accountId: number): Promise<boolean>;
    };

    const departure = { before: 20, after: 10, departure: true, kind: "busy" as const };
    const nonDeparture = { before: 20, after: 10, departure: false, kind: "busy" as const };
    // Stage 1: only suppressed / non-qualifying events -> wantsBackground must be false
    await add("Default-none", NOW + 3 * H, {});
    await add("Muted", NOW + 4 * H, { alerts: [] });
    await add("Demo", NOW + 5 * H, { demoSample: true, alerts: [10], protection: departure });
    await add("No-departure", NOW + 9 * H, { protection: nonDeparture });
    await add("AllDay-departure-only", Date.UTC(2027, 0, 5), { protection: departure }, { allDay: true });
    await add("Declined", NOW + 10 * H, { alerts: [10] }, { myAnswer: "declined" });
    const bad = await add("Malformed", NOW + 11 * H, { alerts: [10] });
    db.run(`UPDATE cal_events SET detail_json = '{"alerts": [10' WHERE id = ?`, bad.id);
    // 40,321 min exceeds 28-day cap even though NOW + 28d + 2h - 40,321m falls inside (NOW, NOW + 24h]
    const overCap = await add("Over-cap", NOW + 28 * DAY + 2 * H, { alerts: [40_321] });
    expect(await svc.alertMoments(NOW, NOW + 7 * DAY)).toEqual([]);
    expect(await svc.wantsBackground(t.accounts[0]!)).toBe(false);

    // Stage 2: exact 28-day max lead (40,320m) at NOW + 28d + 2h -> caught by second window in wantsBackground
    await t.backend.store.calendar.removeEvent(overCap.id);
    const atCap = await add("At-cap", NOW + 28 * DAY + 2 * H, { alerts: [40_320, 40_321] });
    expect(await svc.wantsBackground(t.accounts[0]!)).toBe(true);
    await t.backend.store.calendar.removeEvent(atCap.id);
    expect(await svc.wantsBackground(t.accounts[0]!)).toBe(false);

    // Stage 3: departure-only timed event independently triggers wantsBackground
    await add("Departure", NOW + 7 * H, { protection: departure });
    expect(await svc.wantsBackground(t.accounts[0]!)).toBe(true);

    // Stage 4: add custom, demoSample=false, departure-dedup, all-day alert, and at-cap together for full alertMoments parity
    await add("Custom", NOW + 2 * H, { alerts: [10] });
    await add("Demo-false", NOW + 6 * H, { demoSample: false, alerts: [10] });
    await add("Departure-dedup", NOW + 8 * H, { alerts: [20], protection: departure });
    await add("AllDay-alert", Date.UTC(2027, 0, 6), { alerts: [0], protection: departure }, { allDay: true });
    await add("At-cap-again", NOW + 28 * DAY + 2 * H, { alerts: [40_320, 40_321] });

    const moments = await svc.alertMoments(NOW, NOW + 7 * DAY);
    const localAllDay = new Date(2027, 0, 6).getTime();
    expect(moments.map((m) => [m.title, m.at, m.allDay])).toEqual([
      ["Custom", NOW + 2 * H - 10 * 60_000, false],
      ["At-cap-again", NOW + 2 * H, false],
      ["Demo-false", NOW + 6 * H - 10 * 60_000, false],
      ["Departure", NOW + 7 * H - 20 * 60_000, false],
      ["Departure-dedup", NOW + 8 * H - 20 * 60_000, false],
      ["AllDay-alert", localAllDay, true],
    ]);
  });
});

describe("alerts handed to the phone's system (plan 475 stage 5)", () => {
  const at = (local: string) => ({ start: { kind: "zoned" as const, local, zone: "Europe/Madrid" }, end: { kind: "zoned" as const, local: local.replace(/T(\d\d)/, (_, h: string) => `T${String(Number(h) + 1).padStart(2, "0")}`), zone: "Europe/Madrid" } });

  async function handing() {
    const clock = { now: madrid("2027-01-05T08:00") };
    const t = await setup({ clock });
    const notices: { kind?: string; subject: string }[] = [];
    vi.spyOn(t.backend.attention, "remind").mockImplementation((n) => void notices.push(n));
    return { t, clock, notices };
  }

  it("hands the alerts coming due, each as its notification says it, and never says one the system showed (a late timer, a relaunch)", async () => {
    const { t, clock, notices } = await handing();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await t.save({ draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T09:00") }) });
      await t.save({ draft: await t.draft({ title: "Lunch", alerts: [0, 30], ...at("2027-01-05T13:00") }) });
      await t.save({ draft: await t.draft({ title: "No alert", ...at("2027-01-05T11:00") }) });
      // (a minute on, so how far alerts were looked at is kept, as it is on any phone that's been running)
      clock.now = madrid("2027-01-05T08:01");
      const { alerts: handed } = await t.client.call("calendar.handOff", { max: 10 });
      // until the system has them, they're still said here (a phone suspended mid-way never loses one)
      expect(await t.backend.store.settings.get("calendar.handedAlerts", [])).toEqual([]);
      await t.client.call("calendar.handed", { alerts: handed });
      expect(handed.map((h) => [h.at, h.notice.subject, h.notice.kind])).toEqual([
        [madrid("2027-01-05T08:50"), "Standup", "event"],
        [madrid("2027-01-05T12:30"), "Lunch", "event"],
        [madrid("2027-01-05T13:00"), "Lunch", "event"],
      ]);
      expect(new Set(handed.map((h) => h.id)).size).toBe(3);
      // asleep past 08:50, and relaunched (nothing in memory): the system said Standup, and it's never said here
      clock.now = madrid("2027-01-05T08:55");
      (t.backend.calendar as unknown as { handedAlerts: unknown }).handedAlerts = undefined;
      (t.backend.calendar as unknown as { alertedUpTo: number | null }).alertedUpTo = null;
      await t.backend.calendar.alerts();
      expect(notices).toEqual([]);
      // nor by the timer firing late on waking
      await vi.advanceTimersByTimeAsync(55 * 60_000);
      await t.backend.calendar.alerts();
      expect(notices).toEqual([]);
      // back: the rest (still held by the system, so taken away) are this backend's again, said once at their time
      await t.client.call("calendar.takeBack", { at: clock.now, pending: handed.slice(1).map((h) => h.id) });
      expect(notices).toEqual([]);
      clock.now = madrid("2027-01-05T12:30");
      await vi.advanceTimersByTimeAsync(4 * 60 * 60_000);
      await t.backend.calendar.alerts();
      expect(notices.map((n) => n.subject)).toEqual(["Lunch"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("taken back on waking before any look: what the system showed meanwhile counts as said", async () => {
    const { t, clock, notices } = await handing();
    await t.save({ draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T09:00") }) });
    await t.client.call("calendar.handed", { alerts: (await t.client.call("calendar.handOff", { max: 5 })).alerts });
    clock.now = madrid("2027-01-05T08:55");
    await t.client.call("calendar.takeBack", { at: clock.now, pending: [] });
    await t.backend.calendar.alerts();
    expect(notices).toEqual([]);
  });

  it("at most `max`: the system's last is before the first left out, and those from it on are said here", async () => {
    const { t, clock, notices } = await handing();
    await t.save({ draft: await t.draft({ title: "A", alerts: [0], ...at("2027-01-05T09:00") }) });
    await t.save({ draft: await t.draft({ title: "B", alerts: [0], ...at("2027-01-05T10:00") }) });
    await t.save({ draft: await t.draft({ title: "C", alerts: [0], ...at("2027-01-05T10:00") }) });
    // B and C come due together: handing only one of them would leave the other unsaid
    const { alerts: handed } = await t.client.call("calendar.handOff", { max: 2 });
    expect(handed.map((h) => h.notice.subject)).toEqual(["A"]);
    await t.client.call("calendar.handed", { alerts: handed });
    clock.now = madrid("2027-01-05T10:00");
    await t.backend.calendar.alerts();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: "event", count: 2 });
  });

  it("one clock read for a hand-off: an alert due while what came due was being said is said or handed, never neither (Astra's review of stage 5's phone tab, #4)", async () => {
    const { t, clock, notices } = await handing();
    await t.save({ draft: await t.draft({ title: "Standup", alerts: [0], ...at("2027-01-05T09:00") }) });
    await t.backend.calendar.alerts();
    // the clock moves on while the hand-off reads: 08:59:59 first, 09:00:01 after
    let reads = 0;
    Object.defineProperty(clock, "now", { configurable: true, get: () => (reads++ === 0 ? madrid("2027-01-05T09:00") - 1000 : madrid("2027-01-05T09:00") + 1000) });
    const { alerts: handed } = await t.client.call("calendar.handOff", { max: 5 });
    // (as the phone goes, not at some later look it may never get)
    expect([...handed.map((h) => h.notice.subject), ...notices.map((n) => n.subject)]).toEqual(["Standup"]);
  });

  it("taken back once the backend is ready: one the system still held when it was taken away is said here, never counted as shown (Astra's review of stage 5's phone tab, #3)", async () => {
    const { t, clock, notices } = await handing();
    await t.save({ draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T09:00") }) });
    const { alerts: handed } = await t.client.call("calendar.handOff", { max: 5 });
    await t.client.call("calendar.handed", { alerts: handed });
    // back at 08:49: the system still holds Standup (08:50) and it's taken away; the mailbox is ready only at 08:51
    const takenAt = madrid("2027-01-05T08:49");
    clock.now = madrid("2027-01-05T08:51");
    await t.client.call("calendar.takeBack", { at: takenAt, pending: handed.map((h) => h.id) });
    expect(notices.map((n) => n.subject)).toEqual(["Standup"]);
  });

  it("a wake's look before the take-back, the system still holding a due alert: taken back, it's said here, never lost past how far that look went (Astra's verification of the phone tab's fixes, #4)", async () => {
    const { t, clock, notices } = await handing();
    await t.save({ draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T09:00") }) });
    const { alerts: handed } = await t.client.call("calendar.handOff", { max: 5 });
    await t.client.call("calendar.handed", { alerts: handed });
    // woken at its moment: the look skips it (the system's), and goes past it
    clock.now = madrid("2027-01-05T08:50") + 30_000;
    await t.backend.calendar.alerts();
    expect(notices).toEqual([]);
    // the system hadn't shown it yet: taken away, it's this backend's to say
    await t.client.call("calendar.takeBack", { at: clock.now, pending: handed.map((h) => h.id) });
    expect(notices.map((n) => n.subject)).toEqual(["Standup"]);
    // said once
    await t.backend.calendar.alerts();
    expect(notices).toHaveLength(1);
  });

  it("an event made or moved after the hand-off (a check behind other apps) is said here at its time, never taken for one the system shows (Astra's review of stage 5's phone tab, #8)", async () => {
    const { t, clock, notices } = await handing();
    const standup = await t.save({ draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T09:00") }) });
    const { alerts: handed } = await t.client.call("calendar.handOff", { max: 5 });
    await t.client.call("calendar.handed", { alerts: handed });
    // behind other apps: an event comes in, and Standup moves an hour on
    await t.save({ draft: await t.draft({ title: "Late add", alerts: [0], ...at("2027-01-05T09:30") }) });
    await t.save({ id: standup.id, draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T10:00") }) });
    clock.now = madrid("2027-01-05T09:30");
    await t.backend.calendar.alerts();
    expect(notices.map((n) => n.subject)).toEqual(["Late add"]);
    clock.now = madrid("2027-01-05T09:50");
    await t.backend.calendar.alerts();
    expect(notices.map((n) => n.subject)).toEqual(["Late add", "Standup"]);
    // (only a hand-off's worth is kept, by id and moment)
    expect(await t.backend.store.settings.get("calendar.handedAlerts", [])).toEqual(handed.map((h) => [h.id, h.at]));
  });

  it("follows the notifications' settings: off hands nothing (and keeps nothing back), preview off names no event; Calendar off hands nothing", async () => {
    const { t, clock, notices } = await handing();
    await t.save({ draft: await t.draft({ title: "Standup", alerts: [10], ...at("2027-01-05T09:00") }) });
    await t.client.call("settings.update", { notificationPreview: false });
    await t.backend.attention.refresh();
    const { alerts: redacted } = await t.client.call("calendar.handOff", { max: 5 });
    expect(redacted.map((h) => [h.notice.kind, h.notice.subject])).toEqual([["event", ""]]);
    await t.client.call("calendar.takeBack", { at: clock.now, pending: [] });
    await t.client.call("settings.update", { notifications: false });
    await t.backend.attention.refresh();
    const off = await t.client.call("calendar.handOff", { max: 5 });
    expect(off.alerts).toEqual([]);
    // (nothing handed: nothing kept back)
    await t.client.call("calendar.handed", { alerts: off.alerts });
    await t.client.call("settings.update", { notifications: true });
    await t.backend.attention.refresh();
    clock.now = madrid("2027-01-05T08:50");
    await t.backend.calendar.alerts();
    // (nothing was kept back while they were off: said here, `remind` applying the settings as ever)
    expect(notices.map((n) => n.subject)).toEqual(["Standup"]);
    await t.client.call("settings.update", { calendarEnabled: false });
    expect((await t.client.call("calendar.handOff", { max: 5 })).alerts).toEqual([]);
  });
});

describe(".ics files (plan 475)", () => {
  const ICS = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Example//EN",
    "BEGIN:VEVENT",
    "UID:standup@example.org",
    "DTSTAMP:20270101T000000Z",
    "DTSTART;TZID=Europe/Madrid:20270105T093000",
    "DTEND;TZID=Europe/Madrid:20270105T094500",
    "RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=3",
    "SUMMARY:Standup",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:standup@example.org",
    "DTSTAMP:20270101T000000Z",
    "RECURRENCE-ID;TZID=Europe/Madrid:20270112T093000",
    "DTSTART;TZID=Europe/Madrid:20270112T120000",
    "DTEND;TZID=Europe/Madrid:20270112T121500",
    "SUMMARY:Standup (late)",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:lunch@example.org",
    "DTSTAMP:20270101T000000Z",
    "DTSTART:20270106T130000",
    "DTEND:20270106T140000",
    "SUMMARY:Lunch",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");

  it("updates and removes an organizer's link independently of saved notes", async () => {
    const t = await setup();
    const calendarId = await t.calendarId();
    const read = async (sequence: number, url?: string) => {
      const text = (sequence ? "Changed" : "Agenda") + (url ? "\\n\\nMeeting link: " + url : "");
      const ics = ICS.replace("SUMMARY:Lunch", `SUMMARY:Lunch\r\nSEQUENCE:${sequence}\r\nDESCRIPTION:${text}`);
      await t.client.call("calendar.import", { calendarId, ics });
      const lunch = (await t.range(NOW, NOW + 7 * DAY)).find((i) => i.title === "Lunch")!;
      return t.client.call("calendar.event", { id: lunch.eventId });
    };
    expect(await read(0, "https://zoom.us/j/123")).toMatchObject({ meetingUrl: "https://zoom.us/j/123", notes: "Agenda" });
    expect(await read(1, "https://zoom.us/j/456")).toMatchObject({ meetingUrl: "https://zoom.us/j/456", notes: "Agenda" });
    expect((await read(2))?.meetingUrl).toBeUndefined();
  });

  it("imports a file's events (a series with a changed occurrence, a floating time), the same file twice changing nothing; exports one back", async () => {
    const t = await setup();
    const calendarId = await t.calendarId();
    expect(await t.client.call("calendar.import", { calendarId, ics: ICS })).toEqual({ added: 3, skipped: 0 });
    const read = async () => (await t.range(madrid("2027-01-04T00:00"), madrid("2027-02-01T00:00"))).map((i) => i.title);
    expect(await read()).toEqual(["Standup", "Lunch", "Standup (late)", "Standup"]);
    await t.client.call("calendar.import", { calendarId, ics: ICS });
    expect(await read()).toEqual(["Standup", "Lunch", "Standup (late)", "Standup"]);
    // the same file again: nothing new (Astra review #9)
    expect(await t.client.call("calendar.import", { calendarId, ics: ICS })).toEqual({ added: 0, skipped: 0 });
    // the master alone (an older copy, or a copy without the change): the stored change keeps its slot, never twice
    const masterOnly = ICS.split("BEGIN:VEVENT").filter((part, i) => i !== 2).join("BEGIN:VEVENT");
    await t.client.call("calendar.import", { calendarId, ics: masterOnly.replace("SUMMARY:Standup\r\n", "SUMMARY:Standup\r\nSEQUENCE:1\r\n") });
    expect((await read()).filter((x) => x.startsWith("Standup"))).toEqual(["Standup", "Standup (late)", "Standup"]);
    // an older copy than what's here changes nothing
    const older = await t.client.call("calendar.import", { calendarId, ics: ICS.replace("SUMMARY:Standup\r\n", "SUMMARY:Old standup\r\n") });
    expect(older.added).toBe(0);
    expect(await read()).not.toContain("Old standup");
    await expect(t.client.call("calendar.import", { calendarId, ics: "not a calendar" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // each part against its own copy (Astra round 2 #6): a newer master with an older change takes the master, keeps the change
    const at = (master: number, change: number, late: string) =>
      ICS.replace("SUMMARY:Standup\r\n", `SUMMARY:Standup\r\nSEQUENCE:${master}\r\n`).replace("SUMMARY:Standup (late)\r\n", `SUMMARY:${late}\r\nSEQUENCE:${change}\r\n`);
    await t.client.call("calendar.import", { calendarId, ics: at(2, 2, "Standup (late)") });
    expect(await t.client.call("calendar.import", { calendarId, ics: at(3, 1, "Standup (older)") })).toEqual({ added: 1, skipped: 1 });
    expect((await read()).filter((x) => x.startsWith("Standup"))).toEqual(["Standup", "Standup (late)", "Standup"]);
    const standup = (await t.range(madrid("2027-01-04T00:00"), madrid("2027-01-06T00:00")))[0]!;
    const out = await t.client.call("calendar.export", { id: standup.eventId });
    expect(out.filename).toBe("Standup.ics");
    expect(out.ics).toContain("UID:standup@example.org");
    expect(out.ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=3");
    expect(out.ics).toContain("RECURRENCE-ID");
  });
});

describe("plan 475: Astra's stage 4 review, in the service", () => {
  it("an event never moves onto another calendar's copy of itself (that copy and Undo stay whole)", async () => {
    const t = await setup({ kinds: ["imap", "imap"] });
    const [a, b] = (await t.client.call("calendar.state", {})).calendars.map((c) => c.id);
    const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:same@x\r\nDTSTAMP:20261214T100000Z\r\nDTSTART:20270105T090000Z\r\nDTEND:20270105T100000Z\r\nSUMMARY:Offsite\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    await t.client.call("calendar.import", { calendarId: a!, ics });
    await t.client.call("calendar.import", { calendarId: b!, ics });
    const hits = await t.range(Date.UTC(2027, 0, 5), Date.UTC(2027, 0, 6));
    const inA = hits.find((h) => h.calendarId === a)!, inB = hits.find((h) => h.calendarId === b)!;
    const viewB = (await t.client.call("calendar.event", { id: inB.eventId }))!;
    await t.save({ id: viewB.id, draft: { calendarId: b!, title: viewB.title, start: viewB.start, end: viewB.end, allDay: false, notes: "mine" } });
    const viewA = (await t.client.call("calendar.event", { id: inA.eventId }))!;
    await expect(t.client.call("calendar.save", { id: viewA.id, draft: { calendarId: b!, title: viewA.title, start: viewA.start, end: viewA.end, allDay: false } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await t.client.call("calendar.event", { id: viewB.id })).toMatchObject({ notes: "mine", calendarId: b });
    expect(await t.client.call("calendar.event", { id: viewA.id })).toMatchObject({ calendarId: a });
  });

  it("a changed occurrence keeps its series' email, and names its series", async () => {
    const t = await setup();
    await t.backend.store.sync.ingest([msg({ accountId: t.accounts[0]!, providerMsgId: "m", rfcMessageId: "m@x", subject: "Standup", date: NOW - 3_600_000 })], { applyFilters: false, now: NOW, classifier: null });
    const messageId = (await t.backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "m")!.id as number;
    const series = await t.save({ draft: await t.draft({ repeat: { freq: "daily", interval: 1, count: 3 }, sourceMessageId: messageId }) });
    const [, second] = (await t.range(Date.UTC(2027, 0, 5), Date.UTC(2027, 0, 8))).filter((h) => h.eventId === series.id);
    const view = (await t.client.call("calendar.event", { id: series.id, occurrenceKey: second!.occurrenceKey }))!;
    const changed = await t.save({ id: series.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: { calendarId: view.calendarId, title: "Standup (moved)", start: view.start, end: view.end, allDay: false } });
    expect(changed).toMatchObject({ title: "Standup (moved)", sourceMessageId: messageId, seriesId: series.id });
    expect(series.seriesId).toBeNull();
  });
});

describe("as organizer (plan 475 stage 6)", () => {
  /** the queued sends: who to, the subject, and the calendar alternative's method and text */
  const sends = async (t: Awaited<ReturnType<typeof setup>>) =>
    Promise.all(
      (await t.backend.store.debug.snapshot()).ops
        .filter((x) => x.kind === "send")
        .map(async (x) => JSON.parse((await t.backend.store.ops.get(x.id))!.payload_json) as { from: { email: string }; to: { email: string }[]; subject: string; text: string; calendar?: { method: string; ics: string } }),
    );
  const guests = [
    { email: "Ana@Example.org", name: "Ana Ruiz" },
    { email: "ben@example.org", name: "" },
    { email: "ana@example.org", name: "twice" },
    { email: "sam0@example.com", name: "me" },
    { email: "not an address", name: "" },
  ];
  /** a guest's REPLY, as their mail program sends it */
  const reply = (o: { uid: string; attendee: string; partstat: string; sequence?: number; organizer?: string }) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Guest//EN", "METHOD:REPLY", "BEGIN:VEVENT", `UID:${o.uid}`, "DTSTAMP:20270104T120000Z",
      `SEQUENCE:${o.sequence ?? 0}`, "DTSTART:20270105T080000Z", `ORGANIZER:mailto:${o.organizer ?? "sam0@example.com"}`,
      `ATTENDEE;PARTSTAT=${o.partstat}:mailto:${o.attendee}`, "END:VEVENT", "END:VCALENDAR", "",
    ].join("\r\n");
  const deliverReply = async (t: Awaited<ReturnType<typeof setup>>, id: string, ics: string, from: string) => {
    const bytes = new TextEncoder().encode(ics);
    await t.backend.store.sync.ingest([msg({ accountId: t.accounts[0]!, providerMsgId: id, rfcMessageId: `${id}@x`, subject: "Accepted: Design review", from: { name: "", email: from }, to: [{ name: "Sam", email: "sam0@example.com" }], date: NOW - 60_000, hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: bytes.length, bytes }] })], { applyFilters: false, now: NOW, classifier: null });
    const threadId = (await t.backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === id)!.threadId as number;
    await t.client.call("invitations.read", { threadId });
    await t.backend.invitations.followed();
  };

  it("saving keeps the guests (once each, never the organizer) and tells nobody; Send invitations sends one REQUEST from the account", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests, location: "Room 4", meetingUrl: "https://zoom.us/j/123" }) });
    expect(e).toMatchObject({ organizer: "sam0@example.com", canInvite: true, invites: { state: "unsent", from: "sam0@example.com" } });
    expect(e.attendees).toEqual([
      { email: "ana@example.org", name: "Ana Ruiz", answer: "needsAction" },
      { email: "ben@example.org", name: null, answer: "needsAction" },
    ]);
    expect(await sends(t)).toEqual([]);

    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 1 });
    const [sent] = await sends(t);
    expect(sent).toMatchObject({ from: { email: "sam0@example.com" }, to: [{ email: "ana@example.org" }, { email: "ben@example.org" }], subject: "Invitation: Design review", calendar: { method: "REQUEST" } });
    expect(sent!.text).toContain("Room 4");
    expect(sent!.text).toContain("https://zoom.us/j/123");
    expect(sent!.calendar!.ics).toContain("https://zoom.us/j/123");
    expect(sent!.calendar!.ics).toMatch(/ORGANIZER[^:]*:mailto:sam0@example.com/);
    expect(sent!.calendar!.ics.replace(/\r\n[ \t]/g, "")).toMatch(/ATTENDEE[^:]*RSVP=TRUE[^:]*:mailto:ana@example.org/);
    expect(sent!.calendar!.ics).toContain("SEQUENCE:0");
    expect(sent!.calendar!.ics).not.toContain("VALARM");
    // (in the outbox until the worker sends it)
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "sending" } });
    // as sent: nothing more to send
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 0 });
    expect(await sends(t)).toHaveLength(1);
  });

  it("a change guests see is an update with the next SEQUENCE; a guest taken off gets a CANCEL; a guest added alone keeps the revision", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 2) }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    // the user's own alert isn't the guests': still as sent
    const alerted = await t.save({ id: e.id, draft: await t.draft({ guests: guests.slice(0, 2), alerts: [10] }) });
    expect(alerted.invites).toMatchObject({ state: "sending" });
    const moved = await t.save({ id: e.id, draft: await t.draft({ guests: [guests[0]!, { email: "cleo@example.org", name: "Cleo" }], start: { kind: "zoned", local: "2027-01-05T11:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-05T12:00", zone: "Europe/Madrid" } }) });
    expect(moved.invites).toMatchObject({ state: "changed", sentTo: ["ana@example.org", "ben@example.org"] });
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 2 });
    const [, cancel, update] = await sends(t);
    expect(cancel).toMatchObject({ to: [{ email: "ben@example.org" }], subject: "Cancelled: Design review", calendar: { method: "CANCEL" } });
    expect(update).toMatchObject({ to: [{ email: "ana@example.org" }, { email: "cleo@example.org" }], subject: "Updated invitation: Design review", calendar: { method: "REQUEST" } });
    expect(update!.calendar!.ics).toContain("SEQUENCE:1");
    // a guest added alone: the same revision the others have
    await t.save({ id: e.id, draft: await t.draft({ guests: [guests[0]!, { email: "cleo@example.org", name: "Cleo" }, { email: "dan@example.org", name: "" }], start: moved.start, end: moved.end }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    expect((await sends(t)).at(-1)!.calendar!.ics).toContain("SEQUENCE:1");
  });

  it("delete and tell guests: one CANCEL to everyone it went to, and the event gone", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 2), repeat: { freq: "weekly", interval: 1, count: 4 } }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    expect(await t.client.call("calendar.tellGuests", { id: e.id, cancel: true })).toEqual({ sent: 1 });
    const cancel = (await sends(t)).at(-1)!;
    expect(cancel).toMatchObject({ to: [{ email: "ana@example.org" }, { email: "ben@example.org" }], calendar: { method: "CANCEL" } });
    expect(cancel.calendar!.ics).toContain("SEQUENCE:1");
    // the whole event by its UID, as they were shown it: one VEVENT, no rule
    expect(cancel.calendar!.ics).toContain("STATUS:CANCELLED");
    expect(cancel.calendar!.ics).not.toContain("RRULE:");
    expect(await t.client.call("calendar.event", { id: e.id })).toBeNull();
  });

  it("delete and tell guests on an engine with no formatRange (the phone's Hermes): the cancellation still goes, its times joined (Astra's review of stage 5's phone tab, #7)", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    const day = await t.save({ draft: await t.draft({ title: "Offsite", guests: guests.slice(0, 1), allDay: true, start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-07" } }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    await t.client.call("calendar.tellGuests", { id: day.id });
    const range = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "formatRange")!;
    delete (Intl.DateTimeFormat.prototype as Partial<Intl.DateTimeFormat>).formatRange;
    try {
      expect(await t.client.call("calendar.tellGuests", { id: e.id, cancel: true })).toEqual({ sent: 1 });
      expect(await t.client.call("calendar.tellGuests", { id: day.id, cancel: true })).toEqual({ sent: 1 });
    } finally {
      Object.defineProperty(Intl.DateTimeFormat.prototype, "formatRange", range);
    }
    const [timed, allDay] = (await sends(t)).slice(-2);
    expect(timed!.text).toContain("9:00 AM – Tuesday, January 5, 2027 at 10:00 AM (Europe/Madrid)");
    expect(allDay!.text).toContain("Tuesday, January 5, 2027 – Wednesday, January 6, 2027");
  });

  it("protects another editor and pending invitations, and routes replies past an imported copy", async () => {
    const t = await setup();
    const list = async () => (await t.client.call("calendar.state", {})).calendars;
    const primary = (await list())[0]!;
    await t.client.call("calendar.createCalendar", { id: primary.id, key: primary.createKey!, name: "Club" });
    const child = (await list()).find((c) => c.name === "Club")!;
    const remove = () => t.client.call("calendar.deleteCalendar", { id: child.id, key: child.deleteKey!, name: child.name });
    const other = t.pair("renderer");
    await other.call("calendar.editingCalendars", { ids: [child.id] });
    await expect(remove()).rejects.toThrow(/editing/);
    await other.call("calendar.editingCalendars", { ids: [] });
    other.close();
    const e = await t.save({ draft: await t.draft({ calendarId: child.id, guests: guests.slice(0, 1) }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    await expect(remove()).rejects.toThrow(/pending/);
    const ics = (await sends(t))[0]!.calendar!.ics;
    await t.client.call("calendar.import", { calendarId: primary.id, ics });
    expect(await t.backend.store.calendar.eventsByUid(primary.id, e.uid)).toHaveLength(1);
    await deliverReply(t, "club", reply({ uid: e.uid, attendee: "ana@example.org", partstat: "ACCEPTED" }), "ana@example.org");
    expect((await t.client.call("calendar.event", { id: e.id }))!.attendees[0]!.answer).toBe("accepted");
  });

  it("applies organizer updates and cancellations in the calendar an invitation moved to", async () => {
    const t = await setup();
    const list = async () => (await t.client.call("calendar.state", {})).calendars;
    const primary = (await list())[0]!;
    await t.client.call("calendar.createCalendar", { id: primary.id, key: primary.createKey!, name: "Club" });
    const child = (await list()).find((c) => c.name === "Club")!;
    await t.backend.store.sync.ingest([msg({ accountId: t.accounts[0]!, providerMsgId: "m", rfcMessageId: "m@x", subject: "Standup", date: NOW - 3_600_000 })], { applyFilters: false, now: NOW, classifier: null });
    const messageId = (await t.backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "m")!.id as number;
    const invite = (method: "REQUEST" | "CANCEL", seq: number) => t.backend.calendar.fromInvitation({
      accountId: t.accounts[0]!, method, answer: "accepted", answeredInstance: false, organizer: "ana@example.org", messageId,
      ics: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:${method}\r\nBEGIN:VEVENT\r\nUID:club-invite\r\nDTSTAMP:20270104T130000Z\r\nSEQUENCE:${seq}\r\nDTSTART:20270105T080000Z\r\nDTEND:20270105T090000Z\r\nSUMMARY:Club ${seq}\r\nORGANIZER:mailto:ana@example.org\r\nATTENDEE:mailto:sam0@example.com\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`,
    });
    const read = (id: number) => t.backend.store.calendar.eventsByUid(id, "club-invite");
    await invite("REQUEST", 1);
    const event = (await read(primary.id))[0]!;
    await t.save({ id: event.id, draft: await t.draft({ calendarId: child.id }) });
    await invite("REQUEST", 2);
    expect((await read(child.id))[0]?.title).toBe("Club 2");
    expect(await read(primary.id)).toHaveLength(0);
    await invite("CANCEL", 3);
    expect((await read(child.id))[0]?.status).toBe("cancelled");
  });

  it("a guest's answer, read in the conversation, is kept; one from someone else, or older than what was sent, isn't", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 2) }) });
    const uid = (await t.backend.store.calendar.event(e.id))!.uid;
    // an answer before anything was sent is no answer
    await deliverReply(t, "early", reply({ uid, attendee: "ana@example.org", partstat: "ACCEPTED" }), "ana@example.org");
    expect((await t.client.call("calendar.event", { id: e.id }))!.attendees[0]!.answer).toBe("needsAction");
    await t.client.call("calendar.tellGuests", { id: e.id });
    await deliverReply(t, "ana", reply({ uid, attendee: "ana@example.org", partstat: "ACCEPTED" }), "Ana@example.org");
    // someone answering for Ben
    await deliverReply(t, "spoof", reply({ uid, attendee: "ben@example.org", partstat: "DECLINED" }), "mallory@example.net");
    expect((await t.client.call("calendar.event", { id: e.id }))!.attendees.map((g) => g.answer)).toEqual(["accepted", "needsAction"]);
    // an update moves the revision on: an answer to the old one is out of date
    await t.save({ id: e.id, draft: await t.draft({ guests: guests.slice(0, 2), title: "Design review (2)" }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    await deliverReply(t, "ben-old", reply({ uid, attendee: "ben@example.org", partstat: "DECLINED", sequence: 0 }), "ben@example.org");
    expect((await t.client.call("calendar.event", { id: e.id }))!.attendees[1]!.answer).toBe("needsAction");
    await deliverReply(t, "ben", reply({ uid, attendee: "ben@example.org", partstat: "TENTATIVE", sequence: 1 }), "ben@example.org");
    expect((await t.client.call("calendar.event", { id: e.id }))!.attendees[1]!.answer).toBe("tentative");
  });

  it("a calendar of no IMAP account can't have guests; someone else's invitation keeps its own; an agent sends only at Send level", async () => {
    const lone = await setup({ kinds: ["gmail"] });
    await expect(lone.save({ draft: await lone.draft({ guests: guests.slice(0, 1) }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await lone.save({ draft: await lone.draft({ guests: [] }) })).toMatchObject({ canInvite: false, invites: null });

    const t = await setup();
    const calendarId = await t.calendarId();
    const theirs = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:theirs@x\r\nDTSTAMP:20261214T100000Z\r\nDTSTART:20270105T090000Z\r\nDTEND:20270105T100000Z\r\nSUMMARY:Their meeting\r\nORGANIZER:mailto:ana@example.org\r\nATTENDEE:mailto:sam0@example.com\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    await t.client.call("calendar.import", { calendarId, ics: theirs });
    const hit = (await t.range(Date.UTC(2027, 0, 5), Date.UTC(2027, 0, 6))).find((h) => h.title === "Their meeting")!;
    const view = (await t.client.call("calendar.event", { id: hit.eventId }))!;
    expect(view).toMatchObject({ canInvite: false, invites: null });
    await t.save({ id: view.id, draft: { calendarId, title: view.title, start: view.start, end: view.end, allDay: false, guests: guests.slice(0, 1) } });
    expect(await t.client.call("calendar.event", { id: view.id })).toMatchObject({ organizer: "ana@example.org", attendees: [] });
    await expect(t.client.call("calendar.tellGuests", { id: view.id })).rejects.toMatchObject({ code: "FORBIDDEN" });

    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    await t.client.call("settings.update", { agents: { enabled: true, access: "organize" } });
    const agent = t.pair("mcp");
    await expect(agent.call("calendar.tellGuests", { id: e.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await sends(t)).toEqual([]);
    await t.client.call("settings.update", { agents: { enabled: true, access: "send" } });
    expect(await agent.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 1 });
  });

  it("an event whose invitations went out doesn't move to another account's calendar", async () => {
    const t = await setup({ kinds: ["imap", "imap"] });
    const [, other] = (await t.client.call("calendar.state", {})).calendars.map((c) => c.id);
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    await expect(t.save({ id: e.id, draft: await t.draft({ calendarId: other!, guests: guests.slice(0, 1) }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("Astra's review #3: a send names the revision it showed, and is refused when the event changed since", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    const seen = e.invites!.revision;
    // another window adds a guest
    await t.save({ id: e.id, draft: await t.draft({ guests: guests.slice(0, 2) }) });
    await expect(t.client.call("calendar.tellGuests", { id: e.id, revision: seen })).rejects.toMatchObject({ code: "STALE" });
    expect(await sends(t)).toEqual([]);
    const now = (await t.client.call("calendar.event", { id: e.id }))!.invites!.revision;
    expect(await t.client.call("calendar.tellGuests", { id: e.id, revision: now })).toEqual({ sent: 1 });
  });

  it("Astra's review #4: mail that can't be queued is a send that failed, so sending again sends once", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    const queue = vi.spyOn(t.backend.store.compose, "queueSend").mockRejectedValueOnce(new Error("disk full"));
    await expect(t.client.call("calendar.tellGuests", { id: e.id })).rejects.toBeTruthy();
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "failed", again: true } });
    queue.mockRestore();
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 1 });
    expect(await sends(t)).toHaveLength(1);
  });

  it("Astra's review #5: one occurrence never changes a series' guests; a change to it alone keeps them", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 2), repeat: { freq: "daily", interval: 1, count: 3 } }) });
    const [, second] = (await t.range(Date.UTC(2027, 0, 5), Date.UTC(2027, 0, 8))).filter((h) => h.eventId === e.id);
    const view = (await t.client.call("calendar.event", { id: e.id, occurrenceKey: second!.occurrenceKey }))!;
    const one = { calendarId: view.calendarId, title: "Later", start: view.start, end: view.end, allDay: false };
    await expect(t.client.call("calendar.save", { id: e.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: { ...one, guests: guests.slice(0, 1) } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await t.client.call("calendar.save", { id: e.id, occurrenceKey: second!.occurrenceKey, scope: "this", draft: { ...one, guests: view.attendees.map((g) => ({ email: g.email, name: g.name })) } });
    expect((await t.client.call("calendar.event", { id: e.id }))!.attendees.map((g) => g.email)).toEqual(["ana@example.org", "ben@example.org"]);
  });

  it("Astra's review #6: its own file imported again keeps its guests and what was sent; a copy naming another organizer is left out", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    const uid = (await t.backend.store.calendar.event(e.id))!.uid;
    const file = (organizer: string, seq: number) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20270104T130000Z\r\nSEQUENCE:${seq}\r\nDTSTART:20270105T080000Z\r\nDTEND:20270105T090000Z\r\nSUMMARY:Imported\r\nORGANIZER:mailto:${organizer}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const calendarId = await t.calendarId();
    expect(await t.client.call("calendar.import", { calendarId, ics: file("mallory@example.net", 5) })).toMatchObject({ added: 0 });
    await t.client.call("calendar.import", { calendarId, ics: file("sam0@example.com", 5) });
    const after = (await t.client.call("calendar.event", { id: e.id }))!;
    expect(after).toMatchObject({ title: "Imported", organizer: "sam0@example.com", canInvite: true, attendees: [{ email: "ana@example.org" }] });
    expect(after.invites?.state).toBe("changed");
  });

  it("Astra's review #10: a send that failed says so, and Send again sends it as it was", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    const [op] = (await t.backend.store.debug.snapshot()).ops.filter((x) => x.kind === "send");
    const get = t.backend.store.ops.get.bind(t.backend.store.ops);
    vi.spyOn(t.backend.store.ops, "get").mockImplementation(async (id) => {
      const row = await get(id);
      return row && id === op!.id ? { ...row, state: "failed" } : row;
    });
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "failed" } });
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 1 });
    const [first, again] = await sends(t);
    expect(again!.calendar!.ics.match(/SEQUENCE:\d+/)![0]).toBe(first!.calendar!.ics.match(/SEQUENCE:\d+/)![0]);
  });

  it("Astra's review #11, #12: an event not sent yet moves to another account with its guests; with every guest taken off and told, nothing is left to send", async () => {
    const t = await setup({ kinds: ["imap", "imap"] });
    const [, other] = (await t.client.call("calendar.state", {})).calendars.map((c) => c.id);
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    const moved = await t.save({ id: e.id, draft: await t.draft({ calendarId: other! }) });
    expect(moved).toMatchObject({ organizer: "sam1@example.com", canInvite: true, invites: { state: "unsent", from: "sam1@example.com" }, attendees: [{ email: "ana@example.org" }] });

    await t.client.call("calendar.tellGuests", { id: moved.id });
    const none = await t.save({ id: moved.id, draft: await t.draft({ calendarId: other!, guests: [] }) });
    expect(none.invites).toMatchObject({ state: "changed" });
    expect(await t.client.call("calendar.tellGuests", { id: moved.id })).toEqual({ sent: 1 });
    const retitled = await t.save({ id: moved.id, draft: await t.draft({ calendarId: other!, guests: [], title: "Solo" }) });
    // (the cancellation followed while it's in the outbox: verification #7), then nothing left to tell
    expect(retitled.invites).toMatchObject({ state: "sending" });
    const get = t.backend.store.ops.get.bind(t.backend.store.ops);
    vi.spyOn(t.backend.store.ops, "get").mockImplementation(async (id) => {
      const row = await get(id);
      return row && { ...row, state: "succeeded" };
    });
    expect((await t.client.call("calendar.event", { id: moved.id }))!.invites).toBeNull();
  });

  it("mail claiming to be the organizer never rewrites an event the user organizes", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: guests.slice(0, 1) }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    const uid = (await t.backend.store.calendar.event(e.id))!.uid;
    await t.backend.calendar.fromInvitation({ accountId: t.accounts[0]!, ics: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20270104T130000Z\r\nSEQUENCE:9\r\nDTSTART:20270105T080000Z\r\nDTEND:20270105T090000Z\r\nSUMMARY:Hijacked\r\nORGANIZER:mailto:sam0@example.com\r\nATTENDEE:mailto:sam0@example.com\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`, method: "REQUEST", answer: "accepted", answeredInstance: false, organizer: "sam0@example.com", messageId: 1 });
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ title: "Design review" });
  });
});

describe("Astra's verification of stage 6, in the service", () => {
  const sends = async (t: Awaited<ReturnType<typeof setup>>) =>
    Promise.all(
      (await t.backend.store.debug.snapshot()).ops
        .filter((x) => x.kind === "send")
        .map(async (x) => JSON.parse((await t.backend.store.ops.get(x.id))!.payload_json) as { to: { email: string }[]; subject: string; text: string; calendar?: { method: string; ics: string } }),
    );
  const two = [{ email: "ana@example.org", name: "Ana" }, { email: "ben@example.org", name: "Ben" }];
  /** the outbox's rows as given, through ops.get */
  const opsAs = (t: Awaited<ReturnType<typeof setup>>, change: (row: OpRow) => Partial<OpRow>) => {
    const get = t.backend.store.ops.get.bind(t.backend.store.ops);
    return vi.spyOn(t.backend.store.ops, "get").mockImplementation(async (id) => {
      const row = await get(id);
      return row && { ...row, ...change(row) };
    });
  };

  it("#1, #2: the second message failing to queue is a failed send; Send again sends only it, and Ben, told, never hears of the rename", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    await t.save({ id: e.id, draft: await t.draft({ guests: two.slice(0, 1), title: "Secret plan" }) });
    const real = t.backend.store.compose.queueSend.bind(t.backend.store.compose);
    let calls = 0;
    const queue = vi.spyOn(t.backend.store.compose, "queueSend").mockImplementation(async (c) => {
      if (++calls === 2) throw new Error("disk full");
      return real(c);
    });
    await expect(t.client.call("calendar.tellGuests", { id: e.id })).rejects.toBeTruthy();
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "failed", again: true } });
    queue.mockRestore();
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 1 });
    const all = await sends(t);
    expect(all.map((m) => [m.calendar!.method, m.to.map((a) => a.email)])).toEqual([["REQUEST", ["ana@example.org", "ben@example.org"]], ["CANCEL", ["ben@example.org"]], ["REQUEST", ["ana@example.org"]]]);
    expect(JSON.stringify(all.filter((m) => m.to.some((a) => a.email === "ben@example.org")))).not.toContain("Secret plan");
    // as sent now: nothing more
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 0 });
  });

  it("#2: a send cut off after its message was queued but before that was kept may have gone: it says so, never sent", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    const real = t.backend.store.calendar.writeEvents.bind(t.backend.store.calendar);
    let writes = 0;
    vi.spyOn(t.backend.store.calendar, "writeEvents").mockImplementation(async (saves, remove) => {
      if (++writes === 2) throw new Error("disk full");
      return real(saves, remove);
    });
    await expect(t.client.call("calendar.tellGuests", { id: e.id })).rejects.toBeTruthy();
    expect(await sends(t)).toHaveLength(1);
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "uncertain", again: true } });
  });

  it("#6: a send the server took for only some guests is partial (the Outbox resends to the rest, not Send again); recipients unknown is uncertain", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    const spy = opsAs(t, () => ({ state: "succeeded", send_partial: true }));
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "partial", again: false } });
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 0 });
    spy.mockRestore();
    opsAs(t, () => ({ state: "succeeded", send_recipient_unknown: true }));
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "uncertain" } });
  });

  it("#8: a cancellation file naming another organizer never cancels an event the user organizes; one naming them does", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    const uid = (await t.backend.store.calendar.event(e.id))!.uid;
    const file = (organizer: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:CANCEL\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20270104T130000Z\r\nSEQUENCE:5\r\nDTSTART:20270105T080000Z\r\nORGANIZER:mailto:${organizer}\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const calendarId = await t.calendarId();
    expect(await t.client.call("calendar.import", { calendarId, ics: file("mallory@example.net").replace("METHOD:CANCEL", "METHOD:CAN\r\n CEL") })).toMatchObject({ added: 0 });
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ status: "confirmed" });
    expect(await t.client.call("calendar.import", { calendarId, ics: file("sam0@example.com") })).toMatchObject({ added: 1 });
  });

  it("#9: telling guests of a cancellation names the revision shown: a send elsewhere since (to whom it went) is refused", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    const unsent = (await t.client.call("calendar.event", { id: e.id }))!.invites!.revision;
    await t.client.call("calendar.tellGuests", { id: e.id });
    const sent = (await t.client.call("calendar.event", { id: e.id }))!.invites!.revision;
    expect(sent).not.toBe(unsent);
    await expect(t.client.call("calendar.tellGuests", { id: e.id, cancel: true, revision: unsent })).rejects.toMatchObject({ code: "STALE" });
    expect(await t.client.call("calendar.event", { id: e.id })).not.toBeNull();
    expect(await t.client.call("calendar.tellGuests", { id: e.id, cancel: true, revision: sent })).toEqual({ sent: 1 });
  });
});

describe("Astra's third look at stage 6, in the service", () => {
  const sends = async (t: Awaited<ReturnType<typeof setup>>) =>
    Promise.all(
      (await t.backend.store.debug.snapshot()).ops
        .filter((x) => x.kind === "send")
        .map(async (x) => JSON.parse((await t.backend.store.ops.get(x.id))!.payload_json) as { to: { email: string }[]; subject: string; text: string; calendar?: { method: string; ics: string } }),
    );
  const two = [{ email: "ana@example.org", name: "Ana" }, { email: "ben@example.org", name: "Ben" }];
  /** queueSend refusing its nth call from now */
  const refuse = (t: Awaited<ReturnType<typeof setup>>, nth: number) => {
    const real = t.backend.store.compose.queueSend.bind(t.backend.store.compose);
    let calls = 0;
    return vi.spyOn(t.backend.store.compose, "queueSend").mockImplementation(async (c) => {
      if (++calls === nth) throw new Error("disk full");
      return real(c);
    });
  };

  it("#1: a rename that never went, then Ben taken off: his cancellation says what he saw", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    await t.save({ id: e.id, draft: await t.draft({ guests: two, title: "Secret plan" }) });
    const spy = refuse(t, 1);
    await expect(t.client.call("calendar.tellGuests", { id: e.id })).rejects.toBeTruthy();
    spy.mockRestore();
    await t.save({ id: e.id, draft: await t.draft({ guests: two.slice(0, 1), title: "Secret plan" }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    const toBen = (await sends(t)).filter((m) => m.to.some((a) => a.email === "ben@example.org"));
    expect(toBen.map((m) => m.calendar!.method)).toEqual(["REQUEST", "CANCEL"]);
    expect(JSON.stringify(toBen)).not.toContain("Secret plan");
  });

  it("#6: a whole cancellation that fails partway keeps the event; going again sends only what didn't go, then deletes it", async () => {
    const t = await setup();
    const e = await t.save({ draft: await t.draft({ guests: two }) });
    await t.client.call("calendar.tellGuests", { id: e.id });
    // Ben taken off and his cancellation refused; then the event cancelled, and the second message refused
    await t.save({ id: e.id, draft: await t.draft({ guests: two.slice(0, 1) }) });
    let spy = refuse(t, 1);
    await expect(t.client.call("calendar.tellGuests", { id: e.id })).rejects.toBeTruthy();
    spy.mockRestore();
    const before = (await sends(t)).length;
    spy = refuse(t, 2);
    const revision = (await t.client.call("calendar.event", { id: e.id }))!.invites!.revision;
    await expect(t.client.call("calendar.tellGuests", { id: e.id, cancel: true, revision })).rejects.toBeTruthy();
    spy.mockRestore();
    expect(await t.client.call("calendar.event", { id: e.id })).toMatchObject({ invites: { state: "failed", again: true } });
    // Send again finishes the cancellation: Ana's alone, then the event is gone
    expect(await t.client.call("calendar.tellGuests", { id: e.id })).toEqual({ sent: 1 });
    const after = (await sends(t)).slice(before);
    expect(after.map((m) => [m.calendar!.method, m.to.map((a) => a.email)])).toEqual([["CANCEL", ["ben@example.org"]], ["CANCEL", ["ana@example.org"]]]);
    expect(await t.client.call("calendar.event", { id: e.id })).toBeNull();
  });
});


it("stores Google-style scheduling on a Terno calendar and exports its classification", async () => {
  const t = await setup();
  const repeat = { freq: "monthly" as const, interval: 2, monthly: { week: 1, weekday: 2 }, count: 3 };
  const draft = await t.draft({ repeat, busy: false, visibility: "private", alerts: [0, 25, 40_320] });
  const e = await t.save({ draft });
  expect(e).toMatchObject({ busy: false, visibility: "private", repeat, alerts: draft.alerts });
  const slots = await t.range(NOW, NOW + 160 * DAY);
  expect(slots).toHaveLength(3);
  expect(slots.every((x) => !x.busy)).toBe(true);
  const file = await t.client.call("calendar.export", { id: e.id });
  expect(file.ics).toContain("CLASS:PRIVATE");
  expect(file.ics).toContain("BYDAY=1TU");
  for (const until of ["2027-02-30", "2026-12-31"]) {
    await expect(t.save({ draft: { ...draft, repeat: { ...repeat, count: undefined, until } } })).rejects.toThrow();
  }
  await expect(t.save({ draft: { ...draft, repeat: { ...repeat, until: "2027-02-01" } } })).rejects.toThrow();
});

it("delivers a reminder four weeks before the event without a tight wake loop", async () => {
  const t = await setup();
  const start = { kind: "zoned" as const, local: "2027-02-01T13:00", zone: "UTC" };
  await t.save({ draft: await t.draft({ start, end: { ...start, local: "2027-02-01T14:00" }, alerts: [40_320] }) });
  const handoff = await t.backend.calendar.handOff(10);
  expect(handoff.alerts).toHaveLength(1);
  expect(handoff.alerts[0]).toMatchObject({ at: NOW + H });
});

it("a series rename from an exception keeps the master's privacy, meeting link and reminders", async () => {
  const t = await setup();
  const draft = await t.draft({ repeat: { freq: "daily", interval: 1 }, location: "https://zoom.us/j/888", meetingUrl: "https://zoom.us/j/123", visibility: "private", alerts: [30], emailAlerts: [60] });
  t.backend.calendar.simulateGoogleCalendars([draft.calendarId]);
  const master = await t.save({ draft });
  const first = (await t.range(NOW, NOW + 5 * DAY))[0]!;
  const special = { ...draft, location: null, meetingUrl: "https://zoom.us/j/987", visibility: "public" as const, alerts: [15], emailAlerts: [20] };
  const exception = await t.save({ id: master.id, occurrenceKey: first.occurrenceKey, scope: "this", draft: special });
  await t.save({ id: exception.id, scope: "all", draft: { ...special, title: "Renamed" } });
  expect(await t.client.call("calendar.event", { id: master.id })).toMatchObject({ title: "Renamed", location: "https://zoom.us/j/888", meetingUrl: "https://zoom.us/j/123", visibility: "private", alerts: [30], emailAlerts: [60] });
});

it("keeps email reminders when moving between simulated Google calendars", async () => {
  const t = await setup({ kinds: ["imap", "imap"] });
  const calendars = (await t.client.call("calendar.state", {})).calendars;
  t.backend.calendar.simulateGoogleCalendars(calendars.map((c) => c.id));
  const draft = await t.draft({ alerts: [10], emailAlerts: [60] });
  const e = await t.save({ draft });
  const moved = await t.save({ id: e.id, draft: { ...draft, calendarId: calendars[1]!.id } });
  expect(moved).toMatchObject({ alerts: [10], emailAlerts: [60] });
});

it("starts on the first matching day when setting weekly or monthly patterns", async () => {
  const t = await setup();
  const mondays = await t.save({ draft: await t.draft({ repeat: { freq: "weekly", interval: 1, weekdays: [1], count: 3 } }) });
  expect(mondays.start).toMatchObject({ local: "2027-01-11T09:00:00" });
  expect((await t.range(NOW, NOW + 30 * DAY)).map((e) => new Date(e.startMs).getUTCDay())).toEqual([1, 1, 1]);
  const last = await t.save({ draft: await t.draft({ repeat: { freq: "monthly", interval: 1, monthly: { week: -1, weekday: 2 } } }) });
  expect(last.start).toMatchObject({ local: "2027-01-26T09:00:00" });
});

it("a change of time zone preserves the inclusive last day of a series", async () => {
  const t = await setup();
  const inZone = (zone: string) => t.draft({
    start: { kind: "zoned", local: "2027-01-05T10:00", zone },
    end: { kind: "zoned", local: "2027-01-05T11:00", zone },
    repeat: { freq: "daily", interval: 1, until: "2027-01-10" },
  });
  const e = await t.save({ draft: await inZone("Asia/Tokyo") });
  await t.save({ id: e.id, scope: "all", draft: await inZone("America/New_York") });
  expect(await t.range(NOW, NOW + 10 * DAY)).toHaveLength(6);
});

it("keeps a meeting separate from notes and the room across saves, export and removal", async () => {
  const t = await setup();
  const draft = await t.draft({ location: "Studio B", notes: "Agenda", meetingUrl: "meet.google.com/abc-defg-hij" });
  const { id } = await t.save({ draft });
  const meetingUrl = "https://meet.google.com/abc-defg-hij";
  expect(await t.client.call("calendar.event", { id })).toMatchObject({ meetingUrl, notes: "Agenda", location: "Studio B" });
  const output = await t.client.call("calendar.export", { id });
  expect(output.ics.replace(/\r\n /g, "")).toContain(meetingUrl);
  expect((await t.save({ id, draft: { ...draft, meetingUrl: undefined, title: "Later" } })).meetingUrl).toBe(meetingUrl);
  expect((await t.save({ id, draft: { ...draft, meetingUrl: null } })).meetingUrl).toBeUndefined();
  expect((await t.client.call("calendar.export", { id })).ics).not.toContain(meetingUrl);
  await expect(t.save({ id, draft: { ...draft, notes: "A".repeat(20000) } })).rejects.toMatchObject({ message: "Shorten the notes or meeting link to save this event." });
  await expect(t.save({ id, draft: { ...draft, meetingUrl: "javascript:alert(1)" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

it("splits a counted series atomically, keeps later overrides, and undoes either a split or a cut", async () => {
  const t = await setup();
  const s = await t.save({ draft: await t.draft({ repeat: { freq: "weekly", interval: 1, count: 4 } }) });
  const rows = () => t.range(madrid("2027-01-04T00:00"), madrid("2027-03-01T00:00"));
  const original = await rows();
  const change = async (index: number, scope: "this" | "future", title: string) => {
    const occurrenceKey = original[index]!.occurrenceKey;
    const view = (await t.client.call("calendar.event", { id: s.id, occurrenceKey }))!;
    return t.client.call("calendar.save", { id: s.id, scope, occurrenceKey, draft: await t.draft({ title, start: view.start, end: view.end }) });
  };
  await change(2, "this", "Special");
  const before = await rows();
  const split = await change(1, "future", "Night");
  expect((await rows()).map((x) => x.title)).toEqual(["Design review", "Night", "Special", "Night"]);
  expect(split.event.uid).not.toBe(s.uid);
  await t.client.call("calendar.undo", { token: split.undo });
  expect(await rows()).toEqual(before);
  const cut = await t.client.call("calendar.delete", { id: s.id, scope: "future", occurrenceKey: original[1]!.occurrenceKey });
  expect(await rows()).toHaveLength(1);
  await t.client.call("calendar.undo", { token: cut.undo! });
  expect((await rows()).map((x) => x.title)).toEqual(before.map((x) => x.title));
  await expect(t.client.call("calendar.delete", { id: s.id, scope: "future", occurrenceKey: "20270215T080000Z" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await rows()).toHaveLength(4);
});

it("searches synced notes, guests and locations outside the displayed range, and exports the selected calendar", async () => {
  const t = await setup({ kinds: ["imap", "imap"] });
  const calendarId = await t.calendarId();
  const other = (await t.client.call("calendar.state", {})).calendars[1]!.id;
  const draft = await t.draft({ title: "Review", location: "Café", notes: "special instructions", guests: [{ email: "case@example.org", name: "Case" }] });
  const saved = await t.save({ draft });
  await t.save({ draft: { ...draft, calendarId: other, title: "Private" } });
  const result = await t.client.call("calendar.history", { ids: [calendarId], query: "review cafe special case@example.org" });
  expect(result.matches.map((m) => m.eventId)).toEqual([saved.id]);
  const file = await t.client.call("calendar.exportCalendar", { id: calendarId });
  expect(file.ics).toContain("SUMMARY:Review");
  expect(file.ics).not.toContain("Private");
});

it("moves travel and feedback reservations with an event, restores them on undo, and omits them from exported invitations", async () => {
  const t = await setup();
  const protection = { before: 30, after: 15, kind: "focus" as const, departure: true };
  const first = await t.save({ draft: await t.draft({ protection }) });
  expect(first.protection).toEqual(protection);
  const range = () => t.range(madrid("2027-01-05T00:00"), madrid("2027-01-06T00:00"));
  expect((await range())[0]!.protection).toEqual(protection);
  const later = await t.client.call("calendar.save", { id: first.id, draft: await t.draft({
    start: { kind: "zoned", zone: "Europe/Madrid", local: "2027-01-05T11:00" },
    end: { kind: "zoned", zone: "Europe/Madrid", local: "2027-01-05T12:00" },
  }) });
  expect((await range())[0]).toMatchObject({ protection, startMs: madrid("2027-01-05T11:00") });
  await t.client.call("calendar.undo", { token: later.undo });
  expect((await range())[0]).toMatchObject({ protection, startMs: madrid("2027-01-05T09:00") });
  const { ics } = await t.client.call("calendar.exportCalendar", { id: first.calendarId });
  expect(ics).not.toMatch(/focus|departure|VALARM|protection/i);
});

it("keeps the selected exception's private details off the new master and rejects incompatible BYDAY moves", async () => {
  const t = await setup();
  const s = await t.save({ draft: await t.draft({ repeat: { freq: "weekly", interval: 1, weekdays: [2], count: 4 } }) });
  const rows = () => t.range(madrid("2027-01-04T00:00"), madrid("2027-03-01T00:00"));
  const occurrenceKey = (await rows())[1]!.occurrenceKey;
  const move = await t.draft({ start: { kind: "zoned", zone: "Europe/Madrid", local: "2027-01-13T09:00" },
    end: { kind: "zoned", zone: "Europe/Madrid", local: "2027-01-13T11:00" }, location: "Only here", alerts: [25] });
  await expect(t.client.call("calendar.save", { id: s.id, scope: "future", occurrenceKey, draft: move })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  const changed = await t.client.call("calendar.save", { id: s.id, scope: "this", occurrenceKey, draft: move });
  await t.client.call("calendar.save", { id: changed.event.id, scope: "future", occurrenceKey, draft: { ...move, title: "Later" } });
  const result = await rows();
  expect(result.map((x) => x.title)).toEqual(["Design review", "Later", "Later", "Later"]);
  expect(result[1]!.location).toBe("Only here");
  expect(result[2]!.location).toBe(result[0]!.location);
  expect(result[2]!.endMs - result[2]!.startMs).toBe(result[0]!.endMs - result[0]!.startMs);
  expect((await t.client.call("calendar.event", { id: result[2]!.eventId }))?.alerts).not.toContain(25);
});

it("publishes only busy occurrences and preserves private buffers on reimport", async () => {
  const t = await setup();
  const protection = { before: 30, after: 15, kind: "focus" as const, departure: true };
  const s = await t.save({ draft: await t.draft({ protection, repeat: { freq: "daily", interval: 1, count: 3 }, notes: "private" }) });
  const rows = await t.range(NOW, NOW + 7 * 86400000);
  const second = rows[1]!;
  const view = (await t.client.call("calendar.event", { id: s.id, occurrenceKey: second.occurrenceKey }))!;
  await t.client.call("calendar.save", { id: s.id, scope: "this", occurrenceKey: second.occurrenceKey,
    draft: await t.draft({ start: view.start, end: view.end, busy: false }) });
  await t.client.call("calendar.delete", { id: s.id, scope: "this", occurrenceKey: rows[2]!.occurrenceKey });
  const { ics } = await t.client.call("calendar.exportCalendar", { id: s.calendarId, roster: true });
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain("DTSTART:20270105T073000Z");
  expect(ics).toContain("DTEND:20270105T091500Z");
  const copy = await setup();
  await copy.client.call("calendar.import", { calendarId: await copy.calendarId(), ics });
  expect(await copy.range(NOW, NOW + 7 * 86400000)).toMatchObject([{ startMs: Date.UTC(2027, 0, 5, 7, 30), endMs: Date.UTC(2027, 0, 5, 9, 15) }]);
  expect(ics).not.toMatch(/private|Design review|ORGANIZER|ATTENDEE|VALARM|RRULE|EXDATE|RECURRENCE-ID/);
  const file = await t.client.call("calendar.exportCalendar", { id: s.calendarId });
  await t.client.call("calendar.import", { calendarId: s.calendarId, ics: file.ics.replace(/SEQUENCE:\d+/g, "SEQUENCE:10").replace("Design review", "Revised") });
  expect((await t.client.call("calendar.event", { id: s.id }))?.protection).toEqual(protection);
});

it("continues a bounded history search without losing rows, and expires superseded cursors", async () => {
  const t = await setup();
  const ids = [await t.calendarId()];
  for (let i = 0; i < 26; i++) await t.save({ draft: await t.draft({ title: "Note " + i }) });
  const search = (cursor?: string) => t.client.call("calendar.history", { ids, query: "note", continuation: cursor });
  const first = await search();
  expect(first.matches).toHaveLength(25);
  expect(first.cursor).toBeTruthy();
  const last = await search(first.cursor);
  expect(last.matches).toHaveLength(1);
  expect(new Set([...first.matches, ...last.matches].map((m) => m.eventId)).size).toBe(26);
  const again = await search();
  await search();
  await expect(search(again.cursor)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

it("keeps the last good subscription through a failed refresh and never exposes its address in state", async () => {
  const t = await setup();
  const parentId = await t.calendarId();
  let body = ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Shifts", "BEGIN:VEVENT", "UID:roster", "DTSTART:20270105T080000Z",
    "DTEND:20270105T090000Z", "SUMMARY:Day shift", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const request = vi.spyOn(t.backend.net, "fetchFor").mockImplementation((purpose) => {
    expect(purpose).toBe("calendar-feed");
    return async () => new Response(body);
  });
  try {
    const query = { parentId, url: "https://feed.example.test/roster.ics" };
    await t.client.call("calendar.subscribe", query);
    const state = await t.client.call("calendar.state", {});
    const feed = state.calendars.find((c) => c.source === "feed")!;
    await t.backend.calendar.accountsChanged();
    expect((await t.client.call("calendar.state", {})).calendars.some((c) => c.id === feed.id)).toBe(true);
    // under "Shared and subscribed", after the account's own calendars (plan 534)
    expect(state.calendars.map((c) => [c.name, c.shared])).toEqual([["Sam", undefined], ["Shifts", true]]);
    expect(feed).toMatchObject({ name: "Shifts", writable: false, feedCheckedAt: NOW });
    expect(JSON.stringify(state)).not.toContain(query.url);
    const rows = () => t.range(NOW, NOW + 7 * 86400000);
    expect((await rows()).map((e) => e.title)).toEqual(["Day shift"]);
    const original = body;
    body = "BEGIN:VCALENDAR";
    await expect(t.client.call("calendar.refreshFeed", { id: feed.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await rows()).map((e) => e.title)).toEqual(["Day shift"]);
    body = original.replace("SUMMARY", "RRULE:FREQ=SECONDLY;INTERVAL=86400;COUNT=5\r\nSUMMARY");
    await expect(t.client.call("calendar.refreshFeed", { id: feed.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await rows()).map((e) => e.title)).toEqual(["Day shift"]);
    body = original.replace("Day shift", "Early shift");
    await t.client.call("calendar.refreshFeed", { id: feed.id });
    expect((await rows()).map((e) => e.title)).toEqual(["Early shift"]);
    await t.client.call("calendar.deleteCalendar", { id: feed.id, key: feed.deleteKey!, name: feed.name });
    expect(await rows()).toEqual([]);
  } finally { request.mockRestore(); }
});

it("shares only explicit public shift titles and times, respecting private exceptions and cancellations", async () => {
  const t = await setup();
  const draft = await t.draft({ title: "Pier crew", visibility: "public", notes: "call sheet",
    location: "West dock", protection: { before: 30, after: 15, kind: "focus", departure: true },
    repeat: { freq: "daily", interval: 1, count: 3 } });
  const s = await t.save({ draft });
  const rows = await t.range(NOW, NOW + 7 * 86400000);
  const occurrenceKey = rows[1]!.occurrenceKey;
  const view = (await t.client.call("calendar.event", { id: s.id, occurrenceKey }))!;
  await t.client.call("calendar.save", { id: s.id, scope: "this", occurrenceKey,
    draft: { ...draft, start: view.start, end: view.end, title: "Private swap", visibility: "private", busy: false } });
  await t.client.call("calendar.delete", { id: s.id, scope: "this", occurrenceKey: rows[2]!.occurrenceKey });
  await t.save({ draft: await t.draft({ title: "Unmarked" }) });
  const { ics } = await t.client.call("calendar.exportCalendar", { id: s.calendarId, roster: "public" });
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain("SUMMARY:Pier crew");
  const schedule = (locations: boolean) => t.client.call("calendar.export", { id: s.id, schedule: { at: rows[1]!.startMs, locations } });
  const limited = await schedule(false);
  expect(limited.ics).not.toMatch(/STATUS:TENTATIVE|TRANSP:TRANSPARENT/);
  expect(limited.schedule).toMatchObject([{ title: "Pier crew", nonpublic: false }, { title: "Private swap", nonpublic: true }]);
  expect(limited.ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(limited.ics).not.toMatch(/RRULE|RECURRENCE-ID|LOCATION|Unmarked|call sheet|VALARM|ATTENDEE|ORGANIZER/);
  const withPlace = await schedule(true);
  expect(withPlace.ics).toContain("LOCATION:West dock");
  expect(withPlace.ics).not.toContain("call sheet");
  expect(ics).toContain("DTSTART:20270105T080000Z");
  expect(ics).toContain("DTEND:20270105T090000Z");
  expect(ics).not.toMatch(/West dock|Private swap|Unmarked|call sheet|ORGANIZER|ATTENDEE|VALARM|RRULE|EXDATE|RECURRENCE-ID/);
});

it("keeps public tentative all-day shifts through the organizer’s local evening", async () => {
  const clock = { now: new Date(2027, 0, 4, 23, 45).getTime() };
  const t = await setup({ clock });
  const id = await t.calendarId();
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:crew", "CLASS:PUBLIC", "SUMMARY:Late shift",
    "DTSTART;VALUE=DATE:20270104", "DTEND;VALUE=DATE:20270105", "STATUS:TENTATIVE", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  await t.client.call("calendar.import", { calendarId: id, ics });
  const file = await t.client.call("calendar.exportCalendar", { id, roster: "public" });
  expect(file.ics).toContain("DTSTART;VALUE=DATE:20270104");
  expect(file.ics).toContain("STATUS:TENTATIVE");
  clock.now = new Date(2027, 0, 5, 0, 15).getTime();
  expect((await t.client.call("calendar.exportCalendar", { id, roster: "public" })).ics).not.toContain("Late shift");
});

it("undo steps through consecutive edits made at different times without accepting intervening writes", async () => {
  const clock = { now: NOW };
  const t = await setup({ clock });
  const draft = await t.draft();
  const { id } = await t.save({ draft });
  const change = async (title: string) => {
    clock.now += 1000;
    return (await t.client.call("calendar.save", { id, draft: { ...draft, title } })).undo;
  };
  const earlier = await change("First");
  const later = await change("Second");
  clock.now += 1000;
  expect(await t.client.call("calendar.undo", { token: later })).toBe(true);
  expect(await t.client.call("calendar.undo", { token: earlier })).toBe(true);
  expect((await t.client.call("calendar.event", { id }))?.title).toBe(draft.title);
  const stale = await change("Third");
  await change("Fourth");
  expect(await t.client.call("calendar.undo", { token: stale })).toBe(false);
});

it("undo follows the original event through a deletion and two earlier edits", async () => {
  const clock = { now: NOW };
  const t = await setup({ clock });
  const draft = await t.draft();
  const { id } = await t.save({ draft });
  const edit = (title: string) => t.client.call("calendar.save", { id, draft: { ...draft, title } });
  const first = await edit("Morning");
  const second = await edit("Afternoon");
  const deleted = await t.client.call("calendar.delete", { id });
  for (const token of [deleted.undo!, second.undo, first.undo]) {
    clock.now += 1000;
    expect(await t.client.call("calendar.undo", { token })).toBe(true);
  }
});

it("undoes alert, calendar and time in order across two calendars", async () => {
  const clock = { now: NOW };
  const t = await setup({ clock, kinds: ["imap", "imap"] });
  const [a, b] = (await t.client.call("calendar.state", {})).calendars;
  const original = await t.draft({ calendarId: a!.id });
  const stored = await t.save({ draft: original });
  let id = stored.id;
  const timed = { ...original, end: { ...original.end, local: "2027-01-05T10:30" } };
  const moved = { ...timed, calendarId: b!.id };
  const stack: string[] = [];
  for (const draft of [timed, moved, { ...moved, alerts: [10] }]) {
    clock.now += 1000;
    const saved = await t.client.call("calendar.save", { id, draft });
    id = saved.event.id;
    stack.push(saved.undo);
  }
  for (const token of stack.reverse()) {
    clock.now += 1000;
    expect(await t.client.call("calendar.undo", { token })).toBe(true);
  }
  const [back] = await t.range(NOW, NOW + 7 * DAY);
  expect(await t.client.call("calendar.event", { id: back!.eventId })).toMatchObject({ calendarId: stored.calendarId, start: stored.start, end: stored.end, alerts: [] });
});
