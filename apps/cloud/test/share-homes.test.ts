/**
 * Plan 321 §5: one mail account's forward home between two Macs of one Pro Terno account (one SQLite, one IndexedDB),
 * through the app's own homes client, records engine and transport, against the real Worker: the first take, the other
 * Mac seeing it and refused a take while the home confirms, the home's confirmation, a planned move (the new home sends
 * at once, the old one drops its queue), a release and the take after it, answering the home it replaced.
 */
import { cleanup, ForwardHomes, ForwardTakeover, mailAtAdapter } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { advance, DAY, email, objectSql } from "./share-kit";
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
    link: () => m.devices.homesLink(),
    standing: () => m.devices.standing(),
    bodiesRead: async () => false,
    forwardsPlanned: async () => {},
    drained: async () => {},
    resumed: async (a) => void resumed.push(a),
    dropped: (a) => void dropped.push(a),
    became: (a, view) => takeover.became(a, view),
    taken: (a, take) => takeover.taken(a, take),
    takeRefused: (a) => takeover.takeRefused(a),
    lost: (a) => takeover.lost(a),
    now: () => Date.now() + m.clock.skew,
    log: () => {},
  });
  homes.useSyncedForwards(() => true);
  const account = (await m.store.accounts.list())[0]!.id;
  const takeover = new ForwardTakeover({
    store: m.store,
    homes,
    engine: () => m.devices.records(),
    members: () => {
      const listed = m.last().devices;
      return listed.length && listed.every((d) => d.installId) ? new Set(listed.map((d) => d.installId!)) : null;
    },
    offered: async () => true,
    carried: async () => [],
    approveTaken: async () => {},
    unapproved: async () => [],
    planned: () => {},
    changed: () => {},
    now: () => Date.now() + m.clock.skew,
    log: () => {},
  });
  /** a pull, and what it said taken in */
  const pull = async () => {
    await m.devices.records()!.pull();
    await homes.refresh();
  };
  const view = async () => (await takeover.view()).get(account)!;
  return { homes, takeover, account, dropped, resumed, pull, view, may: () => homes.mayForward(account) };
}

describe("plan 321 §5: a forward home between two Macs against the real Worker", () => {
  it("take, seen by the other Mac and refused to it while the home confirms; a move hands it over at once; a release lets the other take it", async () => {
    const address = email("homes");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, threads: true, kinds: [mailAtAdapter] });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", threads: true, kinds: [mailAtAdapter] });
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
      expect(await o.homes.move(o.account, N.id)).toEqual({ ok: true });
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

  /** two paired Macs holding one mailbox, each with its homes and take-over; the studio the account's first home */
  async function homed(tag: string) {
    const address = email(tag);
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, threads: true, kinds: [mailAtAdapter] });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", threads: true, kinds: [mailAtAdapter] });
    await O.stepUp();
    await pair(O, N);
    await vi.waitFor(() => expect(O.devices.records() && N.devices.records()).toBeTruthy(), SLOW);
    const o = await homesOf(O);
    const n = await homesOf(N);
    expect(await o.homes.take(o.account, null)).toMatchObject({ ok: true, previous: null });
    await n.pull();
    return { address, O, N, o, n };
  }

  it("a home a day without confirming, by the object's clock, is offered to the other Mac and taken; each Mac's addresses name the devices for the picker", async () => {
    const { address, O, N, o, n } = await homed("takeover");
    try {
      // the picker: each Mac says the addresses it holds, the studio's names the laptop
      o.takeover.refresh();
      n.takeover.refresh();
      await vi.waitFor(async () => {
        await N.devices.records()!.push();
        await O.devices.records()!.pull();
        expect((await o.view()).devices).toEqual([{ installId: N.id, name: "Laptop" }]);
      }, SLOW);
      // not a day yet: nothing offered, and a take of the laptop's own is refused
      expect((await n.view()).away).toBeNull();
      expect(await n.takeover.take(n.account)).toMatchObject({ ok: false, failure: { kind: "notAway" } });
      // a day on the object's clock with no confirmation: the laptop's pull learns the time, and it's offered
      await advance(h, O.accountId, DAY + 60_000);
      await n.pull();
      expect((await n.view()).away).toMatchObject({ device: "Studio" });
      expect(await n.takeover.take(n.account)).toEqual({ ok: true });
      expect(n.homes.home(address)).toMatchObject({ self: true, released: false });
      // the studio's hour ran out a day ago: the laptop may send at once
      expect(await n.may()).toBe(true);
      expect(await n.view()).toMatchObject({ away: null, holding: false });
      // the studio comes back: its pull says the laptop is the home; it drops its queue
      await o.pull();
      expect(await o.may()).toBe(false);
      expect(o.dropped).toContain(o.account);
    } finally {
      for (const x of [o, n]) {
        x.homes.stop();
        x.takeover.stop();
      }
    }
  }, 60_000);

  it("removing the home device offers the take-over at once; the new home holds until the removed one's hour has run out", async () => {
    const { address, O, N, o, n } = await homed("takeover-removed");
    try {
      expect((await n.view()).away).toBeNull();
      await N.stepUp();
      await N.devices.remove(O.id, false);
      expect((await n.view()).away).toMatchObject({ device: "Studio" });
      expect(await n.takeover.take(n.account)).toEqual({ ok: true });
      expect(n.homes.home(address)).toMatchObject({ self: true });
      // the studio may have kept sending under its own hour: the laptop holds until it has run out
      expect(await n.may()).toBe(false);
      expect(await n.view()).toMatchObject({ holding: true });
      expect(n.homes.home(address)!.activeAfter).toBeGreaterThan(Date.now());
    } finally {
      for (const x of [o, n]) {
        x.homes.stop();
        x.takeover.stop();
      }
    }
  }, 60_000);

  it("the final review's G1: every change to a home has a newer revision; a pull's view from before a move never undoes it", async () => {
    const { address, O, N, o } = await homed("revs");
    try {
      const revOf = async () => Number((await objectSql(h, O.accountId, "SELECT rev FROM homes"))[0]!.rev);
      await o.pull();
      const first = await revOf();
      expect(O.devices.records()!.homes()[0]!.rev).toBe(first);
      // what a pull read, its answer still on the way
      const stale = [...O.devices.records()!.homes()];
      O.clock.skew = 16 * 60_000;
      await o.homes.beforeIngest(o.account);
      expect(await revOf()).toBeGreaterThan(first);
      const confirmed = await revOf();
      expect(await o.homes.move(o.account, N.id)).toEqual({ ok: true });
      expect(await revOf()).toBeGreaterThan(confirmed);
      // the old pull's answer comes now: the studio stays not the home, and holds
      await o.homes.pulled(stale);
      expect(o.homes.home(address)).toMatchObject({ self: false, installId: N.id });
      expect(await o.may()).toBe(false);
    } finally {
      o.homes.stop();
    }
  }, 60_000);

  it("the final review's G8: a take answered after the home let go splits at its release, as the object says, though the taker hadn't heard", async () => {
    const { O, o, n } = await homed("released-take");
    try {
      // a day without the studio's confirmation (the object's clock): the laptop is offered the home
      await advance(h, O.accountId, DAY + 60_000);
      await n.pull();
      expect((await n.view()).away).toMatchObject({ device: "Studio" });
      // the studio lets go before the laptop's take; the laptop hasn't pulled since
      await o.homes.release(o.account);
      const releasedAt = Number((await objectSql(h, O.accountId, "SELECT home_seen_at AS at FROM homes"))[0]!.at);
      expect(await n.takeover.take(n.account)).toEqual({ ok: true });
      // its own stretch starts at the release, not an hour after it
      expect(await n.takeover.floors()).toEqual([{ accountId: n.account, after: releasedAt - 1 }]);
      expect(await n.may()).toBe(true);
    } finally {
      for (const x of [o, n]) {
        x.homes.stop();
        x.takeover.stop();
      }
    }
  }, 60_000);

  it("a Pro lapse changes nothing for forwards (review A1, G1): the home confirms over its light link and may send; the other Mac stays off", async () => {
    const { O, N, o, n } = await homed("lapse");
    try {
      // which accounts sync manages is kept while the engines run
      await o.pull();
      await n.pull();
      await h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), O.accountId).run();
      for (const m of [O, N]) {
        m.state.pro = false;
        await m.devices.refresh();
        expect(m.devices.standing()).toBe("lapsed");
        expect(m.devices.records()).toBeNull();
      }
      const seen = async () => Number((await objectSql(h, O.accountId, "SELECT home_seen_at AS at FROM homes"))[0]!.at);
      const before = await seen();
      // 20 minutes on: the home's confirmation before its mail goes without Pro, and it still may send
      O.clock.skew = 20 * 60_000;
      await advance(h, O.accountId, 20 * 60_000);
      await o.homes.beforeIngest(o.account);
      expect(await seen()).toBeGreaterThan(before);
      expect(await o.may()).toBe(true);
      expect(await n.may()).toBe(false);
    } finally {
      for (const x of [o, n]) {
        x.homes.stop();
        x.takeover.stop();
      }
    }
  }, 60_000);
});
