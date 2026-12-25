import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { EventInput, InstanceInput } from "../calendar";
import { ingest, msg, withAccounts } from "./fixtures";

const NOW = 1_800_000_000_000;
const H = 3_600_000;
const DAY = 24 * H;
const T0 = Date.UTC(2027, 2, 1, 9);

const event = (calendarId: number, e: Partial<EventInput> = {}): EventInput => ({
  syncId: `ev-${Math.random()}`,
  calendarId,
  uid: e.uid ?? `uid-${Math.random()}`,
  start: { kind: "zoned", local: "2027-03-01T09:00:00", zone: "Europe/Madrid" },
  end: { kind: "zoned", local: "2027-03-01T10:00:00", zone: "Europe/Madrid" },
  allDay: false,
  firstMs: T0,
  title: "Planning",
  now: NOW,
  ...e,
});
const one = (startMs: number, endMs: number, key = String(startMs), allDay = false): InstanceInput => ({ occurrenceKey: key, startMs, endMs, allDay });

/** Plan 475: the calendar's tables, the same in both stores. */
export function defineCalendarConformance(fresh: () => Promise<MailStore>, reopen: (store: MailStore) => Promise<MailStore>): void {
  describe("calendar (plan 475)", () => {
    it("keeps calendars and events across a reopen, and reads a range half-open, in start order, from visible calendars", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: a!, source: "local", name: "  Work  ", now: NOW });
      const hidden = await s.calendar.createCalendar({ syncId: "c2", accountId: a!, source: "local", name: "Hidden", visible: false, now: NOW });
      expect(cal).toMatchObject({ name: "Work", source: "local", visible: true, primary: false, access: "owner" });
      const e1 = await s.calendar.saveEvent(event(cal.id, { title: "Second" }), [one(T0 + 2 * H, T0 + 3 * H)], null);
      await s.calendar.saveEvent(event(cal.id, { title: "First" }), [one(T0, T0 + H)], null);
      await s.calendar.saveEvent(event(hidden.id, { title: "Hidden" }), [one(T0, T0 + H)], null);
      // ends exactly where the range starts: not in it
      await s.calendar.saveEvent(event(cal.id, { title: "Before" }), [one(T0 - H, T0)], null);
      const store = await reopen(s);
      expect((await store.calendar.range(T0, T0 + DAY)).map((h) => h.title)).toEqual(["First", "Second"]);
      expect((await store.calendar.range(T0, T0 + DAY, [hidden.id])).map((h) => h.title)).toEqual(["Hidden"]);
      expect(await store.calendar.event(e1.id)).toMatchObject({ title: "Second", start: { kind: "zoned", zone: "Europe/Madrid" }, status: "confirmed", busy: true });
      expect((await store.calendar.calendars()).map((c) => c.name)).toEqual(["Work", "Hidden"]);
    });

    it("finds a long instance by its end and a short one by its start, at the edges of the range", async () => {
      const s = await fresh();
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
      // a trip that started two weeks before and goes on past the range; a night that started the evening before
      await s.calendar.saveEvent(event(cal.id, { title: "Trip", allDay: true }), [one(T0 - 14 * DAY, T0 + 30 * DAY, "t", true)], null);
      await s.calendar.saveEvent(event(cal.id, { title: "Night" }), [one(T0 - 3 * H, T0 + 2 * H)], null);
      await s.calendar.saveEvent(event(cal.id, { title: "Old trip" }), [one(T0 - 40 * DAY, T0 - 20 * DAY, "o", true)], null);
      expect((await s.calendar.range(T0, T0 + DAY)).map((h) => h.title)).toEqual(["Trip", "Night"]);
    });

    it("replaces an event's instances when its times change, keeps them otherwise, and drops them with the event or its calendar", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: a!, source: "local", name: "Mine", now: NOW });
      const e = await s.calendar.saveEvent(event(cal.id, { uid: "u1" }), [one(T0, T0 + H)], null);
      await s.calendar.saveEvent(event(cal.id, { id: e.id, uid: "u1", title: "Moved" }), [one(T0 + DAY, T0 + DAY + H)], null);
      expect((await s.calendar.range(T0, T0 + 2 * DAY)).map((h) => [h.title, h.startMs])).toEqual([["Moved", T0 + DAY]]);
      await s.calendar.saveEvent(event(cal.id, { id: e.id, uid: "u1", title: "Renamed" }), "keep", null);
      expect((await s.calendar.range(T0, T0 + 2 * DAY)).map((h) => h.title)).toEqual(["Renamed"]);
      // the same UID saved again without an id is the same event, never a second one
      await s.calendar.saveEvent(event(cal.id, { uid: "u1", title: "Again" }), "keep", null);
      expect(await s.calendar.eventsByUid(cal.id, "u1")).toHaveLength(1);
      await s.calendar.removeEvent(e.id);
      expect(await s.calendar.range(T0, T0 + 2 * DAY)).toEqual([]);
      const f = await s.calendar.saveEvent(event(cal.id), [one(T0, T0 + H)], null);
      await s.calendar.removeCalendar(cal.id);
      expect(await s.calendar.event(f.id)).toBeNull();
      expect(await s.calendar.range(T0, T0 + DAY, [cal.id])).toEqual([]);
    });

    it("a provider's event is found by its id there, and a calendar's events listed by their keys (plan 475 stage 2)", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const cal = await s.calendar.createCalendar({ syncId: "g1", accountId: a!, source: "google", remoteId: "me@example.com", name: "Me", now: NOW });
      const other = await s.calendar.createCalendar({ syncId: "g2", accountId: a!, source: "google", remoteId: "team@example.com", name: "Team", now: NOW });
      const master = await s.calendar.saveEvent(event(cal.id, { uid: "s@google.com", remoteId: "abc", rrule: "RRULE:FREQ=DAILY;COUNT=2" }), [one(T0, T0 + H)], null);
      const moved = await s.calendar.saveEvent(event(cal.id, { uid: "s@google.com", remoteId: "abc_20270302T080000Z", recurrenceId: "20270302T080000Z" }), [one(T0 + DAY, T0 + DAY + H)], null);
      await s.calendar.saveEvent(event(cal.id, { uid: "local" }), [one(T0, T0 + H)], null);
      await s.calendar.saveEvent(event(other.id, { uid: "s@google.com", remoteId: "abc" }), [one(T0, T0 + H)], null);
      const store = await reopen(s);
      expect(await store.calendar.eventByRemote(cal.id, "abc")).toMatchObject({ id: master.id, uid: "s@google.com", recurrenceId: "" });
      expect((await store.calendar.eventByRemote(cal.id, "abc_20270302T080000Z"))?.id).toBe(moved.id);
      expect(await store.calendar.eventByRemote(cal.id, "nope")).toBeNull();
      const scanned: string[] = [];
      for await (const page of store.calendar.scanEvents(cal.id)) scanned.push(...page.map((e) => e.uid));
      expect(scanned.sort()).toEqual(["local", "s@google.com", "s@google.com"]);
      expect((await store.calendar.eventKeys(cal.id)).map((k) => [k.uid, k.recurrenceId, k.remoteId])).toEqual([["s@google.com", "", "abc"], ["s@google.com", "20270302T080000Z", "abc_20270302T080000Z"], ["local", "", null]]);
    });

    it("the events made from a conversation's messages are found by them, newest first (plan 511)", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      await ingest(s, [msg({ accountId: a!, providerMsgId: "m1" }), msg({ accountId: a!, providerMsgId: "m2" }), msg({ accountId: a!, providerMsgId: "m3" })]);
      const found = (await s.debug.snapshot()).messages;
      const ids = ["m1", "m2", "m3"].map((id) => found.find((m) => m.providerMsgId === id)!.id as number);
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: a!, source: "local", name: "Mine", now: NOW });
      const first = await s.calendar.saveEvent(event(cal.id, { uid: "one", sourceMessageId: ids[0]! }), [one(T0, T0 + H)], null);
      const second = await s.calendar.saveEvent(event(cal.id, { uid: "two", sourceMessageId: ids[1]! }), [one(T0, T0 + H)], null);
      await s.calendar.saveEvent(event(cal.id, { uid: "other", sourceMessageId: ids[2]! }), [one(T0, T0 + H)], null);
      await s.calendar.saveEvent(event(cal.id, { uid: "none" }), [one(T0, T0 + H)], null);
      const store = await reopen(s);
      expect((await store.calendar.eventsOfMessages([ids[0]!, ids[1]!])).map((e) => e.id)).toEqual([second.id, first.id]);
      expect(await store.calendar.eventsOfMessages([])).toEqual([]);
    });

    it("a series' horizon grows by slices, and it's offered for extension until it reaches the bound or its end", async () => {
      const s = await fresh();
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
      const series = await s.calendar.saveEvent(event(cal.id, { rrule: "RRULE:FREQ=DAILY" }), [one(T0, T0 + H), one(T0 + DAY, T0 + DAY + H)], T0 + 2 * DAY);
      await s.calendar.saveEvent(event(cal.id, { rrule: "RRULE:FREQ=DAILY;COUNT=1", untilMs: T0 + H }), [one(T0, T0 + H)], T0 + 2 * DAY);
      expect((await s.calendar.seriesToExtend(T0 + 10 * DAY, 10)).map((e) => e.id)).toEqual([series.id]);
      await s.calendar.extendInstances(series.id, [one(T0 + 2 * DAY, T0 + 2 * DAY + H), one(T0 + DAY, T0 + DAY + H)], T0 + 10 * DAY);
      expect(await s.calendar.seriesToExtend(T0 + 10 * DAY, 10)).toEqual([]);
      const hits = (await s.calendar.range(T0, T0 + 3 * DAY)).filter((h) => h.eventId === series.id);
      // an instance added twice (a slice that overlaps the last) is kept once
      expect(hits.map((h) => h.startMs)).toEqual([T0, T0 + DAY, T0 + 2 * DAY]);
      expect(hits.every((h) => h.recurring)).toBe(true);
    });

    it("refuses what isn't an event, and reads a value it doesn't know as unknown", async () => {
      const s = await fresh();
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
      await expect(s.calendar.saveEvent(event(cal.id, { start: { kind: "zoned", local: "tomorrow", zone: "UTC" } }), [], null)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(s.calendar.saveEvent(event(cal.id), [one(T0 + H, T0)], null)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(s.calendar.saveEvent(event(999_999), [], null)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(s.calendar.createCalendar({ syncId: "c2", accountId: null, source: "local", name: "   ", now: NOW })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(s.calendar.range(T0, T0 - 1)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const e = await s.calendar.saveEvent(event(cal.id, { status: "tentative", myAnswer: "accepted" }), [one(T0, T0 + H)], null);
      expect(e).toMatchObject({ status: "tentative", myAnswer: "accepted" });
    });

    it("writes a series' change in one transaction: a save that fails leaves nothing of the batch", async () => {
      const s = await fresh();
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
      const master = await s.calendar.saveEvent(event(cal.id, { uid: "s", rrule: "FREQ=DAILY" }), [one(T0, T0 + H, "a"), one(T0 + DAY, T0 + DAY + H, "b")], null);
      const override = await s.calendar.saveEvent(event(cal.id, { uid: "s", recurrenceId: "b" }), [one(T0 + DAY + 2 * H, T0 + DAY + 3 * H, "b")], null);
      // the second save names a calendar that isn't there: the removal and the first save roll back
      await expect(s.calendar.writeEvents([{ input: event(cal.id, { id: master.id, uid: "s", rrule: "FREQ=DAILY", title: "Changed" }), instances: [one(T0, T0 + H, "a")], expandedTo: null }, { input: event(cal.id + 99, { uid: "x" }), instances: [], expandedTo: null }], [override.id])).rejects.toBeTruthy();
      expect((await s.calendar.range(T0, T0 + 2 * DAY)).map((h) => [h.title, h.occurrenceKey])).toEqual([["Planning", "a"], ["Planning", "b"], ["Planning", "b"]]);
      const [saved] = await s.calendar.writeEvents([{ input: event(cal.id, { id: master.id, uid: "s", rrule: "FREQ=DAILY", title: "Changed" }), instances: [one(T0, T0 + H, "a")], expandedTo: 5 }], [override.id]);
      expect(saved).toMatchObject({ id: master.id, title: "Changed", expandedTo: 5 });
      expect((await s.calendar.range(T0, T0 + 2 * DAY)).map((h) => h.occurrenceKey)).toEqual(["a"]);
      expect(await s.calendar.event(override.id)).toBeNull();
    });

    it("an account removed leaves its Terno calendar, unbound, with every event (they exist nowhere else: Astra review #1)", async () => {
      const s = await fresh();
      const [a, b] = await withAccounts(s, 2);
      const mine = await s.calendar.createCalendar({ syncId: "c1", accountId: a!, source: "local", name: "A", now: NOW });
      const theirs = await s.calendar.createCalendar({ syncId: "c2", accountId: b!, source: "local", name: "B", now: NOW });
      await s.calendar.saveEvent(event(mine.id), [one(T0, T0 + H)], null);
      await s.calendar.saveEvent(event(theirs.id), [one(T0, T0 + H)], null);
      await s.accounts.remove(a!);
      const store = await reopen(s);
      expect((await store.calendar.calendars()).map((c) => [c.name, c.accountId])).toEqual([["A", null], ["B", b!]]);
      expect((await store.calendar.range(T0, T0 + DAY)).map((h) => h.calendarId).sort()).toEqual([mine.id, theirs.id].sort());
    });

    it("reorderCalendars places every calendar, any left out after those given, and nothing else changes (plan 534)", async () => {
      const s = await fresh();
      const made = [];
      for (const [i, name] of ["A", "B", "C", "D"].entries()) made.push(await s.calendar.createCalendar({ syncId: name, accountId: null, source: "local", name, position: 1000 + i, now: NOW }));
      const [a, b, c, d] = made.map((x) => x.id) as [number, number, number, number];
      await s.calendar.reorderCalendars([c, a, 9999]);
      const store = await reopen(s);
      const all = await store.calendar.calendars();
      expect(all.map((x) => [x.id, x.position])).toEqual([[c, 0], [a, 1], [b, 2], [d, 3]]);
      expect(all.map((x) => x.updatedAt)).toEqual([NOW, NOW, NOW, NOW]);
    });

    it("a Terno calendar is bound to an account and unbound again, its events kept (plan 475 stage 5)", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const cal = await s.calendar.createCalendar({ syncId: "terno:ana@example.com", accountId: null, source: "local", name: "Ana", now: NOW });
      await s.calendar.saveEvent(event(cal.id), [one(T0, T0 + H)], null);
      expect((await s.calendar.updateCalendar(cal.id, { accountId: a!, now: NOW + 1 })).accountId).toBe(a!);
      // a patch without it leaves it as it is
      expect((await s.calendar.updateCalendar(cal.id, { name: "Ana's", now: NOW + 2 })).accountId).toBe(a!);
      const store = await reopen(s);
      expect((await store.calendar.calendars()).map((c) => [c.name, c.accountId])).toEqual([["Ana's", a!]]);
      await store.calendar.updateCalendar(cal.id, { accountId: null, now: NOW + 3 });
      expect((await store.calendar.calendar(cal.id))?.accountId).toBeNull();
      expect(await store.calendar.range(T0, T0 + DAY)).toHaveLength(1);
    });

    it("range includes zero-length instances in [from, to), keeps protection, skips cancelled, and handles empty calendars", async () => {
      const s = await fresh();
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
      const protection = { before: 15, after: 5, departure: false, kind: "busy" as const };
      await s.calendar.saveEvent(event(cal.id, { title: "Zero at start" }), [one(T0, T0, "z0")], null);
      await s.calendar.saveEvent(event(cal.id, { title: "Zero at end" }), [one(T0 + DAY, T0 + DAY, "z1")], null);
      await s.calendar.saveEvent(event(cal.id, { title: "Cancelled", status: "cancelled" }), [one(T0 + H, T0 + 2 * H, "c")], null);
      await s.calendar.saveEvent(event(cal.id, { title: "Protected", detail: { protection } }), [one(T0 + 2 * H, T0 + 3 * H, "p")], null);
      const hits = await s.calendar.range(T0, T0 + DAY);
      expect(hits.map((h) => h.title)).toEqual(["Zero at start", "Protected"]);
      expect(hits[1]?.protection).toEqual(protection);
      expect("protection" in hits[0]!).toBe(false);
      expect(await s.calendar.range(T0, T0 + DAY, [])).toEqual([]);
      await s.calendar.updateCalendar(cal.id, { visible: false, now: NOW + 1 });
      expect(await s.calendar.range(T0, T0 + DAY)).toEqual([]);
    });

    it("range({ alerts: true }) returns normalized alerts, demoSample and protection, while default range omits alerts and demoSample (plan 564)", async () => {
      const s = await fresh();
      const cal = await s.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
      const protection = { before: 15, after: 5, departure: true, kind: "busy" as const };
      const eCustom = await s.calendar.saveEvent(event(cal.id, { title: "Custom", detail: { alerts: [0, 15, -1, 2.5, "10"] } }), [one(T0, T0 + H, "c")], null);
      const eMuted = await s.calendar.saveEvent(event(cal.id, { title: "Muted", detail: { alerts: [] } }), [one(T0 + H, T0 + 2 * H, "m")], null);
      const eNone = await s.calendar.saveEvent(event(cal.id, { title: "None", detail: { notes: "plain" } }), [one(T0 + 2 * H, T0 + 3 * H, "n")], null);
      const eDemo = await s.calendar.saveEvent(event(cal.id, { title: "Demo", detail: { demoSample: true, alerts: [10] } }), [one(T0 + 3 * H, T0 + 4 * H, "d")], null);
      const eDemoOnly = await s.calendar.saveEvent(event(cal.id, { title: "DemoOnly", detail: { demoSample: "yes" } }), [one(T0 + 3 * H + 30 * 60_000, T0 + 4 * H, "do")], null);
      const eDemoFalse = await s.calendar.saveEvent(event(cal.id, { title: "DemoFalse", detail: { demoSample: false, alerts: [5] } }), [one(T0 + 4 * H, T0 + 5 * H, "df")], null);
      const eProt = await s.calendar.saveEvent(event(cal.id, { title: "Protected", detail: { protection } }), [one(T0 + 5 * H, T0 + 6 * H, "p")], null);
      const eDeclined = await s.calendar.saveEvent(event(cal.id, { title: "Declined", myAnswer: "declined", detail: { alerts: [10], demoSample: true, protection } }), [one(T0 + 6 * H, T0 + 7 * H, "dc")], null);

      const store = await reopen(s);
      const plain = await store.calendar.range(T0, T0 + DAY);
      expect(plain).toHaveLength(8);
      for (const h of plain) {
        expect(Object.hasOwn(h, "alerts")).toBe(false);
        expect(Object.hasOwn(h, "demoSample")).toBe(false);
      }
      expect(plain.find((h) => h.eventId === eProt.id)?.protection).toEqual(protection);

      const withAlerts = await store.calendar.range(T0, T0 + DAY, undefined, { alerts: true });
      const byId = (id: number) => withAlerts.find((h) => h.eventId === id)!;
      expect(byId(eCustom.id).alerts).toEqual([0, 15]);
      expect(Object.hasOwn(byId(eCustom.id), "demoSample")).toBe(false);
      expect(byId(eMuted.id).alerts).toEqual([]);
      expect(byId(eNone.id).alerts).toEqual([]);
      expect(byId(eDemo.id)).toMatchObject({ alerts: [10], demoSample: true });
      expect(byId(eDemoOnly.id)).toMatchObject({ alerts: [], demoSample: true });
      expect(byId(eDemoFalse.id).alerts).toEqual([5]);
      expect(Object.hasOwn(byId(eDemoFalse.id), "demoSample")).toBe(false);
      expect(byId(eProt.id)).toMatchObject({ alerts: [], protection });
      expect(byId(eDeclined.id)).toMatchObject({ alerts: [], protection });
      expect(Object.hasOwn(byId(eDeclined.id), "demoSample")).toBe(false);
    });
  });
}
