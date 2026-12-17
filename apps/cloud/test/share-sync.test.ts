/**
 * Plan 320: the two halves together. Macs running the app's own Devices, records engine, transport and CloudClient
 * (one on SQLite, one on IndexedDB), each with its own secrets, install and session of one Pro Terno account, against
 * the real Worker and its share object in Miniflare. The record kind is a test one ("note"); the real kinds come with
 * plans 348 and 321.
 */
import { cleanup, rootName } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { cloudMac, joinBoxes, pair, routesLogged, settle, type Mac } from "./share-macs";
import { DAY, email, objectSql } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 15_000 };
const MINUTE = 60_000;

/** the epoch's `R` as this Mac keeps it */
async function root(m: Mac, epoch: number): Promise<string | null> {
  const blob = await m.store.secrets.get(rootName(m.accountId, epoch));
  return blob ? m.secrets.open(rootName(m.accountId, epoch), blob, "other") : null;
}

/** a note written on a Mac, as the app's own store command would through the engine */
async function write(m: Mac, key: string, value: unknown): Promise<void> {
  m.notes.table.set(key, value);
  await m.devices.records()!.writeLocal("note", key, { value });
}

describe("plan 320: two Macs against the real Worker", () => {
  it("§4.7: N joins by signing in through the mailbox with nothing typed, O's notes seeded before it answers, the hidden messages gone, N's first join, notes both ways, and a clock 10 minutes ahead restamped", async () => {
    const address = email("sync");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, notes: { theme: "dark", density: "airy" } });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", notes: { theme: "light", font: "SF" } });
    // one device sends nothing
    const from = h.logs.length;
    O.devices.wake();
    expect((await O.devices.state()).status).toBe("off");
    expect(routesLogged(h, from)).toEqual([]);

    // N signs in: its sign-in knocks on O, which bootstraps for N's join (its own fresh sign-in, nothing typed) and answers
    await pair(O, N);
    expect(N.last()).toMatchObject({ status: "paired", joining: null, pairing: null });
    // every member says a device was added, from the server's own list (A5)
    await settle(() => O.last().added.some((a) => a.installId === N.id), () => O.last().added);
    // N removed both hidden messages once it was in
    expect(joinBoxes.get(address.toLowerCase())?.size ?? 0).toBe(0);

    // the same R on both, under epoch 1
    expect(await root(O, 1)).toBeTruthy();
    expect(await root(N, 1)).toBe(await root(O, 1));
    // O's notes went up with the family's seeded mark before the commit, never a default
    const logged = routesLogged(h, from);
    const seeded = logged.findIndex((l) => l.route === "records/push" && l.status === 200);
    expect(seeded).toBeGreaterThan(-1);
    expect(seeded).toBeLessThan(logged.findIndex((l) => l.route === "join/answer" && l.status === 200));
    expect(logged.filter((l) => l.route === "join/done").map((l) => l.status)).toEqual([200]);
    expect(await objectSql(h, O.accountId, "SELECT k FROM meta WHERE k LIKE 'seeded:%'")).toEqual([{ k: "seeded:notes" }]);

    // N's first join: the account's values win, its own extra goes up, its own kept for 30 days
    await vi.waitFor(() => expect(Object.fromEntries(N.notes.table)).toEqual({ theme: "dark", font: "SF" }), SLOW);
    expect(N.last().restoreUntil).toBeGreaterThan(Date.now() + 29 * DAY);
    await vi.waitFor(async () => {
      await O.devices.state();
      expect(O.notes.table.get("font")).toBe("SF");
    }, SLOW);
    // both Macs listed, by name
    expect((await N.devices.state()).devices.map((d) => [d.name, d.self])).toEqual([
      ["Studio", false],
      ["Laptop", true],
    ]);

    // a note written on one Mac arrives and applies on the other, both ways
    await write(O, "accent", "blue");
    await vi.waitFor(async () => {
      N.devices.wake();
      expect(N.notes.table.get("accent")).toBe("blue");
    }, SLOW);
    await write(N, "accent", "green");
    await vi.waitFor(async () => {
      O.devices.wake();
      expect(O.notes.table.get("accent")).toBe("green");
    }, SLOW);

    // O's clock jumps 10 minutes ahead after its offset was learned: 409 clock, restamped at the server's time, it lands
    await vi.waitFor(async () => expect(await O.store.syncRecords.outbox.count(O.accountId)).toBe(0), SLOW);
    const before = h.logs.length;
    O.clock.skew = 10 * MINUTE;
    await write(O, "accent", "red");
    await vi.waitFor(() => expect(routesLogged(h, before).filter((l) => l.route === "records/push").map((l) => l.status)).toEqual([409, 200]), SLOW);
    await vi.waitFor(async () => {
      N.devices.wake();
      expect(N.notes.table.get("accent")).toBe("red");
    }, SLOW);
    const walls = (await objectSql(h, O.accountId, "SELECT hlc FROM records WHERE kind = 'note'")).map((r) => Number(String(r.hlc).slice(0, 15)));
    expect(Math.max(...walls)).toBeLessThanOrEqual(Date.now() + 5 * MINUTE);
  }, 60_000);

  it("§4.7 item 5: a Mac without the Pro mailbox joins with the code O shows by itself; a wrong code fails on both and spends it; Remove: the removed Mac is refused in its own epoch; lost or stolen: a new epoch, and the others join again", async () => {
    const address = email("leave");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, notes: { theme: "dark" } });
    // N's window isn't in front: only O shows a code (a member hears every join, A5)
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", inFront: () => false });
    const P = await cloudMac(h, { email: address, name: "Mini", store: "sqlite", mailbox: null, live: true });
    await pair(O, N);

    // P holds no mailbox: its join is code mode, and O (in front) shows the code in a prompt of its own
    await P.devices.signedIn();
    O.devices.knock();
    await settle(() => P.last().joining?.phase === "code" && !!O.last().pairing?.code, () => [P.last().joining, O.last().pairing]);
    const code = O.last().pairing!.code!;
    const wrong = code === "000000" ? "000001" : "000000";
    // a wrong code: P hears it didn't match, O that the try failed; the right code is spent too
    expect(await P.devices.enterCode(wrong).catch((e: { details?: unknown }) => e.details)).toEqual({ pairing: "mismatch" });
    await vi.waitFor(() => expect(O.last().pairing).toMatchObject({ phase: "failed", failure: "tryFailed" }), SLOW);
    expect(await P.devices.enterCode(code).catch((e: { details?: unknown }) => e.details)).toMatchObject({ pairing: "expired" });
    expect(await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'pair_failed'")).toEqual([{ v: expect.stringMatching(/:1$/) }]);
    // the join lives on: once the person reads O's warning and presses Done, the next knock opens a new code
    O.devices.cancelPairing();
    await pair(O, P);
    await vi.waitFor(() => expect(P.notes.table.get("theme")).toBe("dark"), SLOW);

    await O.stepUp();
    // Remove (plain): the server ends P's sessions, so P is signed out; signed in again, it's refused in its own epoch
    await O.devices.remove(P.id, false);
    expect((await O.devices.state()).devices.map((d) => d.name)).toEqual(["Studio", "Laptop"]);
    await vi.waitFor(() => expect(P.last().status).toBe("signedOut"), SLOW);
    await P.signInAgain();
    await vi.waitFor(() => expect(P.last().status).toBe("removed"), SLOW);
    expect(P.devices.records()).toBeNull();
    // it joins again by itself (a code: no mailbox there)
    await pair(O, P);
    expect(P.last().status).toBe("paired");

    await vi.waitFor(async () => expect(await P.store.syncRecords.outbox.count(P.accountId)).toBe(0), SLOW);
    await P.devices.records()!.settled();
    // lost or stolen: N goes and the key changes; O seeds the new epoch; P, still signed in, hears a newer epoch
    await write(O, "accent", "blue");
    await O.devices.remove(N.id, true);
    expect(await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'epoch'")).toEqual([{ v: "2" }]);
    expect(await O.store.secrets.names()).toEqual([rootName(O.accountId, 2)]);
    // The surviving device learns it needs to rejoin without new mail or an artificial wake.
    await vi.waitFor(() => expect(P.last().status).toBe("setUpElsewhere"), SLOW);
    // the stolen N, signed out by the server and signed in again, hears the same
    N.devices.wake();
    await vi.waitFor(() => expect(N.last().status).toBe("signedOut"), SLOW);
    await N.signInAgain();
    await vi.waitFor(() => expect(N.last().status).toBe("setUpElsewhere"), SLOW);
    // P, a member of the previous epoch that wasn't removed, joins epoch 2 by itself with what it had, and the account's notes reach it under the new key
    await write(O, "accent", "green");
    await pair(O, P);
    expect(await P.store.secrets.names()).toEqual([rootName(P.accountId, 2)]);
    await vi.waitFor(async () => {
      P.devices.wake();
      expect(P.notes.table.get("accent")).toBe("green");
    }, SLOW);
  }, 90_000);

  it("Start over by a Mac that isn't a member (a code, never a fresh sign-in), every other session ended and joins code-only, sign-out with unpair, and sharing deleted by the cron after Pro lapsed (410)", async () => {
    const address = email("over");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, notes: { theme: "dark" } });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb" });
    await pair(O, N);

    // F, set up from scratch, starts over: only with step-up, after which it's the new epoch's only device (without the
    // Pro mailbox: holding it, F would join O's devices by itself as it signs in, now that members hear joins, A5)
    const F = await cloudMac(h, { email: address, name: "New Mac", store: "idb", notes: { theme: "light", font: "SF" }, mailbox: null });
    expect(await F.devices.startOver().catch((e: { details?: unknown }) => e.details)).toMatchObject({ stepUp: true });
    await F.stepUp();
    expect((await F.devices.startOver()).status).toBe("paired");
    expect(await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'epoch'")).toEqual([{ v: "2" }]);
    // the others' sessions ended with it (G2); signed in again, they hear sharing was set up again elsewhere
    for (const m of [O, N]) {
      m.devices.wake();
      await vi.waitFor(() => expect(m.last().status).toBe("signedOut"), SLOW);
      await m.signInAgain();
    }
    await vi.waitFor(() => expect([O.last().status, N.last().status]).toEqual(["setUpElsewhere", "setUpElsewhere"]), SLOW);
    expect(O.notes.table.get("theme")).toBe("dark");
    // O joins F's epoch, with the code F shows (the lock: no mailbox join for 7 days): a first join, so the account (F's) wins and O's extras go up
    await write(O, "accent", "blue").catch(() => {});
    await pair(F, O);
    await vi.waitFor(() => expect(O.notes.table.get("theme")).toBe("light"), SLOW);
    await vi.waitFor(async () => {
      await F.devices.state();
      expect(F.notes.table.get("accent")).toBe("blue");
    }, SLOW);

    // O, a member again, may be the one showing N's code (it hears N's join too, A5)
    await pair(F, N, { members: [O] });
    // O signs out: the server unpairs it, and its key goes before that's done; its queue, mirror and state follow
    await O.signOut();
    expect(await O.store.secrets.names()).toEqual([]);
    await vi.waitFor(async () => expect(await O.store.syncRecords.state.all(O.accountId)).toEqual(new Map()), SLOW);
    expect(O.last().status).toBe("signedOut");
    await vi.waitFor(async () => expect((await F.devices.state()).devices.map((d) => d.name)).toEqual(["New Mac", "Laptop"]), SLOW);

    // Pro lapses on the account; 181 days on, the cron deletes its sharing
    await h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), F.accountId).run();
    for (const m of [F, N]) {
      m.state.pro = false;
      await m.devices.refresh();
      expect(m.last().status).toBe("lapsed");
    }
    await h.db.prepare("UPDATE share_objects SET pro_seen_at = ? WHERE account_id = ?").bind(Date.now() - 181 * DAY, F.accountId).run();
    await h.scheduled();
    expect(await h.db.prepare("SELECT 1 FROM share_objects WHERE account_id = ?").bind(F.accountId).first()).toBeNull();
    // Devices opening on the lapsed Mac says syncing stopped for good, never that it was removed
    expect((await F.devices.state()).status).toBe("gone");
    // Pro back: N's engine starts again, its pull is told the sharing is gone (410), and it stops, keeping its notes
    await h.db.prepare("UPDATE subscriptions SET suspended_at = NULL, eligible_until = ?1 WHERE account_id = ?2").bind(Date.now() + 30 * DAY, F.accountId).run();
    const from = h.logs.length;
    N.state.pro = true;
    await N.devices.refresh();
    await vi.waitFor(() => expect(N.last().status).toBe("gone"), SLOW);
    expect(routesLogged(h, from)).toEqual([{ route: "records/pull", status: 410 }]);
    expect(N.notes.table.get("theme")).toBe("light");
  }, 90_000);
});
