import { mlDsaWorkerMain, type SignerPort } from "@terno/sync";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SecretAccess } from "../secret-access";
import { ShareKeyring } from "./keys";

/** a signing worker in this thread (each message a task later, as a port's) that can be told it stopped */
function signingWorker() {
  const ports: { fault(): void }[] = [];
  const make = vi.fn((): SignerPort => {
    const to = { host: [] as ((e: { data: unknown }) => void)[], worker: [] as ((e: { data: unknown }) => void)[] };
    const end = (self: "host" | "worker", other: "host" | "worker"): SignerPort => ({
      postMessage: (value) => void setTimeout(() => to[other].forEach((fn) => fn({ data: value }))),
      addEventListener: (_type, fn) => void to[self].push(fn),
    });
    mlDsaWorkerMain(end("worker", "host"));
    ports.push({ fault: () => to.host.forEach((fn) => fn({ data: { fault: true } })) });
    return end("host", "worker");
  });
  return { make, fault: () => ports.at(-1)!.fault() };
}

afterEach(() => vi.restoreAllMocks());

describe("plan 376 step 5: the keyring's signing worker", () => {
  it("a worker that stopped took its keys: the epoch derives again on a new worker, and signs", async () => {
    // WebCrypto without ML-DSA (the web's browsers, the phone): keys go to the worker
    const importKey = crypto.subtle.importKey.bind(crypto.subtle) as (...args: unknown[]) => Promise<unknown>;
    vi.spyOn(crypto.subtle, "importKey").mockImplementation(((...args: unknown[]) =>
      (args[2] as { name?: string }).name === "ML-DSA-65" ? Promise.reject(new DOMException("no", "NotSupportedError")) : importKey(...args)) as never);
    const root = new Uint8Array(32).fill(3);
    const blobs = new Map<string, Uint8Array>();
    const secrets = {
      put: async (name: string, plain: string) => void blobs.set(name, new TextEncoder().encode(plain)),
      open: async (_name: string, blob: Uint8Array) => new TextDecoder().decode(blob),
    } as unknown as SecretAccess;
    const store = { secrets: { get: async (name: string) => blobs.get(name) ?? null, has: async (name: string) => blobs.has(name) } };
    const worker = signingWorker();
    const log = vi.fn();
    const keyring = new ShareKeyring(secrets, store as never, { signingWorker: worker.make, log });
    const message = new TextEncoder().encode("records/push");

    const first = await keyring.keep("a", 1, root);
    expect("worker" in first.signingKey.mlDsa).toBe(true);
    const held = (first.signingKey.mlDsa as { worker: { sign(m: Uint8Array): Promise<Uint8Array> } }).worker;
    worker.fault();
    await expect(held.sign(message)).rejects.toThrow("the worker stopped");
    expect(log).toHaveBeenCalledWith("warn", expect.stringContaining("signing worker stopped"));

    const again = await keyring.keys("a", 1);
    expect(worker.make).toHaveBeenCalledTimes(2);
    const signer = (again!.signingKey.mlDsa as { worker: { publicKey: Uint8Array; sign(m: Uint8Array): Promise<Uint8Array> } }).worker;
    // the same epoch's key (its public half unchanged), signing again: ML-DSA-65's 3,309 bytes (verified in @terno/sync)
    expect(signer.publicKey).toEqual((first.signingKey.mlDsa as { worker: { publicKey: Uint8Array } }).worker.publicKey);
    expect(await signer.sign(message)).toHaveLength(3309);
  });
});
