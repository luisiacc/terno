import { parseHlc, toBase64Url } from "@terno/cloud-protocol";
import { sqlDb } from "@terno/db";
import { holdsToken } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOCK_KEY, readClock } from "./clock";
import { accountKey, InvalidRecord, SEED_KIND, type LocalValue } from "./kinds";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, cleanup, engineOn, memoryKind, shareKeys } from "./testing/fixtures";

afterEach(cleanup);

const DAY = 86_400_000;
const pushes = (share: FakeShare) => share.calls.filter((c) => c.route === "records/push").length;
const pulls = (share: FakeShare) => share.calls.filter((c) => c.route === "records/pull").length;

describe("plan 320 §5: the records engine", () => {
  it("recovers missed Graph lifecycle wakes from the foreground pull once per revision", async () => {
    const share = new FakeShare();
    const renewMail = vi.fn();
    const { engine } = await engineOn(share, { install: "inst_aaaaaaaa", keys: await shareKeys(), kinds: [], renewMail });
    await engine.start();
    expect(renewMail).not.toHaveBeenCalled();
    share.renewMail = 3;
    share.push = false;
    await engine.pull();
    expect(renewMail).not.toHaveBeenCalled();
    share.push = true;
    share.devices.set("inst_bbbbbbbb", { addedAt: share.now(), seenAt: null });
    await engine.pull();
    await engine.pull();
    expect(renewMail).toHaveBeenCalledOnce();
    share.renewMail++;
    await engine.pull();
    expect(renewMail).toHaveBeenCalledTimes(2);
  });

  it("a change goes up signed and applies on another Mac; an edit keeps the fields a newer build added", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", null);
    const b = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await A.engine.start();
    await B.engine.start();
    await A.engine.writeLocal("set", "theme", { value: { v: "dark", fromANewerBuild: [1, 2] } });
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(1));
    // the server sees an HMAC id and ciphertext, never the key or the value
    expect(JSON.stringify(share.ofKind("set"))).not.toMatch(/theme|dark/);
    await B.engine.pull();
    expect(b.table.get("theme")).toEqual({ v: "dark", fromANewerBuild: [1, 2] });
    const change = await B.engine.change("set", "theme", { value: { v: "light" } });
    expect(JSON.parse(change!.mirror![0]!.value)).toEqual({ v: "light", fromANewerBuild: [1, 2] });
  });

  it("a push signed with another key is refused and the engine stops", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter] });
    const X = await engineOn(share, { install: "inst_xxxxxxxx", keys: await shareKeys(), kinds: [memoryKind("set", null).adapter] });
    await A.engine.load();
    await X.engine.writeLocal("set", "theme", { value: "dark" });
    await vi.waitFor(() => expect(X.stopped).toEqual(["badSignature"]));
    expect(share.records.size).toBe(0);
    expect(X.engine.stopped).toBe(true);
  });

  it("learns the server's time; a change stamped a day ahead before any answer is refused, restamped in order at the server's time, and taken", async () => {
    const share = new FakeShare();
    const serverNow = Date.now();
    share.now = () => serverNow;
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], now: () => serverNow + DAY });
    await A.engine.load();
    await A.engine.writeLocal("set", "first", { value: 1 });
    await A.engine.writeLocal("set", "second", { value: 2 });
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(2));
    const walls = share.ofKind("set").map((r) => parseHlc(r.hlc)!);
    for (const w of walls) expect(w.wall).toBe(serverNow);
    // the order kept (the counter), and the mirror's own copies restamped with them
    const [first, second] = await Promise.all(["first", "second"].map((k) => A.store.syncRecords.get(ACCOUNT, "set", k)));
    expect(first!.hlc < second!.hlc).toBe(true);
    expect(share.ofKind("set").map((r) => r.hlc).sort()).toEqual([first!.hlc, second!.hlc]);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    // the offset came with the refusal: the next change is stamped at the server's time
    expect(A.time.offset).toBeCloseTo(-DAY, -3);
    await A.engine.writeLocal("set", "third", { value: 3 });
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(3));
    expect(share.calls.filter((c) => c.route === "records/push")).toHaveLength(3);
  });

  it("an edit made while its push is in flight stays queued and goes next (the acknowledgement names the older version)", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    await A.engine.load();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let first = true;
    share.before = async (route) => {
      if (route !== "records/push" || !first) return;
      first = false;
      await held;
    };
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await vi.waitFor(() => expect(pushes(share)).toBe(1));
    await A.engine.writeLocal("set", "theme", { value: "light" });
    release();
    await vi.waitFor(() => expect(pushes(share)).toBe(2));
    await vi.waitFor(async () => expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter] });
    await B.engine.pull();
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "set", "theme"))!.value)).toBe("light");
  });

  it("pulls page by page on per-holds cursors, and the next pull asks once and gets nothing", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter] });
    await A.engine.load();
    const changes = [];
    for (let i = 0; i < 2_300; i++) changes.push(await A.engine.change("set", `k${String(i).padStart(5, "0")}`, { value: i }));
    await A.store.syncRecords.writeLocal({ acct: ACCOUNT, mirror: changes.flatMap((c) => c!.mirror!), outbox: changes.flatMap((c) => c!.outbox!), now: Date.now() });
    await A.engine.push();
    expect(share.records.size).toBe(2_300);
    const b = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(pulls(share)).toBe(3);
    expect(b.table.size).toBe(2_300);
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe(String(share.seq));
    await B.engine.pull();
    expect(pulls(share)).toBe(4);
    expect(b.applied).toHaveLength(2_300);
  });

  it("plan 487: a hint received during startup waits for a complete pull, including a failed second page", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    await pushed(share, keys, 1);
    const b = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    let pages = 0;
    share.before = async (route) => {
      if (route !== "records/pull") return;
      pages++;
      if (pages === 1) return Response.json({ time: share.now(), gen: 0, seq: share.seq, epoch: 1, records: [], cursors: [], homes: [], more: true });
      if (pages === 2 || pages === 3) throw new TypeError("offline");
    };
    const first = B.engine.pull();
    const catchUp = B.engine.pullThrough(share.seq);
    expect(await first).toBe(false);
    expect(await catchUp).toBe(false);
    expect(b.table.size).toBe(0);
    expect(await B.engine.pullThrough(share.seq)).toBe(true);
    expect(b.table.size).toBe(1);
    expect(await B.engine.pullThrough(share.seq)).toBe(true);
    expect(pages).toBe(4);
  });

  it("plan 487: a burst of decisions goes in one push in the short window", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("act", null).adapter] });
    await A.engine.load();
    const change = (await A.engine.change("act", "one", { value: "done" }))!;
    await A.store.syncRecords.writeLocal(change);
    const push = vi.spyOn(A.engine, "push").mockResolvedValue();
    vi.useFakeTimers();
    try {
      // The regular window is already running for an unrelated change.
      A.engine.changed();
      A.engine.changed(change);
      A.engine.changed(change);
      await vi.advanceTimersByTimeAsync(50);
      expect(push).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("plan 487: reconnect releases a failed push but neither reconnect nor a decision bypasses a server's retry time", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("act", null).adapter] });
    await A.engine.load();
    const change = (await A.engine.change("act", "a", { value: "done" }))!;
    await A.store.syncRecords.writeLocal(change);
    share.before = async () => { throw new TypeError("offline"); };
    await A.engine.push();
    expect(share.records.size).toBe(0);
    share.before = async () => Response.json({ error: "share_busy", until: share.now() + 60_000 }, { status: 429 });
    await A.engine.reconnected();
    expect(pushes(share)).toBe(2);
    const push = vi.spyOn(A.engine, "push").mockResolvedValue();
    vi.useFakeTimers();
    try {
      await A.engine.reconnected();
      A.engine.changed(change);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(push).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("never receives a kind it doesn't know; once an update teaches it, pulls that kind once from the start", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter, memoryKind("future", null).adapter] });
    await A.engine.load();
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.writeLocal("future", "x", { value: { y: 1 } });
    await vi.waitFor(() => expect(share.records.size).toBe(2));
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter] });
    await B.engine.pull();
    expect(await B.store.syncRecords.get(ACCOUNT, "future", "x")).toBeNull();
    B.engine.stop();
    // the update: the same store, a build that knows `future`
    const future = memoryKind("future", null);
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter, future.adapter], store: B.store });
    await B2.engine.pull();
    expect(future.table.get("x")).toEqual({ y: 1 });
    expect(JSON.parse((await B.store.syncRecords.state.get(ACCOUNT, "kinds"))!)).toContain("future");
    const before = future.applied.length;
    await B2.engine.pull();
    expect(future.applied).toHaveLength(before);
  });

  it("applies a page's clears and deletions before its additions, then by the kinds' order", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("pin", null).adapter, memoryKind("theme", null, { order: -1 }).adapter] });
    const pin = memoryKind("pin", null);
    const theme = memoryKind("theme", null, { order: -1 });
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [pin.adapter, theme.adapter] });
    await A.engine.writeLocal("pin", "old", { value: 1 });
    await vi.waitFor(() => expect(share.records.size).toBe(1));
    await B.engine.pull();
    await A.engine.writeLocal("pin", "new", { value: 2 });
    await A.engine.writeLocal("pin", "old", { deleted: true });
    await A.engine.writeLocal("pin", "cleared", { value: null });
    await A.engine.writeLocal("theme", "custom", { value: { name: "Sea" } });
    await vi.waitFor(() => expect(share.records.size).toBe(4));
    pin.applied.length = 0;
    const order: string[] = [];
    pin.adapter.applyRemote = async (c) => void order.push(`pin:${c.key}`);
    theme.adapter.applyRemote = async (c) => void order.push(`theme:${c.key}`);
    await B.engine.pull();
    expect(order).toEqual(["pin:old", "pin:cleared", "theme:custom", "pin:new"]);
  });

  it("a record that doesn't open is ignored and never moves the clock", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter] });
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await vi.waitFor(() => expect(share.records.size).toBe(1));
    const rec = [...share.records.values()][0]!;
    // the server moves the record into the future (its clock is in the associated data, so it no longer opens)
    rec.hlc = rec.hlc.replace(/^\d{15}/, String(Date.now() + 10 * DAY).padStart(15, "0"));
    const b = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(b.applied).toEqual([]);
    const change = await B.engine.change("set", "other", { value: 1 });
    expect(parseHlc(change!.mirror![0]!.hlc)!.wall).toBeLessThan(Date.now() + DAY);
  });

  it("seeds a family in one atomic push; a second Mac racing it gets already_seeded, pulls, and merges: the account's values win, its extras go up, its defaults never", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", "settings", { defaults: { density: "airy" } });
    a.table.set("theme", "dark");
    a.table.set("density", "airy");
    const b = memoryKind("set", "settings", { defaults: { density: "airy", sound: true } });
    b.table.set("theme", "light");
    b.table.set("font", "SF");
    b.table.set("sound", true);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await A.engine.load();
    await B.engine.load();
    expect(await A.engine.seed("settings", "local")).toBe("seeded");
    // only what differs from the defaults, and the seeded mark
    expect(share.ofKind("set")).toHaveLength(1);
    expect(share.ofKind(SEED_KIND)).toHaveLength(1);
    expect(await B.engine.seed("settings", "local")).toBe("taken");
    expect(share.records.size).toBe(2);
    await B.engine.pull();
    expect(B.engine.joined("settings")).toBe(true);
    expect(Object.fromEntries(b.table)).toEqual({ theme: "dark", font: "SF", sound: true });
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(2));
    await A.engine.pull();
    expect(Object.fromEntries(a.table)).toEqual({ theme: "dark", density: "airy", font: "SF" });
    // "Use this Mac's settings instead": B's own values back, pushed under new clocks
    expect(B.engine.restoreUntil()).toBeGreaterThan(Date.now());
    expect(await B.engine.restoreOwn()).toBe(true);
    expect(b.table.get("theme")).toBe("light");
    await vi.waitFor(() => expect(share.ofKind("set").length).toBeGreaterThanOrEqual(3));
    await vi.waitFor(async () => {
      await A.engine.pull();
      expect(a.table.get("theme")).toBe("light");
    });
    expect(B.engine.restoreUntil()).toBeNull();
  });

  it("a joiner applies none of a family until its whole first pull is done and the family's mark is there", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", "settings");
    for (let i = 0; i < 1_500; i++) a.table.set(`k${String(i).padStart(4, "0")}`, i);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    await A.engine.load();
    expect(await A.engine.seed("settings", "local")).toBe("seeded");
    const b = memoryKind("set", "settings");
    b.table.set("mine", "kept");
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    let pages = 0;
    share.before = (route) => {
      if (route === "records/pull") {
        pages++;
        // after the first page, nothing of the family has been applied yet
        if (pages === 2) expect(b.applied).toEqual([]);
      }
    };
    await B.engine.pull();
    expect(pages).toBeGreaterThanOrEqual(2);
    expect(b.table.size).toBe(1_501);
  });

  it("is idle when nothing is pending: no request and no timer after it settles", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter] });
    await A.engine.start();
    await A.engine.pull();
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await vi.waitFor(() => expect(share.records.size).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    const calls = share.calls.length;
    await new Promise((r) => setTimeout(r, 700));
    expect(share.calls.length).toBe(calls);
    // a pass with no new mail asks nothing while the last pull is fresh
    await A.engine.beforeIngest();
    expect(share.calls.length).toBe(calls);
  });

  it("pulls before new mail when the last pull is over 30 s old, waiting at most a second", async () => {
    const share = new FakeShare();
    let now = Date.now();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], now: () => now });
    await A.engine.pull();
    const before = pulls(share);
    now += 31_000;
    share.before = async (route) => {
      if (route === "records/pull") await new Promise((r) => setTimeout(r, 3_000));
    };
    const started = performance.now();
    await A.engine.beforeIngest();
    expect(performance.now() - started).toBeLessThan(1_500);
    expect(pulls(share)).toBe(before + 1);
  });
});

const ANA = { kind: "gmail", email: "ana@example.com" };
const hlcAt = (wall: number, install = "inst_zzzzzzzz") => `${String(wall).padStart(15, "0")}:000000:${install}`;
/** a page of `n` settings pushed by A (keys k00…) */
async function pushed(share: FakeShare, keys: Awaited<ReturnType<typeof shareKeys>>, n: number, kind = "set") {
  const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind(kind, null).adapter] });
  await A.engine.load();
  for (let i = 0; i < n; i++) await A.engine.writeLocal(kind, `k${String(i).padStart(2, "0")}`, { value: i });
  await vi.waitFor(() => expect(share.ofKind(kind)).toHaveLength(n));
  A.engine.stop();
  return A;
}

describe("plan 320's substrate review: the records engine", () => {
  it("A2: a stop between a page's slices leaves its cursor; the Mac started again pulls the page and applies the rest", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    await pushed(share, keys, 20);
    const b = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    const apply = b.adapter.applyRemote;
    b.adapter.applyRemote = async (c, ctx) => {
      await apply(c, ctx);
      if (b.applied.length === 2) B.engine.stop();
    };
    await B.engine.pull();
    expect(b.table.size).toBeLessThan(20);
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBeNull();
    // started again from what's kept
    b.adapter.applyRemote = apply;
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter], store: B.store });
    await B2.engine.pull();
    expect(b.table.size).toBe(20);
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe(String(share.seq));
  });

  it("plan 321's code review, G7: an ungated kind's first upload stopped midway resumes after the last page it committed", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const t = memoryKind("thr", null);
    for (const k of ["k1", "k2", "k3"]) t.table.set(k, { v: k });
    // a page at a time
    const local = t.adapter.localValues!;
    const asked: (string | null)[] = [];
    let stopAt = 2;
    let A: Awaited<ReturnType<typeof engineOn>>;
    t.adapter.localValues = async (after, _limit) => {
      asked.push(after);
      if (asked.length === stopAt) A.engine.stop();
      return local(after, 1);
    };
    A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [t.adapter] });
    await A.engine.start();
    await A.engine.settled();
    expect(asked).toEqual([null, "k1"]);
    // started again: from after k1 (the page it committed), never from the start
    asked.length = 0;
    stopAt = 0;
    const A2 = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [t.adapter], store: A.store });
    await A2.engine.start();
    await A2.engine.settled();
    expect(asked[0]).toBe("k1");
    await vi.waitFor(async () => expect((await A.store.syncRecords.outbox.count(ACCOUNT)) === 0 && share.ofKind("thr").length).toBe(3));
    expect(await A.store.syncRecords.state.get(ACCOUNT, "uploadAfter:thr")).toBeNull();
  });

  it("A3: a storage failure stops the pull before its cursor (applied from the next); a value this build can't apply is kept and passed", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    await pushed(share, keys, 6);
    const b = memoryKind("set", null);
    const apply = b.adapter.applyRemote;
    let failing = true;
    b.adapter.applyRemote = async (c, ctx) => {
      if (c.key === "k03" && failing) throw new Error("SQLITE_BUSY");
      if (c.key === "k04") throw new InvalidRecord();
      if (c.key === "k05") return { ignored: "unknown field" };
      return apply(c, ctx);
    };
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(b.table.has("k03")).toBe(false);
    expect(await B.store.syncRecords.get(ACCOUNT, "set", "k03")).toBeNull();
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBeNull();
    failing = false;
    await B.engine.pull();
    expect(b.table.get("k03")).toBe(3);
    // the invalid ones: in the mirror as they came, never in the table, and the cursor moved past them
    expect(b.table.has("k04") || b.table.has("k05")).toBe(false);
    expect(await B.store.syncRecords.get(ACCOUNT, "set", "k04")).not.toBeNull();
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe(String(share.seq));
  });

  it("A6: a record the server moves to another mail account's cursor doesn't open", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], held: [ANA] });
    await A.engine.writeLocal("set", "ana-only", { value: 1 }, { holds: ANA });
    await A.engine.writeLocal("set", "everyone", { value: 2 });
    await vi.waitFor(() => expect(share.records.size).toBe(2));
    const token = toBase64Url(holdsToken(keys.kIndex, ANA.kind, ANA.email));
    expect(share.ofKind("set").map((r) => r.holds).sort()).toEqual(["", token]);
    // the server hands Ana's record to every device, as account-wide
    for (const r of share.ofKind("set")) r.holds = "";
    const b = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect([...b.table.keys()]).toEqual(["everyone"]);
  });

  it("G2: a queued change made before a new epoch goes up with the new epoch's holds token", async () => {
    const old = new FakeShare();
    const keys1 = await shareKeys();
    old.before = (route) => (route === "records/push" ? new Response("", { status: 503 }) : undefined);
    const A = await engineOn(old, { install: "inst_aaaaaaaa", keys: keys1, kinds: [memoryKind("set", null).adapter], held: [ANA] });
    await A.engine.writeLocal("set", "ana-only", { value: 1 }, { holds: ANA });
    await vi.waitFor(() => expect(old.calls.some((c) => c.route === "records/push")).toBe(true));
    A.engine.stop();
    expect((await A.store.syncRecords.get(ACCOUNT, "set", "ana-only"))!.holds).toBe(accountKey(ANA));
    const next = new FakeShare();
    const keys2 = await shareKeys();
    const A2 = await engineOn(next, { install: "inst_aaaaaaaa", keys: keys2, kinds: [memoryKind("set", null).adapter], held: [ANA], store: A.store });
    await A2.engine.push();
    expect(next.ofKind("set").map((r) => r.holds)).toEqual([toBase64Url(holdsToken(keys2.kIndex, ANA.kind, ANA.email))]);
  });

  it("G5: a change made here while a page is applied is never overwritten by it, in a later slice or the same one", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    await pushed(share, keys, 12);
    const b = memoryKind("set", null);
    const apply = b.adapter.applyRemote;
    let B!: Awaited<ReturnType<typeof engineOn>>;
    const edit = async (key: string, value: string) => {
      const change = await B.engine.change("set", key, { value });
      await B.store.syncRecords.writeLocal(change!);
      b.table.set(key, value);
    };
    b.adapter.applyRemote = async (c, ctx) => {
      await apply(c, ctx);
      // the person edits a record of a later slice, and one later in this slice
      if (c.key === "k00") await edit("k11", "mine");
      if (c.key === "k01") await edit("k02", "mine too");
    };
    B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(b.table.get("k11")).toBe("mine");
    expect(b.table.get("k02")).toBe("mine too");
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "set", "k11"))!.value)).toBe("mine");
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "set", "k02"))!.value)).toBe("mine too");
  });

  it("plan 348's review A7: the person's edit of the very record being applied is recorded, kept over it, and pushed", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    await pushed(share, keys, 2);
    const b = memoryKind("set", null);
    const apply = b.adapter.applyRemote;
    let B!: Awaited<ReturnType<typeof engineOn>>;
    let recorded: unknown = undefined;
    b.adapter.applyRemote = async (c, ctx) => {
      await apply(c, ctx);
      if (c.key !== "k00") return;
      // the person saves the same record while its pulled value is being applied (another window, the same key)
      const change = await B.engine.change("set", "k00", { value: "mine" });
      recorded = change;
      await B.store.syncRecords.writeLocal(change!);
      b.table.set("k00", "mine");
    };
    B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(recorded).not.toBeNull();
    expect(b.table.get("k00")).toBe("mine");
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "set", "k00"))!.value)).toBe("mine");
    await B.engine.push();
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    const c = memoryKind("set", null);
    const C = await engineOn(share, { install: "inst_dddddddd", keys, kinds: [c.adapter] });
    await C.engine.pull();
    expect(c.table.get("k00")).toBe("mine");
  });

  it("A7: a first join cut short resumes without taking the account's values as this Mac's own", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", "settings");
    a.table.set("theme", "dark");
    a.table.set("zoom", 2);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    expect(await A.engine.seed("settings", "local")).toBe("seeded");
    const b = memoryKind("set", "settings");
    b.table.set("theme", "light");
    const apply = b.adapter.applyRemote;
    b.adapter.applyRemote = async (c, ctx) => {
      // the theme went in; the quit comes before the zoom
      if (c.key === "zoom") throw new Error("quit");
      return apply(c, ctx);
    };
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(b.table.get("theme")).toBe("dark");
    expect(B.engine.joined("settings")).toBe(false);
    B.engine.stop();
    b.adapter.applyRemote = apply;
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter], store: B.store });
    await B2.engine.pull();
    expect(B2.engine.joined("settings")).toBe(true);
    expect(b.table.get("zoom")).toBe(2);
    expect(await B2.engine.restoreOwn()).toBe(true);
    expect(b.table.get("theme")).toBe("light");
  });

  it("A8: a family too large for one seed push is sent not at all, never as a seeded part", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", "settings");
    for (let i = 0; i < 70; i++) a.table.set(`big${i}`, "x".repeat(120_000));
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    expect(await A.engine.seed("settings", "local")).toBe("tooLarge");
    expect(share.records.size).toBe(0);
    expect(share.seeded.size).toBe(0);
    expect(A.engine.joined("settings")).toBe(false);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });

  it("A9: a local change outranks the mirror's row it's written over, whatever clock that row came with", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter] });
    await A.engine.load();
    await A.store.syncRecords.put(ACCOUNT, [{ kind: "set", key: "theme", hlc: hlcAt(Date.now() + 4 * 60_000), deleted: false, value: '"theirs"', holds: "" }], Date.now());
    await A.engine.writeLocal("set", "theme", { value: "mine" });
    expect(JSON.parse((await A.store.syncRecords.get(ACCOUNT, "set", "theme"))!.value)).toBe("mine");
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(1));
  });

  it("G7: a mirror seed's record stamped too far ahead goes through the outbox, and the mirror keeps the clock the server took", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", "settings").adapter] });
    await A.engine.load();
    await A.store.syncRecords.put(ACCOUNT, [
      { kind: "set", key: "ahead", hlc: hlcAt(Date.now() + 86_400_000, "inst_aaaaaaaa"), deleted: false, value: "1", holds: "" },
      { kind: "set", key: "fine", hlc: hlcAt(Date.now() - 1_000, "inst_aaaaaaaa"), deleted: false, value: "2", holds: "" },
    ], Date.now());
    expect(await A.engine.seed("settings", "mirror")).toBe("seeded");
    expect(share.seeded.has("settings")).toBe(true);
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(2));
    const ahead = (await A.store.syncRecords.get(ACCOUNT, "set", "ahead"))!;
    expect(parseHlc(ahead.hlc)!.wall).toBeLessThan(Date.now() + 60_000);
    expect(share.ofKind("set").map((r) => r.hlc)).toContain(ahead.hlc);
  });

  it("G8: a push the server keeps none of (it holds a newer one) pulls, and the winner comes", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", null);
    const b = memoryKind("set", null);
    // A's clock two minutes ahead (within what the server allows) before any answer corrects it: its edit is newer than B's
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter], now: () => Date.now() + 120_000 });
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await A.engine.load();
    await B.engine.pull();
    await A.engine.writeLocal("set", "theme", { value: "A's" });
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(1));
    await B.engine.writeLocal("set", "theme", { value: "B's" });
    await vi.waitFor(() => expect(b.table.get("theme")).toBe("A's"));
  });

  it("G8: an answer with a newer seq heard during a pull pulls once more after it", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter] });
    await B.engine.pull();
    let held = true;
    share.before = async (route) => {
      if (route === "records/pull" && held) {
        held = false;
        B.engine.noteSeq(share.seq + 5);
      }
    };
    await B.engine.pull();
    expect(pulls(share)).toBe(3);
  });

  it("G13: a batch the server refuses is halved until the one record it can't take is alone; only that one is dropped, and the log names no count", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const logs: unknown[][] = [];
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], logs });
    await A.engine.load();
    const changes = [];
    for (let i = 0; i < 40; i++) changes.push(await A.engine.change("set", `k${String(i).padStart(2, "0")}`, { value: i }));
    await A.store.syncRecords.writeLocal({ acct: ACCOUNT, mirror: changes.flatMap((c) => c!.mirror!), outbox: changes.flatMap((c) => c!.outbox!), now: Date.now() });
    const poison = toBase64Url((await import("@terno/sync")).recordId(keys.kIndex, "set", "k17"));
    share.before = (route, body) => ((body as { records?: { id: string }[] }).records?.some((r) => r.id === poison) && route === "records/push" ? Response.json({ error: "too_large" }, { status: 413 }) : undefined);
    await A.engine.push();
    expect(share.ofKind("set")).toHaveLength(39);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect(logs.some((l) => l.slice(2).some((x) => typeof x === "number"))).toBe(false);
  });

  it("G13: a first join never carries an expired snapshot on, and a value kept with its mail account goes back with it", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", "settings");
    a.table.set("theme", "dark");
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter], held: [ANA] });
    expect(await A.engine.seed("settings", "local")).toBe("seeded");
    const b = memoryKind("set", "settings", { defaults: { signature: "" } });
    b.table.set("signature", "");
    const local = b.adapter.localValues!;
    // the signature is Ana's account's (and the default, so it isn't contributed)
    b.adapter.localValues = async (after, limit) => (await local(after, limit)).map((v): LocalValue => (v.key === "signature" ? { ...v, holds: ANA } : v));
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter], held: [ANA] });
    await B.engine.load();
    await B.store.syncRecords.state.set(ACCOUNT, [{ k: "snapshot", v: JSON.stringify({ until: Date.now() - 1, values: [{ kind: "set", key: "old", value: '"gone"' }] }) }]);
    B.engine.stop();
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter], held: [ANA], store: B.store });
    await B2.engine.pull();
    const snap = JSON.parse((await B.store.syncRecords.state.get(ACCOUNT, "snapshot"))!) as { values: { key: string }[] };
    expect(snap.values.map((v) => v.key).sort()).toEqual(["signature"]);
    expect(await B2.engine.restoreOwn()).toBe(true);
    await vi.waitFor(() => expect(share.ofKind("set").some((r) => r.holds === toBase64Url(holdsToken(keys.kIndex, ANA.kind, ANA.email)))).toBe(true));
  });
});

describe("plan 475 stage 5: a kind that holds what the server won't take", () => {
  const holding = () => {
    const k = memoryKind("calEvent", null);
    return { ...k, adapter: { ...k.adapter, holdRefused: true as const } };
  };

  it("a record too large to seal is held, never dropped: kept queued and said, the others go, and a change tries it again", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const held: string[][] = [];
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [holding().adapter, memoryKind("set", null).adapter], onHeld: (r) => void held.push(r.map((x) => `${x.key}:${x.reason}`)) });
    await A.engine.load();
    await A.engine.writeLocal("calEvent", "big", { value: "x".repeat(200 * 1024) });
    await A.engine.writeLocal("calEvent", "small", { value: "y" });
    await A.engine.push();
    expect(share.ofKind("calEvent")).toHaveLength(1);
    expect(held.at(-1)).toEqual(["big:too_large"]);
    // still queued; another kind's record that can't go is dropped as before
    expect((await A.store.syncRecords.outbox.next(ACCOUNT, 10)).map((e) => e.key)).toEqual(["big"]);
    // a later change releases it: tried again (and held again, still too large), never acknowledged
    A.engine.changed();
    expect(held.at(-1)).toEqual([]);
    await A.engine.push();
    expect(held.at(-1)).toEqual(["big:too_large"]);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(1);
  });

  it("a record the server refuses alone (halved down to it) is held with the server's code, and the rest go", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const held: string[][] = [];
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [holding().adapter], onHeld: (r) => void held.push(r.map((x) => `${x.key}:${x.reason}`)) });
    await A.engine.load();
    for (const key of ["a", "b", "c"]) await A.engine.writeLocal("calEvent", key, { value: key });
    const poison = toBase64Url((await import("@terno/sync")).recordId(keys.kIndex, "calEvent", "b"));
    share.before = (route, body) => (route === "records/push" && (body as { records?: { id: string }[] }).records?.some((r) => r.id === poison) ? Response.json({ error: "too_large" }, { status: 413 }) : undefined);
    await A.engine.push();
    expect(share.ofKind("calEvent")).toHaveLength(2);
    expect(held.at(-1)).toEqual(["b:too_large"]);
    expect((await A.store.syncRecords.outbox.next(ACCOUNT, 10)).map((e) => e.key)).toEqual(["b"]);
  });

  it("the calendar's room full: the whole push is held (none dropped), and it goes once there's room and a change asks again", async () => {
    const share = new FakeShare();
    share.calendarBytes = 300;
    const keys = await shareKeys();
    const held: string[][] = [];
    const k = holding();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [k.adapter], onHeld: (r) => void held.push(r.map((x) => `${x.key}:${x.reason}`).sort()) });
    await A.engine.load();
    for (const key of ["a", "b", "c", "d"]) await A.engine.writeLocal("calEvent", key, { value: "v".repeat(100) });
    await A.engine.push();
    expect(share.ofKind("calEvent")).toHaveLength(0);
    // one refused push holds them all (never halved record by record: the room, not a record, is the trouble)
    expect(pushes(share)).toBe(1);
    expect(held.at(-1)).toEqual(["a:calendar_full", "b:calendar_full", "c:calendar_full", "d:calendar_full"]);
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(4);
    // nothing is retried by a timer of its own (idle means idle)
    const before = share.calls.length;
    await new Promise((r) => setTimeout(r, 400));
    expect(share.calls.length).toBe(before);
    share.calendarBytes = 64 * 1024;
    A.engine.changed();
    await vi.waitFor(() => expect(share.ofKind("calEvent")).toHaveLength(4));
    expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
  });
});

describe("plan 321's final review: the records engine's forward homes", () => {
  it("G1: a pull begun before a homes/set answer never takes that home back to what the pull read (nothing, here)", async () => {
    const share = new FakeShare();
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys: await shareKeys(), kinds: [], held: [{ kind: "gmail", email: "ana@books.test" }] });
    await A.engine.load();
    const token = A.engine.addressToken("ana@books.test");
    const meta = () => ({ time: share.now(), gen: 0, seq: share.seq, epoch: share.epoch });
    const home = { token, installId: "inst_aaaaaaaa", released: false, homeSeenAt: share.now(), sentThrough: null, activeAfter: 0, rev: 2 };
    let reading!: () => void;
    const read = new Promise<void>((r) => (reading = r));
    let answer!: () => void;
    const answered = new Promise<void>((r) => (answer = r));
    share.before = async (route) => {
      // the pull reads the object before the take, and its answer comes after the take's
      if (route === "records/pull") {
        reading();
        await answered;
        return Response.json({ ...meta(), records: [], cursors: [], more: false, homes: [] });
      }
      if (route === "homes/set") return Response.json({ ...meta(), home, previous: null, activeAfter: 0 });
    };
    const pulling = A.engine.pull();
    await read;
    expect((await A.engine.setHome({ op: "take", token, replaces: null }))?.ok).toBe(true);
    answer();
    await pulling;
    expect(A.engine.homes()).toEqual([home]);
    // a pull begun after it says what the object has
    share.before = async (route) => (route === "records/pull" ? Response.json({ ...meta(), records: [], cursors: [], more: false, homes: [] }) : undefined);
    await A.engine.pull();
    expect(A.engine.homes()).toEqual([]);
  });
});

describe("plan 348's code review: the records engine", () => {
  /** A seeded the settings family with these; B is a fresh engine of its own with its own values */
  async function joinable(theirs: Record<string, unknown>, mine: Record<string, unknown>) {
    const share = new FakeShare();
    const keys = await shareKeys();
    const a = memoryKind("set", "settings");
    for (const [k, v] of Object.entries(theirs)) a.table.set(k, v);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a.adapter] });
    expect(await A.engine.seed("settings", "local")).toBe("seeded");
    const b = memoryKind("set", "settings");
    for (const [k, v] of Object.entries(mine)) b.table.set(k, v);
    return { share, keys, A, a, b };
  }

  it("A9: syncing turned off in the middle of a first join stops it there: nothing more applied or kept, and it resumes", async () => {
    const { share, keys, b } = await joinable({ theme: "dark", zoom: 2, layout: "list" }, { font: "SF" });
    const apply = b.adapter.applyRemote;
    let B!: Awaited<ReturnType<typeof engineOn>>;
    b.adapter.applyRemote = async (c, ctx) => {
      await apply(c, ctx);
      // the person turns syncing off once the layout is in
      if (c.key === "layout") B.engine.stop();
    };
    B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(b.table.get("layout")).toBe("list");
    expect(b.table.has("theme")).toBe(false);
    expect(B.engine.joined("settings")).toBe(false);
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    b.adapter.applyRemote = apply;
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter], store: B.store });
    await B2.engine.pull();
    expect(B2.engine.joined("settings")).toBe(true);
    expect(Object.fromEntries(b.table)).toEqual({ font: "SF", layout: "list", theme: "dark", zoom: 2 });
    await B2.engine.push();
    expect(share.ofKind("set")).toHaveLength(4);
  });

  it("G11: a first join resumed after a quit decides from this Mac's values as they were, never the store it already changed", async () => {
    const { share, keys, b } = await joinable({ theme: "dark" }, { theme: "light", font: "SF" });
    const seen: (Record<string, string> | null)[] = [];
    let quit = true;
    b.adapter.joinKind = async (ctx) => {
      const own = ctx.own("set");
      seen.push(own && Object.fromEntries(own));
      for await (const r of ctx.accountRecords("set")) await ctx.apply(r);
      // a quit after the account's theme went in, before anything was kept
      if (quit) throw new Error("quit");
      for (const [key, value] of own ?? []) if (key === "font") await ctx.contribute("set", key, JSON.parse(value));
    };
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(b.table.get("theme")).toBe("dark");
    B.engine.stop();
    quit = false;
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter], store: B.store });
    await B2.engine.pull();
    expect(B2.engine.joined("settings")).toBe(true);
    // both runs saw the light theme this Mac had, though the store held the account's dark one by the second
    expect(seen).toEqual([{ font: '"SF"', theme: '"light"' }, { font: '"SF"', theme: '"light"' }]);
    expect(await B2.engine.restoreOwn()).toBe(true);
    expect(b.table.get("theme")).toBe("light");
  });

  it("A4, G3: a restore clears what the account added first, brings back every value whole, and keeps the snapshot while one can't come back", async () => {
    const { share, keys, A, a, b } = await joinable({ theme: { name: "dark" }, zoom: 2 }, { theme: { name: "light" } });
    b.adapter.cleared = async () => ({ deleted: true });
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b.adapter] });
    await B.engine.pull();
    expect(Object.fromEntries(b.table)).toEqual({ theme: { name: "dark" }, zoom: 2 });
    // the account's theme gained a field a newer build adds; this Mac's restored value carries none of it
    await A.engine.writeLocal("set", "theme", { value: { name: "dark", contrast: "high" } });
    await A.engine.push();
    await B.engine.pull();
    const apply = b.adapter.applyRemote;
    let refuse = true;
    b.adapter.applyRemote = async (c, ctx) => {
      if (refuse && c.key === "theme" && !c.deleted) throw new InvalidRecord();
      return apply(c, ctx);
    };
    expect(await B.engine.restoreOwn()).toBe(true);
    // the zoom the account added is gone here and for the account; the theme couldn't come back: nothing of it pushed
    expect(b.table.has("zoom")).toBe(false);
    expect((await B.store.syncRecords.get(ACCOUNT, "set", "zoom"))!.deleted).toBe(true);
    expect(B.engine.restoreUntil()).not.toBeNull();
    refuse = false;
    expect(await B.engine.restoreOwn()).toBe(true);
    expect(b.table.get("theme")).toEqual({ name: "light" });
    expect(B.engine.restoreUntil()).toBeNull();
    expect(JSON.parse((await B.store.syncRecords.get(ACCOUNT, "set", "theme"))!.value)).toEqual({ name: "light" });
    await B.engine.push();
    await A.engine.pull();
    expect(Object.fromEntries(a.table)).toEqual({ theme: { name: "light" } });
  });
});

describe("plan 571: skip idle pull writes and duplicate heldAccounts read", () => {
  const HELD_THREE = [
    { kind: "gmail", email: "ana@example.com" },
    { kind: "gmail", email: "work@example.com" },
    { kind: "imap", email: "ops@example.com" },
  ];

  it("steady-state idle pulls with 3 held accounts (and after a local edit) perform 0 applyPage calls, 0 SQLite write transactions, 0 sync_state writes, and 1 heldAccounts read per pull", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const heldAccounts = vi.fn(async () => HELD_THREE);
    const kind = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [kind.adapter], heldAccounts });

    // Initial pull writes initial cursors and kinds; push a local edit and catch up, then queue a local edit
    // after catch-up so engine's in-memory `this.state.get("clock")` is stale relative to `this.clock.last` (Trap #1).
    expect(await A.engine.pull()).toBe(true);
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.push();
    expect(await A.engine.pull()).toBe(true);
    await A.engine.queueLocal("set", "theme", { value: "light" });

    const db = sqlDb(A.store);
    const applyPageSpy = vi.spyOn(A.store.syncRecords, "applyPage");
    let txCount = 0;
    const origTx = db.tx.bind(db);
    vi.spyOn(db, "tx").mockImplementation((fn) => {
      if (!db.inTransaction) txCount++;
      return origTx(fn);
    });
    let syncStateWrites = 0;
    const origRun = db.run.bind(db);
    vi.spyOn(db, "run").mockImplementation((sql, ...params) => {
      if (/\bsync_state\b/i.test(sql)) syncStateWrites++;
      return origRun(sql, ...params);
    });

    heldAccounts.mockClear();
    applyPageSpy.mockClear();

    for (let i = 0; i < 10; i++) expect(await A.engine.pull()).toBe(true);

    expect({
      applyPage: applyPageSpy.mock.calls.length,
      heldAccounts: heldAccounts.mock.calls.length,
      beginImmediate: txCount,
      syncStateWrites,
    }).toEqual({
      applyPage: 0,
      heldAccounts: 10,
      beginImmediate: 0,
      syncStateWrites: 0,
    });
  });

  it("failed pull after clock.observe keeps clockDirty so the next idle pull persists the observed clock, then returns to 0 writes", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const baseNow = Date.now();
    const futureNow = baseNow + 60_000;
    const aKind = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => futureNow });
    const bKind = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter], now: () => baseNow });

    // Initial empty pull on B settles initial cursor "cursor:" = "0".
    expect(await B.engine.pull()).toBe(true);
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe("0");

    // A pushes a record at futureNow (> B's local clock).
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.push();
    const remoteHlc = share.ofKind("set")[0]!.hlc;
    const remoteWall = parseHlc(remoteHlc)!.wall;

    // Make B's applyRemote fail with a transient storage error AFTER applyPulled observes remoteHlc.
    const origApply = bKind.adapter.applyRemote;
    bKind.adapter.applyRemote = async () => {
      throw new Error("transient storage failure");
    };
    expect(await B.engine.pull()).toBe(false);
    // Clock was NOT persisted yet because the pull aborted before writePage/tail.
    const persistedBefore = readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
    expect(persistedBefore ? parseHlc(persistedBefore)!.wall : 0).toBeLessThan(remoteWall);

    // Next pull returns an completely empty page with unchanged cursor (0):
    // clockDirty must still force persisting CLOCK_KEY to disk.
    bKind.adapter.applyRemote = origApply;
    share.before = async (route) => {
      if (route !== "records/pull") return;
      return Response.json({ time: baseNow, gen: 0, seq: share.seq, epoch: share.epoch, records: [], cursors: [{ holds: "", after: 0 }], homes: [], more: false });
    };
    const applyPageSpy = vi.spyOn(B.store.syncRecords, "applyPage");
    expect(await B.engine.pull()).toBe(true);
    expect(applyPageSpy).toHaveBeenCalledTimes(1);
    const persistedAfter = readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
    expect(persistedAfter).not.toBeNull();
    expect(parseHlc(persistedAfter!)!.wall).toBe(remoteWall);

    // A restarted engine loading from the same store stays past remoteHlc.
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter], store: B.store, now: () => baseNow });
    const nextChange = await B2.engine.change("set", "other", { value: 1 });
    expect(nextChange!.mirror![0]!.hlc > remoteHlc).toBe(true);

    // The pull after persisting the dirty clock is idle and performs 0 applyPage calls.
    applyPageSpy.mockClear();
    expect(await B.engine.pull()).toBe(true);
    expect(applyPageSpy).not.toHaveBeenCalled();
  });

  it("first pull on a fresh engine writes initial cursor; new records, seed marks, and advanced cursors still persist via applyPage", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const aKind = memoryKind("set", "settings");
    aKind.table.set("theme", "dark");
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter] });
    const bKind = memoryKind("set", "settings");
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter] });

    // 1. Fresh engine writes initial "cursor:" = "0" once, then skips idle pulls.
    const applyPageSpy = vi.spyOn(B.store.syncRecords, "applyPage");
    const cKind = memoryKind("set", null);
    const C = await engineOn(share, { install: "inst_cccccccc", keys, kinds: [cKind.adapter] });
    const cApplySpy = vi.spyOn(C.store.syncRecords, "applyPage");
    expect(await C.engine.pull()).toBe(true);
    expect(await C.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe("0");
    expect(cApplySpy).toHaveBeenCalledTimes(1);
    cApplySpy.mockClear();
    expect(await C.engine.pull()).toBe(true);
    expect(cApplySpy).not.toHaveBeenCalled();

    // 2. New record + advanced cursor still persist via applyPage, then idle skips.
    await A.engine.load();
    expect(await A.engine.seed("settings", "local")).toBe("seeded");
    expect(await B.engine.pull()).toBe(true);
    expect(B.engine.joined("settings")).toBe(true);
    expect(bKind.table.get("theme")).toBe("dark");
    expect(await B.store.syncRecords.state.get(ACCOUNT, "seedmark:settings")).not.toBeNull();
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe(String(share.seq));
    expect(applyPageSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    applyPageSpy.mockClear();
    expect(await B.engine.pull()).toBe(true);
    expect(applyPageSpy).not.toHaveBeenCalled();

    // 3. Cursor advancing without records (e.g. server advances cursor past filtered records) still persists.
    const nextSeq = share.seq + 5;
    share.before = async (route) => {
      if (route !== "records/pull") return;
      return Response.json({ time: share.now(), gen: 0, seq: nextSeq, epoch: share.epoch, records: [], cursors: [{ holds: "", after: nextSeq }], homes: [], more: false });
    };
    expect(await B.engine.pull()).toBe(true);
    expect(applyPageSpy).toHaveBeenCalledTimes(1);
    expect(await B.store.syncRecords.state.get(ACCOUNT, "cursor:")).toBe(String(nextSeq));

    applyPageSpy.mockClear();
    expect(await B.engine.pull()).toBe(true);
    expect(applyPageSpy).not.toHaveBeenCalled();
  });

  it("concurrent local edit advancing the clock while a slice applyPage is in flight never regresses the durable clock, even if interrupted before the tail", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    let now = Date.now();
    const aKind = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => now + 10_000 });
    const bKind = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter], now: () => now });

    expect(await B.engine.pull()).toBe(true);
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.push();

    const origApplyPage = B.store.syncRecords.applyPage.bind(B.store.syncRecords);
    let raced = false;
    let localHlc = "";
    let afterSlice: string | null = null;
    const applyPageSpy = vi.spyOn(B.store.syncRecords, "applyPage").mockImplementation(async (acct, page, at) => {
      if (!raced && page.mirror.length > 0) {
        raced = true;
        // Advance B's local clock further and commit a local edit before this slice's older clock writes.
        now += 30_000;
        await B.engine.writeLocal("set", "local", { value: "mine" });
        localHlc = (await B.store.syncRecords.get(ACCOUNT, "set", "local"))!.hlc;
      }
      return origApplyPage(acct, page, at);
    });
    bKind.adapter.settle = async () => {
      // Immediately after the slice commit (before the tail), durable clock must already be localHlc (never regressed).
      afterSlice = readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
      // Interrupt before the tail runs.
      B.engine.stop();
    };

    expect(await B.engine.pull()).toBe(false);
    expect(raced).toBe(true);
    expect(afterSlice).toBe(localHlc);
    expect(readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))).toBe(localHlc);
    applyPageSpy.mockRestore();

    // Restarting from the same store keeps localHlc and settles to 0 idle writes.
    const b2Kind = memoryKind("set", null);
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [b2Kind.adapter], store: B.store, now: () => now - 30_000 });
    const nextChange = await B2.engine.change("set", "after", { value: 1 });
    expect(nextChange!.mirror![0]!.hlc > localHlc).toBe(true);
    expect(await B2.engine.pull()).toBe(true);
    const b2ApplySpy = vi.spyOn(B2.store.syncRecords, "applyPage");
    expect(await B2.engine.pull()).toBe(true);
    expect(b2ApplySpy).not.toHaveBeenCalled();
  });

  it("uncommitted local change ahead of a remote record never hides persisting the clock on pull and survives restart", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const baseNow = Date.now();
    share.now = () => baseNow;
    let bNow = baseNow;
    const aKind = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => baseNow + 30_000 });
    const bKind = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter], now: () => bNow });

    expect(await B.engine.pull()).toBe(true);
    // B prepares a local change at T+60s that advances the in-memory clock, then discards it without committing.
    bNow = baseNow + 60_000;
    const discarded = await B.engine.change("set", "discarded", { value: 1 });
    expect(discarded).not.toBeNull();
    bNow = baseNow;

    // A pushes a remote record at T+30s; B pulls and applies it.
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.push();
    const remoteHlc = share.ofKind("set")[0]!.hlc;
    expect(await B.engine.pull()).toBe(true);
    const persisted = readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
    expect(persisted).not.toBeNull();
    expect(persisted! >= remoteHlc).toBe(true);

    // Restart B at T; a recordMaker write against the pulled key must outrank remoteHlc and enqueue.
    B.engine.stop();
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter], store: B.store, now: () => baseNow });
    const make = (await B2.engine.recordMaker("set"))!;
    const write = make([{ key: "theme", value: "light", holds: "" }])!;
    expect(write.mirror![0]!.hlc > remoteHlc).toBe(true);
    const res = await B2.store.syncRecords.writeLocal(write);
    expect(res.applied).toEqual([true]);
    expect(res.queued).toHaveLength(1);
  });

  it("delayed local commit prepared before a remote pull never regresses the durable clock during settle or after the pull", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const baseNow = Date.now();
    share.now = () => baseNow;
    const aKind = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => baseNow + 30_000 });
    const bKind = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter], now: () => baseNow });

    expect(await B.engine.pull()).toBe(true);
    // Prepare two delayed local changes at T before the remote pull arrives.
    const delayedDuringSettle = (await B.engine.change("set", "k1", { value: 1 }))!;
    const delayedAfterPull = (await B.engine.change("set", "k2", { value: 2 }))!;

    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.push();
    const remoteWall = parseHlc(share.ofKind("set")[0]!.hlc)!.wall;

    // Commit the first delayed change during settle(), between slice commit and pull tail.
    let committedInSettle = false;
    bKind.adapter.settle = async () => {
      if (!committedInSettle) {
        committedInSettle = true;
        await B.store.syncRecords.writeLocal(delayedDuringSettle);
      }
    };
    expect(await B.engine.pull()).toBe(true);
    expect(committedInSettle).toBe(true);
    expect(parseHlc(readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(remoteWall);

    // Commit the second delayed change after the pull, followed by an idle pull.
    await B.store.syncRecords.writeLocal(delayedAfterPull);
    const applyPageSpy = vi.spyOn(B.store.syncRecords, "applyPage");
    expect(await B.engine.pull()).toBe(true);
    expect(applyPageSpy).not.toHaveBeenCalled();
    expect(parseHlc(readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(remoteWall);
  });

  it("remote-only pull persists the observed clock in the slice (durable even if interrupted before the tail) and skips subsequent idle pulls", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const baseNow = Date.now();
    share.now = () => baseNow;
    const aKind = memoryKind("set", null);
    const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => baseNow + 45_000 });
    const bKind = memoryKind("set", null);
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter], now: () => baseNow });

    expect(await B.engine.pull()).toBe(true);
    await A.engine.writeLocal("set", "theme", { value: "dark" });
    await A.engine.push();
    const remoteWall = parseHlc(share.ofKind("set")[0]!.hlc)!.wall;

    // Interrupt before the tail runs: the slice write must have already persisted CLOCK_KEY.
    let sliceClock: string | null = null;
    bKind.adapter.settle = async () => {
      sliceClock = readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
      B.engine.stop();
    };
    expect(await B.engine.pull()).toBe(false);
    expect(sliceClock).not.toBeNull();
    expect(parseHlc(sliceClock!)!.wall).toBe(remoteWall);

    // Restart, finish the pull, and verify subsequent idle pulls perform 0 applyPage calls.
    const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter], store: B.store, now: () => baseNow });
    expect(await B2.engine.pull()).toBe(true);
    const applyPageSpy = vi.spyOn(B2.store.syncRecords, "applyPage");
    expect(await B2.engine.pull()).toBe(true);
    expect(applyPageSpy).not.toHaveBeenCalled();
  });

  it("409 clock restamps in drain, sendOnly, and seedFamily (local, mirror, alreadySeeded, transient failure) persist the stepped-back clock across restart", async () => {
    const serverNow = Date.now();
    const keys = await shareKeys();

    // 1. drain() outbox restamp persists serverNow across restart even when an ahead clock was already on disk.
    {
      const share = new FakeShare();
      share.now = () => serverNow;
      const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], now: () => serverNow + DAY });
      await A.engine.load();
      await A.engine.writeLocal("set", "ahead", { value: 1 });
      expect(parseHlc(readClock(await A.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(serverNow + DAY);
      await A.engine.push();
      expect(parseHlc(readClock(await A.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(serverNow);
      A.engine.stop();
      const A2 = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], store: A.store, now: () => serverNow });
      const next = await A2.engine.change("set", "after", { value: 2 });
      expect(parseHlc(next!.mirror![0]!.hlc)!.wall).toBe(serverNow);
    }

    // 2. sendOnly() 409 clock restamp persists serverNow across restart.
    {
      const share = new FakeShare();
      share.now = () => serverNow;
      const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], now: () => serverNow + DAY });
      await A.engine.load();
      await A.engine.queueLocal("set", "pre", { value: 0 });
      expect(parseHlc(readClock(await A.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(serverNow + DAY);
      expect(await A.engine.sendOnly("set", "solo", { value: 1 })).toBe(true);
      expect(parseHlc(readClock(await A.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(serverNow);
      A.engine.stop();
      const A2 = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", null).adapter], store: A.store, now: () => serverNow });
      const next = await A2.engine.change("set", "after", { value: 2 });
      expect(parseHlc(next!.mirror![0]!.hlc)!.wall).toBe(serverNow);
    }

    // 3. seedFamily() 409 clock restamp persists serverNow for local seed, mirror seed, alreadySeeded retry, and transient retry failure.
    for (const outcome of ["local", "mirror", "taken", "failed"] as const) {
      const share = new FakeShare();
      share.now = () => serverNow;
      const aKind = memoryKind("set", "settings");
      aKind.table.set("theme", "dark");
      const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => serverNow + DAY });
      await A.engine.load();
      // Persist an ahead clock on disk first (as a prior local edit or remote pull after an uncommitted edit would).
      await A.store.syncRecords.state.set(ACCOUNT, [{ k: CLOCK_KEY, v: JSON.stringify(hlcAt(serverNow + DAY, "inst_aaaaaaaa")) }]);
      A.engine.stop();

      const a2Kind = memoryKind("set", "settings");
      a2Kind.table.set("theme", "dark");
      const A2 = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [a2Kind.adapter], store: A.store, now: () => serverNow + DAY });
      await A2.engine.load();
      let seedCalls = 0;
      share.before = async (route) => {
        if (route !== "records/push") return;
        seedCalls++;
        if (seedCalls === 2 && outcome === "taken") return Response.json({ error: "already_seeded" }, { status: 409 });
        if (seedCalls === 2 && outcome === "failed") throw new TypeError("offline");
      };
      const result = await A2.engine.seed("settings", outcome === "mirror" ? "mirror" : "local");
      expect(result).toBe(outcome === "taken" ? "taken" : outcome === "failed" ? "failed" : "seeded");
      expect(parseHlc(readClock(await A.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY))!)!.wall).toBe(serverNow);
      A2.engine.stop();

      const A3 = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("set", "settings").adapter], store: A.store, now: () => serverNow });
      await A3.engine.load();
      const restartedClock = readClock(await A.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
      expect(parseHlc(restartedClock!)!.wall).toBe(serverNow);
    }
  });

  it("corrupted persisted clock value (null or non-HLC string) is cleared on load and repaired without locking out future clocks", async () => {
    for (const bad of ["null", '"not-an-hlc"']) {
      const share = new FakeShare();
      const keys = await shareKeys();
      const baseNow = Date.now();
      share.now = () => baseNow;
      const aKind = memoryKind("set", null);
      const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [aKind.adapter], now: () => baseNow + 20_000 });
      const bKind = memoryKind("set", null);
      const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [bKind.adapter], now: () => baseNow });

      await B.store.syncRecords.state.set(ACCOUNT, [{ k: CLOCK_KEY, v: bad }]);
      await A.engine.writeLocal("set", "theme", { value: "dark" });
      await A.engine.push();
      const remoteHlc = share.ofKind("set")[0]!.hlc;

      expect(await B.engine.pull()).toBe(true);
      const persisted = readClock(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY));
      expect(persisted).not.toBeNull();
      expect(parseHlc(persisted!)!.wall).toBe(parseHlc(remoteHlc)!.wall);
      B.engine.stop();

      const B2 = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter], store: B.store, now: () => baseNow });
      const make = (await B2.engine.recordMaker("set"))!;
      const write = make([{ key: "theme", value: "light", holds: "" }])!;
      expect(write.mirror![0]!.hlc > remoteHlc).toBe(true);
      expect((await B2.store.syncRecords.writeLocal(write)).applied).toEqual([true]);
    }
  });

  it("plan 551: stop() during load() skips malformed-clock cleanup write after shutdown", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [memoryKind("set", null).adapter] });
    await B.store.syncRecords.state.set(ACCOUNT, [{ k: CLOCK_KEY, v: '"not-an-hlc"' }]);

    let release!: () => void;
    const held = new Promise<void>((res) => (release = res));
    let hit!: () => void;
    const seen = new Promise<void>((res) => (hit = res));
    const origAll = B.store.syncRecords.state.all.bind(B.store.syncRecords.state);
    vi.spyOn(B.store.syncRecords.state, "all").mockImplementation(async (acct) => {
      hit();
      await held;
      return origAll(acct);
    });
    const setSpy = vi.spyOn(B.store.syncRecords.state, "set");

    const loading = B.engine.load();
    await seen;
    B.engine.stop();
    release();
    await loading;

    expect(setSpy).not.toHaveBeenCalled();
    expect(await B.store.syncRecords.state.get(ACCOUNT, CLOCK_KEY)).toBe('"not-an-hlc"');
  });

  it("plan 551: stop() during writeLocal()'s mirror read in change() performs zero store writes after shutdown", async () => {
    const share = new FakeShare();
    const keys = await shareKeys();
    const B = await engineOn(share, { install: "inst_bbbbbbbb", keys, kinds: [] });
    await B.engine.load();

    let release!: () => void;
    const held = new Promise<void>((res) => (release = res));
    let hit!: () => void;
    const seen = new Promise<void>((res) => (hit = res));
    const origGet = B.store.syncRecords.get.bind(B.store.syncRecords);
    vi.spyOn(B.store.syncRecords, "get").mockImplementation(async (acct, kind, key) => {
      if (kind === "device") {
        hit();
        await held;
      }
      return origGet(acct, kind, key);
    });
    const writeSpy = vi.spyOn(B.store.syncRecords, "writeLocal");

    const writing = B.engine.writeLocal("device", "inst_bbbbbbbb", { value: { name: "Studio", addedAt: 1 } });
    await seen;
    B.engine.stop();
    release();
    await writing;

    expect(writeSpy).not.toHaveBeenCalled();
    expect(await origGet(ACCOUNT, "device", "inst_bbbbbbbb")).toBeNull();
  });
});
