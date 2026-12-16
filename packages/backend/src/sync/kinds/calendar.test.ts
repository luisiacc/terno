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
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../../backend";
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
    // one calendar each, the same one: both seeded the same name, so neither shows two versions
    expect((await A.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local")).toHaveLength(1);
    expect((await B.client.call("calendar.state", {})).calendars.filter((c) => c.source === "local").map((c) => c.name)).toEqual([ANA]);
    expect(revisions(share, CAL_KIND)).toBe(2);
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
    expect(revisions(share, CAL_KIND)).toBe(2);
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
    expect((await B.store.syncRecords.listByKind(SCOPE, CAL_ACK_KIND, null, 10)).map((r) => r.key).sort()).toEqual(["inst_aaaaaaaa", "inst_bbbbbbbb"]);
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

describe("plan 475 stage 5, Astra's review of the device sync", () => {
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


  it("10: the calendar made to keep a provider's events, with no Terno calendar here, is the calendar of no account every device shares", async () => {
    const { A } = await two();
    await A.store.calendar.removeCalendar(await A.calendarId());
    const google = await A.store.calendar.createCalendar({ syncId: "g-1", accountId: null, source: "google", remoteId: ANA, name: "Google", now: Date.now() });
    const kept = await A.store.calendar.saveEvent({ syncId: "ge-1", calendarId: google.id, uid: "g-uid", start: { kind: "date", date: day }, end: { kind: "date", date: day }, allDay: true, firstMs: Date.parse(day), title: "Provider's", now: Date.now() }, [], null);
    await A.backend.calendar.serial(() => A.backend.calendar.keepCopies([[kept]], null));
    expect((await A.store.calendar.calendars()).filter((c) => c.source === "local").map((c) => c.syncId)).toEqual(["terno:"]);
  });
});
