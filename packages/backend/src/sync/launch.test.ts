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
      expect(await catching).toBe("interrupted");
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
      expect(await catching).toBe("interrupted");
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

  it("finding 1: delayed devices/list for account A carrying a higher epoch does not stop account B with setUpElsewhere", async () => {
    const shareA = new FakeShare();
    const shareB = new FakeShare();
    const acctB = "acct_bbbbbbbb";
    const listAGate = deferred<void>();
    const listAHit = deferred<void>();
    shareA.before = async (route) => {
      if (route === "devices/list") {
        listAHit.resolve();
        await listAGate.promise;
      }
    };
    const rootA = newRoot();
    const keysA = await deriveShareKeys(rootA);
    shareA.epoch = 1;
    shareA.verifyKey = keysA.verifyKey;
    shareA.devices.set("inst_aaaaaaaa", { addedAt: NOW - 10_000, seenAt: null });

    const rootB = newRoot();
    const keysB = await deriveShareKeys(rootB);
    shareB.epoch = 1;
    shareB.verifyKey = keysB.verifyKey;
    shareB.devices.set("inst_aaaaaaaa", { addedAt: NOW - 10_000, seenAt: null });

    const mac = macOn(shareA, { install: "inst_aaaaaaaa", name: "Studio" });
    await mac.secrets.put(rootName(ACCOUNT, 1), toBase64Url(rootA), "other");
    await mac.secrets.put(rootName(acctB, 1), toBase64Url(rootB), "other");
    const pairedLocal = JSON.stringify({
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
    });
    await mac.store.syncRecords.state.set(ACCOUNT, [{ k: "devices", v: pairedLocal }]);
    await mac.store.syncRecords.state.set(acctB, [{ k: "devices", v: pairedLocal }]);

    await mac.devices.open();
    const catching = mac.devices.catchUp();
    await listAHit.promise;

    // Switch to account B (at epoch 1) while account A's devices/list is still in flight
    shareB.session("sess_b", "inst_aaaaaaaa", true);
    const accB = { ...access(shareB, "inst_aaaaaaaa"), accountId: acctB, email: "b@example.com", session: "sess_b" };
    vi.spyOn(mac.pro, "shareAccess").mockResolvedValue(accB);
    await mac.devices.refresh();
    expect(mac.devices.account()).toBe(acctB);
    expect(mac.devices.standing()).toBe("paired");

    // Account A's delayed response arrives carrying epoch 5
    shareA.epoch = 5;
    listAGate.resolve();
    await catching;
    await flushMicrotasks();

    expect(mac.devices.standing()).toBe("paired");
    expect(mac.devices.records()).not.toBeNull();
  });

  it("finding 2: replacing the session while devices/list is in flight withholds scheduledSync.started() until the new session's catch-up finishes", async () => {
    const share = new FakeShare();
    const list1Gate = deferred<void>();
    const list2Gate = deferred<void>();
    let listCount = 0;
    share.before = async (route) => {
      if (route === "devices/list") {
        listCount++;
        if (listCount === 1) await list1Gate.promise;
        else if (listCount === 2) await list2Gate.promise;
      }
    };
    const { backend, acc, clock } = await pairedBackend(share, "inst_aaaaaaaa");
    await seedDuePeerSend(backend, share, clock.now);
    const startedSpy = vi.spyOn(backend.scheduledSync, "started");

    let currentAccess = acc;
    vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => currentAccess);

    await backend.start();
    await vi.waitFor(() => expect(listCount).toBe(1));

    // Replace the session while session A's devices/list is still in flight
    const acc2 = { ...acc, session: "sess_2" };
    share.session("sess_2", acc.installId, true);
    currentAccess = acc2;
    await backend.devices.refresh();

    // Release session A's stale devices/list: readiness must NOT fire yet
    list1Gate.resolve();
    await flushMicrotasks();
    expect(startedSpy).not.toHaveBeenCalled();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

    // A second devices/list must run for the new session before readiness fires
    await vi.waitFor(() => expect(listCount).toBe(2));
    expect(startedSpy).not.toHaveBeenCalled();

    list2Gate.resolve();
    await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(share.calls.filter((c) => c.route === "sends/claim")).toHaveLength(1));
  });

  it("finding 3: terminal refusal while serial() is busy immediately blocks concurrent aiShare() and devicesRev metadata list does not block serial()", async () => {
    const share = new FakeShare();
    const serialGate = deferred<void>();
    const serialHit = deferred<void>();
    const pullGate = deferred<void>();
    share.before = async (route) => {
      if (route === "devices/list") {
        serialHit.resolve();
        await serialGate.promise;
      }
      if (route === "records/pull") await pullGate.promise;
    };
    const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
    const root = newRoot();
    const keys = await deriveShareKeys(root);
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
    share.devices.set("inst_aaaaaaaa", { addedAt: NOW - 10_000, seenAt: null });
    share.devices.set("inst_other", { addedAt: NOW - 10_000, seenAt: null });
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
          devicesRev: 1,
          added: [],
          knockedMessage: 0,
        }),
      },
    ]);

    await mac.devices.open();
    const before = await mac.devices.aiShare();
    const clearBefore = await mac.devices.aiShare({ clear: true });
    expect(before).not.toBeNull();
    expect(clearBefore).not.toBeNull();

    // Hold serial() busy via listNow()
    const blocking = mac.devices.listNow().catch(() => null);
    await serialHit.promise;

    // Remove this device and let records/pull receive 403 not_member while serial() is still blocked
    share.devices.delete("inst_aaaaaaaa");
    pullGate.resolve();
    await vi.waitFor(() => expect(before!.stopped.aborted).toBe(true));
    expect(clearBefore!.stopped.aborted).toBe(true);

    // Concurrent aiShare() calls while stopWith() is still waiting on serial() must be rejected immediately
    expect(await mac.devices.aiShare()).toBeNull();
    expect(await mac.devices.aiShare({ clear: true })).toBeNull();

    serialGate.resolve();
    await blocking;
    await vi.waitFor(() => expect(mac.devices.standing()).toBe("removed"));

    // Part 2: metadata-triggered devicesRev list must use nonblocking fetchList() so removal is not blocked behind it
    const share2 = new FakeShare();
    const metaListGate = deferred<void>();
    const metaListHit = deferred<void>();
    let pullCount = 0;
    const pull2Gate = deferred<void>();
    share2.before = async (route) => {
      if (route === "devices/list") {
        metaListHit.resolve();
        await metaListGate.promise;
      }
      if (route === "records/pull") {
        pullCount++;
        if (pullCount === 2) await pull2Gate.promise;
      }
    };
    const mac2 = macOn(share2, { install: "inst_aaaaaaaa", name: "Studio" });
    const root2 = newRoot();
    const keys2 = await deriveShareKeys(root2);
    share2.epoch = 1;
    share2.verifyKey = keys2.verifyKey;
    share2.devicesRev = 2;
    share2.devices.set("inst_aaaaaaaa", { addedAt: NOW - 10_000, seenAt: null });
    share2.devices.set("inst_other", { addedAt: NOW - 10_000, seenAt: null });
    await mac2.secrets.put(rootName(ACCOUNT, 1), toBase64Url(root2), "other");
    await mac2.store.syncRecords.state.set(ACCOUNT, [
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
          devicesRev: 1,
          added: [],
          knockedMessage: 0,
        }),
      },
    ]);
    await mac2.devices.open();
    // First pull returns devicesRev=2 > 1, triggering metadata devices/list which hangs on metaListGate
    await metaListHit.promise;
    // Remove device and trigger a second pull: standing must transition immediately without waiting on metaListGate
    share2.devices.delete("inst_aaaaaaaa");
    const secondPull = mac2.devices.records()!.pull();
    pull2Gate.resolve();
    await secondPull;
    await vi.waitFor(() => expect(mac2.devices.standing()).toBe("removed"));
    metaListGate.resolve();
    await flushMicrotasks();
  });

  it("finding 4: an older devices/list response arriving after a newer one does not restore a removed device", async () => {
    const share = new FakeShare();
    const root = newRoot();
    const keys = await deriveShareKeys(root);
    share.epoch = 1;
    share.verifyKey = keys.verifyKey;
    share.devices.set("inst_aaaaaaaa", { addedAt: NOW - 10_000, seenAt: null });
    share.devices.set("inst_removed1", { addedAt: NOW - 5_000, seenAt: null });

    const list1Gate = deferred<void>();
    const list1Hit = deferred<void>();
    let listCalls = 0;
    const origFetch = share.fetch;
    const client = new CloudClient("https://share.test", async (input, init) => {
      const route = new URL(String(input)).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
      if (route === "devices/list") {
        listCalls++;
        if (listCalls === 1) {
          // Capture the server response BEFORE the device is removed, then hold it until after request #2 finishes
          const resp = await origFetch(input, init);
          list1Hit.resolve();
          await list1Gate.promise;
          return resp;
        }
      }
      return origFetch(input, init);
    });

    const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
    mac.access.client = client;
    await mac.secrets.put(rootName(ACCOUNT, 1), toBase64Url(root), "other");
    await mac.store.syncRecords.state.set(ACCOUNT, [
      {
        k: "devices",
        v: JSON.stringify({
          epoch: 1,
          paired: true,
          switches: { shareAiWork: true, syncSettings: false },
          stopped: null,
          pendingAdded: null,
          starting: null,
          pendingCommit: null,
          devicesRev: 1,
          added: [],
          knockedMessage: 0,
        }),
      },
    ]);

    await mac.devices.open();
    const catching = mac.devices.catchUp();
    await list1Hit.promise;

    // Remove the other device (plain removal does not bump devicesRev) and trigger a newer list via wake()
    share.devices.delete("inst_removed1");
    mac.devices.wake();
    await vi.waitFor(() => expect(mac.devices.current().devices.map((d) => d.installId)).toEqual(["inst_aaaaaaaa"]));

    // Release the older response containing inst_removed1: it must NOT overwrite the newer list
    list1Gate.resolve();
    await catching;
    await flushMicrotasks();
    expect(mac.devices.current().devices.map((d) => d.installId)).toEqual(["inst_aaaaaaaa"]);
  });

  it("finding 5: 401 unauthorized during resumeStarting() and recoverCommit() with no existing membership settles to signedOut without deadlock", async () => {
    // 5a: resumeStarting() with no existing membership (epoch: null, paired: false, starting: 1)
    {
      const share = new FakeShare();
      const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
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
            starting: 1,
            pendingCommit: null,
            devicesRev: null,
            added: [],
            knockedMessage: 0,
          }),
        },
      ]);
      share.sessions.delete(mac.access.session);
      vi.spyOn(mac.pro, "shareSessionRefused").mockImplementation(async (s) => {
        mac.sessionsRefused.push(s);
        mac.signOut();
      });

      await mac.devices.open();
      expect(mac.devices.standing()).toBe("off");
      await mac.devices.catchUp();
      expect(mac.sessionsRefused).toEqual([mac.access.session]);
      expect(mac.devices.standing()).toBe("signedOut");
    }

    // 5b: recoverCommit() with no existing membership (epoch: null, paired: false, pendingCommit set)
    {
      const share = new FakeShare();
      const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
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
      share.sessions.delete(mac.access.session);
      vi.spyOn(mac.pro, "shareSessionRefused").mockImplementation(async (s) => {
        mac.sessionsRefused.push(s);
        mac.signOut();
      });

      await mac.devices.open();
      expect(mac.devices.standing()).toBe("off");
      await mac.devices.catchUp();
      expect(mac.sessionsRefused).toEqual([mac.access.session]);
      expect(mac.devices.standing()).toBe("signedOut");
    }
  });

  it("finding 6: stop() during moveTo()'s saveLocal() does not delete older epoch secrets", async () => {
    const share = new FakeShare();
    const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
    const root1 = newRoot();
    const root2 = newRoot();
    const keys2 = await deriveShareKeys(root2);
    share.epoch = 2;
    share.verifyKey = keys2.verifyKey;
    share.devices.set("inst_aaaaaaaa", { addedAt: NOW - 5_000, seenAt: null });
    await mac.secrets.put(rootName(ACCOUNT, 1), toBase64Url(root1), "other");
    await mac.secrets.put(rootName(ACCOUNT, 2), toBase64Url(root2), "other");
    await mac.store.syncRecords.state.set(ACCOUNT, [
      {
        k: "devices",
        v: JSON.stringify({
          epoch: 1,
          paired: true,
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

    const saveGate = deferred<void>();
    const saveHit = deferred<void>();
    const origSet = mac.store.syncRecords.state.set.bind(mac.store.syncRecords.state);
    vi.spyOn(mac.store.syncRecords.state, "set").mockImplementation(async (acct, writes) => {
      if (acct === ACCOUNT && writes.some((w) => w.k === "devices")) {
        saveHit.resolve();
        await saveGate.promise;
      }
      return origSet(acct, writes);
    });
    const deleteSpy = vi.spyOn(mac.secrets, "delete");

    await mac.devices.open();
    const catching = mac.devices.catchUp();
    await saveHit.promise;
    mac.devices.stop();
    saveGate.resolve();
    await catching;
    await flushMicrotasks();

    expect(deleteSpy).not.toHaveBeenCalled();
    expect(await mac.store.secrets.has(rootName(ACCOUNT, 1))).toBe(true);
  });

  it("finding 7: stop() during startCalendar()'s rejoin() and moveTo()'s beginEpoch() performs zero writes after shutdown", async () => {
    // 7a: stop() during startCalendar()'s candidate engine rejoin()
    {
      const share = new FakeShare();
      const cal = memoryCalendar();
      const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio", calendar: cal.calendar });
      const root2 = newRoot();
      await mac.secrets.put(rootName(ACCOUNT, 2), toBase64Url(root2), "other");
      await mac.store.syncRecords.state.set(ACCOUNT, [
        {
          k: "devices",
          v: JSON.stringify({
            epoch: 2,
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
      // Calendar previously ran in epoch 1 so startCalendar() invokes engine.rejoin()
      await mac.store.syncRecords.state.set(`${ACCOUNT}~calm`, [{ k: "epoch", v: "1" }]);
      await mac.store.syncRecords.outbox.enqueue(
        `${ACCOUNT}~cal`,
        [{ kind: "cal", key: "k1", hlc: "0000000000001-0000-inst_aaaaaaaa", payload: JSON.stringify({ v: {} }) }],
        NOW,
      );

      const rejoinGate = deferred<void>();
      const rejoinHit = deferred<void>();
      const origNext = mac.store.syncRecords.outbox.next.bind(mac.store.syncRecords.outbox);
      vi.spyOn(mac.store.syncRecords.outbox, "next").mockImplementation(async (acct, limit) => {
        if (acct === `${ACCOUNT}~cal`) {
          rejoinHit.resolve();
          await rejoinGate.promise;
        }
        return origNext(acct, limit);
      });
      const ackSpy = vi.spyOn(mac.store.syncRecords.outbox, "ack");
      const setSpy = vi.spyOn(mac.store.syncRecords.state, "set");

      const opening = mac.devices.open();
      await rejoinHit.promise;
      ackSpy.mockClear();
      setSpy.mockClear();
      mac.devices.stop();
      rejoinGate.resolve();
      await opening;
      await flushMicrotasks();

      expect(ackSpy).not.toHaveBeenCalled();
      expect(setSpy).not.toHaveBeenCalled();
    }

    // 7b: stop() during moveTo()'s temporary engine beginEpoch()
    {
      const share = new FakeShare();
      const mac = macOn(share, { install: "inst_aaaaaaaa", name: "Studio" });
      const root1 = newRoot();
      const root2 = newRoot();
      const keys2 = await deriveShareKeys(root2);
      share.epoch = 2;
      share.verifyKey = keys2.verifyKey;
      share.devices.set("inst_aaaaaaaa", { addedAt: NOW - 5_000, seenAt: null });
      await mac.secrets.put(rootName(ACCOUNT, 1), toBase64Url(root1), "other");
      await mac.secrets.put(rootName(ACCOUNT, 2), toBase64Url(root2), "other");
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

      await mac.devices.open();
      const loadGate = deferred<void>();
      const loadHit = deferred<void>();
      const origAll = mac.store.syncRecords.state.all.bind(mac.store.syncRecords.state);
      vi.spyOn(mac.store.syncRecords.state, "all").mockImplementation(async (acct) => {
        if (acct === ACCOUNT) {
          loadHit.resolve();
          await loadGate.promise;
        }
        return origAll(acct);
      });
      const setSpy = vi.spyOn(mac.store.syncRecords.state, "set");

      const catching = mac.devices.catchUp();
      await loadHit.promise;
      setSpy.mockClear();
      mac.devices.stop();
      loadGate.resolve();
      await catching;
      await flushMicrotasks();

      expect(setSpy).not.toHaveBeenCalled();
    }
  });

  it("finding 8: phone away(true) -> away(false) while devices/list is already in flight retries catch-up before scheduledSync.started() fires", async () => {
    const share = new FakeShare();
    const list1Gate = deferred<void>();
    const list2Gate = deferred<void>();
    let listCalls = 0;
    share.before = async (route) => {
      if (route === "devices/list") {
        listCalls++;
        if (listCalls === 1) await list1Gate.promise;
        else if (listCalls === 2) await list2Gate.promise;
      }
    };
    const { backend, clock } = await pairedBackend(share, "inst_aaaaaaaa");
    await seedDuePeerSend(backend, share, clock.now);
    const startedSpy = vi.spyOn(backend.scheduledSync, "started");

    await backend.start();
    await vi.waitFor(() => expect(listCalls).toBe(1));

    // Rapid background -> foreground transition while the first devices/list is still in flight
    backend.away(true);
    backend.away(false);

    // Release the first list: because away(true) interrupted it, readiness must NOT fire yet
    list1Gate.resolve();
    await flushMicrotasks();
    expect(startedSpy).not.toHaveBeenCalled();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

    // The retry must issue a second devices/list, and readiness fires only once that second list resolves
    await vi.waitFor(() => expect(listCalls).toBe(2));
    expect(startedSpy).not.toHaveBeenCalled();

    list2Gate.resolve();
    await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(share.calls.filter((c) => c.route === "sends/claim")).toHaveLength(1));
  });

  it("round 3 finding 1: persistent missing or mismatched access while locally paired terminates catchUp after bounded attempts without spinning or releasing readiness", async () => {
    for (const mode of ["missing", "mismatched"] as const) {
      const share = new FakeShare();
      const { backend, acc, clock, stop } = await pairedBackend(share, "inst_aaaaaaaa", { syncSettings: false });
      await seedDuePeerSend(backend, share, clock.now);
      const startedSpy = vi.spyOn(backend.scheduledSync, "started");
      let inCatchUp = false;
      const origCatchUp = backend.devices.catchUp.bind(backend.devices);
      const catchUpSpy = vi.spyOn(backend.devices, "catchUp").mockImplementation(() => {
        inCatchUp = true;
        return origCatchUp();
      });

      // open() succeeds with valid paired access; once catchUp() begins, shareAccess() persistently returns null or mismatched account
      let catchUpAccessCalls = 0;
      vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => {
        if (!inCatchUp) return acc;
        catchUpAccessCalls++;
        if (catchUpAccessCalls >= 20) void stop(); // break an unbounded loop cleanly so the test fails by assertion instead of OOM
        return mode === "missing" ? null : { ...acc, accountId: "acct_mismatch" };
      });

      await backend.start();
      await flushMicrotasks(40);
      await stop();

      // Bounded to a single catchUp() run (no endless restart loop in core.ts) and readiness was never released
      expect(catchUpSpy).toHaveBeenCalledTimes(1);
      expect(catchUpAccessCalls).toBe(5);
      expect(startedSpy).not.toHaveBeenCalled();
      expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);
    }
  });

  it("round 3 finding 2: stale engine pull 401 from a replaced session on the same account does not sign out or stop the replacement session", async () => {
    const share = new FakeShare();
    const pullGate = deferred<void>();
    const pullHit = deferred<void>();
    let pullCalls = 0;
    const origFetch = share.fetch;
    const delayedFetch: typeof fetch = async (input, init) => {
      const route = new URL(String(input)).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
      if (route === "records/pull") {
        pullCalls++;
        if (pullCalls === 1) {
          pullHit.resolve();
          await pullGate.promise;
        }
      }
      return origFetch(input, init);
    };
    const { backend, acc } = await pairedBackend(share, "inst_aaaaaaaa");
    acc.client = new CloudClient("https://share.test", delayedFetch);
    let currentAccess = acc;
    const refusedSessions: string[] = [];
    vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => currentAccess);
    vi.spyOn(backend.pro, "shareSessionRefused").mockImplementation(async (session) => {
      refusedSessions.push(session);
      if (session === currentAccess.session) currentAccess = null as never;
    });

    await backend.start();
    await pullHit.promise;
    const retainedEngine = backend.devices.records();
    expect(retainedEngine).not.toBeNull();

    // Replace session A with session B on the same account (engine is retained)
    const accB = { ...acc, session: "sess_replacement" };
    share.session("sess_replacement", acc.installId, true);
    currentAccess = accB;
    await backend.devices.refresh();
    expect(backend.devices.records()).toBe(retainedEngine);
    expect(backend.devices.standing()).toBe("paired");

    // Revoke ONLY old session A, then let session A's in-flight records/pull reach FakeShare and return 401
    share.sessions.delete(acc.session);
    pullGate.resolve();
    await flushMicrotasks(25);

    // Session B must NOT be signed out, stopped, or lose aiShare
    expect(refusedSessions).not.toContain("sess_replacement");
    expect(backend.devices.standing()).toBe("paired");
    expect(backend.devices.records()).toBe(retainedEngine);
    expect(retainedEngine!.stopped).toBe(false);
    expect(await backend.devices.aiShare()).not.toBeNull();
  });

  it("round 3 finding 3: foreground interruption (away true -> false) preserves terminal refusals (401 and removed) when the foreground retry is offline", async () => {
    for (const kind of ["signedOut", "removed"] as const) {
      const share = new FakeShare();
      const list1Gate = deferred<void>();
      const list1Hit = deferred<void>();
      let listCalls = 0;
      const origFetch = share.fetch;
      const offlineOnRetry: typeof fetch = async (input, init) => {
        const route = new URL(String(input)).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
        if (route === "devices/list") {
          listCalls++;
          if (listCalls === 1) {
            list1Hit.resolve();
            await list1Gate.promise;
            return origFetch(input, init);
          }
          // Subsequent foreground retry is offline
          throw new TypeError("offline");
        }
        return origFetch(input, init);
      };
      const { backend, acc, clock } = await pairedBackend(share, "inst_aaaaaaaa", { syncSettings: false });
      acc.client = new CloudClient("https://share.test", offlineOnRetry);
      await seedDuePeerSend(backend, share, clock.now);

      await backend.start();
      await list1Hit.promise;

      // Foreground interruption while the first devices/list is still in flight
      backend.away(true);
      backend.away(false);

      // Apply terminal server state before releasing the first devices/list
      if (kind === "signedOut") {
        share.sessions.delete(acc.session);
      } else {
        share.devices.delete("inst_aaaaaaaa");
        share.devices.set("inst_other", { addedAt: clock.now - 10_000, seenAt: null });
      }
      list1Gate.resolve();

      await vi.waitFor(() => expect(backend.devices.standing()).toBe(kind));
      await flushMicrotasks(25);
      await backend.scheduledSync.wake();

      expect(backend.devices.standing()).toBe(kind);
      expect(await backend.devices.aiShare()).toBeNull();
      expect(backend.devices.records()).toBeNull();
      expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);
      expect((await backend.store.ops.recent(20)).filter((op) => op.kind === "send")).toEqual([]);
    }
  });

  it("round 4 finding 1: after catchUp exhausts stale retries on desktop, devices.wake() and Pro onChange recover and release scheduledSync.started() without looping while broken", async () => {
    // Part A: recovery via devices.wake() after initial exhaustion
    {
      const share = new FakeShare();
      const { backend, acc, clock, stop } = await pairedBackend(share, "inst_aaaaaaaa");
      await seedDuePeerSend(backend, share, clock.now);
      const startedSpy = vi.spyOn(backend.scheduledSync, "started");
      let inCatchUp = false;
      let accessAvailable = false;
      const origCatchUp = backend.devices.catchUp.bind(backend.devices);
      const catchUpSpy = vi.spyOn(backend.devices, "catchUp").mockImplementation(() => {
        inCatchUp = true;
        return origCatchUp();
      });
      vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => {
        if (!inCatchUp) return acc;
        return accessAvailable ? acc : null;
      });

      await backend.start();
      await flushMicrotasks(40);
      expect(catchUpSpy).toHaveBeenCalledTimes(1);
      expect(startedSpy).not.toHaveBeenCalled();
      expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

      // Waking while access is still broken gets one bounded retry and does not spin or release readiness
      backend.devices.wake();
      await flushMicrotasks(40);
      expect(catchUpSpy).toHaveBeenCalledTimes(2);
      expect(startedSpy).not.toHaveBeenCalled();
      expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);

      // Access recovers and devices.wake() runs: catchUp completes and scheduledSync.started() fires
      accessAvailable = true;
      backend.devices.wake();
      await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(share.calls.filter((c) => c.route === "sends/claim")).toHaveLength(1));
      await stop();
    }

    // Part B: recovery via Pro onChange (including a replacement session) after initial exhaustion
    {
      const share = new FakeShare();
      const { backend, acc, clock, stop } = await pairedBackend(share, "inst_aaaaaaaa");
      await seedDuePeerSend(backend, share, clock.now);
      const startedSpy = vi.spyOn(backend.scheduledSync, "started");
      const proChangeSpy = vi.fn();
      backend.pro.onChange(proChangeSpy);
      let inCatchUp = false;
      let currentAccess: typeof acc | null = null;
      const origCatchUp = backend.devices.catchUp.bind(backend.devices);
      const catchUpSpy = vi.spyOn(backend.devices, "catchUp").mockImplementation(() => {
        inCatchUp = true;
        return origCatchUp();
      });
      vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => (inCatchUp ? currentAccess : acc));

      await backend.start();
      await flushMicrotasks(40);
      expect(catchUpSpy).toHaveBeenCalledTimes(1);
      expect(startedSpy).not.toHaveBeenCalled();

      // Access recovers with a replacement session and Pro notifies onChange listeners
      proChangeSpy.mockClear();
      const recovered = { ...acc, session: "sess_recovered" };
      share.session("sess_recovered", acc.installId, true);
      currentAccess = recovered;
      backend.pro.notePaused(clock.now + 60_000);
      expect(proChangeSpy).toHaveBeenCalledTimes(1);

      await vi.waitFor(() => expect(startedSpy).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(share.calls.filter((c) => c.route === "sends/claim")).toHaveLength(1));
      await stop();
    }
  });

  it("round 4 finding 2: stale session push 401 keeps replacement engine running and retries draining queued changes under session B", async () => {
    const share = new FakeShare();
    const push1Gate = deferred<void>();
    const push1Hit = deferred<void>();
    let interceptPush = false;
    const pushAuthHeaders: string[] = [];
    const origFetch = share.fetch;
    const delayedPushFetch: typeof fetch = async (input, init) => {
      const route = new URL(String(input)).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
      if (route === "records/push" && interceptPush) {
        const auth = new Headers(init?.headers).get("authorization") ?? "";
        pushAuthHeaders.push(auth);
        if (pushAuthHeaders.length === 1) {
          push1Hit.resolve();
          await push1Gate.promise;
        }
      }
      return origFetch(input, init);
    };

    const { backend, acc, stop } = await pairedBackend(share, "inst_aaaaaaaa", { clock: { now: NOW } });
    acc.client = new CloudClient("https://share.test", delayedPushFetch);
    let currentAccess = acc;
    vi.spyOn(backend.pro, "shareAccess").mockImplementation(async () => currentAccess);

    await backend.start();
    const engine = backend.devices.records()!;
    expect(engine).not.toBeNull();
    // Let startup pull + initial own-device push drain completely on real timers
    await engine.settled();
    await vi.waitFor(async () => expect(await backend.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));

    // Switch to fake setTimeout so the 2 s retry backoff runs deterministically without wall-clock waiting
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    interceptPush = true;

    // Queue a local change and let drain() start pushing under session A
    await engine.writeLocal("device", "inst_aaaaaaaa", { value: { name: "Studio v2", platform: "darwin" } });
    expect(await backend.store.syncRecords.outbox.count(ACCOUNT)).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    await push1Hit.promise;

    // Replace session A with session B on the same account while session A's push is in flight
    const accB = { ...acc, session: "sess_b" };
    share.session("sess_b", acc.installId, true);
    currentAccess = accB;
    await backend.devices.refresh();
    expect(backend.devices.records()).toBe(engine);

    // Revoke ONLY session A and release its in-flight push so it returns 401
    share.sessions.delete(acc.session);
    push1Gate.resolve();
    await flushMicrotasks(30);

    // Replacement engine stays running
    expect(engine.stopped).toBe(false);
    expect(backend.devices.standing()).toBe("paired");

    // Advance past retry backoff: engine must retry and drain the queued change under session B
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    await vi.waitFor(async () => {
      expect(pushAuthHeaders.length).toBeGreaterThanOrEqual(2);
      expect(await backend.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    }, { timeout: 500 });

    expect(engine.stopped).toBe(false);
    expect(pushAuthHeaders.at(-1)).toContain("sess_b");
    await stop();
  });

  it("round 4 finding 3: foreground interruption preserves notMember without epoch when local.starting is null and retry is offline", async () => {
    const share = new FakeShare();
    const list1Gate = deferred<void>();
    const list1Hit = deferred<void>();
    let listCalls = 0;
    const origFetch = share.fetch;
    const noEpochNotMemberFetch: typeof fetch = async (input, init) => {
      const route = new URL(String(input)).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
      if (route === "devices/list") {
        listCalls++;
        if (listCalls === 1) {
          list1Hit.resolve();
          await list1Gate.promise;
          // Server returns not_member with no epoch field (epoch: undefined -> failure.epoch: null)
          return Response.json({ error: "not_member" }, { status: 403 });
        }
        // Foreground retry is offline
        throw new TypeError("offline");
      }
      return origFetch(input, init);
    };

    const { backend, acc, clock } = await pairedBackend(share, "inst_aaaaaaaa", {
      syncSettings: false,
      local: { starting: null },
    });
    acc.client = new CloudClient("https://share.test", noEpochNotMemberFetch);
    await seedDuePeerSend(backend, share, clock.now);
    const standingAtStarted: string[] = [];
    const origStarted = backend.scheduledSync.started.bind(backend.scheduledSync);
    vi.spyOn(backend.scheduledSync, "started").mockImplementation(() => {
      standingAtStarted.push(backend.devices.standing());
      origStarted();
    });

    await backend.start();
    await list1Hit.promise;

    // Foreground interruption while devices/list #1 is in flight
    backend.away(true);
    backend.away(false);

    // Release devices/list #1 (403 not_member with no epoch)
    list1Gate.resolve();
    await vi.waitFor(() => expect(backend.devices.standing()).toBe("removed"));
    await flushMicrotasks(25);
    await backend.scheduledSync.wake();

    expect(backend.devices.standing()).toBe("removed");
    expect(standingAtStarted).not.toContain("paired");
    expect(await backend.devices.aiShare()).toBeNull();
    expect(backend.devices.records()).toBeNull();
    expect(share.calls.filter((c) => c.route === "sends/claim")).toEqual([]);
    expect((await backend.store.ops.recent(20)).filter((op) => op.kind === "send")).toEqual([]);
  });
});
