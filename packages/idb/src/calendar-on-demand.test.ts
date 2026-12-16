import "fake-indexeddb/auto";
import type { Platform } from "@terno/store";
import { ingest, msg, withAccounts } from "@terno/store/conformance";
import { describe, expect, it } from "vitest";
import { nodeBodyPreparationFactory } from "../../db/src/node-driver";
import { IdbMailStore } from "./store";

const platform: Pick<Platform, "uuid" | "yield" | "bodyPreparation"> = { uuid: () => crypto.randomUUID(), yield: () => new Promise((r) => setTimeout(r, 0)), bodyPreparation: nodeBodyPreparationFactory };
const open = (name: string) => IdbMailStore.open({ name, factory: indexedDB, platform, instantSearch: false });
const NOW = 1_800_000_000_000;

describe("plan 475: the calendar's tables on IndexedDB", () => {
  it("finishes the first calendar write before closing, even while the tables load", async () => {
    const name = `cal-close-${Math.random()}`;
    const first = await open(name);
    const write = first.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
    await Promise.all([write, first.close()]);
    const reopened = await open(name);
    try {
      expect((await reopened.calendar.calendars()).map((c) => c.name)).toEqual(["Mine"]);
    } finally {
      await reopened.close();
    }
  });

  it("finishes account removal before closing during the calendar's first load", async () => {
    const name = `cal-remove-${Math.random()}`;
    const first = await open(name);
    const [id] = await withAccounts(first, 1);
    await first.calendar.createCalendar({ syncId: "bound", accountId: id!, source: "local", name: "Mine", now: NOW });
    await first.close();
    const store = await open(name);
    await Promise.all([store.accounts.remove(id!), store.close()]);
    const reopened = await open(name);
    try {
      expect(await reopened.accounts.list()).toHaveLength(0);
      expect(await reopened.calendar.calendars()).toMatchObject([{ accountId: null }]);
    } finally {
      await reopened.close();
    }
  });

  it("stay on disk through a reopen until the calendar is used (nothing read while Calendar is off: Astra review #10)", async () => {
    const name = `cal-on-demand-${Math.random()}`;
    const first = await open(name);
    const cal = await first.calendar.createCalendar({ syncId: "c1", accountId: null, source: "local", name: "Mine", now: NOW });
    await first.calendar.saveEvent({ syncId: "e1", calendarId: cal.id, uid: "u1", start: { kind: "date", date: "2027-03-01" }, end: { kind: "date", date: "2027-03-02" }, allDay: true, firstMs: Date.UTC(2027, 2, 1), title: "Trip", now: NOW }, [{ occurrenceKey: "k", startMs: Date.UTC(2027, 2, 1), endMs: Date.UTC(2027, 2, 2), allDay: true }], null);
    await first.close();
    const store = await open(name);
    const inside = store as unknown as { loaded: Promise<void>; db: { table(name: string): { size: number } } };
    await inside.loaded;
    expect(store.calendarInMemory).toBe(false);
    expect(inside.db.table("cal_events").size).toBe(0);
    // first use: the whole calendar, its ids going on after the stored ones
    expect((await store.calendar.calendars()).map((c) => c.name)).toEqual(["Mine"]);
    expect((await store.calendar.range(Date.UTC(2027, 2, 1), Date.UTC(2027, 2, 3))).map((h) => h.title)).toEqual(["Trip"]);
    const next = await store.calendar.createCalendar({ syncId: "c2", accountId: null, source: "local", name: "Other", now: NOW });
    expect(next.id).toBeGreaterThan(cal.id);
    await store.close();
  });

  it("an event made from a message stays editable when the message goes while the calendar is on disk (Astra round 2 #2)", async () => {
    const name = `cal-on-demand-msg-${Math.random()}`;
    const first = await open(name);
    const [a] = await withAccounts(first, 1);
    await ingest(first, [msg({ accountId: a!, providerMsgId: "invite" })]);
    const messageId = (await first.debug.snapshot()).messages.find((m) => m.providerMsgId === "invite")!.id;
    const cal = await first.calendar.createCalendar({ syncId: "c1", accountId: a!, source: "local", name: "Mine", now: NOW });
    const input = { syncId: "e1", calendarId: cal.id, uid: "u1", start: { kind: "date", date: "2027-03-01" }, end: { kind: "date", date: "2027-03-02" }, allDay: true, firstMs: Date.UTC(2027, 2, 1), title: "Trip", sourceMessageId: messageId, now: NOW } as const;
    const e = await first.calendar.saveEvent(input, [{ occurrenceKey: "k", startMs: Date.UTC(2027, 2, 1), endMs: Date.UTC(2027, 2, 2), allDay: true }], null);
    await first.close();
    const store = await open(name);
    await store.whenLoaded();
    expect(store.calendarInMemory).toBe(false);
    await store.sync.remove([messageId]);
    // edited later: saved, never refused for the message it no longer finds
    await expect(store.calendar.saveEvent({ ...input, id: e.id, title: "Trip (moved)", sourceMessageId: undefined }, "keep", null)).resolves.toMatchObject({ title: "Trip (moved)" });
    await store.close();
  });
});
