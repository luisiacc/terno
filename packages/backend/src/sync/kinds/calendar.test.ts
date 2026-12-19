/**
 * Plan 475 stage 5: the Terno calendar between two devices on one Terno account, one on SQLite and one on IndexedDB (the
 * web's), each a real backend whose calendar records and applies through its own engine, against the fake share server.
 */
import "fake-indexeddb/auto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CalendarEventDraft } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { IdbMailStore } from "@terno/idb";
import { msg } from "@terno/store/conformance";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
import { inputOf, withInstances } from "../../calendar/family";
import { calendarMetaScope, calendarScope } from "../devices";
import { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { ACCOUNT, access, shareKeys, yieldTurn } from "../testing/fixtures";
import { ShareTransport, TimeSync } from "../transport";
import { CAL_ACK_KIND, CAL_EVENT_KIND, CAL_KIND } from "./calendar";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Kind = "SQL" | "IndexedDB";
const ANA = "ana@example.com";
const SCOPE = calendarScope(ACCOUNT);
const DAY = 86_400_000;
/** a day a few days ahead, as the editor writes a time there */
const day = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);

async function device(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, install: string, kind: Kind, o: { accounts?: string[]; members?: { list: string[] } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-calsync-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const store = kind === "IndexedDB" ? await IdbMailStore.open({ name: crypto.randomUUID(), factory: indexedDB, instantSearch: false, platform }) : undefined;
  const backend = new Backend({ dbPath: join(dir, "m.db"), store, platform: store ? platform : undefined, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, now: Date.now, log: () => {} });
  await backend.store.ready;
  await backend.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: `w-${install}`, origin: "renderer" });
  const client = new RpcClient(c);
  for (const email of o.accounts ?? [ANA]) await backend.store.accounts.create({ kind: "imap", email, displayName: email, color: "brown", now: 0 });
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
  }
  share.devices.set(install, { addedAt: share.now(), seenAt: null });
  const members = o.members ?? { list: ["inst_aaaaaaaa", "inst_bbbbbbbb"] };
  // the Terno account Devices holds, and its devices as last listed
  vi.spyOn(backend.devices, "account").mockReturnValue(ACCOUNT);
  vi.spyOn(backend.devices, "memberIds").mockImplementation(() => members.list);
  const time = new TimeSync();
  const acc = access(share, install);
  const sync = backend.calendarSync;
  let engine: RecordsEngine | null = null;
  /** the calendar's engine Devices would run (Pro, paired, Calendar on); a new one each time, as Devices makes */
  const on = async () => {
    const e = new RecordsEngine({
      acct: SCOPE,
      installId: install,
      epoch: share.epoch,
      keys,
      store: backend.store.syncRecords,
      registry: sync.registry,
      time,
      transport: async () => new ShareTransport(acc, time, () => {}),
      heldAccounts: async () => [],
      stopped: () => {},
      held: (r) => sync.held(r),
      pulled: () => sync.pulled(),
      now: Date.now,
      yieldTurn,
      log: () => {},
    });
    engine = e;
    await sync.running(e);
    await e.start();
    await e.settled();
    return e;
  };
  /** Calendar off here (or syncing stopped): its engine stops, what it would do waits */
  const off = async () => {
    engine?.stop();
    engine = null;
    await sync.running(null);
  };
  cleanups.push(async () => {
    engine?.stop();
    client.close();
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await client.call("settings.update", { calendarEnabled: true });
  const calendarId = async () => (await client.call("calendar.state", {})).calendars.find((x) => x.source === "local")!.id;
  const draft = async (d: Partial<CalendarEventDraft> = {}): Promise<CalendarEventDraft> => ({
    calendarId: await calendarId(),
    title: "Design review",
    start: { kind: "zoned", local: `${day}T09:00`, zone: "Europe/Madrid" },
    end: { kind: "zoned", local: `${day}T10:00`, zone: "Europe/Madrid" },
    allDay: false,
    ...d,
  });
  /** what this device's own changes recorded, pushed */
  const send = async () => {
    await backend.calendar.serial(async () => {});
    await vi.waitFor(async () => expect([...(await backend.store.syncRecords.state.all(calendarMetaScope(ACCOUNT))).keys()].filter((k) => k.startsWith("d:"))).toEqual([]));
    await engine!.push();
    await vi.waitFor(async () => expect(await backend.store.syncRecords.outbox.count(SCOPE)).toBe(0));
  };
  /** another device's changes, pulled and applied */
  const pull = async () => {
    await engine!.pull();
    await backend.calendar.serial(async () => {});
  };
  /** the events showing, by title */
  const titles = async () => {
    const hits = await client.call("calendar.range", { fromMs: Date.now() - DAY, toMs: Date.now() + 30 * DAY });
    return [...new Set(hits.map((h) => h.title))].sort();
  };
  const eventId = async (title: string) => (await client.call("calendar.range", { fromMs: Date.now() - DAY, toMs: Date.now() + 30 * DAY })).find((h) => h.title === title)!.eventId;
  return { backend, client, store: backend.store, sync, on, off, send, pull, draft, titles, eventId, calendarId, engine: () => engine!, members };
}

/** two devices with the same IMAP account, both syncing, A on SQLite and B on IndexedDB */
async function two(o: { b?: string[]; members?: { list: string[] } } = {}) {
  const share = new FakeShare();
  const keys = await shareKeys();
  const A = await device(share, keys, "inst_aaaaaaaa", "SQL", { members: o.members });
  const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB", { accounts: o.b, members: o.members });
  await A.on();
  await A.send();
  await B.on();
  await B.send();
  await A.pull();
  return { share, keys, A, B };
}

const revisions = (share: FakeShare, kind = CAL_EVENT_KIND) => share.ofKind(kind).length;

describe("plan 475 stage 5: the Terno calendar between a SQLite device and an IndexedDB one", () => {
  it("syncs a secondary and its removal independently of the account default", async () => {
    const { A, B } = await two();
    const calendars = async (d: typeof A) => (await d.client.call("calendar.state", {})).calendars;
    const parent = (await calendars(A))[0]!;
    const target = { id: parent.id, key: parent.createKey!, name: "Travel" };
    await expect(A.client.call("calendar.createCalendar", { ...target, name: " " })).rejects.toThrow();
    await expect(A.client.call("calendar.deleteCalendar", { ...target, name: parent.name })).rejects.toThrow();
    await A.client.call("calendar.createCalendar", target);
    await A.send();
    await B.pull();
    const child = (await calendars(B)).find((c) => c.name === target.name)!;
    expect(child).toMatchObject({ primary: false, accountId: (await calendars(B))[0]!.accountId });
    const remove = { id: child.id, key: child.deleteKey!, name: child.name };
    await B.client.call("calendar.save", { draft: { ...await B.draft(), calendarId: child.id } });
    await B.send();
    await A.pull();
    expect(await A.titles()).toContain("Design review");
    await expect(B.client.call("calendar.deleteCalendar", { ...remove, key: parent.createKey! })).rejects.toThrow();
    await expect(B.client.call("calendar.deleteCalendar", { ...remove, name: "Old" })).rejects.toThrow();
    await B.off();
    await B.client.call("calendar.deleteCalendar", remove);
    await B.on();
    await B.send();
    const delivery = vi.spyOn(A.backend.calendar, "pendingInvitation").mockResolvedValue(true);
    await A.pull();
    expect(await A.titles()).toContain("Design review");
    expect(delivery).toHaveBeenCalled();
    delivery.mockRestore();
    await A.pull();
    expect(await calendars(A)).toEqual([parent]);
    expect(await A.titles()).toEqual([]);
  });

  it("the Terno calendar of one address is one on both (its id is the address); an event made, changed and deleted on one follows on the other", async () => {
    const { share, A, B } = await two();
    // one calendar each, the same one; B joined after A, so the name it made isn't recorded over the account's (Astra's review, 10)
    expect((await A.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local")).toHaveLength(1);
    expect((await B.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local").map((c) => c.name)).toEqual([ANA]);
    expect(revisions(share, CAL_KIND)).toBe(1);
    const made = (await A.client.call("calendar.save", { draft: await A.draft({ notes: "Agenda", alerts: [10] }) })).event;
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual(["Design review"]);
    const onB = await B.client.call("calendar.event", { id: await B.eventId("Design review") });
    expect(onB).toMatchObject({ uid: made.uid, notes: "Agenda", alerts: [10], start: made.start, deviceConflict: null });
    await B.client.call("calendar.save", { id: onB!.id, draft: { ...(await B.draft()), title: "Design review (moved)" } });
    await B.send();
    await A.pull();
    expect(await A.titles()).toEqual(["Design review (moved)"]);
    await A.client.call("calendar.delete", { id: made.id });
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual([]);
    // a calendar renamed follows too
    await B.client.call("calendar.updateCalendar", { id: await B.calendarId(), name: "Ana's" });
    await B.send();
    await A.pull();
    expect((await A.client.call("calendar.state", {})).calendars.find((c) => c.source === "local")!.name).toBe("Ana's");
  });

  it("Codex revision 5: an event changed on both while apart keeps both, each device showing its own and asking; the pick goes everywhere", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    const onB = await B.eventId("Design review");
    // B's Calendar off (or offline): its change waits
    await B.off();
    await B.client.call("calendar.save", { id: onB, draft: { ...(await B.draft()), title: "Review with Sam" } });
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Review with Lee" } });
    await A.send();
    // on again: B's change is recorded before A's is applied, so neither replaces the other
    await B.on();
    await B.send();
    await B.pull();
    await A.pull();
    expect(await B.titles()).toEqual(["Review with Sam"]);
    expect(await A.titles()).toEqual(["Review with Lee"]);
    expect((await B.client.call("calendar.event", { id: onB }))!.deviceConflict).toBe("changed");
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBe("changed");
    // B takes A's: both show it, and neither asks again
    await B.client.call("calendar.resolve", { id: onB, keep: "theirs" });
    expect(await B.titles()).toEqual(["Review with Lee"]);
    await B.send();
    await A.pull();
    expect(await A.titles()).toEqual(["Review with Lee"]);
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBeNull();
    expect((await B.client.call("calendar.event", { id: onB }))!.deviceConflict).toBeNull();
  });

  it("a deletion here against a change there: the change shows on both, each asking; Keep mine deletes it everywhere", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    await B.off();
    await B.client.call("calendar.save", { id: await B.eventId("Design review"), draft: { ...(await B.draft()), title: "Kept on B" } });
    await A.client.call("calendar.delete", { id: made.id });
    await A.send();
    await B.on();
    await B.send();
    await A.pull();
    // A deleted it, B changed it: A shows B's change, saying it deleted it here; B shows its own, saying it went on A
    expect(await A.titles()).toEqual(["Kept on B"]);
    const onA = await A.eventId("Kept on B");
    const shown = (await A.client.call("calendar.event", { id: onA }))!;
    expect(shown.deviceConflict).toBe("deletedHere");
    expect((await B.client.call("calendar.event", { id: await B.eventId("Kept on B") }))!.deviceConflict).toBe("deleted");
    // settled again with the same two (saved unchanged here): the sides stay, the deletion still A's own
    await A.client.call("calendar.save", { id: onA, draft: { calendarId: shown.calendarId, title: shown.title, start: shown.start, end: shown.end, allDay: shown.allDay } });
    await A.send();
    expect((await A.client.call("calendar.event", { id: onA }))!.deviceConflict).toBe("deletedHere");
    await A.client.call("calendar.resolve", { id: onA, keep: "mine" });
    expect(await A.titles()).toEqual([]);
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual([]);
  });

  it("the same change made on both while apart is one: nothing to ask", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    await B.off();
    await B.client.call("calendar.save", { id: await B.eventId("Design review"), draft: { ...(await B.draft()), title: "Same" } });
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Same" } });
    await A.send();
    await B.on();
    await B.send();
    await A.pull();
    await B.pull();
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBeNull();
    expect((await B.client.call("calendar.event", { id: await B.eventId("Same") }))!.deviceConflict).toBeNull();
  });

  it("events made before syncing started go up at its first start; a calendar for an address with no account here is kept unbound, and bound once the account is added", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await device(share, keys, "inst_aaaaaaaa", "SQL", { accounts: [ANA, "ana@work.example"] });
    const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB");
    const work = (await A.client.call("calendar.state", {})).calendars.find((c) => c.name === "ana@work.example")!;
    await A.client.call("calendar.save", { draft: await A.draft({ calendarId: work.id, title: "Offsite" }) });
    await A.on();
    await A.send();
    await B.on();
    await B.pull();
    const onB = (await B.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local");
    expect(onB.map((c) => [c.name, c.accountId])).toEqual([
      [ANA, expect.any(Number)],
      ["ana@work.example", null],
    ]);
    expect(await B.titles()).toEqual(["Offsite"]);
    // the account added on B: its Terno calendar is the one it has, not a second
    await B.store.accounts.create({ kind: "imap", email: "ana@work.example", displayName: "Ana", color: "brown", now: 0 });
    await B.backend.calendar.accountsChanged();
    const after = (await B.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local");
    expect(after).toHaveLength(2);
    expect(after.find((c) => c.name === "ana@work.example")!.accountId).toEqual(expect.any(Number));
  });

  it("the same event on both before either synced (one invitation file, imported twice) is kept twice when they differ: neither silently wins", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await device(share, keys, "inst_aaaaaaaa", "SQL");
    const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB");
    const ics = (summary: string) =>
      ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t//EN", "BEGIN:VEVENT", "UID:offsite-2027@example.com", "DTSTAMP:20270101T000000Z", `DTSTART:${day.replace(/-/g, "")}T090000Z`, `DTEND:${day.replace(/-/g, "")}T100000Z`, `SUMMARY:${summary}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    await A.client.call("calendar.import", { calendarId: await A.calendarId(), ics: ics("Offsite") });
    await B.client.call("calendar.import", { calendarId: await B.calendarId(), ics: ics("Offsite (moved)") });
    await A.on();
    await A.send();
    await B.on();
    await B.send();
    await A.pull();
    expect(await A.titles()).toEqual(["Offsite"]);
    expect(await B.titles()).toEqual(["Offsite (moved)"]);
    expect((await A.client.call("calendar.event", { id: await A.eventId("Offsite") }))!.deviceConflict).toBe("changed");
    expect((await B.client.call("calendar.event", { id: await B.eventId("Offsite (moved)") }))!.deviceConflict).toBe("changed");
  });

  it("only Terno's own calendars sync: a provider's calendar and its events never become records", async () => {
    const { share, A } = await two();
    const tracked = A.sync.track(() => A.store.calendar);
    const google = await tracked.createCalendar({ syncId: "g-1", accountId: null, source: "google", remoteId: "ana@example.com", name: "Google", now: Date.now() });
    await tracked.saveEvent({ syncId: "ge-1", calendarId: google.id, uid: "g-uid", start: { kind: "date", date: day }, end: { kind: "date", date: day }, allDay: true, firstMs: Date.parse(day), title: "Provider's", now: Date.now() }, [], null);
    await A.send();
    expect(revisions(share, CAL_KIND)).toBe(1);
    expect(revisions(share)).toBe(0);
  });

  it("a superseded revision goes once every other device has acknowledged past it; a device that hasn't holds it", async () => {
    const members = { list: ["inst_aaaaaaaa", "inst_bbbbbbbb", "inst_cccccccc"] };
    const { A, B } = await two({ members });
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Second" } });
    await A.send();
    await B.pull();
    const gone = async (d: typeof A) => (await d.store.syncRecords.listByKind(SCOPE, CAL_EVENT_KIND, null, 50)).filter((r) => (JSON.parse(r.value) as { gone?: boolean }).gone === true).length;
    // C (a third device) hasn't acknowledged: nothing goes
    await B.backend.calendar.serial(async () => {});
    await new Promise((r) => setTimeout(r, 50));
    expect(await gone(B)).toBe(0);
    // C gone from the account: B marks the first revision superseded at its next pull, and A takes the mark
    members.list = ["inst_aaaaaaaa", "inst_bbbbbbbb"];
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Third" } });
    await A.send();
    await B.pull();
    await vi.waitFor(async () => expect(await gone(B)).toBe(2));
    await B.send();
    await A.pull();
    expect(await gone(A)).toBe(2);
    // what shows is unchanged on both, and nothing is told apart
    expect(await A.titles()).toEqual(["Third"]);
    expect(await B.titles()).toEqual(["Third"]);
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBeNull();
    // …nor kept as told apart: a superseded revision is never a tip again
    for (const d of [A, B]) expect([...(await d.store.syncRecords.state.all(calendarMetaScope(ACCOUNT))).keys()].filter((k) => k.startsWith("c:"))).toEqual([]);
    // each device acknowledged what it pulled
    expect((await A.store.syncRecords.listByKind(SCOPE, CAL_ACK_KIND, null, 10)).map((r) => r.key).sort()).toEqual(["inst_aaaaaaaa", "inst_bbbbbbbb"]);
  });

  it("the calendar's room full: the change is held and said in Settings, never dropped; Try again sends it once there's room", async () => {
    const { share, A, B } = await two();
    share.calendarBytes = 1;
    await A.client.call("calendar.save", { draft: await A.draft({ title: "Held" }) });
    await vi.waitFor(async () => expect([...(await A.store.syncRecords.state.all(calendarMetaScope(ACCOUNT))).keys()].filter((k) => k.startsWith("d:"))).toEqual([]));
    await A.engine().push();
    // held, still queued (this device's acknowledgement with it: the room is the calendar's)
    const said = await vi.waitFor(async () => {
      const sync = (await A.client.call("calendar.state", {})).sync;
      expect(sync?.full).toBe(true);
      return sync!;
    });
    expect(await A.store.syncRecords.outbox.count(SCOPE)).toBe(said.held);
    expect((await A.store.syncRecords.outbox.next(SCOPE, 10)).map((e) => e.kind)).toContain(CAL_EVENT_KIND);
    share.calendarBytes = 16 * 1024 * 1024;
    await A.client.call("calendar.retrySync", {});
    await vi.waitFor(async () => expect(await A.store.syncRecords.outbox.count(SCOPE)).toBe(0));
    expect((await A.client.call("calendar.state", {})).sync).toBeUndefined();
    await B.pull();
    expect(await B.titles()).toEqual(["Held"]);
  });
});

/** what a device's calendar sync keeps, by prefix */
const metaKeys = async (d: { store: Backend["store"] }, prefix: string) => [...(await d.store.syncRecords.state.all(calendarMetaScope(ACCOUNT))).keys()].filter((k) => k.startsWith(prefix));
/** the event revisions a device's mirror holds: superseded ones (`gone`) and the rest */
const mirrored = async (d: { store: Backend["store"] }) => {
  const rows = await d.store.syncRecords.listByKind(SCOPE, CAL_EVENT_KIND, null, 100);
  return { gone: rows.filter((r) => (JSON.parse(r.value) as { gone?: boolean }).gone === true), live: rows.filter((r) => (JSON.parse(r.value) as { gone?: boolean }).gone !== true) };
};

/** an event changed on both while apart (B's Calendar off): A shows "Review with Lee", B "Review with Sam", each asking */
async function changedApart() {
  const t = await two();
  const { A, B } = t;
  const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
  await A.send();
  await B.pull();
  const onB = await B.eventId("Design review");
  await B.off();
  await B.client.call("calendar.save", { id: onB, draft: { ...(await B.draft()), title: "Review with Sam" } });
  await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Review with Lee" } });
  await A.send();
  await B.on();
  await B.send();
  await B.pull();
  await A.pull();
  expect((await B.client.call("calendar.event", { id: onB }))!.deviceConflict).toBe("changed");
  return { ...t, made, onB };
}

describe("plan 475 stage 5, Astra's review of the device sync", () => {
  it("1: Calendar stopped while a pulled slice waits for the calendar's turn: nothing of it is kept, so it's applied when syncing runs again", async () => {
    const { A, B } = await two();
    await A.client.call("calendar.save", { draft: await A.draft({ title: "Waited" }) });
    await A.send();
    // the calendar busy with a write of its own while B's pull brings A's event
    let release!: () => void;
    const busy = B.backend.calendar.serial(() => new Promise<void>((r) => (release = r)));
    const serial = vi.spyOn(B.backend.calendar, "serial");
    const pulling = B.engine().pull();
    await vi.waitFor(() => expect(serial).toHaveBeenCalled());
    await B.off();
    release();
    await busy;
    await pulling;
    await B.backend.calendar.serial(async () => {});
    expect(await B.titles()).toEqual([]);
    await B.on();
    await B.pull();
    expect(await B.titles()).toEqual(["Waited"]);
  });

  it("1: a change made here just after another device's was applied is made from it (both are kept in one turn): nothing to ask", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Moved on A" } });
    await A.send();
    // before B's engine writes the page's mirror rows, the person edits the event there
    const applyPage = B.store.syncRecords.applyPage.bind(B.store.syncRecords);
    let edited = false;
    vi.spyOn(B.store.syncRecords, "applyPage").mockImplementation(async (acct, page, now) => {
      if (!edited && acct === SCOPE && page.mirror.some((w) => w.kind === CAL_EVENT_KIND)) {
        edited = true;
        await B.client.call("calendar.save", { id: await B.eventId("Moved on A"), draft: { ...(await B.draft()), title: "Then on B" } });
        await vi.waitFor(async () => expect(await metaKeys(B, "d:")).toEqual([]));
      }
      return applyPage(acct, page, now);
    });
    await B.pull();
    expect(edited).toBe(true);
    const onB = await B.eventId("Then on B");
    expect((await B.client.call("calendar.event", { id: onB }))!.deviceConflict).toBeNull();
    await B.send();
    await A.pull();
    expect(await A.titles()).toEqual(["Then on B"]);
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBeNull();
  });

  it("2: an event that comes before its calendar waits for it (kept across a restart), and shows once the calendar comes", async () => {
    const { A, B } = await two();
    // B's Terno calendar went (its account was removed there): A's event of it comes before the calendar does again
    await B.store.calendar.removeCalendar(await B.calendarId());
    await A.client.call("calendar.save", { draft: await A.draft({ title: "Early" }) });
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual([]);
    expect(await metaKeys(B, "w:")).toHaveLength(1);
    await B.off();
    await B.on();
    await A.client.call("calendar.updateCalendar", { id: await A.calendarId(), name: "Ana's" });
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual(["Early"]);
    expect(await metaKeys(B, "w:")).toEqual([]);
  });

  it.each([false, true])("3: picking between two versions keeps a third device’s (edit after failure: %s)", async (failed) => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const members = { list: ["inst_aaaaaaaa", "inst_bbbbbbbb", "inst_cccccccc"] };
    const A = await device(share, keys, "inst_aaaaaaaa", "SQL", { members });
    const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB", { members });
    const C = await device(share, keys, "inst_cccccccc", "SQL", { members });
    for (const d of [A, B, C]) {
      await d.on();
      await d.send();
    }
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    await C.pull();
    await B.off();
    await C.off();
    await B.client.call("calendar.save", { id: await B.eventId("Design review"), draft: { ...(await B.draft()), title: "From B" } });
    await C.client.call("calendar.save", { id: await C.eventId("Design review"), draft: { ...(await C.draft()), title: "From C" } });
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "From A" } });
    await A.send();
    await B.on();
    await B.send();
    await A.pull();
    await C.on();
    await C.send();
    await A.pull();
    // A asks about B's (C's came after): Use the other device's takes B's, and C's is asked about next
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBe("changed");
    if (failed) {
      vi.spyOn(A.store.calendar, "writeEvents").mockRejectedValueOnce(new Error("disk full"));
      await expect(A.client.call("calendar.resolve", { id: made.id, keep: "theirs" })).rejects.toThrow();
      await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Edited" }) });
      await A.backend.calendar.serial(async () => {});
      expect(await A.titles()).toEqual(["Edited"]);
    } else {
      await A.client.call("calendar.resolve", { id: made.id, keep: "theirs" });
      expect(await A.titles()).toEqual(["From B"]);
    }
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBe("changed");
    await A.send();
    await C.pull();
    expect(await C.titles()).toEqual(["From C"]);
    expect((await C.client.call("calendar.event", { id: await C.eventId("From C") }))!.deviceConflict).toBe("changed");
  });

  it("4: a pick cut off before it showed (the write failed, or a quit) is finished at the next start", async () => {
    const { A, B, made, onB } = await changedApart();
    vi.spyOn(B.store.calendar, "writeEvents").mockRejectedValueOnce(new Error("disk full"));
    await expect(B.client.call("calendar.resolve", { id: onB, keep: "theirs" })).rejects.toThrow();
    await B.off();
    await B.on();
    await vi.waitFor(async () => expect(await B.titles()).toEqual(["Review with Lee"]));
    expect((await B.client.call("calendar.event", { id: onB }))!.deviceConflict).toBeNull();
    expect(await metaKeys(B, "r:")).toEqual([]);
    await B.send();
    await A.pull();
    expect(await A.titles()).toEqual(["Review with Lee"]);
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBeNull();
  });

  it("5: what a pull supersedes is kept noted with its records: a quit before the pull ends loses none, and it goes at a later pull's end", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Second" } });
    await A.send();
    // B quits before its pull's end is heard
    vi.spyOn(B.sync, "pulled").mockImplementationOnce(() => {});
    await B.pull();
    const noted = await metaKeys(B, `k:${CAL_EVENT_KIND}|`);
    expect(noted).toHaveLength(1);
    expect((await mirrored(B)).gone).toEqual([]);
    // the next start's pull gives it that pull's seq, and every device has the newer one: it goes
    await B.off();
    await B.on();
    await vi.waitFor(async () => expect((await mirrored(B)).gone).toHaveLength(1));
    expect(await metaKeys(B, "k:")).toEqual([]);
  });

  it("5: a superseded revision goes only after the one it names: its marker never outlives a revision that would show again", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Second" } });
    await A.send();
    await B.pull();
    // the first revision's note lost (an older build, a store cut short): only the second's comes
    for (const k of await metaKeys(B, `k:${CAL_EVENT_KIND}|`)) await B.store.syncRecords.state.set(calendarMetaScope(ACCOUNT), [{ k, v: null }]);
    await B.off();
    await B.on();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Third" } });
    await A.send();
    await B.pull();
    // the second is superseded and every device has the third: the first goes before it
    await vi.waitFor(async () => expect((await mirrored(B)).gone).toHaveLength(2));
    expect((await mirrored(B)).live).toHaveLength(1);
    expect(await B.titles()).toEqual(["Third"]);
  });

  it.each(["separate", "together", "undated SQL", "undated IndexedDB", "removed override"])("6: an invitation deleted on another device stays deleted (%s)", async (mode) => {
    const pair = await two();
    const [A, B] = mode === "undated SQL" ? [pair.B, pair.A] : [pair.A, pair.B];
    const occurrence = mode === "removed override";
    const uid = "standup-2027@example.com";
    const date = day.replace(/-/g, "");
    const common = [`UID:${uid}`, ...(mode.startsWith("undated") ? [] : ["DTSTAMP:20270101T000000Z"]), "SEQUENCE:0", "ORGANIZER:mailto:sam@example.com", `ATTENDEE:mailto:${ANA}`];
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t//EN", "METHOD:REQUEST",
      "BEGIN:VEVENT", ...common, `DTSTART:${date}T090000Z`, `DTEND:${date}T100000Z`, "SUMMARY:Standup", ...(occurrence ? ["RRULE:FREQ=DAILY;COUNT=3"] : []), "END:VEVENT",
      ...(occurrence ? ["BEGIN:VEVENT", ...common, `RECURRENCE-ID:${date}T090000Z`, `DTSTART:${date}T110000Z`, `DTEND:${date}T120000Z`, "SUMMARY:Later", "END:VEVENT"] : []),
      "END:VCALENDAR", "",
    ].join("\r\n");
    const invite = async (d: typeof A) => {
      const accountId = (await d.store.accounts.list()).find((a) => a.email === ANA)!.id;
      const now = Date.now();
      await d.store.sync.ingest([msg({ accountId, providerMsgId: "inv", rfcMessageId: "inv@x", subject: "Standup", date: now - 60_000 })], { applyFilters: false, now, classifier: null });
      const messageId = (await d.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "inv")!.id as number;
      await d.backend.calendar.fromInvitation({ accountId, ics, method: "REQUEST", answer: "accepted", answeredInstance: false, organizer: "sam@example.com", messageId });
    };
    await invite(A);
    expect(await A.titles()).toEqual(occurrence ? ["Later", "Standup"] : ["Standup"]);
    await A.send();
    if (mode === "separate") {
      await B.pull();
      expect(await B.titles()).toEqual(["Standup"]);
    }
    await A.client.call("calendar.delete", occurrence ? { id: await A.eventId("Later"), scope: "this" } : { id: await A.eventId("Standup") });
    await A.send();
    await B.pull();
    const left = occurrence ? ["Standup"] : [];
    expect(await B.titles()).toEqual(left);
    await B.off();
    await B.on();
    await invite(B);
    expect(await B.titles()).toEqual(left);
    expect(await B.store.calendar.eventsByUid(await B.calendarId(), uid)).toHaveLength(occurrence ? 1 : 0);
  });

  it("7: an event deleted here while it's told apart shows the other device's again, saying it was deleted here", async () => {
    const { A, made } = await changedApart();
    expect((await A.client.call("calendar.event", { id: made.id }))!.deviceConflict).toBe("changed");
    await A.client.call("calendar.delete", { id: made.id });
    await A.send();
    expect(await A.titles()).toEqual(["Review with Sam"]);
    expect((await A.client.call("calendar.event", { id: await A.eventId("Review with Sam") }))!.deviceConflict).toBe("deletedHere");
  });

  it("8: a version too large to send, changed again, is folded into the next: the other device sees one version, and nothing stays held", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    const tracked = A.sync.track(() => A.store.calendar);
    const row = (await A.store.calendar.event(made.id))!;
    const now = Date.now();
    await tracked.writeEvents([withInstances({ ...inputOf(row, now), title: "Huge", detail: { ...row.detail, filler: "€".repeat(60_000) } }, [], now)]);
    await vi.waitFor(async () => expect(await metaKeys(A, "d:")).toEqual([]));
    await A.engine().push();
    await vi.waitFor(async () => expect((await A.client.call("calendar.state", {})).sync).toEqual({ held: 1, full: false }));
    await tracked.writeEvents([withInstances({ ...inputOf(row, now), title: "Small again" }, [], now)]);
    await A.send();
    expect((await A.client.call("calendar.state", {})).sync).toBeUndefined();
    await B.pull();
    expect(await B.titles()).toEqual(["Small again"]);
    expect((await B.client.call("calendar.event", { id: await B.eventId("Small again") }))!.deviceConflict).toBeNull();
  });

  it("8: what the calendar's full room held goes with the next change, without Try again", async () => {
    const { share, A, B } = await two();
    share.calendarBytes = 1;
    await A.client.call("calendar.save", { draft: await A.draft({ title: "Held" }) });
    await vi.waitFor(async () => expect(await metaKeys(A, "d:")).toEqual([]));
    await A.engine().push();
    await vi.waitFor(async () => expect((await A.client.call("calendar.state", {})).sync?.full).toBe(true));
    share.calendarBytes = 16 * 1024 * 1024;
    await A.client.call("calendar.save", { draft: await A.draft({ title: "Next" }) });
    await vi.waitFor(async () => expect(await A.store.syncRecords.outbox.count(SCOPE)).toBe(0), { timeout: 3000 });
    await B.pull();
    expect(await B.titles()).toEqual(["Held", "Next"]);
  });

  it("8: a restart says nothing held once what was held went", async () => {
    const { share, A } = await two();
    share.calendarBytes = 1;
    await A.client.call("calendar.save", { draft: await A.draft({ title: "Held" }) });
    await vi.waitFor(async () => expect(await metaKeys(A, "d:")).toEqual([]));
    await A.engine().push();
    await vi.waitFor(async () => expect((await A.client.call("calendar.state", {})).sync?.full).toBe(true));
    share.calendarBytes = 16 * 1024 * 1024;
    await A.off();
    await A.on();
    await vi.waitFor(async () => expect(await A.store.syncRecords.outbox.count(SCOPE)).toBe(0), { timeout: 3000 });
    expect((await A.client.call("calendar.state", {})).sync).toBeUndefined();
  });

  it("9: renaming a calendar waits its turn with another device's change being applied", async () => {
    const { A } = await two();
    const id = await A.calendarId();
    let release!: () => void;
    const busy = A.backend.calendar.serial(() => new Promise<void>((r) => (release = r)));
    const renaming = A.client.call("calendar.updateCalendar", { id, name: "Later" });
    await new Promise((r) => setTimeout(r, 50));
    expect((await A.store.calendar.calendar(id))!.name).toBe(ANA);
    release();
    await busy;
    await renaming;
    expect((await A.store.calendar.calendar(id))!.name).toBe("Later");
  });

  it("10: a device joining later never puts the calendar's name it made over one given on another device", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await device(share, keys, "inst_aaaaaaaa", "SQL");
    await A.on();
    await A.send();
    await A.client.call("calendar.updateCalendar", { id: await A.calendarId(), name: "Ana's work", color: "blue" });
    await A.send();
    const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB");
    await B.on();
    await B.send();
    await A.pull();
    await B.pull();
    for (const d of [A, B]) expect((await d.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local").map((c) => [c.name, c.color])).toEqual([["Ana's work", "blue"]]);
  });

  it("10: the calendar made to keep a provider's events, with no Terno calendar here, is the calendar of no account every device shares", async () => {
    const { A } = await two();
    await A.store.calendar.removeCalendar(await A.calendarId());
    const google = await A.store.calendar.createCalendar({ syncId: "g-1", accountId: null, source: "google", remoteId: ANA, name: "Google", now: Date.now() });
    const kept = await A.store.calendar.saveEvent({ syncId: "ge-1", calendarId: google.id, uid: "g-uid", start: { kind: "date", date: day }, end: { kind: "date", date: day }, allDay: true, firstMs: Date.parse(day), title: "Provider's", now: Date.now() }, [], null);
    await A.backend.calendar.serial(() => A.backend.calendar.keepCopies([[kept]], null));
    expect((await A.store.calendar.calendars()).filter((c) => c.source === "local").map((c) => c.syncId)).toEqual(["terno:"]);
  });

  it("11: the same event imported on both before either synced is one: nothing to ask", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await device(share, keys, "inst_aaaaaaaa", "SQL");
    const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB");
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t//EN", "BEGIN:VEVENT", "UID:offsite-2027@example.com", "DTSTAMP:20270101T000000Z", `DTSTART:${day.replace(/-/g, "")}T090000Z`, `DTEND:${day.replace(/-/g, "")}T100000Z`, "SUMMARY:Offsite", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    await A.client.call("calendar.import", { calendarId: await A.calendarId(), ics });
    await B.client.call("calendar.import", { calendarId: await B.calendarId(), ics });
    await A.on();
    await A.send();
    await B.on();
    await B.send();
    await A.pull();
    for (const d of [A, B]) expect((await d.client.call("calendar.event", { id: await d.eventId("Offsite") }))!.deviceConflict).toBeNull();
  });

  it("12: a superseded revision's marker past its time is forgotten here once nothing it names would show again; one naming a live revision stays", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Second" } });
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: { ...(await A.draft()), title: "Third" } });
    await A.send();
    await B.pull();
    await B.send(); // only markers that have left the outbox can expire
    // the first two superseded 31 days ago on B (their markers' time is up); the first marker names nothing, the second the first
    // Compaction restamps the ancestors, so the surviving tip can have the earliest clock.
    const { gone: rows } = await mirrored(B);
    expect(rows).toHaveLength(2);
    const old = (n: number) => `${String(Date.now() - 31 * DAY + n).padStart(15, "0")}:000000:inst_aaaaaaaa`;
    const marker = (r: (typeof rows)[number], n: number) => ({ kind: r.kind, key: r.key, hlc: old(n), deleted: false, value: JSON.stringify({ gone: true, p: (JSON.parse(r.value) as { p: string[] }).p }), holds: "", replace: true });
    await B.store.syncRecords.put(SCOPE, [marker(rows[0]!, 0), marker(rows[1]!, 1)], Date.now());
    await B.client.call("calendar.save", { id: await B.eventId("Third"), draft: { ...(await B.draft()), title: "Fourth" } });
    await B.backend.calendar.serial(async () => {});
    expect(await metaKeys(B, "d:")).toEqual([]);
    expect((await mirrored(B)).gone).toEqual([]);
    expect((await mirrored(B)).live).toHaveLength(2);
    expect(await B.titles()).toEqual(["Fourth"]);
    // a marker whose time is up but that names a revision not superseded (an older build's) stays
    const live = (await mirrored(B)).live.sort((a, b) => (a.hlc < b.hlc ? -1 : 1));
    const keepsLive = { kind: CAL_EVENT_KIND, key: live[1]!.key, hlc: old(2), deleted: false, value: JSON.stringify({ gone: true, p: [live[0]!.key.split("|")[2]] }), holds: "", replace: true };
    await B.store.syncRecords.put(SCOPE, [keepsLive], Date.now());
    await B.client.call("calendar.save", { id: await B.eventId("Fourth"), draft: { ...(await B.draft()), title: "Fifth" } });
    await vi.waitFor(async () => expect(await metaKeys(B, "d:")).toEqual([]));
    expect((await mirrored(B)).gone.map((r) => r.key)).toEqual([live[1]!.key]);
  });
});

describe("Calendar sync recovery", () => {
  it("an offline edit after an interrupted resolution follows the choice", async () => {
    const { A, B, onB } = await changedApart();
    vi.spyOn(B.store.calendar, "writeEvents").mockRejectedValueOnce(new Error("disk full"));
    await expect(B.client.call("calendar.resolve", { id: onB, keep: "theirs" })).rejects.toThrow();
    await B.off();
    await B.client.call("calendar.save", { id: onB, draft: await B.draft({ title: "Later edit" }) });
    await B.on();
    await B.send();
    await A.pull();
    expect(await B.titles()).toEqual(["Later edit"]);
    expect(await A.titles()).toEqual(["Later edit"]);
    expect(await metaKeys(B, "r:")).toEqual([]);
  });

  it("stopping between staging and flushing a slice never commits the staged mirror", async () => {
    const { A, B } = await two();
    await A.client.call("calendar.save", { draft: await A.draft() });
    await A.send();
    const adapter = B.sync.registry.get(CAL_EVENT_KIND)!;
    const flush = adapter.flush!.bind(adapter);
    vi.spyOn(adapter, "flush").mockImplementationOnce(async () => {
      await B.off();
      await flush();
    });
    await B.pull();
    expect((await mirrored(B)).live).toEqual([]);
    await B.on();
    await B.pull();
    expect(await B.titles()).toEqual(["Design review"]);
  });

  it("an event still waits for its calendar after stopping inside the family", async () => {
    const { A, B } = await two();
    await B.store.calendar.removeCalendar(await B.calendarId());
    await A.client.call("calendar.save", { draft: await A.draft() });
    await A.send();
    const calendars = B.store.calendar.calendars.bind(B.store.calendar);
    vi.spyOn(B.store.calendar, "calendars").mockImplementationOnce(async () => {
      await B.off();
      return calendars();
    });
    await B.pull();
    await B.on();
    await A.client.call("calendar.updateCalendar", { id: await A.calendarId(), name: "Work" });
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual(["Design review"]);
    expect(await metaKeys(B, "w:")).toEqual([]);
  });

  it("a deletion conflict interrupted before showing the remote event stays reachable", async () => {
    const { A, B, made } = await changedApart();
    await A.send();
    await B.send();
    await A.pull();
    await B.pull();
    const write = A.store.calendar.writeEvents.bind(A.store.calendar);
    const stop = vi.spyOn(A.store.calendar, "writeEvents").mockImplementation(async (saves, remove) => {
      if (saves.length) throw new Error("interrupted");
      return write(saves, remove);
    });
    await A.client.call("calendar.delete", { id: made.id });
    await A.backend.calendar.serial(async () => {});
    stop.mockRestore();
    expect(await A.titles()).toEqual([]);
    await A.off();
    await A.on();
    await A.send();
    await A.pull();
    expect(await A.titles()).toEqual(["Review with Sam"]);
    expect((await A.client.call("calendar.event", { id: await A.eventId("Review with Sam") }))!.deviceConflict).toBe("deletedHere");
  });

  it("hiding a calendar during the first pull does not publish this device's defaults", async () => {
    const share = new FakeShare(), keys = await shareKeys();
    const A = await device(share, keys, "inst_aaaaaaaa", "SQL", { accounts: [] });
    const B = await device(share, keys, "inst_bbbbbbbb", "IndexedDB", { accounts: [] });
    await A.on();
    await A.send();
    await A.client.call("calendar.updateCalendar", { id: await A.calendarId(), name: "Custom", color: "blue" });
    await A.send();
    share.before = async (route) => {
      if (route !== "records/pull") return;
      share.before = null;
      await B.client.call("calendar.updateCalendar", { id: await B.calendarId(), visible: false });
      await B.backend.calendar.serial(async () => {});
    };
    await B.on();
    await B.send();
    await A.pull();
    expect(await B.store.calendar.calendar(await B.calendarId())).toMatchObject({ name: "Custom", color: "blue", visible: false });
    expect(await A.store.calendar.calendar(await A.calendarId())).toMatchObject({ name: "Custom", color: "blue", visible: true });
  });

  it("the default for an IMAP account added after pairing waits for its first pull too", async () => {
    const { A, B } = await two();
    const add = async (d: typeof A) => {
      const email = "work@example.com";
      await d.store.accounts.create({ kind: "imap", email, displayName: "work", color: "brown", now: 0 });
      await d.backend.calendar.accountsChanged();
      return (await d.store.calendar.calendars()).find((c) => c.syncId === "terno:" + email)!.id;
    };
    const id = await add(A);
    await A.client.call("calendar.updateCalendar", { id, name: "Custom", color: "blue" });
    await A.send();
    const here = await add(B);
    await B.pull();
    await B.send();
    await A.pull();
    expect(await B.store.calendar.calendar(here)).toMatchObject({ name: "Custom", color: "blue" });
    expect(await A.store.calendar.calendar(id)).toMatchObject({ name: "Custom", color: "blue" });
  });

  it("recovery retires an obsolete edit before dispatch, without restarting", async () => {
    const { A, B, share } = await two();
    // Dispatch only when explicitly asked below, even on a busy test host.
    const push = A.engine().push.bind(A.engine());
    vi.spyOn(A.engine(), "push").mockResolvedValue(undefined);
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.backend.calendar.serial(async () => {});
    vi.spyOn(A.store.syncRecords.outbox, "ack").mockRejectedValueOnce(new Error("disk full"));
    await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Second" }) });
    await A.backend.calendar.serial(async () => {});
    expect(await metaKeys(A, "f:")).toHaveLength(1);
    await push();
    await B.pull();
    expect(revisions(share)).toBe(1);
    expect(await B.titles()).toEqual(["Second"]);
    expect(await metaKeys(A, "f:")).toEqual([]);
  });

  it("recovery compacts a predecessor accepted in flight before its successor expires", async () => {
    const members = { list: ["inst_aaaaaaaa"] };
    const { A, share, keys } = await two({ members });
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.backend.calendar.serial(async () => {});
    share.before = async (route) => {
      if (route !== "records/push") return;
      share.before = null;
      await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Second" }) });
      await A.backend.calendar.serial(async () => {});
    };
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Third" }) });
    await A.send();
    for (const r of share.ofKind(CAL_EVENT_KIND)) if (r.expires) share.records.delete(r.id);
    const C = await device(share, keys, "inst_cccccccc", "SQL");
    await C.on();
    expect((await mirrored(C)).live).toHaveLength(1);
    expect(await C.titles()).toEqual(["Third"]);
  });

  it("recovery keeps a push replayable when stopped after acceptance", async () => {
    const { A, share } = await two({ members: { list: ["inst_aaaaaaaa"] } });
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Second" }) });
    await A.backend.calendar.serial(async () => {});
    share.after = (route) => {
      if (route !== "records/push") return;
      share.after = null;
      void A.off();
    };
    await A.engine().push();
    await A.on();
    await A.send();
    expect((await mirrored(A)).gone).toHaveLength(1);
  });

  it("recovery acknowledges committed pulls after both receivers restart", async () => {
    const members = { list: ["inst_aaaaaaaa", "inst_bbbbbbbb", "inst_cccccccc"] };
    const { A, B, share, keys } = await two({ members });
    const C = await device(share, keys, "inst_cccccccc", "SQL", { members });
    await C.on();
    await C.send();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Second" }) });
    await A.send();
    for (const d of [B, C]) {
      vi.spyOn(d.sync, "pulled").mockImplementationOnce(() => {});
      await d.pull();
      await d.off();
    }
    for (const d of [B, C]) {
      await d.on();
      await d.backend.calendar.serial(async () => {});
      await d.send();
    }
    await A.pull();
    await vi.waitFor(async () => expect((await mirrored(A)).gone).toHaveLength(1));
  });

  it("a chain of queued edits names only the real parent", async () => {
    const { A, share } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    share.calendarBytes = 1;
    for (let i = 0; i < 10; i++) {
      await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "edit " + i }) });
      await A.backend.calendar.serial(async () => {});
    }
    const { live } = await mirrored(A);
    expect(live).toHaveLength(2);
    expect(live.map((r) => JSON.parse(r.value).p.length).sort()).toEqual([0, 1]);
  });

  it("restarts retirement of an oversized predecessor after the replacement is stored", async () => {
    const { A, B } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await B.pull();
    const tracked = A.sync.track(() => A.store.calendar);
    const row = (await A.store.calendar.event(made.id))!;
    const now = Date.now();
    await tracked.writeEvents([withInstances({ ...inputOf(row, now), title: "Huge", detail: { ...row.detail, filler: "€".repeat(60000) } }, [], now)]);
    await A.backend.calendar.serial(async () => {});
    await A.engine().push();
    expect(A.sync.info()?.held).toBe(1);
    const ack = vi.spyOn(A.store.syncRecords.outbox, "ack").mockRejectedValueOnce(new Error("disk full"));
    await tracked.writeEvents([withInstances({ ...inputOf(row, now), title: "Small" }, [], now)]);
    await A.backend.calendar.serial(async () => {});
    await A.off();
    ack.mockRestore();
    await A.on();
    await A.backend.calendar.serial(async () => {});
    await A.engine().push();
    await B.pull();
    expect(A.sync.info()).toBeNull();
    expect(await B.titles()).toEqual(["Small"]);
    expect(await A.store.syncRecords.outbox.count(SCOPE)).toBe(0);
  });

  it("a late refusal only holds the queued version that was refused", async () => {
    const { A, B, share } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.backend.calendar.serial(async () => {});
    share.before = async (route) => {
      if (route !== "records/push") return;
      share.before = null;
      await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Replacement" }) });
      await A.backend.calendar.serial(async () => {});
      return Response.json({ error: "calendar_full" }, { status: 413 });
    };
    await A.engine().push();
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual(["Replacement"]);
    expect(A.sync.info()).toBeNull();
  });

  it("a sole member compacts its own acknowledged edits", async () => {
    const { A } = await two({ members: { list: ["inst_aaaaaaaa"] } });
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    for (let i = 0; i < 3; i++) {
      await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "edit " + i }) });
      await A.send();
      await A.pull();
    }
    await vi.waitFor(async () => expect((await mirrored(A)).live).toHaveLength(1));
    expect((await mirrored(A)).gone).toHaveLength(3);
  });

  it("sweeps expired markers even when that event is never touched again", async () => {
    const { A, B, share } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title: "Second" }) });
    await A.send();
    await B.pull();
    await vi.waitFor(async () => expect((await mirrored(B)).gone).toHaveLength(1));
    await B.send();
    for (const r of share.ofKind(CAL_EVENT_KIND)) if (r.expires) share.records.delete(r.id);
    await B.off();
    await B.on();
    vi.spyOn(B.engine(), "serverNow").mockReturnValue(Date.now() + 31 * DAY);
    await B.pull();
    await B.client.call("calendar.save", { draft: await B.draft({ title: "Unrelated" }) });
    await B.send();
    await B.pull();
    await vi.waitFor(async () => expect((await mirrored(B)).gone).toHaveLength(0));
  });

  it("a full page of waiting descendants cannot starve their oldest parent", async () => {
    const { A } = await two();
    await A.off();
    const prefix = "terno%3Aana%40example.com|event|";
    const rev = (n: number) => String(202 - n).padStart(32, "0");
    const writes = Array.from({ length: 202 }, (_, i) => ({
      kind: CAL_EVENT_KIND, key: prefix + rev(i), value: JSON.stringify({ by: "inst_bbbbbbbb", p: i ? [rev(i - 1)] : [], d: true }),
      hlc: String(Date.now()).padStart(15, "0") + ":000000:inst_bbbbbbbb", holds: "", deleted: false,
    }));
    await A.store.syncRecords.put(SCOPE, writes, Date.now());
    await A.store.syncRecords.state.set(calendarMetaScope(ACCOUNT), writes.slice(0, -1).map((w) => ({ k: "k:calEvent|" + w.key, v: JSON.stringify({ by: "inst_bbbbbbbb", seq: 1 }) })));
    await A.on();
    for (let i = 0; i < 3; i++) await A.pull();
    await vi.waitFor(async () => expect((await metaKeys(A, "k:")).length).toBeLessThan(201));
  });

  it("a new epoch never sends a live ancestor across an expired intermediate marker", async () => {
    const { A, share, keys } = await two();
    const made = (await A.client.call("calendar.save", { draft: await A.draft() })).event;
    await A.send();
    for (const title of ["Second", "Third"]) {
      await A.client.call("calendar.save", { id: made.id, draft: await A.draft({ title }) });
      await A.send();
    }
    const rows = (await mirrored(A)).live.sort((a, b) => a.hlc.localeCompare(b.hlc));
    const middle = rows[1]!;
    await A.store.syncRecords.put(SCOPE, [{ ...middle, hlc: String(Date.now() - 31 * DAY).padStart(15, "0") + ":000000:inst_bbbbbbbb", value: JSON.stringify({ gone: true, p: JSON.parse(middle.value).p }), replace: true }], Date.now());
    share.records.clear();
    await A.engine().rejoin();
    await A.pull();
    await A.send();
    const C = await device(share, keys, "inst_cccccccc", "SQL");
    await C.on();
    await C.pull();
    expect(await C.titles()).toEqual(["Third"]);
    expect(await metaKeys(C, "c:")).toEqual([]);
  });
});
