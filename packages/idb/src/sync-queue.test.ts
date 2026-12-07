/**
 * Plan 320's substrate review (A15): an account's queued pushes in order in memory, as SQL's `sync_outbox_order` is.
 * Pages follow acknowledgements in any order, a rolled-back one, accounts side by side, and a list tidied past its gone ids.
 */
import { describe, expect, it } from "vitest";
import type { Ctx } from "./mail";
import { createMemDb } from "./schema";
import { ackSyncOutbox, clearSyncAccount, enqueueSyncOutbox, nextSyncOutbox } from "./sync-records";

const NOW = Date.UTC(2026, 11, 7, 12);
const hlc = (n: number) => `${String(NOW + n).padStart(15, "0")}:000000:inst_aaaaaaaa`;

function setup() {
  const db = createMemDb();
  const c = { db } as unknown as Ctx;
  const enqueue = (acct: string, keys: string[], at = 0) => db.tx(() => enqueueSyncOutbox(c, acct, keys.map((key) => ({ kind: "setting", key, hlc: hlc(at), payload: "{}" })), NOW));
  const next = (acct: string, limit = 100) => nextSyncOutbox(c, acct, limit).map((e) => e.key);
  const ack = (acct: string, keys: string[]) => db.tx(() => ackSyncOutbox(c, acct, nextSyncOutbox(c, acct, 10_000).filter((e) => keys.includes(e.key))));
  return { db, c, enqueue, next, ack };
}

describe("an account's queued pushes in order (IndexedDB's memory half)", () => {
  it("pages oldest first through acknowledgements anywhere, an edit keeping its place, accounts apart", () => {
    const { enqueue, next, ack } = setup();
    enqueue("a", ["1", "2", "3", "4", "5"]);
    enqueue("b", ["x", "y"]);
    enqueue("a", ["6"]);
    // an edit of a queued push keeps its place
    enqueue("a", ["2"], 9);
    expect(next("a")).toEqual(["1", "2", "3", "4", "5", "6"]);
    ack("a", ["2", "4"]);
    expect(next("a", 3)).toEqual(["1", "3", "5"]);
    ack("a", ["1", "3"]);
    expect(next("a", 1)).toEqual(["5"]);
    enqueue("a", ["2"]);
    expect(next("a")).toEqual(["5", "6", "2"]);
    expect(next("b")).toEqual(["x", "y"]);
  });

  it("a rolled-back acknowledgement puts the pushes back in their places, a page read inside it or not", () => {
    const { db, c, enqueue, next } = setup();
    enqueue("a", ["1", "2", "3", "4"]);
    expect(() =>
      db.tx(() => {
        ackSyncOutbox(c, "a", nextSyncOutbox(c, "a", 3));
        // read inside: the gone ones are walked over and dropped from the list
        expect(next("a")).toEqual(["4"]);
        throw new Error("IndexedDB refused the write");
      }),
    ).toThrow("refused");
    expect(next("a")).toEqual(["1", "2", "3", "4"]);
    // an insert rolled back is gone again
    expect(() =>
      db.tx(() => {
        enqueueSyncOutbox(c, "a", [{ kind: "setting", key: "5", hlc: hlc(0), payload: "{}" }], NOW);
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(next("a")).toEqual(["1", "2", "3", "4"]);
  });

  it("past many gone pushes the list is tidied, and the order and a sign-out still hold", () => {
    const { db, c, enqueue, next, ack } = setup();
    const keys = Array.from({ length: 3_000 }, (_, i) => `k${String(i).padStart(4, "0")}`);
    enqueue("a", keys);
    // two in three acknowledged, between live ones: past a thousand gone and half the list, it's rebuilt from the rows
    ack("a", keys.filter((_, i) => i % 3 !== 0));
    expect(next("a", 3)).toEqual(["k0000", "k0003", "k0006"]);
    expect(next("a", 10_000)).toHaveLength(1_000);
    while (db.tx(() => clearSyncAccount(c, "a", 400)).more);
    expect(next("a")).toEqual([]);
    enqueue("a", ["new"]);
    expect(next("a")).toEqual(["new"]);
  });
});
