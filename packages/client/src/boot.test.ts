import type { Bootstrap } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { discoverSenders, liveBootstrap } from "./boot";
import type { RpcLike } from "./rpc";

it("discovers Gmail identities once per connected account, outside the mail sync loop", () => {
  const calls: unknown[] = [];
  const discover = discoverSenders({ call: async (...args: unknown[]) => { calls.push(args); } } as unknown as RpcLike);
  const accounts = (status = "idle", authRequired = false) => [{ id: 1, kind: "gmail", syncState: { status, authRequired } }, { id: 2, kind: "imap", syncState: { status } }] as Bootstrap["accounts"];
  discover(accounts(), true);
  discover(accounts("syncing"), false);
  expect(calls).toEqual([]);
  discover(accounts(), false);
  discover(accounts(), false);
  discover(accounts("idle", true), false);
  expect(calls).toEqual([["accounts.refreshSendAs", { id: 1 }]]);
  discover(accounts(), false);
  expect(calls).toHaveLength(2);
});

function fake() {
  const asks: ((b: Bootstrap) => void)[] = [];
  const fails: ((e: Error) => void)[] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const rpc = {
    call: () =>
      new Promise((answer, fail) => {
        asks.push(answer as (b: Bootstrap) => void);
        fails.push(fail);
      }),
    on: (event: string, l: (v: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(l);
      listeners.set(event, set);
      return () => set.delete(l);
    },
  } as unknown as RpcLike;
  return { rpc, asks, fails, emit: (event: string, v: unknown) => listeners.get(event)?.forEach((l) => l(v)) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const boot = (n: number) => ({ accounts: [{ id: n }], categories: [], counts: { n } }) as unknown as Bootstrap;

describe("liveBootstrap (plan 397)", () => {
  it("follows the backend's events; one that came while it asked is laid over the answer, shown at once, and asked once more", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.emit("counts", { n: 9 });
    f.asks[0]!(boot(1));
    await settle();
    // Astra's review, 5: shown at once, never held back by an event during the ask
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 1 }], counts: { n: 9 } });
    expect(f.asks).toHaveLength(2);
    f.emit("counts", { n: 10 });
    f.asks[1]!(boot(2));
    await settle();
    // one more ask at most, never a chain
    expect(f.asks).toHaveLength(2);
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 2 }], counts: { n: 10 } });
    f.emit("categories", [{ id: 5 }]);
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 2 }], categories: [{ id: 5 }] });
    void live.changeSettings({ theme: "dark" });
    expect(seen.at(-1)!.settings).toMatchObject({ theme: "dark" });
    live.stop();
    f.emit("counts", { n: 3 });
    expect(seen.at(-1)!.counts).toEqual({ n: 10 });
  });

  it("a failed first ask is tried again, then said, and retry asks again", async () => {
    const f = fake();
    const waits: (() => void)[] = [];
    const said: string[] = [];
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b), (e) => said.push(e), (_ms, then) => (waits.push(then), () => {}));
    for (let i = 0; i < 3; i++) {
      f.fails[i]!(new Error("down"));
      await settle();
      waits[i]!();
    }
    f.fails[3]!(new Error("down"));
    await settle();
    expect(said).toEqual(["down"]);
    expect(f.asks).toHaveLength(4);
    live.retry();
    f.asks[4]!(boot(1));
    await settle();
    expect(seen).toHaveLength(1);
  });
});

describe("changeSettings (Astra's step 6 review, 1 and 2)", () => {
  const settings = { undoSendSeconds: 5, remoteImages: "always" } as unknown as Bootstrap["settings"];
  const start = async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.asks[0]!({ ...boot(1), settings });
    await settle();
    return { f, seen, live, last: () => seen.at(-1)!.settings };
  };

  it("an earlier change's answer never undoes a later change still on its way", async () => {
    const { f, live, last } = await start();
    void live.changeSettings({ undoSendSeconds: 10 });
    void live.changeSettings({ remoteImages: "ask" });
    expect(last()).toMatchObject({ undoSendSeconds: 10, remoteImages: "ask" });
    // the first answer is the backend's settings after the first change only
    f.asks[1]!({ ...settings, undoSendSeconds: 10 } as never);
    await settle();
    expect(last()).toMatchObject({ undoSendSeconds: 10, remoteImages: "ask" });
  });

  it("two refused changes leave what the backend has, not the first one's value", async () => {
    const { f, live, last } = await start();
    const a = live.changeSettings({ undoSendSeconds: 10 });
    const b = live.changeSettings({ undoSendSeconds: 20 });
    expect(last().undoSendSeconds).toBe(20);
    f.fails[1]!(new Error("no"));
    f.fails[2]!(new Error("no"));
    expect([await a, await b]).toEqual([false, false]);
    expect(last().undoSendSeconds).toBe(5);
  });

  it("a settings event is what's confirmed, with a change on its way still over it", async () => {
    const { f, live, last } = await start();
    void live.changeSettings({ remoteImages: "ask" });
    f.emit("settings", { ...settings, undoSendSeconds: 30 });
    expect(last()).toMatchObject({ undoSendSeconds: 30, remoteImages: "ask" });
  });

  it("a group changed in part keeps the rest of its fields while it's on its way (Neon's plan 380 review, 2)", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.asks[0]!({ ...boot(1), settings: { ...settings, summaries: { enabled: false, enabledAt: 7 } } as never });
    await settle();
    void live.changeSettings({ summaries: { enabled: true } } as never);
    expect(seen.at(-1)!.settings).toMatchObject({ summaries: { enabled: true, enabledAt: 7 } });
  });
});

describe("Terno AI's settings (Neon's plan 380 review, 2)", () => {
  const settings = { undoSendSeconds: 5, ai: { managed: "off" } } as unknown as Bootstrap["settings"];

  it("follows the aiSettings event: Pro starting or Terno AI's yes reach every gate at once", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    liveBootstrap(f.rpc, (b) => seen.push(b));
    f.asks[0]!({ ...boot(1), settings });
    await settle();
    f.emit("aiSettings", { ai: { managed: "on" } });
    expect(seen.at(-1)!.settings).toMatchObject({ undoSendSeconds: 5, ai: { managed: "on" } });
  });

  it("one heard while it asked is laid over the answer, and asked once more; a whole settings after it wins", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    liveBootstrap(f.rpc, (b) => seen.push(b));
    f.emit("aiSettings", { ai: { managed: "on" } });
    f.asks[0]!({ ...boot(1), settings });
    await settle();
    expect(seen.at(-1)!.settings).toMatchObject({ ai: { managed: "on" } });
    expect(f.asks).toHaveLength(2);
    f.emit("aiSettings", { ai: { managed: "paused" } });
    f.emit("settings", { ...settings, ai: { managed: "on" } });
    f.asks[1]!({ ...boot(1), settings });
    await settle();
    expect(seen.at(-1)!.settings).toMatchObject({ ai: { managed: "on" } });
  });

  it("an answer carrying the plan is laid in as its event would be (plan 380 §3)", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.asks[0]!({ ...boot(1), settings });
    await settle();
    live.take("plan", { plan: { tier: "free" } } as never);
    expect(seen.at(-1)!.plan).toEqual({ plan: { tier: "free" } });
  });

  it("a map the backend replaces whole is replaced while it's on its way (Astra's plan 380 review, 12)", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.asks[0]!({ ...boot(1), settings: { ...settings, designFonts: { lumen: "x" } } as never });
    await settle();
    void live.changeSettings({ designFonts: {} } as never);
    expect((seen.at(-1)!.settings as unknown as { designFonts: object }).designFonts).toEqual({});
  });
});

describe("spaces (plan 382, Neon's review, 6)", () => {
  const space = (id: string) => ({ id, name: id, accounts: [1] });
  const settings = { useSpaces: true, spaces: [space("old")] } as unknown as Bootstrap["settings"];

  it("keeps the newest snapshot by revision, laid over every settings shown: an answer, an event, a change", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.emit("spaces", { spaces: [space("a")], revision: 2 });
    f.asks[0]!({ ...boot(1), settings });
    await settle();
    const names = () => seen.at(-1)!.settings.spaces.map((s) => s.id);
    expect(names()).toEqual(["a"]);
    // a settings event carries the list it had: the snapshot stays over it
    f.emit("settings", settings);
    expect(names()).toEqual(["a"]);
    void live.changeSettings({ useSpaces: false });
    expect(seen.at(-1)!.settings).toMatchObject({ useSpaces: false });
    expect(names()).toEqual(["a"]);
    // an edit's own answer, then the event it announced: an older revision is never laid back
    live.takeSpaces({ spaces: [space("b")], revision: 3 });
    expect(names()).toEqual(["b"]);
    f.emit("spaces", { spaces: [space("a")], revision: 2 });
    expect(names()).toEqual(["b"]);
  });
});
