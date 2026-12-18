import { BackendCore, plaintextCipher } from "@terno/backend/portable";
import { seedDemo } from "@terno/backend/demo";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { nodePlatform, nodeSqliteDriver } from "@terno/db";
import { mobileRegistry } from "@terno/mail/mobile";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { startEngine, type EngineOptions } from "./engine";

const dir = mkdtempSync(join(tmpdir(), "terno-phone-engine-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const options = (path: string, extra: Partial<EngineOptions> = {}): EngineOptions => ({
  driver: nodeSqliteDriver,
  path,
  platform: nodePlatform,
  cipher: async () => plaintextCipher,
  providers: mobileRegistry({ receiver: async () => { throw new Error("no sign-in in this test"); } }),
  version: "0.1.0-test",
  ...extra,
});

describe("plan 376: the phone's engine", () => {
  it("answers the screens' first calls, made while it was still opening, and seeds a new mailbox once", async () => {
    const [clientSide, serverSide] = createMemoryTransportPair();
    const client = new RpcClient(clientSide);
    // the screens ask before the engine exists (connect.ts hands them the transport at once)
    const asked = client.call("app.bootstrap", {});
    const path = join(dir, "seeded.db");
    let seeds = 0;
    const seed = async (store: Parameters<NonNullable<EngineOptions["seed"]>>[0]) => (seeds++, seedDemo(store, { threads: 40, accounts: 2 }));
    const engine = await startEngine(options(path, { seed }), serverSide);
    expect(engine.seeded).toBe(true);
    const boot = await asked;
    expect(boot.host).toMatchObject({ kind: "mobile", capabilities: { imap: false, backgroundSync: true } });
    expect(boot.accounts).toHaveLength(2);
    await engine.stop();

    // a second start finds the mailbox: the seed is asked, and seeds nothing
    const [c2, s2] = createMemoryTransportPair();
    const again = await startEngine(options(path, { seed }), s2);
    expect(again.seeded).toBe(false);
    expect(seeds).toBe(2);
    expect((await new RpcClient(c2).call("app.bootstrap", {})).accounts).toHaveLength(2);
    await again.stop();
  });

  it("plan 387: says it does IMAP only when its registry has the mail socket", async () => {
    const [clientSide, serverSide] = createMemoryTransportPair();
    const client = new RpcClient(clientSide);
    const engine = await startEngine(options(join(dir, "imap.db"), { imap: true }), serverSide);
    expect((await client.call("app.bootstrap", {})).host.capabilities.imap).toBe(true);
    await engine.stop();
  });

  it("a mailbox that can't open fails the start and leaves nothing open", async () => {
    const [, serverSide] = createMemoryTransportPair();
    await expect(startEngine(options(join(dir, "missing", "deeper", "x.db")), serverSide)).rejects.toThrow();
    const failing = startEngine(options(join(dir, "cipher.db"), { cipher: async () => { throw new Error("no key store"); } }), serverSide);
    await expect(failing).rejects.toThrow("no key store");
    // the store it opened was closed: the file opens again at once
    const [, s3] = createMemoryTransportPair();
    const reopened = await startEngine(options(join(dir, "cipher.db")), s3);
    await reopened.stop();
  });

  it("Astra's review of step 3 (6): seeds a ready backend", async () => {
    let readyAtSeed: boolean | null = null;
    const engine = await startEngine(
      options(join(dir, "ready.db"), {
        seed: async (_store, backend) => {
          let ready = false;
          void backend.ready.then(() => (ready = true));
          await Promise.resolve();
          readyAtSeed = ready;
          return false;
        },
      }),
      createMemoryTransportPair()[1],
    );
    expect(readyAtSeed).toBe(true);
    await engine.stop();
  });

  it("Astra's review of step 3 (3): one engine per mailbox; a second start is refused until the first stops", async () => {
    const path = join(dir, "owned.db");
    const first = await startEngine(options(path), createMemoryTransportPair()[1]);
    await expect(startEngine(options(path), createMemoryTransportPair()[1])).rejects.toThrow("already open");
    await first.stop();
    const second = await startEngine(options(path), createMemoryTransportPair()[1]);
    await second.stop();
  });

  it("a stop that fails part way still closes the database, so the mailbox opens again (Astra's plan 379 review)", async () => {
    const path = join(dir, "failed-stop.db");
    const first = await startEngine(options(path), createMemoryTransportPair()[1]);
    // the provider cooldown's last write can't be confirmed: the backend's stop throws, and still closes the store
    const cooldown = (first.backend as unknown as { cooldown?: { close(): Promise<void> } }).cooldown;
    expect(cooldown).toBeDefined();
    vi.spyOn(cooldown!, "close").mockRejectedValueOnce(new Error("cooldown write unconfirmed"));
    await expect(first.stop()).rejects.toThrow("cooldown write unconfirmed");
    expect(first.store.isOpen).toBe(false);
    const second = await startEngine(options(path), createMemoryTransportPair()[1]);
    await second.stop();
  });

  it("a store that doesn't close the first time is closed again by the engine before the path is let go", async () => {
    const path = join(dir, "failed-close.db");
    const first = await startEngine(options(path), createMemoryTransportPair()[1]);
    const real = first.store.close.bind(first.store);
    vi.spyOn(first.store, "close").mockImplementationOnce(async () => { throw new Error("checkpoint failed"); }).mockImplementation(real);
    await expect(first.stop()).rejects.toThrow("checkpoint failed");
    expect(first.store.isOpen).toBe(false);
    const second = await startEngine(options(path), createMemoryTransportPair()[1]);
    await second.stop();
  });

  it("Astra's review of step 3 (4): a failed start fails the screens' waiting calls at once; a stop detaches and closes them", async () => {
    const [c1, s1] = createMemoryTransportPair();
    const asked = expect(new RpcClient(c1).call("app.bootstrap", {})).rejects.toThrow("closed");
    await expect(startEngine(options(join(dir, "nokey.db"), { cipher: async () => { throw new Error("no key store"); } }), s1)).rejects.toThrow("no key store");
    await asked;

    const [c2, s2] = createMemoryTransportPair();
    const client = new RpcClient(c2);
    const engine = await startEngine(options(join(dir, "nokey.db")), s2);
    let closed = false;
    client.onClose(() => (closed = true));
    await engine.stop();
    expect(closed).toBe(true);
    await expect(client.call("app.bootstrap", {})).rejects.toThrow();
  });

  it("Astra's review of step 3 (10): back on the screen it wakes (reminders, sends and the mail looked at at once), until stopped", async () => {
    let changed: ((active: boolean) => void) | null = null;
    const unsubscribe = vi.fn();
    const engine = await startEngine(options(join(dir, "wake.db"), { screen: { active: () => false, listen: (c) => ((changed = c), unsubscribe) } }), createMemoryTransportPair()[1]);
    const woke = vi.spyOn(engine.backend, "networkChanged");
    changed!(true);
    expect(woke).toHaveBeenCalledWith(true, "wake");
    await engine.stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("a cold decision wake leaves mail stopped until the first grant or activation", async () => {
    const start = vi.spyOn(BackendCore.prototype, "start");
    let changed!: (active: boolean) => void;
    let active = false;
    let network!: (online: boolean) => void;
    const engine = await startEngine(options(join(dir, "push.db"), {
      network: { online: async () => false, listen: (c) => ((network = c), () => {}) },
      watchPhone: () => () => {},
      screen: { active: () => active, behind: () => true, listen: (c) => ((changed = c), () => {}) },
    }), createMemoryTransportPair()[1]);
    expect(engine.online()).toBe(false);
    network(true);
    expect(engine.online()).toBe(true);
    const prefs = vi.spyOn(engine.backend.attention, "refresh");
    const reminders = vi.spyOn(engine.backend.reminders, "refresh");
    const read = vi.spyOn(engine.backend.devices, "pullDecisions");
    expect(await engine.backend.decisionWake(new AbortController().signal)).toBe("idle");
    expect(prefs).toHaveBeenCalledBefore(read);
    expect(reminders).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    active = true;
    changed(true);
    await engine.startMail();
    expect(start).toHaveBeenCalledOnce();
    start.mockRestore();
    await engine.stop();
  });

  it("plan 381 §8: launched behind, it starts away; on the screen it's back before it wakes; leaving, away again", async () => {
    let changed: ((active: boolean) => void) | null = null;
    const engine = await startEngine(options(join(dir, "away.db"), { screen: { active: () => false, behind: () => true, listen: (c) => ((changed = c), () => {}) } }), createMemoryTransportPair()[1]);
    expect(engine.backend.front.away).toBe(true);
    const order: string[] = [];
    vi.spyOn(engine.backend, "away").mockImplementation(function (this: BackendCore, away: boolean) {
      order.push(`away ${away}`);
      BackendCore.prototype.away.call(this, away);
    });
    vi.spyOn(engine.backend, "networkChanged").mockImplementation(() => void order.push("wake"));
    changed!(true);
    expect(engine.backend.front.away).toBe(false);
    changed!(false);
    expect(engine.backend.front.away).toBe(true);
    expect(order).toEqual(["away false", "wake", "away true"]);
    await engine.stop();
  });

  it("Astra's review, 8: the screen changing while the mailbox opens is caught up once the engine is up, either way", async () => {
    // launched behind, brought to the screen during the open
    let changed: ((active: boolean) => void) | null = null;
    let active = false;
    const toFront = await startEngine(
      options(join(dir, "early-front.db"), { screen: { active: () => active, behind: () => true, listen: (c) => ((changed = c), () => {}) }, seed: async () => ((active = true), changed!(true), false) }),
      createMemoryTransportPair()[1],
    );
    expect(toFront.backend.front.away).toBe(false);
    expect((toFront.backend as unknown as { inFront: Set<string> }).inFront.has("phone")).toBe(true);
    await toFront.stop();

    // launched on the screen, left during the open
    let left: ((active: boolean) => void) | null = null;
    let shown = true;
    const toBack = await startEngine(
      options(join(dir, "early-back.db"), { screen: { active: () => shown, behind: () => false, listen: (c) => ((left = c), () => {}) }, seed: async () => ((shown = false), left!(false), false) }),
      createMemoryTransportPair()[1],
    );
    expect(toBack.backend.front.away).toBe(true);
    expect((toBack.backend as unknown as { inFront: Set<string> }).inFront.has("phone")).toBe(false);
    await toBack.stop();
  });

  it("plan 381 §8: a launch onto the screen that reads not yet active (inactive, unknown) doesn't start away", async () => {
    const engine = await startEngine(options(join(dir, "launching.db"), { screen: { active: () => false, behind: () => false, listen: () => () => {} } }), createMemoryTransportPair()[1]);
    expect(engine.backend.front.away).toBe(false);
    await engine.stop();
  });

  it("plan 381 §7: the network's state at start and each change reach the engine; the wake says the real state", async () => {
    let changed: ((online: boolean, routeChanged?: boolean) => void) | null = null;
    let active: ((active: boolean) => void) | null = null;
    const stopListening = vi.fn();
    const engine = await startEngine(
      options(join(dir, "net.db"), {
        network: { online: async () => false, listen: (c) => ((changed = c), stopListening) },
        screen: { active: () => true, listen: (c) => ((active = c), () => {}) },
      }),
      createMemoryTransportPair()[1],
    );
    expect((engine.backend as unknown as { connectivity: { online: boolean } }).connectivity.online).toBe(false);
    const net = vi.spyOn(engine.backend, "networkChanged");
    changed!(false);
    expect(net).not.toHaveBeenCalled();
    active!(false);
    active!(true);
    expect(net).toHaveBeenLastCalledWith(false, "wake");
    changed!(true);
    expect(net).toHaveBeenLastCalledWith(true, "online");
    net.mockClear();
    changed!(true, true);
    changed!(true, false);
    expect(net).toHaveBeenCalledExactlyOnceWith(true, "network");
    changed!(false);
    expect(net).toHaveBeenLastCalledWith(false, "offline");
    await engine.stop();
    expect(stopListening).toHaveBeenCalledOnce();
  });

  it("plan 381 §7: an action taken offline is stored, and is still queued after the engine stops and opens again", async () => {
    const path = join(dir, "offline-op.db");
    const offline = { online: async () => false, listen: () => () => {} };
    const [c1, s1] = createMemoryTransportPair();
    const first = await startEngine(options(path, { network: offline, seed: async (store) => (await seedDemo(store, { threads: 5, accounts: 1 }), true) }), s1);
    const client = new RpcClient(c1);
    const [thread] = (await client.call("threads.list", { view: "inbox", limit: 1 })).items;
    await client.call("threads.act", { threadIds: [thread!.id], action: "archive" });
    const queued = (await first.store.debug.snapshot()).ops.filter((o) => o.state !== "done");
    expect(queued.length).toBeGreaterThan(0);
    await first.stop();

    const again = await startEngine(options(path, { network: offline }), createMemoryTransportPair()[1]);
    const after = (await again.store.debug.snapshot()).ops.filter((o) => o.state !== "done");
    expect(after.map((o) => o.id)).toEqual(queued.map((o) => o.id));
    await again.stop();
  });

  it("Neon's plan 380 review (4): the phone is a window in front while it's on the screen, and not once it leaves", async () => {
    let changed: ((active: boolean) => void) | null = null;
    const focus = vi.spyOn(BackendCore.prototype, "windowFocus");
    const engine = await startEngine(options(join(dir, "front.db"), { screen: { active: () => true, listen: (c) => ((changed = c), () => {}) } }), createMemoryTransportPair()[1]);
    expect(focus).toHaveBeenLastCalledWith("phone", true);
    changed!(false);
    expect(focus).toHaveBeenLastCalledWith("phone", false);
    focus.mockRestore();
    await engine.stop();
  });

  it("Astra's review of step 4 (1): a stale mailbox is discarded and made again once; stale again, the start fails and holds nothing", async () => {
    const path = join(dir, "stale.db");
    const [c1, s1] = createMemoryTransportPair();
    let stale = 1;
    const discard = vi.fn();
    const engine = await startEngine(options(path, { stale: async () => stale-- > 0, discard }), s1);
    expect(discard).toHaveBeenCalledTimes(1);
    // the screens' end survived the second open
    expect((await new RpcClient(c1).call("app.bootstrap", {})).host.kind).toBe("mobile");
    await engine.stop();

    await expect(startEngine(options(path, { stale: async () => true, discard }), createMemoryTransportPair()[1])).rejects.toThrow("stopped part way");
    expect(discard).toHaveBeenCalledTimes(2);
    // released: the mailbox opens again
    await (await startEngine(options(path), createMemoryTransportPair()[1])).stop();
  });
});
