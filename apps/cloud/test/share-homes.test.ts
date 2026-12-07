/**
 * Plan 321 §5: one mail account's forward home between two Macs of one Pro Terno account (one SQLite, one IndexedDB),
 * through the app's own homes client, records engine and transport, against the real Worker: the first take, the other
 * Mac seeing it and refused a take while the home confirms, the home's confirmation, a planned move (the new home sends
 * at once, the old one drops its queue), a release and the take after it, answering the home it replaced.
 */
import { cleanup, ForwardHomes } from "@terno/backend/sync-testing";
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

/** a Mac's homes, with a synced forward on its one mail account (the records' part, played here) */
async function homesOf(m: Mac) {
  const dropped: number[] = [];
  const resumed: number[] = [];
  const homes = new ForwardHomes({
    store: m.store,
    engine: () => m.devices.records(),
    gone: () => m.devices.standing() === "gone",
    bodiesRead: async () => false,
    forwardsPlanned: async () => {},
    drained: async () => {},
    resumed: (a) => void resumed.push(a),
    dropped: (a) => void dropped.push(a),
    now: () => Date.now() + m.clock.skew,
    log: () => {},
  });
  homes.useSyncedForwards(() => true);
  const account = (await m.store.accounts.list())[0]!.id;
  /** a pull, and what it said taken in */
  const pull = async () => {
    await m.devices.records()!.pull();
    await homes.refresh();
  };
  return { homes, account, dropped, resumed, pull, may: () => homes.mayForward(account) };
}

describe("plan 321 §5: a forward home between two Macs against the real Worker", () => {
  it("take, seen by the other Mac and refused to it while the home confirms; a move hands it over at once; a release lets the other take it", async () => {
    const address = email("homes");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, threads: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", threads: true });
    await O.stepUp();
    await pair(O, N);
    await vi.waitFor(() => expect(O.devices.records() && N.devices.records()).toBeTruthy(), SLOW);
    const o = await homesOf(O);
    const n = await homesOf(N);
    try {
      // the first home: nobody's before it, so it may send at once
      const first = await o.homes.take(o.account, null);
      expect(first).toMatchObject({ ok: true, previous: null });
      expect(first.ok && first.activeAfter).toBeLessThanOrEqual(Date.now() + 5_000);
      expect(await o.may()).toBe(true);
      expect(o.resumed).toContain(o.account);

      // the laptop sees the studio is the home; it may neither send nor take it while the studio confirms
      await n.pull();
      expect(n.homes.home(address)).toMatchObject({ self: false, installId: O.id, released: false });
      expect(await n.may()).toBe(false);
      expect(await n.homes.take(n.account, O.id)).toMatchObject({ ok: false, failure: { kind: "homeActive" } });

      // the studio's confirmation (its last is over 15 minutes old) reaches the laptop with its sent-through time
      const seen = n.homes.home(address)!.homeSeenAt!;
      O.clock.skew = 16 * 60_000;
      await o.homes.beforeIngest(o.account);
      await n.pull();
      expect(n.homes.home(address)!.homeSeenAt).toBeGreaterThan(seen);
      expect(n.homes.home(address)!.sentThrough).not.toBeNull();

      // a planned move: the laptop is the home at once, the studio drops its queue
      expect(await o.homes.move(o.account, N.id)).toBe(true);
      expect(await o.may()).toBe(false);
      expect(o.dropped).toContain(o.account);
      await n.pull();
      expect(n.homes.home(address)).toMatchObject({ self: true, released: false });
      expect(await n.may()).toBe(true);

      // the laptop lets go: the studio may take it at once, and hears whom it replaced
      await n.homes.release(n.account);
      expect(await n.may()).toBe(false);
      await o.pull();
      expect(o.homes.home(address)).toMatchObject({ installId: N.id, released: true });
      const again = await o.homes.take(o.account, N.id);
      expect(again).toMatchObject({ ok: true, previous: { installId: N.id } });
      expect(again.ok && again.previous?.lastContact).toBeTypeOf("number");
      expect(await o.may()).toBe(true);
    } finally {
      o.homes.stop();
      n.homes.stop();
    }
  }, 60_000);
});
