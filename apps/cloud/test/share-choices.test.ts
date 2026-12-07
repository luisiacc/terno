/**
 * Plan 348: the per-sender choices on two Macs of one Pro Terno account (one SQLite, one IndexedDB), through the app's own
 * commands, records engine and transport, against the real Worker: O's choices seeded inside the pairing, N's first join
 * a union by when each was set, then changes both ways.
 */
import { cleanup } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { email } from "./share-kit";
import { cloudMac, pair, type Mac } from "./share-macs";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 15_000 };
const HOUR = 3_600_000;
const muted = async (m: Mac) => (await m.choices.mutes.list()).map((x) => x.key).sort();

describe("plan 348: per-sender choices between two Macs against the real Worker", () => {
  it("a first join unions them by when each was set; mutes, Shows and person rules then go both ways", async () => {
    const address = email("choices");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, choices: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", choices: true });
    const now = Date.now();
    await O.choices.mutes.mute({ on: "sender", key: "promo@shop.test", name: "Shop", at: now - HOUR });
    await O.choices.personRules.set({ email: "bob@x.test", name: "Bob", person: true });
    await N.choices.mutes.mute({ on: "kind", key: "delivery", at: now - 2 * HOUR });
    // N says Shop counts as a person, later than O's rule for Bob, and has no rule for Bob
    await N.choices.personRules.set({ email: "promo@shop.test", name: "Shop", person: false });

    await O.stepUp();
    await pair(O, N);
    // N: the account's values, and its own extras kept and pushed
    await vi.waitFor(async () => {
      expect(await muted(N)).toEqual(["delivery", "promo@shop.test"]);
      expect((await N.choices.personRules.list()).map((r) => [r.key, r.person]).sort()).toEqual([
        ["bob@x.test", true],
        ["promo@shop.test", false],
      ]);
    }, SLOW);
    await vi.waitFor(async () => {
      O.devices.wake();
      expect(await muted(O)).toEqual(["delivery", "promo@shop.test"]);
      expect((await O.choices.personRules.list()).length).toBe(2);
    }, SLOW);

    // Show on N unmutes Shop there and on O; unmuting the kind on O reaches N
    await N.choices.shown.show({ email: "promo@shop.test", name: "Shop" });
    await O.choices.mutes.unmute("kind", "delivery");
    await vi.waitFor(async () => {
      O.devices.wake();
      N.devices.wake();
      for (const m of [O, N]) {
        expect(await muted(m)).toEqual([]);
        expect((await m.choices.shown.list()).map((s) => s.key)).toEqual(["promo@shop.test"]);
      }
    }, SLOW);
    // what was applied from the other Mac was never pushed back
    for (const m of [O, N]) await vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(m.accountId)).toBe(0), SLOW);
  }, 60_000);
});
