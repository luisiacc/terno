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
  for (const email of o.accounts ?? [ANA]) await backend.store.accounts.create({ kind: "imap", email, displayName: email.split("@")[0]!, color: "brown", now: 0 });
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

  it("3: picking between two versions keeps a third device's: it's asked about next, never dropped", async () => {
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
    await A.client.call("calendar.resolve", { id: made.id, keep: "theirs" });
    expect(await A.titles()).toEqual(["From B"]);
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

  it("6: an invitation deleted on another device stays deleted when its mail is read again here", async () => {
    const { A, B } = await two();
    const uid = "standup-2027@example.com";
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t//EN", "METHOD:REQUEST", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20270101T000000Z", "SEQUENCE:0", `DTSTART:${day.replace(/-/g, "")}T090000Z`, `DTEND:${day.replace(/-/g, "")}T100000Z`, "SUMMARY:Standup", "ORGANIZER:mailto:sam@example.com", `ATTENDEE:mailto:${ANA}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    const invite = async (d: typeof A) => {
      const accountId = (await d.store.accounts.list()).find((a) => a.email === ANA)!.id;
      const now = Date.now();
      await d.store.sync.ingest([msg({ accountId, providerMsgId: "inv", rfcMessageId: "inv@x", subject: "Standup", date: now - 60_000 })], { applyFilters: false, now, classifier: null });
      const messageId = (await d.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "inv")!.id as number;
      await d.backend.calendar.fromInvitation({ accountId, ics, method: "REQUEST", answer: "accepted", answeredInstance: false, organizer: "sam@example.com", messageId });
    };
    await invite(A);
    expect(await A.titles()).toEqual(["Standup"]);
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual(["Standup"]);
    await A.client.call("calendar.delete", { id: await A.eventId("Standup") });
    await A.send();
    await B.pull();
    expect(await B.titles()).toEqual([]);
    // the same invitation's mail read again on B
    await invite(B);
    expect(await B.titles()).toEqual([]);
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
    // the first two superseded 31 days ago on B (their markers' time is up); the first marker names nothing, the second the first
    const rows = (await B.store.syncRecords.listByKind(SCOPE, CAL_EVENT_KIND, null, 10)).sort((a, b) => (a.hlc < b.hlc ? -1 : 1));
    expect(rows).toHaveLength(3);
    const old = (n: number) => `${String(Date.now() - 31 * DAY + n).padStart(15, "0")}:000000:inst_aaaaaaaa`;
    const marker = (r: (typeof rows)[number], n: number) => ({ kind: r.kind, key: r.key, hlc: old(n), deleted: false, value: JSON.stringify({ gone: true, p: (JSON.parse(r.value) as { p: string[] }).p }), holds: "", replace: true });
    await B.store.syncRecords.put(SCOPE, [marker(rows[0]!, 0), marker(rows[1]!, 1)], Date.now());
    await B.client.call("calendar.save", { id: await B.eventId("Third"), draft: { ...(await B.draft()), title: "Fourth" } });
    await vi.waitFor(async () => expect(await metaKeys(B, "d:")).toEqual([]));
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

