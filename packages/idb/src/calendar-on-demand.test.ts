import "fake-indexeddb/auto";
import type { Platform } from "@terno/store";
import { describe, expect, it } from "vitest";
import { nodeBodyPreparationFactory } from "../../db/src/node-driver";
import { IdbMailStore } from "./store";

const platform: Pick<Platform, "uuid" | "yield" | "bodyPreparation"> = { uuid: () => crypto.randomUUID(), yield: () => new Promise((r) => setTimeout(r, 0)), bodyPreparation: nodeBodyPreparationFactory };
const open = (name: string) => IdbMailStore.open({ name, factory: indexedDB, platform, instantSearch: false });
const NOW = 1_800_000_000_000;

describe("plan 475: the calendar's tables on IndexedDB", () => {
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
});
