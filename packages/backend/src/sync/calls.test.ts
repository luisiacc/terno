/**
 * Plan 320 §2, §11 "The task layer" and "Accounts on different devices": the call cache's client against an in-memory
 * object with the wire contract's call semantics, on one simulated clock (a held wait moves it as the object would hold).
 */
import { newPriority, type ShareOutcome } from "@terno/ai";
import { LEASE_MS, SHARE_CAP_MS, toBase64Url, WAIT_MS } from "@terno/cloud-protocol";
import { FakeCalls as Calls } from "./testing/fake-calls";
import { FakeShare } from "./testing/fake-share";
import { cleanup, macOn } from "./testing/fixtures";
import { callKey, deriveShareKeys } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CallShareClient } from "./calls";
import type { ShareFailure } from "./transport";

const ROUTE = "terno-ai/anthropic/claude-test";
const REQUEST = '["terno/request/v1","Read the mail.",[["user","<mail>due Friday</mail>"]]]';
const ANSWER = '{"items":[]}';
const keys = await deriveShareKeys(new Uint8Array(32).fill(7));
afterEach(cleanup);

/**
 * a device: its client over the object, and what it told Devices. `sharing` stands for what Devices lets the cache in
 * under (aborted: the switch off, signed out, Pro ended); `kept` is its sync_state, across a restart (`again`).
 */
function device(s: Calls, install: string, o: { dayLimit?: number; access?: () => boolean; kept?: Map<string, boolean> } = {}) {
  const guard: (number | null)[] = [];
  const refused: ShareFailure[] = [];
  const revoked = new AbortController();
  const kept = o.kept ?? new Map<string, boolean>();
  const it = { sharing: new AbortController() };
  const client = new CallShareClient({
    access: async (a) => (o.access?.() === false ? null : { acct: "acct_12345678", transport: s.transport(install), keys, epoch: s.epoch, stopped: a?.clear ? new AbortController().signal : it.sharing.signal, refused: (f) => void refused.push(f) }),
    localGuard: (until) => guard.push(until),
    clearPending: { get: async (acct) => kept.get(acct) === true, set: async (acct, on) => void kept.set(acct, on) },
    now: () => s.t,
    log: () => {},
    ...(o.dayLimit !== undefined ? { dayLimit: o.dayLimit } : {}),
  });
  const hook = client.hook(ROUTE, revoked.signal, async () => true);
  const obtain = (o2: { signal?: AbortSignal; priority?: ReturnType<typeof newPriority>; request?: string } = {}) => hook.obtain(o2.request ?? REQUEST, o2);
  return { client, hook, obtain, guard, refused, revoked, install, kept, it, again: () => device(s, install, { ...o, kept }) };
}

/** a request's key, as every device computes it */
const keyFor = (request = REQUEST) => toBase64Url(callKey(keys.kIndex, ROUTE, request));
/** another device holds the key (the object's own 110 s lease) and claims it again each time it lapses: held past the cap */
const heldElsewhere = (s: Calls, request = REQUEST) => {
  s.rows.set(keyFor(request), { state: "held", lease: "lse_other", holder: "inst_aaaaaaaa", attempt: "other", until: s.t + LEASE_MS });
  s.retake.add(keyFor(request));
};

const granted = (o: ShareOutcome) => {
  if (o.kind !== "granted") throw new Error(`not granted: ${o.kind}`);
  return o;
};
const keyOf = (s: Calls) => s.sent.find((c) => c.route === "calls/claim" || c.route === "calls/lookup")!.body.key as string;
const stored = (s: Calls, key: string) => vi.waitFor(() => expect(s.rows.get(key)?.state).toBe("stored"));

describe("plan 320 §2: look up, claim, wait", () => {
  it("one device asks and stores its answer; the other's claim is a hit with that text, opened under the key and epoch", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    const b = device(s, "inst_bbbbbbbb");
    granted(await a.obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    expect(await b.obtain()).toEqual({ kind: "hit", text: ANSWER });
    // sealed, padded and signed: the object holds no text
    const put = s.sent.find((c) => c.route === "calls/put")!;
    expect(put.o.sign).toMatchObject({ route: "calls/put", epoch: 1 });
    expect(put.body.ct).not.toContain("items");
    expect(put.body).toMatchObject({ epoch: 1, gen: 0 });
  });

  it("an answer that doesn't open (another epoch's key) is unshared, never used", async () => {
    const s = new Calls();
    granted(await device(s, "inst_aaaaaaaa").obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    s.epoch = 2;
    expect(await device(s, "inst_bbbbbbbb").obtain()).toEqual({ kind: "unshared" });
  });

  it("a held key is waited on in place and the answer arrives as a hit when the holder puts it", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    const b = device(s, "inst_bbbbbbbb");
    const grant = granted(await a.obtain());
    s.holdWaits = { release: () => {} };
    const waiting = b.obtain();
    await vi.waitFor(() => expect(s.routes(b.install)).toEqual(["calls/claim", "calls/wait"]));
    grant.publish(ANSWER);
    await stored(s, keyOf(s));
    s.holdWaits.release();
    expect(await waiting).toEqual({ kind: "hit", text: ANSWER });
  });

  it("a dead holder's key is free within 110 s: the waiter claims it when the lease lapses", async () => {
    const s = new Calls();
    const started = s.t;
    granted(await device(s, "inst_aaaaaaaa").obtain());
    // A never answers (it quit); B waits while the lease lives, then takes the key
    const b = device(s, "inst_bbbbbbbb");
    granted(await b.obtain());
    expect(s.t - started).toBeLessThanOrEqual(LEASE_MS);
    expect(s.routes(b.install).filter((r) => r === "calls/wait")).toHaveLength(Math.ceil(LEASE_MS / WAIT_MS));
  });

  it("a lease that lapses while its task queues costs at most a duplicate call: the late put is refused, the other device's stands", async () => {
    const s = new Calls();
    const aGrant = granted(await device(s, "inst_aaaaaaaa").obtain());
    // A's task waits behind the limiter past its lease; B takes the key and answers
    s.t += LEASE_MS + 1;
    const bGrant = granted(await device(s, "inst_bbbbbbbb").obtain());
    bGrant.publish('{"items":["B"]}');
    const key = keyOf(s);
    await stored(s, key);
    aGrant.publish('{"items":["A"]}');
    await vi.waitFor(() => expect(s.routes("inst_aaaaaaaa")).toContain("calls/put"));
    expect(await device(s, "inst_cccccccc").obtain()).toEqual({ kind: "hit", text: '{"items":["B"]}' });
  });

  it("a claim whose answer is lost is sent once more with the same attempt and gets its own grant back", async () => {
    const s = new Calls();
    s.lost.push("calls/claim");
    const a = device(s, "inst_aaaaaaaa");
    granted(await a.obtain());
    const claims = s.sent.filter((c) => c.route === "calls/claim");
    expect(claims).toHaveLength(2);
    expect(claims[1]!.body.attempt).toBe(claims[0]!.body.attempt);
    expect(claims.map((c) => c.o.budgetMs)).toEqual([2_000, 2_000]);
  });

  it("a put whose answer is lost is sent again (twice at most); a refused one releases", async () => {
    const s = new Calls();
    s.lost.push("calls/put", "calls/put");
    granted(await device(s, "inst_aaaaaaaa").obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    expect(s.routes().filter((r) => r === "calls/put")).toHaveLength(3);
  });

  it("any failure is unshared at once: an unreachable object, a busy one, a claim lost twice", async () => {
    for (const failure of [{ kind: "unreachable" }, { kind: "busy", until: null }] as ShareFailure[]) {
      const s = new Calls();
      s.refuse.set("calls/claim", failure);
      expect(await device(s, "inst_aaaaaaaa").obtain()).toEqual({ kind: "unshared" });
    }
    const s = new Calls();
    s.lost.push("calls/claim", "calls/claim");
    expect(await device(s, "inst_aaaaaaaa").obtain()).toEqual({ kind: "unshared" });
  });

  it("Devices hears a refusal about this Mac's standing (removed, Pro ended), never a busy or offline one", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    s.refuse.set("calls/claim", { kind: "notMember", epoch: 1 });
    await a.obtain();
    s.refuse.set("calls/claim", { kind: "unreachable" });
    await a.obtain();
    expect(a.refused).toEqual([{ kind: "notMember", epoch: 1 }]);
  });

  it("an account on one device never waits; one added later finds the answers stored", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    granted(await a.obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    expect(s.routes()).toEqual(["calls/claim", "calls/put"]);
    // a week later, a Mac that adds the account asks the same request
    s.t += 7 * 24 * 60 * 60_000;
    expect(await device(s, "inst_bbbbbbbb").obtain()).toEqual({ kind: "hit", text: ANSWER });
  });

  it("removing a mail account releases its leases now: whoever waits claims, and its answer is never put", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    const grant = granted(await a.obtain());
    a.client.accountRemoved();
    await vi.waitFor(() => expect(s.rows.size).toBe(0));
    granted(await device(s, "inst_bbbbbbbb").obtain());
    grant.publish(ANSWER);
    expect(s.routes(a.install)).toEqual(["calls/claim", "calls/release"]);
  });
});

describe("plan 320 §2.2–2.3: what ends the sharing step", () => {
  /** B waits on A's lease, its wait held open */
  async function waiting() {
    const s = new Calls();
    granted(await device(s, "inst_aaaaaaaa").obtain());
    s.holdWaits = { release: () => {} };
    const b = device(s, "inst_bbbbbbbb");
    return { s, b };
  }

  it("the caller's abort ends it at once", async () => {
    const { s, b } = await waiting();
    const stop = new AbortController();
    const out = b.obtain({ signal: stop.signal });
    await vi.waitFor(() => expect(s.routes(b.install)).toContain("calls/wait"));
    stop.abort();
    expect(await out).toEqual({ kind: "unshared" });
  });

  it("a revocation (the client's destination changed) ends it at once", async () => {
    const { s, b } = await waiting();
    const out = b.obtain();
    await vi.waitFor(() => expect(s.routes(b.install)).toContain("calls/wait"));
    b.revoked.abort();
    expect(await out).toEqual({ kind: "unshared" });
  });

  it("a promotion (plan 300) ends it at once; a request promoted from the start only looks up, with a 1 s budget", async () => {
    const { s, b } = await waiting();
    const priority = newPriority();
    const out = b.obtain({ priority });
    await vi.waitFor(() => expect(s.routes(b.install)).toContain("calls/wait"));
    priority.promote();
    expect(await out).toEqual({ kind: "unshared" });

    const c = device(s, "inst_cccccccc");
    expect(await c.obtain({ priority })).toEqual({ kind: "unshared" });
    expect(s.sent.filter((x) => x.install === c.install).map((x) => [x.route, x.o.budgetMs])).toEqual([["calls/lookup", 1_000]]);
  });

  it("a promoted request uses a stored answer; a failed look up falls back within its budget", async () => {
    const s = new Calls();
    granted(await device(s, "inst_aaaaaaaa").obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    const priority = newPriority();
    priority.promote();
    expect(await device(s, "inst_bbbbbbbb").obtain({ priority })).toEqual({ kind: "hit", text: ANSWER });
    s.refuse.set("calls/lookup", { kind: "unreachable" });
    expect(await device(s, "inst_cccccccc").obtain({ priority })).toEqual({ kind: "unshared" });
  });

  it("sharing turned off here (A4) ends a wait at once", async () => {
    const { s, b } = await waiting();
    const out = b.obtain();
    await vi.waitFor(() => expect(s.routes(b.install)).toContain("calls/wait"));
    b.it.sharing.abort();
    expect(await out).toEqual({ kind: "unshared" });
  });

  it("sharing turned off mid-grant (A4): the grant is released at once and its answer is never put", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    const grant = granted(await a.obtain());
    a.it.sharing.abort();
    await vi.waitFor(() => expect(s.routes(a.install)).toEqual(["calls/claim", "calls/release"]));
    grant.publish(ANSWER);
    await new Promise((resolve) => setImmediate(resolve));
    expect(s.routes(a.install)).toEqual(["calls/claim", "calls/release"]);
    expect(s.rows.size).toBe(0);
  });

  it("sharing turned off between a put and its resend (A4): the put isn't sent again, the lease is released", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    s.lost.push("calls/put");
    s.onCall = (route) => {
      if (route === "calls/put") a.it.sharing.abort();
    };
    granted(await a.obtain()).publish(ANSWER);
    await vi.waitFor(() => expect(s.routes(a.install)).toContain("calls/release"));
    expect(s.routes(a.install).filter((r) => r === "calls/put")).toHaveLength(1);
  });

  it("one deadline for the whole step (A14): a lease ending just before the cap is claimed within what's left, and a lost claim isn't sent again past it", async () => {
    const s = new Calls();
    const started = s.t;
    s.rows.set(keyFor(), { state: "held", lease: "lse_other", holder: "inst_aaaaaaaa", attempt: "other", until: s.t + SHARE_CAP_MS - 500 });
    const b = device(s, "inst_bbbbbbbb");
    s.onCall = (route) => {
      if (route === "calls/claim" && s.t > started) s.lost.push("calls/claim");
    };
    expect(await b.obtain()).toEqual({ kind: "unshared" });
    expect(s.sent.filter((c) => c.route === "calls/claim").map((c) => c.o.budgetMs)).toEqual([2_000, 500]);
    expect(s.t - started).toBeLessThanOrEqual(SHARE_CAP_MS);
  });

  it("waits at most SHARE_CAP_MS in all, never past it, while another device keeps the key", async () => {
    const s = new Calls();
    heldElsewhere(s);
    const started = s.t;
    expect(await device(s, "inst_bbbbbbbb").obtain()).toEqual({ kind: "unshared" });
    expect(s.t - started).toBe(SHARE_CAP_MS);
  });
});

describe("plan 320 §2.2 item 4: the breaker", () => {
  it("two waits in a row ending at the cap stop waiting for 10 minutes, doubling; a hit resets it", async () => {
    const s = new Calls();
    const b = device(s, "inst_bbbbbbbb");
    const capped = (i: number) => {
      heldElsewhere(s, `${REQUEST}#${i}`);
      return b.obtain({ request: `${REQUEST}#${i}` });
    };
    expect(await capped(1)).toEqual({ kind: "unshared" });
    expect(b.client.waitsStopped()).toBe(false);
    expect(await capped(2)).toEqual({ kind: "unshared" });
    expect(b.client.waitsStopped()).toBe(true);
    // open: a held key is unshared at once, with no wait
    s.sent.length = 0;
    await capped(3);
    expect(s.routes()).not.toContain("calls/wait");
    s.t += 10 * 60_000;
    expect(b.client.waitsStopped()).toBe(false);
    await capped(4);
    await capped(5);
    expect(b.client.waitsStopped()).toBe(true);
    // the second opening lasts 20 minutes
    s.t += 10 * 60_000;
    expect(b.client.waitsStopped()).toBe(true);
    s.t += 10 * 60_000;
    expect(b.client.waitsStopped()).toBe(false);
    // a hit resets the count and the backoff
    granted(await device(s, "inst_aaaaaaaa").obtain({ request: "fresh" })).publish(ANSWER);
    await vi.waitFor(() => expect([...s.rows.values()].some((r) => r.state === "stored")).toBe(true));
    expect(await b.obtain({ request: "fresh" })).toEqual({ kind: "hit", text: ANSWER });
    await capped(6);
    expect(b.client.waitsStopped()).toBe(false);
  });
});

describe("plan 320 §2.2 item 4: only a hit resets the breaker (G2, the object's own LEASE_MS)", () => {
  it("a wait that ends free and a grant between two capped waits don't reset it", async () => {
    const s = new Calls();
    const b = device(s, "inst_bbbbbbbb");
    heldElsewhere(s, `${REQUEST}#1`);
    expect(await b.obtain({ request: `${REQUEST}#1` })).toEqual({ kind: "unshared" });
    // a holder that quit: B waits until its lease lapses, then asks itself
    s.rows.set(keyFor(`${REQUEST}#2`), { state: "held", lease: "lse_dead", holder: "inst_aaaaaaaa", attempt: "dead", until: s.t + LEASE_MS });
    granted(await b.obtain({ request: `${REQUEST}#2` })).release();
    expect(b.client.waitsStopped()).toBe(false);
    heldElsewhere(s, `${REQUEST}#3`);
    expect(await b.obtain({ request: `${REQUEST}#3` })).toEqual({ kind: "unshared" });
    expect(b.client.waitsStopped()).toBe(true);
  });
});

describe("plan 320 §3.3: the local guard", () => {
  it("waits count against it (G3): a long wait stops once the day's requests are spent", async () => {
    const s = new Calls();
    heldElsewhere(s);
    const b = device(s, "inst_bbbbbbbb", { dayLimit: 4 });
    expect(await b.obtain()).toEqual({ kind: "unshared" });
    expect(s.routes()).toEqual(["calls/claim", "calls/wait", "calls/wait", "calls/wait"]);
    expect(b.guard).toHaveLength(1);
  });

  it("past the day's requests, unshared until midnight with no request, Devices told; the next day shares again", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa", { dayLimit: 3 });
    for (let i = 0; i < 3; i++) granted(await a.obtain({ request: `r${i}` })).release();
    await vi.waitFor(() => expect(s.routes().filter((r) => r === "calls/release")).toHaveLength(3));
    const before = s.sent.length;
    expect(await a.obtain({ request: "r3" })).toEqual({ kind: "unshared" });
    expect(await a.obtain({ request: "r4" })).toEqual({ kind: "unshared" });
    expect(s.sent.length).toBe(before);
    const midnight = new Date(s.t);
    midnight.setHours(24, 0, 0, 0);
    expect(a.guard).toEqual([midnight.getTime()]);
    s.t = midnight.getTime() + 1;
    granted(await a.obtain({ request: "r5" }));
    expect(a.guard).toEqual([midnight.getTime(), null]);
  });
});

describe("plan 320 §3.5, §9: the gate and Clear AI data", () => {
  it("nothing is asked while sharing doesn't run here (not paired, the switch off, not Pro)", async () => {
    const s = new Calls();
    expect(await device(s, "inst_aaaaaaaa", { access: () => false }).obtain()).toEqual({ kind: "unshared" });
    expect(s.sent).toEqual([]);
  });

  it("Clear AI data clears the shared answers, signed, against the generation seen (learned first, again after another clear)", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    granted(await a.obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    // another device cleared meanwhile, and stored again
    s.gen = 1;
    s.rows.set("other", { state: "stored", ct: "x", lease: "l" });
    await a.client.clear();
    expect(s.rows.size).toBe(0);
    expect(s.gen).toBe(2);
    const clears = s.sent.filter((c) => c.route === "clear");
    expect(clears.map((c) => c.body.gen)).toEqual([0, 1]);
    expect(clears[1]!.o.sign).toMatchObject({ route: "clear", epoch: 1 });
    // a put from before the clear is refused (the object's generation check); a fresh device learns the generation first
    const fresh = device(s, "inst_bbbbbbbb");
    await fresh.client.clear();
    expect(s.routes(fresh.install)).toEqual(["calls/lookup", "clear"]);
  });
});

describe("plan 320 §3.5 (A8): a Clear AI data this Mac can't send now", () => {
  it("is kept: nothing of the account is used or put until the object takes it, after a restart too; sharing settling sends it", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    granted(await a.obtain()).publish(ANSWER);
    await stored(s, keyOf(s));
    s.refuse.set("clear", { kind: "unreachable" });
    expect(await a.client.clear()).toBe("pending");
    expect(s.rows.size).toBe(1);
    // the Mac quits; started again it still holds the clear: the stored answer isn't used, nothing is claimed
    const again = a.again();
    s.sent.length = 0;
    expect(await again.obtain()).toEqual({ kind: "unshared" });
    await vi.waitFor(() => expect(s.routes()).toContain("clear"));
    expect(s.routes()).not.toContain("calls/claim");
    // reachable again: the next settle sends it, and sharing goes on
    s.refuse.delete("clear");
    await again.client.resume();
    expect(s.rows.size).toBe(0);
    expect(again.kept.get("acct_12345678")).toBe(false);
    granted(await again.obtain());
  });

  it("a grant from before the clear is released, never put, while the clear waits", async () => {
    const s = new Calls();
    const a = device(s, "inst_aaaaaaaa");
    const grant = granted(await a.obtain());
    s.refuse.set("clear", { kind: "unreachable" });
    expect(await a.client.clear()).toBe("pending");
    grant.publish(ANSWER);
    await new Promise((resolve) => setImmediate(resolve));
    expect(s.routes(a.install)).not.toContain("calls/put");
  });
});

describe("plan 320 §9: \"Share AI work between devices\" gates the call cache", () => {
  it("one device: no way in; paired with the switch on: the epoch's keys and a transport; the switch off or Pro ended: none", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    expect(await o.devices.aiShare()).toBeNull();
    await o.devices.add().catch(() => null);
    await o.devices.verifyCode("123456");
    const code = (await o.devices.add()).pairing!.code!;
    await n.devices.join(code);
    const on = await n.devices.aiShare();
    expect(on).toMatchObject({ epoch: 1 });
    expect(on!.keys.kIndex).toHaveLength(32);
    await n.devices.setSwitch("shareAiWork", false);
    expect(await n.devices.aiShare()).toBeNull();
    // Clear AI data still reaches the account's answers with the switch off here
    expect(await n.devices.aiShare({ clear: true })).toMatchObject({ epoch: 1 });
    await n.devices.setSwitch("shareAiWork", true);
    expect(await n.devices.aiShare()).not.toBeNull();
  });

  it("what the cache runs under ends with the switch or a sign-out (A4); a refusal heard under an earlier session never acts on the new one (A7)", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    await o.devices.add().catch(() => null);
    await o.devices.verifyCode("123456");
    await n.devices.join((await o.devices.add()).pairing!.code!);
    const first = (await n.devices.aiShare())!;
    await n.devices.setSwitch("shareAiWork", false);
    expect(first.stopped.aborted).toBe(true);
    await n.devices.setSwitch("shareAiWork", true);
    const second = (await n.devices.aiShare())!;
    expect(second.stopped.aborted).toBe(false);
    // signed out, then in again under a new session
    n.signOut();
    await n.devices.refresh();
    expect(second.stopped.aborted).toBe(true);
    n.signInAgain("sess-new");
    await n.devices.refresh();
    expect(n.last().status).toBe("paired");
    // late answers to the old session's requests
    second.refused({ kind: "signedOut" });
    second.refused({ kind: "notMember", epoch: 1 });
    await n.devices.refresh();
    expect(n.sessionsRefused).toEqual([]);
    expect(n.last().status).toBe("paired");
    // one under the session now is heard
    (await n.devices.aiShare())!.refused({ kind: "signedOut" });
    await vi.waitFor(() => expect(n.sessionsRefused).toEqual(["sess-new"]));
  });
});
