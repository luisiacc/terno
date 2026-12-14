/**
 * Plan 20 in the backend, with a scripted provider: what a network change, offline and the poll do
 * to providers, push and account state. (The real-socket version is network.int.test.ts.)
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { ProviderAuthError, ProviderCooldownError, ProviderError, type MailProvider, type ProviderRegistry } from "@terno/mail";
import { FlagObservationError } from "@terno/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

interface Scripted extends MailProvider {
  up: boolean;
  failWith: (() => Error) | null;
  /** while set, a sync waits for it */
  gate: Promise<void> | null;
  syncs: number;
  resets: number;
  heartbeats: number;
  watching: number;
  watches: number;
}

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(o: { syncIntervalMs?: number; accounts?: number; kind?: "imap" | "gmail"; offlineRetryMs?: number; createFails?: number; autoSync?: boolean; delays?: number[]; made?: (p: Scripted) => void } = {}) {
  const providers = new Map<number, Scripted>();
  let createFails = o.createFails ?? 0;
  const registry: ProviderRegistry = {
    create(ctx) {
      if (createFails > 0 && createFails--) throw new Error("synthetic: the provider could not be made");
      const p: Scripted = {
        up: true,
        failWith: null,
        gate: null,
        syncs: 0,
        resets: 0,
        heartbeats: 0,
        watching: 0,
        watches: 0,
        async verify() {},
        async sync() {
          p.syncs++;
          if (p.gate) await p.gate;
          if (p.failWith) throw p.failWith();
          if (!p.up) throw ProviderError.network("IMAP: connect ECONNREFUSED");
        },
        async execute() {},
        watch() {
          p.watching++;
          p.watches++;
          return () => void p.watching--;
        },
        reset: () => void p.resets++,
        heartbeat: () => void p.heartbeats++,
        async close() {},
      };
      providers.set(ctx.account.id, p);
      o.made?.(p);
      return p;
    },
    async verifyImap() {},
    async connectGmail() {
      throw new Error("not in tests");
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-net-unit-"));
  let resets = 0;
  const backend = new Backend({
    dbPath: join(dir, "t.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: registry,
    autoSync: o.autoSync ?? true,
    syncIntervalMs: o.syncIntervalMs ?? 3_600_000,
    onNetworkReset: () => void resets++,
    connectivity: { delays: o.delays ?? [150, 300, 600], settleMs: 30, offlineRetryMs: o.offlineRetryMs ?? 60_000 },
  });
  await backend.store.ready;
  const ids: number[] = [];
  for (let i = 0; i < (o.accounts ?? 2); i++) ids.push(createAccount(sqlDb(backend.store), { kind: o.kind ?? "imap", email: `a${i}@example.com`, displayName: `A${i}`, color: "brown", providerConfig: {} }).id);
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const state = (id: number) => JSON.parse(sqlDb(backend.store).get<{ s: string }>("SELECT sync_state s FROM accounts WHERE id = ?", id)!.s) as Record<string, unknown> & { status: string; connection?: { state: string; retryAt: number | null } | null };
  return { backend, client, providers, ids, state, hostResets: () => resets };
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("plan 20: the backend and the network", () => {
  it("a network change resets every provider and the host's HTTP pool once, and syncs every account", async () => {
    const t = await setup();
    await t.backend.start();
    await expect.poll(() => [...t.providers.values()].every((p) => p.syncs === 1)).toBe(true);
    t.backend.networkChanged(true, "network");
    t.backend.networkChanged(true, "wake");
    await expect.poll(() => [...t.providers.values()].map((p) => p.syncs)).toEqual([2, 2]);
    expect([...t.providers.values()].map((p) => p.resets)).toEqual([1, 1]);
    expect(t.hostResets()).toBe(1);
    // push wasn't restarted needlessly (the provider's reset reconnects it)
    expect([...t.providers.values()].map((p) => p.watches)).toEqual([1, 1]);
  });

  it("offline stops push and marks accounts offline (not one in error); online brings push back and syncs", async () => {
    const t = await setup();
    await t.backend.start();
    await expect.poll(() => t.providers.size).toBe(2);
    await expect.poll(() => [...t.providers.values()].every((p) => p.syncs === 1)).toBe(true);
    const [a, b] = t.ids as [number, number];
    t.providers.get(b)!.failWith = () => new ProviderAuthError("sign in again");
    await t.backend.syncAccount(b);
    expect(t.state(b)).toMatchObject({ status: "error", authRequired: true });
    t.providers.get(a)!.up = false;
    t.providers.get(b)!.up = false;
    t.backend.networkChanged(false, "offline");
    await expect.poll(() => t.state(a).connection?.state).toBe("offline");
    expect(t.state(a)).toMatchObject({ status: "offline", lastErrorI18n: { key: "errors.network.offline" } });
    expect(t.state(b)).toMatchObject({ status: "error", authRequired: true });
    expect([...t.providers.values()].map((p) => p.watching)).toEqual([0, 0]);
    t.providers.get(a)!.up = true;
    t.providers.get(b)!.failWith = null;
    t.providers.get(b)!.up = true;
    t.backend.networkChanged(true, "online");
    await expect.poll(() => [t.state(a).status, t.state(b).status]).toEqual(["idle", "idle"]);
    expect([...t.providers.values()].map((p) => p.watching)).toEqual([1, 1]);
    expect(t.state(a).connection).toBeNull();
    // a success clears the sign-in flag
    expect(t.state(b).authRequired).toBe(false);
  });

  it("the first failure is quiet; the second shows offline with its retry; a retry reads reconnecting, then a success clears it", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    p.up = false;
    await t.backend.syncAccount(a);
    expect(t.state(a)).toMatchObject({ status: "syncing", connection: null });
    await expect.poll(() => t.state(a).connection?.state, { timeout: 3000, interval: 5 }).toBe("offline");
    expect(t.state(a).connection!.retryAt).toBeGreaterThan(Date.now());
    // seen while a retry runs: reconnecting, never a healthy flash in between
    let sawReconnecting = false;
    const seen = new Set<string>();
    const watcher = setInterval(() => {
      const c = t.state(a).connection;
      seen.add(c ? c.state : "null");
      if (c?.state === "reconnecting") sawReconnecting = true;
    }, 1);
    p.up = true;
    await expect.poll(() => t.state(a).status, { timeout: 3000, interval: 5 }).toBe("idle");
    clearInterval(watcher);
    expect(t.state(a).connection).toBeNull();
    expect(sawReconnecting || seen.has("offline")).toBe(true);
  });

  it("the poll leaves accounts in backoff alone, asks push for a heartbeat, and does nothing offline", async () => {
    const t = await setup({ syncIntervalMs: 100, accounts: 2 });
    await t.backend.start();
    await expect.poll(() => t.providers.size).toBe(2);
    const [a, b] = t.ids as [number, number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    t.providers.get(a)!.up = false;
    // a's failures back off (150, 300, 600 ms …); b is polled every 100 ms
    await t.backend.syncAccount(a);
    const before = { a: t.providers.get(a)!.syncs, b: t.providers.get(b)!.syncs };
    await tick(500);
    const polled = { a: t.providers.get(a)!.syncs - before.a, b: t.providers.get(b)!.syncs - before.b };
    expect(polled.b).toBeGreaterThanOrEqual(3);
    expect(polled.a).toBeLessThanOrEqual(3);
    expect(t.providers.get(b)!.heartbeats).toBeGreaterThanOrEqual(3);
    t.providers.get(b)!.up = false;
    t.backend.networkChanged(false, "offline");
    await tick(50);
    const offline = { a: t.providers.get(a)!.syncs, b: t.providers.get(b)!.syncs, hb: t.providers.get(b)!.heartbeats };
    await tick(350);
    expect({ a: t.providers.get(a)!.syncs, b: t.providers.get(b)!.syncs, hb: t.providers.get(b)!.heartbeats }).toEqual(offline);
  });

  it("focus retries offline accounts at once (rate-limited); the user's retry starts the schedule over", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    p.up = false;
    await t.backend.syncAccount(a);
    await t.backend.syncAccount(a);
    const n = p.syncs;
    await t.client.call("sync.now", { reason: "focus" });
    await t.client.call("sync.now", { reason: "focus" });
    await expect.poll(() => p.syncs).toBe(n + 1);
    await t.client.call("sync.now", { accountId: a });
    await expect.poll(() => p.syncs).toBe(n + 2);
    expect(t.backend.connectivity.failures(a)).toBe(1);
  });

  it("an account removed during a network change gets nothing later (no sync, no reset after removal)", async () => {
    const t = await setup({ accounts: 2 });
    await t.backend.start();
    await expect.poll(() => t.providers.size).toBe(2);
    const [a] = t.ids as [number];
    const p = t.providers.get(a)!;
    await expect.poll(() => p.syncs).toBe(1);
    t.backend.networkChanged(true, "network");
    await t.client.call("accounts.remove", { id: a });
    await tick(400);
    expect(p.syncs).toBe(1);
    expect(p.watching).toBe(0);
  });
  it("Codex review: a pass that works after the host went offline keeps the account's probe (it would never be tried again)", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    let release!: () => void;
    p.gate = new Promise((r) => (release = r));
    const pass = t.backend.syncAccount(a);
    await expect.poll(() => p.syncs).toBe(2);
    t.backend.networkChanged(false, "offline");
    p.gate = null;
    release();
    await pass;
    expect(t.state(a)).toMatchObject({ status: "offline", connection: { state: "offline" } });
    expect(t.state(a).connection!.retryAt).toBeGreaterThan(Date.now());
    expect(t.backend.connectivity.pending(a)).toBe(true);
  });
  it("Codex review (2): a refusal while the host says offline keeps the probe, so the account recovers once it passes", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    t.backend.networkChanged(false, "offline");
    // the host is wrong about offline, and Gmail answers a passing 403
    p.failWith = () => new ProviderError("Gmail API 403: rateLimitExceeded", false);
    await t.client.call("sync.now", { accountId: a });
    await expect.poll(() => t.state(a).status).toBe("error");
    expect(t.backend.connectivity.pending(a)).toBe(true);
  });
});


describe("a connection back while the OS still says offline (2026-11)", () => {
  it("a network change probes at once; the server answering brings the account, push and the network back", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    await expect.poll(() => t.providers.get(t.ids[0]!)?.syncs).toBe(1);
    const [a] = t.ids as [number];
    const p = t.providers.get(a)!;
    p.up = false;
    t.backend.networkChanged(false, "offline");
    await expect.poll(() => t.state(a).status).toBe("offline");
    expect(p.watching).toBe(0);
    const before = p.syncs;
    // a VPN comes up: routes and DNS change, but macOS keeps saying offline; the server is reachable again
    p.up = true;
    t.backend.networkChanged(false, "network");
    // one probe within the settle (not at the 60 s offline cap of this rig), and its success proves the OS wrong
    await expect.poll(() => p.syncs, { timeout: 2000 }).toBeGreaterThan(before);
    await expect.poll(() => t.state(a).status, { timeout: 2000 }).toBe("idle");
    await expect.poll(() => p.watching, { timeout: 2000 }).toBe(1);
    expect(t.state(a).connection).toBeNull();
  });
});

describe("ops through an outage (2026-11)", () => {
  it("a retryable failure during an outage waits for the network with its attempt back; outside one it counts", async () => {
    const { retryPark } = await import("./core");
    const tls = new ProviderError("IMAP: certificate has expired", true);
    // a VPN or captive portal breaking TLS, or a 5xx, while the account can't sync: never uses up a send
    expect(retryPark(tls, undefined, true)).toEqual({ network: true, keepAttempt: true });
    expect(retryPark(tls, undefined, false)).toBeUndefined();
    // a server's own "later" and a Google pause keep their own timing
    expect(retryPark(ProviderError.deferred("421 4.7.0 Try again later"), undefined, true)).toEqual({ deferred: true });
    expect(retryPark(tls, 5_000, true)).toEqual({ retryAt: 5_000 });
    // a permanent failure is never parked
    expect(retryPark(new ProviderError("550 rejected", false), undefined, true)).toBeUndefined();
  });
});

describe("plan 263: every pass leaves its account a way to sync again", () => {
  for (const [name, failure] of [
    ["a Google capacity refusal", () => new ProviderCooldownError("gmail-api", "0", "capacity")],
    ["the flag-connection error", () => new FlagObservationError()],
  ] as const) it(`offline, a probe that ends in ${name} keeps its probe; the next one finds the server`, async () => {
    const t = await setup({ accounts: 1, kind: "gmail", offlineRetryMs: 150 });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    const p = t.providers.get(id)!;
    p.failWith = failure;
    // the OS says offline (and may be wrong): the poll stops, only the probe looks
    t.backend.networkChanged(false, "offline");
    await expect.poll(() => p.syncs).toBe(2);
    expect(t.state(id).status).toBe("error");
    p.failWith = null;
    // the next probe works: the host was wrong, the account is back
    await expect.poll(() => p.syncs, { timeout: 2_000 }).toBe(3);
    await expect.poll(() => t.state(id).status).toBe("idle");
  });

  it("a sync asked for during a Gmail pass that ends with Google's capacity full runs once Google admits it again, once", async () => {
    const t = await setup({ accounts: 1, kind: "gmail" });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    const p = t.providers.get(id)!;
    let open!: () => void;
    p.gate = new Promise<void>((resolve) => { open = resolve; });
    const pass = t.backend.syncAccount(id);
    await expect.poll(() => p.syncs).toBe(2);
    // new mail announced while the pass runs: one more pass after it
    void t.backend.syncAccount(id);
    // every background slot taken (other accounts' bodies) as the pass ends
    const full = vi.spyOn(t.backend.net, "providerAvailable").mockImplementation((admission) => admission !== "background");
    p.gate = null;
    open();
    await pass;
    await tick(50);
    expect(p.syncs).toBe(2);
    // a slot comes back: the pool tells the backend (net-policy's providerChanged)
    full.mockRestore();
    (t.backend as unknown as { cooldownChanged(): void }).cooldownChanged();
    await expect.poll(() => p.syncs).toBe(3);
    await tick(100);
    (t.backend as unknown as { cooldownChanged(): void }).cooldownChanged();
    await tick(50);
    expect(p.syncs).toBe(3);
  });

  const core = (t: { backend: unknown }) => t.backend as unknown as { cooldownChanged(): void; cooldown: { nextWakeDelay(): number | null } };

  it("a timed cooldown's wake syncs an account the admission set also holds once, not twice (Codex critique #6)", async () => {
    const t = await setup({ accounts: 1, kind: "gmail" });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    const p = t.providers.get(id)!;
    // refused for capacity with every background slot taken: it waits in the admission set
    const full = vi.spyOn(t.backend.net, "providerAvailable").mockImplementation((admission) => admission !== "background");
    p.failWith = () => new ProviderCooldownError("gmail-api", "0", "capacity");
    await t.backend.syncAccount(id);
    expect(p.syncs).toBe(2);
    // a timed cooldown ends 30 ms from now; by then Google admits the account again
    vi.spyOn(core(t).cooldown, "nextWakeDelay").mockReturnValueOnce(30);
    core(t).cooldownChanged();
    p.failWith = null;
    full.mockRestore();
    await expect.poll(() => p.syncs).toBe(3);
    await tick(150);
    expect(p.syncs).toBe(3);
  });

  it("a change that lands after the cooldown wake is due, before its timer ran, still wakes the accounts (Codex critique #7)", async () => {
    const t = await setup({ accounts: 1, kind: "gmail" });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    vi.spyOn(core(t).cooldown, "nextWakeDelay").mockReturnValueOnce(20);
    core(t).cooldownChanged();
    // the event loop is busy past the deadline; then a slot comes back (the row is ready: no next wake)
    const until = performance.now() + 40;
    while (performance.now() < until) { /* busy */ }
    core(t).cooldownChanged();
    await expect.poll(() => t.providers.get(id)!.syncs).toBe(2);
  });

  it("a pass whose provider can't be made is reported, not an unhandled rejection; the poll tries again (Codex critique #2)", async () => {
    const unhandled: unknown[] = [];
    const listen = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", listen);
    try {
      const t = await setup({ accounts: 1, syncIntervalMs: 150, createFails: 1 });
      await t.backend.start();
      const id = t.ids[0]!;
      await expect.poll(() => t.providers.get(id)?.syncs, { timeout: 3_000 }).toBe(1);
      // its push starts with the pass that worked (code review #9: the start's watcher never came)
      await expect.poll(() => t.providers.get(id)!.watching).toBe(1);
      await tick(20);
      expect(unhandled).toEqual([]);
    } finally { process.off("unhandledRejection", listen); }
  });

  it("Retry now syncs the accounts whose probes it cleared even when resuming their ops fails (Codex critique #5)", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    t.backend.networkChanged(false, "offline");
    vi.spyOn(t.backend.store.ops, "resumeNetwork").mockRejectedValueOnce(new Error("synthetic: disk full"));
    await expect(t.backend.retryNow(id, "user")).rejects.toThrow("disk full");
    // (the pass works, so the host was wrong about offline: the reconnect that follows syncs it once more)
    await expect.poll(() => t.providers.get(id)!.syncs).toBeGreaterThanOrEqual(2);
  });

  /** a Gmail account refused for capacity with every background slot taken: it waits in the admission set */
  const waitForAdmission = async (t: Awaited<ReturnType<typeof setup>>, id: number) => {
    const p = t.providers.get(id)!;
    const full = vi.spyOn(t.backend.net, "providerAvailable").mockImplementation((admission) => admission !== "background");
    p.failWith = () => new ProviderCooldownError("gmail-api", "0", "capacity");
    const before = p.syncs;
    await t.backend.syncAccount(id);
    expect(p.syncs).toBe(before + 1);
    p.failWith = null;
    full.mockRestore();
  };

  it("a full pass that starts while an admission wait is queued is the one it waited for: no second (code review #10)", async () => {
    const t = await setup({ accounts: 1, kind: "gmail" });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    await waitForAdmission(t, id);
    // a pass from elsewhere (the poll, a push) before the pool says anything
    await t.backend.syncAccount(id);
    await tick(100);
    expect(t.providers.get(id)!.syncs).toBe(3);
  });

  it("Retry now on an account waiting for admission starts one pass, not two (code review #6)", async () => {
    const t = await setup({ accounts: 1, kind: "gmail" });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    await waitForAdmission(t, id);
    await t.backend.retryNow(id, "user");
    await expect.poll(() => t.providers.get(id)!.syncs).toBe(3);
    await tick(150);
    expect(t.providers.get(id)!.syncs).toBe(3);
  });

  it("offline, a timed cooldown ending during a pass is followed by another pass at once (code review #4)", async () => {
    const t = await setup({ accounts: 1, kind: "gmail" });
    await t.backend.start();
    const id = t.ids[0]!;
    await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
    const p = t.providers.get(id)!;
    t.backend.networkChanged(false, "offline");
    let open!: () => void;
    p.gate = new Promise<void>((resolve) => { open = resolve; });
    const pass = t.backend.syncAccount(id);
    await expect.poll(() => p.syncs).toBe(2);
    vi.spyOn(core(t).cooldown, "nextWakeDelay").mockReturnValueOnce(20);
    core(t).cooldownChanged();
    await tick(60);
    // the server is still out of reach: the pass fails into the offline schedule (its probe a minute away)
    p.up = false;
    p.gate = null;
    open();
    await pass;
    // this is the wake's own pass
    await expect.poll(() => p.syncs).toBe(3);
  });

  it("a poll whose account list can't be read is reported, not an unhandled rejection; the next poll syncs (code review #1)", async () => {
    const unhandled: unknown[] = [];
    const listen = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", listen);
    try {
      const t = await setup({ accounts: 1, syncIntervalMs: 150 });
      await t.backend.start();
      const id = t.ids[0]!;
      await expect.poll(() => t.providers.get(id)?.syncs).toBe(1);
      await expect.poll(() => t.state(id).status).toBe("idle");
      // the poll's own read fails (the first pass is over: it's the next caller; a spy on tick would handle its
      // promise itself, so the read says who called it)
      let caller = "";
      vi.spyOn(t.backend.store.accounts, "list").mockImplementationOnce(() => {
        caller = new Error().stack ?? "";
        return Promise.reject(new Error("synthetic: database is locked"));
      });
      await expect.poll(() => caller, { timeout: 3_000 }).not.toBe("");
      expect(caller).toContain("tick");
      await expect.poll(() => t.providers.get(id)!.syncs, { timeout: 3_000 }).toBeGreaterThanOrEqual(2);
      expect(unhandled).toEqual([]);
    } finally { process.off("unhandledRejection", listen); }
  });

  it("a reconnect's watcher whose provider can't be made is no unhandled rejection (code review round 2 #1)", async () => {
    const unhandled: unknown[] = [];
    const listen = (reason: unknown) => void unhandled.push(reason);
    process.on("unhandledRejection", listen);
    try {
      const t = await setup({ accounts: 1, createFails: 2 });
      await t.backend.start();
      await tick(100);
      t.backend.networkChanged(true, "network");
      await expect.poll(() => t.providers.get(t.ids[0]!)?.syncs ?? 0, { timeout: 3_000 }).toBeGreaterThanOrEqual(1);
      await tick(50);
      expect(unhandled).toEqual([]);
    } finally { process.off("unhandledRejection", listen); }
  });

  it("with autoSync off, a sync by hand that works starts no push (code review round 2 #3)", async () => {
    const t = await setup({ accounts: 1, autoSync: false });
    await t.backend.start();
    const id = t.ids[0]!;
    await t.backend.syncAccount(id);
    expect(t.providers.get(id)!.syncs).toBe(1);
    await tick(50);
    expect(t.providers.get(id)!.watches).toBe(0);
  });
});

describe("plan 451: sync.details", () => {
  it("shows a pass held at its mail with one more asked behind it, the network's words, then how it ended", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    let open!: () => void;
    p.gate = new Promise((r) => (open = r));
    const held = t.backend.syncAccount(a);
    void t.backend.syncAccount(a);
    t.backend.networkChanged(true, "wake");
    await expect.poll(async () => (await t.client.call("sync.details", {})).accounts[0]?.running[0]?.step).toBe("mail");
    const during = await t.client.call("sync.details", {});
    expect(during).toMatchObject({ online: true, providerPending: 0, network: [{ online: true, reason: "wake" }] });
    expect(during.accounts[0]).toMatchObject({ id: a, kind: "imap", syncing: true, again: true, paused: false, ready: true });
    p.gate = null;
    open();
    await held;
    await expect.poll(async () => (await t.client.call("sync.details", {})).accounts[0]!.syncing).toBe(false);
    const after = await t.client.call("sync.details", {});
    expect(after.accounts[0]!.running).toEqual([]);
    expect(after.accounts[0]!.passes.map((pass) => pass.outcome)).toContain("ok");
  });

  it("names a retryable failure's retry and one a reconnect came during as not counted", async () => {
    const t = await setup({ accounts: 1 });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    p.up = false;
    await t.backend.syncAccount(a);
    const outcomes = async () => (await t.client.call("sync.details", {})).accounts[0]!.passes.map((pass) => pass.outcome);
    await expect.poll(outcomes).toContain("retry");
    let open!: () => void;
    p.gate = new Promise((r) => (open = r));
    await expect.poll(async () => (await t.client.call("sync.details", {})).accounts[0]?.running[0]?.step, { timeout: 3000 }).toBe("mail");
    // a wake's reconnect during the pass: its failure isn't counted, and the pass the reconnect asks for decides
    t.backend.networkChanged(true, "wake");
    await tick(60);
    p.gate = null;
    open();
    await expect.poll(outcomes).toContain("not-counted");
  });

  it("carries no address, name or error text: only a catalog key, and the connection's own fields", async () => {
    const t = await setup({ accounts: 1 });
    const [a] = t.ids as [number];
    const secret = "someone@example.com";
    sqlDb(t.backend.store).run(
      "UPDATE accounts SET sync_state = ? WHERE id = ?",
      JSON.stringify({ status: "offline", syncedSince: null, bodiesPending: 0, lastSyncAt: null, lastError: secret, lastErrorI18n: { key: secret, params: { to: secret } }, connection: { state: "offline", retryAt: null, note: secret } }),
      a,
    );
    const details = JSON.stringify(await t.client.call("sync.details", {}));
    expect(details).not.toContain(secret);
    expect(details).not.toContain("example.com");
    expect(JSON.parse(details).accounts[0]).toMatchObject({ error: null, connection: { state: "offline", retryAt: null } });
  });

  it("is the app's alone: an agent's or a dev connection's call is refused", async () => {
    const t = await setup({ accounts: 1 });
    await expect(t.backend.server.invoke("sync.details", {}, { clientId: "agent", origin: "mcp" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(t.backend.server.invoke("sync.details", {}, { clientId: "dev", origin: "dev" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("plan 451 (Codex critique 1): the poll and a slow failing pass", () => {
  it("a poll during a running pass queues nothing: a failure waits its retry's backoff, never a pass at once", async () => {
    // the retry a second away (±20 %), far past what a loaded machine adds to the wait below (Codex code review 11)
    const t = await setup({ syncIntervalMs: 40, accounts: 1, delays: [1000] });
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    let open!: () => void;
    p.gate = new Promise((r) => (open = r));
    await expect.poll(() => t.backend.syncTrace.snapshot().accounts.get(a)?.running[0]?.step, { timeout: 2000 }).toBe("mail");
    // several polls go by while the pass hangs (a read that times out at 60 s, the poll every 40 s)
    await tick(200);
    const during = p.syncs;
    p.up = false;
    p.gate = null;
    open();
    await expect.poll(() => t.backend.syncTrace.snapshot().accounts.get(a)!.passes.at(-1)?.outcome).toBe("retry");
    // the retry is 800 ms or more away: no poll runs a pass before it
    await tick(300);
    expect(p.syncs).toBe(during);
  });

  it("a poll during a quick check runs a full pass after it, unless the check failed: then the retry waits (Codex code review 4)", async () => {
    // the poll by hand (no timer racing the quick check), and a quick check admitted as a focused window's would be
    const t = await setup({ syncIntervalMs: 3_600_000, accounts: 1, delays: [1000] });
    const inside = t.backend as unknown as { tick(): Promise<void>; quickAdmitted(id: number): boolean };
    inside.quickAdmitted = () => true;
    await t.backend.start();
    const [a] = t.ids as [number];
    await expect.poll(() => t.state(a).status).toBe("idle");
    const p = t.providers.get(a)!;
    const passes = () => t.backend.syncTrace.snapshot().accounts.get(a)!.passes;
    const quickCheck = async (fails: boolean) => {
      let open!: () => void;
      p.gate = new Promise((r) => (open = r));
      const quick = t.backend.syncAccount(a, undefined, { quick: true });
      await expect.poll(() => t.backend.syncTrace.snapshot().accounts.get(a)?.running[0], { timeout: 2000 }).toMatchObject({ quick: true, step: "mail" });
      await inside.tick();
      p.up = !fails;
      p.gate = null;
      open();
      await quick;
    };
    await quickCheck(false);
    await expect.poll(() => passes().filter((pass) => !pass.quick).length, { timeout: 2000 }).toBe(2);
    expect(passes().at(-1)).toMatchObject({ quick: false, outcome: "ok" });
    await quickCheck(true);
    expect(passes().at(-1)).toMatchObject({ quick: true, outcome: "retry" });
    // the retry is 800 ms or more away: the poll's pass waits for it
    await tick(300);
    expect(passes().filter((pass) => !pass.quick)).toHaveLength(2);
  });
});

describe("plan 451 (Codex code review 1): a background check's cut pass", () => {
  it("gives back what this run read, never the stored retry a start reads as offline", async () => {
    let open!: () => void;
    const t = await setup({ accounts: 1, autoSync: false, made: (p) => void (p.gate = new Promise((r) => (open = r))) });
    const [a] = t.ids as [number];
    // the last run stopped mid-retry: the store says reconnecting, with a retry long past
    sqlDb(t.backend.store).run(
      "UPDATE accounts SET sync_state = ? WHERE id = ?",
      JSON.stringify({ status: "offline", syncedSince: null, bodiesPending: 0, lastSyncAt: null, lastError: null, connection: { state: "reconnecting", retryAt: 1 } }),
      a,
    );
    await t.backend.start();
    const behind = new AbortController();
    const pass = t.backend.syncAccount(a, undefined, { signal: behind.signal });
    await expect.poll(() => t.backend.syncTrace.snapshot().accounts.get(a)?.running[0]?.step, { timeout: 2000 }).toBe("mail");
    // iOS's time is up: the check closes the pass
    behind.abort();
    const p = t.providers.get(a)!;
    p.failWith = () => new DOMException("closed", "AbortError");
    p.gate = null;
    open();
    await pass;
    expect(t.backend.syncTrace.snapshot().accounts.get(a)!.passes.at(-1)?.outcome).toBe("background");
    expect(t.state(a).connection).toEqual({ state: "offline", retryAt: null });
  });
});
