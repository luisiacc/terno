import { parseHlc } from "@terno/cloud-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEED_KIND } from "./kinds";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, cleanup, engineOn, memoryKind, shareKeys } from "./testing/fixtures";

afterEach(cleanup);

const DAY = 86_400_000;
const pushes = (share: FakeShare) => share.calls.filter((c) => c.route === "records/push").length;
const pulls = (share: FakeShare) => share.calls.filter((c) => c.route === "records/pull").length;

describe("plan 320 §5: the records engine", () => {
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
