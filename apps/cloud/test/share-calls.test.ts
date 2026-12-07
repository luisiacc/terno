/** Plan 320 §2–3: the call cache in the account's share object (Miniflare), through the Worker. */
import { LEASE_MS, SHARE_BOUNDS } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorker, type Harness } from "./harness";
import { advance, alarmOf, objectSql, rand, shared } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

describe("plan 320: the call cache", () => {
  it("claim, held, a wait woken by the put (its timer cleared), a hit; answers are write-once", async () => {
    const { O, N, keys } = await shared(h, "calls");
    const key = rand();
    expect((await O.share("calls/lookup", { key })).body.state).toBe("miss");
    const grant = await O.share("calls/claim", { key, attempt: "attempt_one" });
    expect(grant.body).toMatchObject({ state: "granted", gen: 0, epoch: 1 });
    expect(grant.body.time).toBeTypeOf("number");
    const lease = grant.body.lease as string;
    const held = await N.share("calls/claim", { key, attempt: "attempt_two" });
    expect(held.body.state).toBe("held");
    expect(held.body.until).toBeGreaterThan(Date.now() + LEASE_MS - 5_000);
    // a resend whose answer was lost gets its own grant back
    expect((await O.share("calls/claim", { key, attempt: "attempt_one" })).body).toMatchObject({ state: "granted", lease });
    const started = Date.now();
    const waiting = N.share("calls/wait", { key });
    await new Promise((r) => setTimeout(r, 200));
    expect((await alarmOf(h, O.accountId)).waiting).toBe(1);
    const ct = rand(200);
    const put = await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct }, { keys });
    expect(put.status).toBe(200);
    expect((await waiting).body).toMatchObject({ state: "hit", ct });
    expect(Date.now() - started).toBeLessThan(5_000);
    // the waiter and its timer are gone
    expect((await alarmOf(h, O.accountId)).waiting).toBe(0);
    expect((await N.share("calls/lookup", { key })).body).toMatchObject({ state: "hit", ct });
    expect((await N.share("calls/claim", { key, attempt: "attempt_three" })).body).toMatchObject({ state: "hit", ct });
    // the same put again answers as it did; any other is stale
    expect((await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct }, { keys })).status).toBe(200);
    const other = await O.share("calls/put", { epoch: 1, key, lease: "lse_someoneelse1", gen: 0, ct: rand(10) }, { keys });
    expect(other).toMatchObject({ status: 409, body: { error: "stale" } });
    expect((await N.share("calls/lookup", { key })).body.ct).toBe(ct);
  });

  it("release wakes a wait as free; release and put are refused for a lease that isn't current", async () => {
    const { O, N, keys } = await shared(h, "release");
    const key = rand();
    const { lease } = (await O.share("calls/claim", { key, attempt: "attempt_one" })).body;
    const waiting = N.share("calls/wait", { key });
    await new Promise((r) => setTimeout(r, 100));
    expect(await O.share("calls/release", { key, lease: "lse_notthelease0" })).toMatchObject({ status: 409, body: { error: "stale" } });
    expect((await O.share("calls/release", { key, lease })).status).toBe(200);
    expect((await waiting).body.state).toBe("free");
    expect((await alarmOf(h, O.accountId)).waiting).toBe(0);
    expect(await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct: rand(10) }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    expect((await N.share("calls/claim", { key, attempt: "attempt_two" })).body.state).toBe("granted");
  });

  it("a wait with nothing happening answers held within WAIT_MS and leaves no timer", async () => {
    const { O, N } = await shared(h, "waitout");
    const key = rand();
    await O.share("calls/claim", { key, attempt: "attempt_one" });
    const started = Date.now();
    const res = await N.share("calls/wait", { key });
    expect(res.body.state).toBe("held");
    expect(Date.now() - started).toBeGreaterThanOrEqual(9_000);
    expect((await alarmOf(h, O.accountId)).waiting).toBe(0);
  }, 20_000);

  it("a lapsed held row is simply taken; the old holder's put is then stale", async () => {
    const { O, N, keys } = await shared(h, "lapsed");
    const key = rand();
    const { lease } = (await O.share("calls/claim", { key, attempt: "attempt_one" })).body;
    await advance(h, O.accountId, LEASE_MS + 1);
    expect((await N.share("calls/lookup", { key })).body.state).toBe("miss");
    const taken = await N.share("calls/claim", { key, attempt: "attempt_two" });
    expect(taken.body.state).toBe("granted");
    expect(await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct: rand(10) }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    expect((await N.share("calls/put", { epoch: 1, key, lease: taken.body.lease, gen: 0, ct: rand(10) }, { keys })).status).toBe(200);
  });

  it("Clear AI data: signed, against the generation seen; answers and held leases go, waiters hear free, a put from before it is stale", async () => {
    const { O, N, keys } = await shared(h, "clear");
    const stored = rand();
    const g1 = (await O.share("calls/claim", { key: stored, attempt: "attempt_one" })).body.lease;
    await O.share("calls/put", { epoch: 1, key: stored, lease: g1, gen: 0, ct: rand(10) }, { keys });
    const pending = rand();
    const g2 = (await N.share("calls/claim", { key: pending, attempt: "attempt_two" })).body.lease;
    expect(await O.share("clear", { epoch: 1, gen: 0 })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect(await O.share("clear", { epoch: 1, gen: 5 }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    // someone waits on the held lease: Clear wakes it at once (the review's G15)
    const started = Date.now();
    const waiting = O.share("calls/wait", { key: pending });
    await new Promise((r) => setTimeout(r, 100));
    const cleared = await O.share("clear", { epoch: 1, gen: 0 }, { keys });
    expect(cleared).toMatchObject({ status: 200, body: { gen: 1 } });
    expect((await waiting).body.state).toBe("free");
    expect(Date.now() - started).toBeLessThan(5_000);
    expect((await alarmOf(h, O.accountId)).waiting).toBe(0);
    expect((await N.share("calls/lookup", { key: stored })).body.state).toBe("miss");
    expect(await objectSql(h, O.accountId, "SELECT key FROM calls")).toEqual([]);
    expect(await N.share("calls/put", { epoch: 1, key: pending, lease: g2, gen: 0, ct: rand(10) }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    // the lease went with it: another device claims the key at once
    expect((await O.share("calls/claim", { key: pending, attempt: "attempt_three" })).body.state).toBe("granted");
    expect((await objectSql(h, O.accountId, "SELECT v FROM meta WHERE k = 'answer_bytes'"))[0]!.v).toBe("0");
  });

  it("signatures: unsigned, another route's, another device's and another epoch's are refused", async () => {
    const { O, N, keys } = await shared(h, "sigs");
    const key = rand();
    const { lease } = (await O.share("calls/claim", { key, attempt: "attempt_one" })).body;
    const body = { epoch: 1, key, lease, gen: 0, ct: rand(10) };
    for (const o of [{}, { keys, sigRoute: "clear" as const }, { keys, installId: N.id }, { keys, epoch: 2 }, { sig: rand(64) }]) {
      expect(await O.share("calls/put", body, o), JSON.stringify(Object.keys(o))).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    }
    // a body naming another epoch, signed for it, under this epoch's key
    expect(await O.share("calls/put", { ...body, epoch: 2 }, { keys })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect((await O.share("calls/put", body, { keys })).status).toBe(200);
  });

  it("answers past 64 MB go oldest first; stored answers arm the one alarm", async () => {
    const { O, keys } = await shared(h, "evict");
    const keysPut: string[] = [];
    for (let i = 0; i < 3; i++) {
      const key = rand();
      const { lease } = (await O.share("calls/claim", { key, attempt: `attempt_${i}abcd` })).body;
      await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct: rand(1000) }, { keys });
      keysPut.push(key);
      await advance(h, O.accountId, 1000);
    }
    expect((await alarmOf(h, O.accountId)).alarmAt).not.toBeNull();
    // as if the account's answers were nearly full: the next put pushes the oldest out
    await objectSql(h, O.accountId, "UPDATE meta SET v = ? WHERE k = 'answer_bytes'", String(SHARE_BOUNDS.answerBytes - 500));
    const key = rand();
    const { lease } = (await O.share("calls/claim", { key, attempt: "attempt_last1" })).body;
    await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct: rand(1000) }, { keys });
    expect((await O.share("calls/lookup", { key: keysPut[0]! })).body.state).toBe("miss");
    expect((await O.share("calls/lookup", { key: keysPut[1]! })).body.state).toBe("hit");
    expect((await O.share("calls/lookup", { key })).body.state).toBe("hit");
  });

  it("expired answers and lapsed leases are swept by the alarm, which then disarms", async () => {
    const { O, keys } = await shared(h, "sweep");
    const key = rand();
    const { lease } = (await O.share("calls/claim", { key, attempt: "attempt_one" })).body;
    await O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct: rand(10) }, { keys });
    await O.share("calls/claim", { key: rand(), attempt: "attempt_two" });
    await advance(h, O.accountId, 36 * 24 * 60 * 60_000);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect(await objectSql(h, O.accountId, "SELECT count(*) AS n FROM calls")).toEqual([{ n: 0 }]);
    expect((await alarmOf(h, O.accountId)).alarmAt).toBeNull();
  });
});
