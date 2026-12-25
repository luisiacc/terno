/**
 * Plan 551: core.start() awaits local device setup (open()) only and runs server catch-up (catchUp()) in the
 * background, publishing the device list to open windows and starting ScheduledSync once catchUp() settles in front.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toBase64Url } from "@terno/cloud-protocol";
import type { DevicesState } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { deriveShareKeys, newRoot } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "../backend";
import { CloudClient } from "../cloud/client";
import { rootName } from "./keys";
import { encodeMessage, newSendId, partKey } from "./kinds/scheduled";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, EMAIL, access, cleanup, macOn, memoryCalendar } from "./testing/fixtures";

const NOW = Date.UTC(2026, 11, 25, 12);
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0).reverse()) await c();
  cleanup();
});

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 15): Promise<void> {
  for (let i = 0; i < turns; i++) await new Promise<void>((r) => setImmediate(r));
}

/** Wraps FakeShare.fetch so tests can observe each request's real AbortSignal before releasing a gate. */
function trackSignals(share: FakeShare) {
  const signals: { route: string; signal: AbortSignal | undefined }[] = [];
  const orig = share.fetch;
  const wrapped: typeof fetch = (input, init) => {
    const route = new URL(String(input)).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
    signals.push({ route, signal: init?.signal ?? undefined });
    return orig(input, init);
  };
  return {
    signals,
    client: new CloudClient("https://share.test", wrapped),
    signalFor: (route: string) => signals.findLast((s) => s.route === route)?.signal,
  };
}

async function pairedBackend(
  share: FakeShare,
  install: string,
  o: {
    clock?: { now: number };
    away?: boolean;
    syncSettings?: boolean;
    local?: Partial<{
      epoch: number | null;
      paired: boolean;
      switches: { shareAiWork: boolean; syncSettings: boolean };
      stopped: "gone" | "setUpElsewhere" | "removed" | null;
      starting: number | null;
      devicesRev: number | null;
    }>;
  } = {},
) {
  const clock = o.clock ?? { now: NOW };
  share.now = () => clock.now;
  const root = newRoot();
  const keys = await deriveShareKeys(root);
  if (!share.verifyKey) {
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
  }
  share.devices.set(install, { addedAt: clock.now - 10_000, seenAt: null });
  const dir = mkdtempSync(join(tmpdir(), "terno-launch-"));
  const backend = new Backend({
    dbPath: join(dir, "m.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: demoRegistry,
    autoSync: false,
    ...(o.away ? { away: true } : {}),
    now: () => clock.now,
    cloudUrl: "https://share.test",
    entitlementKeys: [{ keyId: "k", publicKey: "A".repeat(43) }],
    log: () => {},
  });
  await backend.store.ready;
  await backend.ready;
  await backend.setSecret(rootName(ACCOUNT, 1), toBase64Url(root));
  await backend.store.syncRecords.state.set(ACCOUNT, [
    {
      k: "devices",
      v: JSON.stringify({
        epoch: 1,
        paired: true,
        switches: { shareAiWork: true, syncSettings: o.syncSettings ?? true },
        stopped: null,
        pendingAdded: null,
        starting: null,
        pendingCommit: null,
        devicesRev: null,
        added: [],
        knockedMessage: 0,
        ...o.local,
      }),
    },
  ]);
  const tracked = trackSignals(share);
  const acc = { ...access(share, install), client: tracked.client };
  let signedIn = true;
  vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => (signedIn ? acc : null));
  vi.spyOn(backend.pro, "shareSessionRefused").mockImplementation(async (session) => {
    if (session === acc.session) signedIn = false;
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await backend.stop();
  };
  cleanups.push(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { backend, stop, keys, acc, clock, tracked };
}

/** Seeds a complete, immediately claimable peer shared send in both FakeShare and this backend's store. */
async function seedDuePeerSend(backend: Backend, share: FakeShare, now: number) {
  const gmail = (await backend.store.accounts.create({ kind: "gmail", email: EMAIL, displayName: "Ana", color: "brown", now: 0 })).account;
  const sendId = newSendId();
  const sendAt = now - 1_000;
  const encoded = await encodeMessage({
    to: [{ name: "Bob", email: "bob@people.test" }],
    cc: [],
    bcc: [],
    subject: "Hi",
    bodyText: "Soon",
    attachments: [],
  });
  expect(encoded).not.toBeNull();
  share.sends.set(sendId, { id: sendId, revision: 1, sendAt, state: "scheduled", holder: null, attempt: null, claimedAt: null, sealed: null });
  await backend.store.sharedSends.put(
    {
      sendId,
      acct: ACCOUNT,
      accountId: gmail.id,
      revision: 1,
      sendAt,
      recordJson: JSON.stringify({
        revision: 1,
        sendAt,
        at: now - 60_000,
        from: "inst_other",
        messageId: "snd1@terno.test",
        threading: { inReplyTo: null, references: [], providerThreadId: null },
        to: [{ name: "Bob", email: "bob@people.test" }],
        subject: "Hi",
        mode: "new",
        body: encoded!.body,
        parts: encoded!.hashes,
        size: encoded!.size,
        kept: sendAt + 86_400_000,
      }),
    },
    now - 60_000,
  );
  await backend.store.syncRecords.put(
    ACCOUNT,
    [{ kind: "schedPart", key: partKey(sendId, encoded!.body, 0), holds: `gmail:${EMAIL}`, value: JSON.stringify({ d: encoded!.parts[0], x: 86_400_000 }), deleted: false, hlc: "0000000000001-0000-inst_other" }],
    now - 60_000,
  );
  return { sendId, gmail };
}

describe("plan 551: launch does not wait on Terno's server", () => {
  it("core.start() resolves in 0 ms on a controlled clock with 0 awaited server requests when devices/list is delayed 0, 1 s, and 5 s", async () => {
    for (const delayMs of [0, 1_000, 5_000]) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      vi.setSystemTime(NOW);
      const share = new FakeShare();
      const gate = delayMs > 0 ? null : deferred<void>();
      const completed: string[] = [];
      share.before = async (route) => {
        if (route === "devices/list") {
          if (delayMs > 0) await new Promise<void>((r) => setTimeout(r, delayMs));
          else await gate!.promise;
        }
      };
      share.after = (route) => {
        completed.push(route);
      };
      const { backend, stop } = await pairedBackend(share, "inst_aaaaaaaa", { clock: { now: Date.now() } });
      const t0 = Date.now();
      let done = false;
      let startMs = -1;
      let listCompletedBeforeStart = -1;
      const starting = backend.start().then(() => {
        done = true;
        startMs = Date.now() - t0;
        listCompletedBeforeStart = completed.filter((r) => r === "devices/list").length;
      });
      await flushMicrotasks();
      expect(done).toBe(true);
      await starting;
      expect(startMs).toBe(0);
      expect(listCompletedBeforeStart).toBe(0);
      // open() already built the engine that beforeIngest() needs
      expect(backend.devices.records()).not.toBeNull();
      // release the delayed list and let it settle cleanly
      gate?.resolve();
      if (delayMs > 0) await vi.advanceTimersByTimeAsync(delayMs);
      await flushMicrotasks();
      expect(completed).toContain("devices/list");
      await stop();
      vi.useRealTimers();
    }
  });

  it("publishes the device list and added notices to an already-open window even when readNames fails (syncSettings off)", async () => {
    const share = new FakeShare();
    share.devices.set("inst_other", { addedAt: NOW - 5_000, seenAt: null });
    share.devicesRev = 2;
    share.addedEvents.push({ rev: 1, installId: "inst_aaaaaaaa", at: NOW - 10_000 });
    share.addedEvents.push({ rev: 2, installId: "inst_other", at: NOW - 5_000 });
    const listGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") await listGate.promise;
    };
    const { backend } = await pairedBackend(share, "inst_aaaaaaaa", { syncSettings: false, local: { devicesRev: 1 } });
    // Force optional name enrichment to fail; the fetched device list and added notice must still publish
    vi.spyOn(backend.store.syncRecords, "listByKind").mockRejectedValue(new Error("name read failed"));
    const [c, srv] = createMemoryTransportPair();
    backend.connect(srv, { clientId: "r-1", origin: "renderer" });
    const client = new RpcClient(c);
    const states: DevicesState[] = [];
    client.on("devices", (s) => states.push(s));

    await backend.start();
    expect(backend.devices.current().status).toBe("paired");
    expect(backend.devices.current().devices).toEqual([]);

    listGate.resolve();
    await vi.waitFor(() => {
      const last = states.at(-1);
      expect(last?.devices.map((d) => d.installId)).toEqual(["inst_aaaaaaaa", "inst_other"]);
      expect(last?.added.map((a) => a.installId)).toEqual(["inst_other"]);
    });
  });

  it("plan 371 revision 3: does not claim a due shared scheduled send while devices/list hangs, then claims it once catchUp() settles", async () => {
    const share = new FakeShare();
    const listGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") await listGate.promise;
    };
    const { backend, clock } = await pairedBackend(share, "inst_aaaaaaaa");
    await seedDuePeerSend(backend, share, clock.now);

    await backend.start();
    await flushMicrotasks();
    // Even if records/pull already settled, no sends/claim happens while devices/list is still pending
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);
    // Explicitly triggering wake while devices/list hangs still claims nothing
    await backend.scheduledSync.wake();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

    // Once devices/list resolves, catchUp() settles -> scheduledSync.started() -> the due send is claimed and queued
    listGate.resolve();
    await vi.waitFor(() => expect(share.calls.filter((c) => c.route === "sends/claim")).toHaveLength(1));
    await vi.waitFor(async () => expect((await backend.store.ops.recent(20)).filter((op) => op.kind === "send")).toHaveLength(1));
  });

  it("removed device (not_member) learns it was removed, updates open windows, and never claims a seeded due send", async () => {
    const share = new FakeShare();
    const listGate = deferred<void>();
    const pullGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") await listGate.promise;
      if (route === "records/pull") await pullGate.promise;
    };
    const { backend, clock } = await pairedBackend(share, "inst_aaaaaaaa");
    await seedDuePeerSend(backend, share, clock.now);
    share.devices.delete("inst_aaaaaaaa");
    share.devices.set("inst_other", { addedAt: clock.now - 10_000, seenAt: null });

    const [c, srv] = createMemoryTransportPair();
    backend.connect(srv, { clientId: "r-1", origin: "renderer" });
    const client = new RpcClient(c);
    const states: DevicesState[] = [];
    client.on("devices", (s) => states.push(s));
    const startedSpy = vi.spyOn(backend.scheduledSync, "started");

    await backend.start();
    expect(backend.devices.current().status).toBe("paired");

    listGate.resolve();
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe("removed"));
    await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
    await backend.scheduledSync.wake();
    expect(backend.devices.records()).toBeNull();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);
    expect((await backend.store.ops.recent(20)).filter((op) => op.kind === "send")).toEqual([]);
    pullGate.resolve();
  });

  it("revoked session (401 unauthorized on devices/list, syncSettings off) signs out cleanly and never claims a seeded due send", async () => {
    const share = new FakeShare();
    const listGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") await listGate.promise;
    };
    const { backend, acc, clock } = await pairedBackend(share, "inst_aaaaaaaa", { syncSettings: false });
    await seedDuePeerSend(backend, share, clock.now);
    // Revoke this install's session on the server before launch (production removal behavior)
    share.sessions.delete(acc.session);

    const [c, srv] = createMemoryTransportPair();
    backend.connect(srv, { clientId: "r-1", origin: "renderer" });
    const client = new RpcClient(c);
    const states: DevicesState[] = [];
    client.on("devices", (s) => states.push(s));
    const startedSpy = vi.spyOn(backend.scheduledSync, "started");

    await backend.start();
    listGate.resolve();
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe("signedOut"));
    await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
    await backend.scheduledSync.wake();
    expect(backend.devices.standing()).toBe("signedOut");
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);
    expect((await backend.store.ops.recent(20)).filter((op) => op.kind === "send")).toEqual([]);
  });

  it("removal learned on records/pull transitions standing and revokes aiShare immediately without waiting behind a hanging devices/list", async () => {
    const share = new FakeShare();
    const listGate = deferred<void>();
    const pullGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") await listGate.promise;
      if (route === "records/pull") await pullGate.promise;
    };
    const { backend, clock } = await pairedBackend(share, "inst_aaaaaaaa");
    share.devices.delete("inst_aaaaaaaa");
    share.devices.set("inst_other", { addedAt: clock.now - 10_000, seenAt: null });

    await backend.start();
    // Wait until devices/list is actively hanging, then let records/pull return 403 not_member
    await vi.waitFor(() => expect(share.calls.some((c) => c.route === "devices/list")).toBe(true));
    pullGate.resolve();
    await vi.waitFor(() => expect(backend.devices.current().status).toBe("removed"));
    expect(await backend.devices.aiShare()).toBeNull();

    // Releasing the hanging list later leaves standing as removed
    listGate.resolve();
    await flushMicrotasks();
    expect(backend.devices.current().status).toBe("removed");
  });

  it("phone rapid away(false) -> away(true) -> away(false) keeps catchUp pending until devices/list actually completes in front", async () => {
    const share = new FakeShare();
    const listGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") await listGate.promise;
    };
    const { backend, clock } = await pairedBackend(share, "inst_aaaaaaaa", { away: true });
    await seedDuePeerSend(backend, share, clock.now);
    const startedSpy = vi.spyOn(backend.scheduledSync, "started");

    await backend.start();
    expect(backend.devices.records()).toBeNull();
    expect(startedSpy).not.toHaveBeenCalled();

    // First foreground transition immediately interrupted by away(true) before devices/list runs
    backend.away(false);
    backend.away(true);
    await flushMicrotasks();
    expect(startedSpy).not.toHaveBeenCalled();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

    // Next foreground transition: devices/list is blocked, so still no claim until it resolves
    backend.away(false);
    await vi.waitFor(() => expect(backend.devices.records()).not.toBeNull());
    await vi.waitFor(() => expect(share.calls.some((c) => c.route === "devices/list")).toBe(true));
    await flushMicrotasks();
    expect(startedSpy).not.toHaveBeenCalled();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

    listGate.resolve();
    await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(share.calls.filter((c) => c.route === "sends/claim")).toHaveLength(1));
  });

  it("stop() mid-catchUp aborts devices/list before gate release, performs no store writes or emits, and raises no unhandled rejections", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const share = new FakeShare();
      const listGate = deferred<void>();
      share.before = async (route) => {
        if (route === "devices/list") await listGate.promise;
      };
      const { backend, stop, tracked } = await pairedBackend(share, "inst_aaaaaaaa");
      const [c, srv] = createMemoryTransportPair();
      backend.connect(srv, { clientId: "r-1", origin: "renderer" });
      const client = new RpcClient(c);
      const states: DevicesState[] = [];
      client.on("devices", (s) => states.push(s));
      const startedSpy = vi.spyOn(backend.scheduledSync, "started");

      await backend.start();
      await vi.waitFor(() => expect(share.calls.some((c) => c.route === "devices/list")).toBe(true));
      const listSignal = tracked.signalFor("devices/list");
      expect(listSignal?.aborted).toBe(false);
      const emitsBeforeStop = states.length;
      const stateSetSpy = vi.spyOn(backend.store.syncRecords.state, "set");

      await stop();
      // Real AbortSignal was cancelled synchronously by stop(), before releasing the gate
      expect(listSignal?.aborted).toBe(true);

      listGate.resolve();
      await flushMicrotasks();

      expect(startedSpy).not.toHaveBeenCalled();
      expect(states).toHaveLength(emitsBeforeStop);
      expect(stateSetSpy).not.toHaveBeenCalled();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("stop() mid-resumeStarting() aborts devices/list and performs no writes or unhandled rejections", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const share = new FakeShare();
      const tracked = trackSignals(share);
      const listGate = deferred<void>();
      const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
      mac.access.client = tracked.client;
      await mac.store.syncRecords.state.set(ACCOUNT, [
        {
          k: "devices",
          v: JSON.stringify({
            epoch: null,
            paired: false,
            switches: { shareAiWork: true, syncSettings: true },
            stopped: null,
            pendingAdded: null,
            starting: 2,
            pendingCommit: null,
            devicesRev: null,
            added: [],
            knockedMessage: 0,
          }),
        },
      ]);
      const root = newRoot();
      await mac.secrets.put(rootName(ACCOUNT, 2), toBase64Url(root), "other");
      share.before = async (route) => {
        if (route === "devices/list") await listGate.promise;
      };

      await mac.devices.open();
      const catching = mac.devices.catchUp();
      await vi.waitFor(() => expect(share.calls.some((c) => c.route === "devices/list")).toBe(true));
      const listSignal = tracked.signalFor("devices/list");
      expect(listSignal?.aborted).toBe(false);
      const rawBefore = await mac.store.syncRecords.state.get(ACCOUNT, "devices");
      const stateSetSpy = vi.spyOn(mac.store.syncRecords.state, "set");

      mac.devices.stop();
      expect(listSignal?.aborted).toBe(true);
      listGate.resolve();
      expect(await catching).toBe(false);
      await flushMicrotasks();

      expect(share.calls.filter((c) => c.route === "devices/list")).toHaveLength(1);
      expect(stateSetSpy).not.toHaveBeenCalled();
      expect(await mac.store.syncRecords.state.get(ACCOUNT, "devices")).toBe(rawBefore);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("stop() mid-recoverCommit() aborts pair/commit and performs no writes or unhandled rejections", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const share = new FakeShare();
      const tracked = trackSignals(share);
      const commitGate = deferred<void>();
      const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
      mac.access.client = tracked.client;
      const root = newRoot();
      await mac.secrets.put(rootName(ACCOUNT, 1), toBase64Url(root), "other");
      await mac.store.syncRecords.state.set(ACCOUNT, [
        {
          k: "devices",
          v: JSON.stringify({
            epoch: null,
            paired: false,
            switches: { shareAiWork: true, syncSettings: true },
            stopped: null,
            pendingAdded: null,
            starting: null,
            pendingCommit: { installId: "inst_nnnnnnnn", epoch: 1, body: JSON.stringify({ epoch: 1, pairingId: "p1", installN: "inst_nnnnnnnn", sealed: "AA" }), until: NOW + 60_000 },
            devicesRev: null,
            added: [],
            knockedMessage: 0,
          }),
        },
      ]);
      share.before = async (route) => {
        if (route === "pair/commit") await commitGate.promise;
      };

      await mac.devices.open();
      const catching = mac.devices.catchUp();
      await vi.waitFor(() => expect(share.calls.some((c) => c.route === "pair/commit")).toBe(true));
      const commitSignal = tracked.signalFor("pair/commit");
      expect(commitSignal?.aborted).toBe(false);
      const rawBefore = await mac.store.syncRecords.state.get(ACCOUNT, "devices");
      const stateSetSpy = vi.spyOn(mac.store.syncRecords.state, "set");

      mac.devices.stop();
      expect(commitSignal?.aborted).toBe(true);
      commitGate.resolve();
      expect(await catching).toBe(false);
      await flushMicrotasks();

      expect(share.calls.filter((c) => c.route === "devices/list")).toEqual([]);
      expect(stateSetSpy).not.toHaveBeenCalled();
      expect(await mac.store.syncRecords.state.get(ACCOUNT, "devices")).toBe(rawBefore);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("stop() mid-open() cancels calendar startup and mid-clearLeft() preserves the leaving marker", async () => {
    const share = new FakeShare();
    const cal = memoryCalendar();
    const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio", calendar: cal.calendar });
    const root = newRoot();
    await mac.secrets.put(rootName(ACCOUNT, 1), toBase64Url(root), "other");
    await mac.store.syncRecords.state.set(ACCOUNT, [
      {
        k: "devices",
        v: JSON.stringify({
          epoch: 1,
          paired: true,
          switches: { shareAiWork: true, syncSettings: true },
          stopped: null,
          pendingAdded: null,
          starting: null,
          pendingCommit: null,
          devicesRev: null,
          added: [],
          knockedMessage: 0,
        }),
      },
    ]);
    // Pause startCalendar() on its metadata read and stop() mid-await
    const metaGate = deferred<void>();
    const metaHit = deferred<void>();
    const origGet = mac.store.syncRecords.state.get.bind(mac.store.syncRecords.state);
    vi.spyOn(mac.store.syncRecords.state, "get").mockImplementation(async (acct, k) => {
      if (acct.endsWith("~calm")) {
        metaHit.resolve();
        await metaGate.promise;
      }
      return origGet(acct, k);
    });
    const opening = mac.devices.open();
    await metaHit.promise;
    mac.devices.stop();
    metaGate.resolve();
    await opening;
    expect(mac.devices.calendarRecords()).toBeNull();

    // Separate Mac: stop() during clearLeft()'s first clearAccount stops the loop and preserves the leaving mark
    const mac2 = macOn(share, { install: "inst_bbbbbbbb", name: "Laptop" });
    await mac2.store.syncRecords.state.set("~device", [{ k: "leaving:acct_old", v: "1" }]);
    const clearSpy = vi.spyOn(mac2.store.syncRecords, "clearAccount").mockImplementation(async () => {
      mac2.devices.stop();
      return { more: false };
    });
    await mac2.devices.open();
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(await mac2.store.syncRecords.state.get("~device", "leaving:acct_old")).toBe("1");
  });

  it("stop() during sendOnce() (syncSettings off) aborts the temporary push engine and writes nothing after stop", async () => {
    const share = new FakeShare();
    const tracked = trackSignals(share);
    const pushGate = deferred<void>();
    const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
    mac.access.client = tracked.client;
    const root = newRoot();
    const keys = await deriveShareKeys(root);
    share.epoch = 2;
    share.verifyKey = keys.verifyKey;
    share.devices.set("inst_aaaaaaaa", { addedAt: NOW - 5_000, seenAt: null });
    await mac.secrets.put(rootName(ACCOUNT, 2), toBase64Url(root), "other");
    await mac.store.syncRecords.state.set(ACCOUNT, [
      {
        k: "devices",
        v: JSON.stringify({
          epoch: 1,
          paired: true,
          switches: { shareAiWork: true, syncSettings: false },
          stopped: null,
          pendingAdded: null,
          starting: 2,
          pendingCommit: null,
          devicesRev: null,
          added: [],
          knockedMessage: 0,
        }),
      },
    ]);
    share.before = async (route) => {
      if (route === "records/push") await pushGate.promise;
    };

    await mac.devices.open();
    const catching = mac.devices.catchUp();
    await vi.waitFor(() => expect(share.calls.some((c) => c.route === "records/push")).toBe(true));
    const pushSignal = tracked.signalFor("records/push");
    expect(pushSignal?.aborted).toBe(false);
    const writeSpy = vi.spyOn(mac.store.syncRecords, "writeLocal");

    mac.devices.stop();
    expect(pushSignal?.aborted).toBe(true);
    pushGate.resolve();
    await catching;
    await flushMicrotasks();

    expect(writeSpy).not.toHaveBeenCalled();
  });
});
