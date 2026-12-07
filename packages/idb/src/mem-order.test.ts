/** Plan 321's final review (A15): an ordered table's key order follows every insert, delete and rollback. */
import { describe, expect, it } from "vitest";
import { MemDb } from "./mem";

describe("an ordered table", () => {
  it("walks its keys in order from a cursor and knows its last, through deletes, re-inserts, rollbacks and compactions", () => {
    const db = new MemDb([{ name: "marks", key: ["id"], ordered: true }], []);
    const t = db.table("marks");
    const live = new Set<number>();
    const check = () => {
      const sorted = [...live].sort((a, b) => a - b);
      for (const after of [0, 5, 37, 150, 499, 1000]) expect([...t.keysAfter(after)]).toEqual(sorted.filter((k) => k > after));
      expect(t.lastKey()).toBe(sorted.at(-1) ?? 0);
    };
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    for (let round = 0; round < 40; round++) {
      db.tx(() => {
        for (let i = 0; i < 50; i++) {
          const k = 1 + rand(500);
          if (rand(3) === 0) {
            t.delete(k);
            live.delete(k);
          } else {
            t.put({ id: k });
            live.add(k);
          }
        }
      });
      db.takeCommit();
      check();
      // a unit that fails leaves the order as it was
      const before = new Set(live);
      expect(() =>
        db.tx(() => {
          for (let i = 0; i < 20; i++) {
            const k = 1 + rand(600);
            if (rand(2)) t.delete(k);
            else t.put({ id: k });
          }
          throw new Error("rolled back");
        }),
      ).toThrow("rolled back");
      expect(live).toEqual(before);
      check();
    }
    // most keys gone at once: compacted, still in order
    db.tx(() => {
      for (const k of [...live].slice(0, Math.floor(live.size * 0.9))) {
        t.delete(k);
        live.delete(k);
      }
    });
    check();
  });
});
