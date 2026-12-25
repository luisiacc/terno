import { afterEach, describe, expect, it, vi } from "vitest";
import type { SecretAccess } from "../secret-access";
import { ShareKeyring } from "./keys";
import { noWebCryptoMlDsa, signingWorkers } from "./testing/fixtures";

afterEach(() => vi.restoreAllMocks());

/** a keyring on secrets in memory (sealed as they are), keys going to the host's signing worker */
function keyring(make: () => ReturnType<ReturnType<typeof signingWorkers>["make"]>, host: { log?: () => void; signerStopped?: () => void } = {}) {
  noWebCryptoMlDsa();
  const blobs = new Map<string, Uint8Array>();
  const secrets = {
    put: async (name: string, plain: string) => void blobs.set(name, new TextEncoder().encode(plain)),
    open: async (_name: string, blob: Uint8Array) => new TextDecoder().decode(blob),
    delete: async (name: string) => void blobs.delete(name),
  } as unknown as SecretAccess;
  const store = { secrets: { get: async (name: string) => blobs.get(name) ?? null, has: async (name: string) => blobs.has(name), names: async () => [...blobs.keys()] } };
  return new ShareKeyring(secrets, store as never, { signingWorker: make, ...host });
}

type WorkerKey = { publicKey: Uint8Array; sign(m: Uint8Array): Promise<Uint8Array> };
const held = (keys: { signingKey: { mlDsa: unknown } } | null) => (keys!.signingKey.mlDsa as { worker: WorkerKey }).worker;
const message = new TextEncoder().encode("records/push");
const root = () => new Uint8Array(32).fill(3);

describe("plan 376 step 5: the keyring's signing worker", () => {
  it("a worker that stopped took its keys: the epoch derives again on a new worker, and whoever holds keys hears it", async () => {
    const worker = signingWorkers();
    const log = vi.fn();
    const signerStopped = vi.fn();
    const ring = keyring(worker.make, { log, signerStopped });
    const first = held(await ring.keep("a", 1, root()));
    worker.stop();
    await expect(first.sign(message)).rejects.toThrow("the worker stopped");
    expect(log).toHaveBeenCalledWith("warn", expect.stringContaining("signing worker stopped"));
    expect(signerStopped).toHaveBeenCalledTimes(1);

    const again = held(await ring.keys("a", 1));
    expect(worker.make).toHaveBeenCalledTimes(2);
    // the same epoch's key (its public half unchanged), signing again: ML-DSA-65's 3,309 bytes (verified in @terno/sync)
    expect(again.publicKey).toEqual(first.publicKey);
    expect(await again.sign(message)).toHaveLength(3309);
  });

  it("Astra's review of step 5 (4): a worker that couldn't start fails that derivation only; the next derives again", async () => {
    const worker = signingWorkers();
    let refuse = true;
    const ring = keyring(() => {
      if (refuse) throw new Error("no worker runtime");
      return worker.make();
    });
    await expect(ring.keep("a", 1, root())).rejects.toThrow("no worker runtime");
    refuse = false;
    expect(await held(await ring.keys("a", 1)).sign(message)).toHaveLength(3309);
  });

  it("Astra's review of step 5 (3): an epoch dropped or an account forgotten: the worker wipes its key, and signing with it fails", async () => {
    const worker = signingWorkers();
    const ring = keyring(worker.make);
    const one = held(await ring.keep("a", 1, root()));
    const two = held(await ring.keep("a", 2, new Uint8Array(32).fill(4)));
    await ring.drop("a", 1);
    await vi.waitFor(() => expect(one.sign(message)).rejects.toThrow("no such key"));
    expect(await two.sign(message)).toHaveLength(3309);
    await ring.forget("a");
    await vi.waitFor(() => expect(two.sign(message)).rejects.toThrow("no such key"));
  });
  it("plan 551: ShareKeyring.forget() stops deleting secrets once its AbortSignal aborts", async () => {
    const worker = signingWorkers();
    noWebCryptoMlDsa();
    const blobs = new Map<string, Uint8Array>();
    const deleted: string[] = [];
    const ctl = new AbortController();
    const secrets = {
      put: async (name: string, plain: string) => void blobs.set(name, new TextEncoder().encode(plain)),
      open: async (_name: string, blob: Uint8Array) => new TextDecoder().decode(blob),
      delete: async (name: string) => {
        deleted.push(name);
        blobs.delete(name);
        ctl.abort();
      },
    } as unknown as SecretAccess;
    const store = { secrets: { get: async (name: string) => blobs.get(name) ?? null, has: async (name: string) => blobs.has(name), names: async () => [...blobs.keys()] } };
    const ring = new ShareKeyring(secrets, store as never, { signingWorker: worker.make });
    await ring.keep("a", 1, root());
    await ring.keep("a", 2, new Uint8Array(32).fill(4));
    await ring.keep("a", 3, new Uint8Array(32).fill(5));

    await ring.forget("a", undefined, ctl.signal);
    expect(deleted).toHaveLength(1);
    expect(blobs.size).toBe(2);
  });

  it("keys() loaded from storage derives the same kNotice and kNoticeId as keep(), not from an all-zero root", async () => {
    const worker = signingWorkers();
    const blobs = new Map<string, Uint8Array>();
    const secrets = {
      put: async (name: string, plain: string) => void blobs.set(name, new TextEncoder().encode(plain)),
      open: async (_name: string, blob: Uint8Array) => new TextDecoder().decode(blob),
      delete: async (name: string) => void blobs.delete(name),
    } as unknown as SecretAccess;
    const store = { secrets: { get: async (name: string) => blobs.get(name) ?? null, has: async (name: string) => blobs.has(name), names: async () => [...blobs.keys()] } };
    noWebCryptoMlDsa();

    const firstRing = new ShareKeyring(secrets, store as never, { signingWorker: worker.make });
    const kept = await firstRing.keep("a", 1, new Uint8Array(32).fill(7));

    // a fresh keyring simulates a relaunch loading the root from storage
    const secondRing = new ShareKeyring(secrets, store as never, { signingWorker: worker.make });
    const loaded = await secondRing.keys("a", 1);

    expect(loaded).not.toBeNull();
    expect(loaded!.kNotice).toEqual(kept.kNotice);
    expect(loaded!.kNoticeId).toEqual(kept.kNoticeId);
    expect(loaded!.kIndex).toEqual(kept.kIndex);
  });
});
