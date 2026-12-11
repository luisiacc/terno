import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it, vi } from "vitest";
import { MlDsaWorker, mlDsaWorkerMain, type SignerPort } from "./ml-dsa-worker";

/** a host and a worker in one thread, each message delivered a task later, as a port's are; `sent` records the host's */
function pair(): { host: SignerPort; worker: SignerPort; sent: unknown[]; fault(): void } {
  const to = { host: [] as ((e: { data: unknown }) => void)[], worker: [] as ((e: { data: unknown }) => void)[] };
  const sent: unknown[] = [];
  const end = (self: "host" | "worker", other: "host" | "worker"): SignerPort => ({
    postMessage: (value) => {
      if (self === "host") sent.push(value);
      setTimeout(() => to[other].forEach((fn) => fn({ data: value })));
    },
    addEventListener: (_type, fn) => void to[self].push(fn),
  });
  return { host: end("host", "worker"), worker: end("worker", "host"), sent, fault: () => to.host.forEach((fn) => fn({ data: { fault: true } })) };
}

const seed = new Uint8Array(32).fill(9);
const message = new TextEncoder().encode("records/push");

describe("plan 376 step 5: the signing worker's randomness and faults", () => {
  it("signs with the host's 32 fresh bytes (a phone's worker runtime has no crypto), and wipes them", async () => {
    const { host, worker, sent } = pair();
    mlDsaWorkerMain(worker);
    const key = await new MlDsaWorker(host).key(seed);
    const signature = await key.sign(message);
    expect(ml_dsa65.verify(signature, message, key.publicKey)).toBe(true);
    const request = sent.at(-1) as { entropy?: Uint8Array };
    expect(request.entropy).toBeInstanceOf(Uint8Array);
    expect(request.entropy).toHaveLength(32);

    // the worker's signature is the one those bytes make: no randomness of its own
    const { host: h2, worker: w2 } = pair();
    mlDsaWorkerMain(w2);
    const asked: { id: number; data: unknown }[] = [];
    h2.addEventListener("message", ({ data }) => asked.push({ id: (data as { id: number }).id, data }));
    h2.postMessage({ id: 1, seed: new Uint8Array(seed) });
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const keyId = (asked[0]!.data as { key: number }).key;
    const entropy = new Uint8Array(32).fill(5);
    const sent2 = new Uint8Array(entropy);
    h2.postMessage({ id: 2, key: keyId, message, entropy: sent2 });
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    const { secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(9));
    expect((asked[1]!.data as { signature: Uint8Array }).signature).toEqual(ml_dsa65.sign(message, secretKey, { extraEntropy: entropy }));
    expect([...sent2]).toEqual(Array.from({ length: 32 }, () => 0));
  });

  it("a worker that stopped fails what was asked of it, never leaving it waiting", async () => {
    const { host, worker, fault } = pair();
    mlDsaWorkerMain(worker);
    const key = await new MlDsaWorker(host).key(seed);
    const signing = key.sign(message);
    fault();
    await expect(signing).rejects.toThrow("the worker stopped");
  });

  it("asks after a stop fail at once, and the host hears of the stop once", async () => {
    const { host, worker, fault } = pair();
    mlDsaWorkerMain(worker);
    const stopped = vi.fn();
    const signer = new MlDsaWorker(host, stopped);
    const key = await signer.key(seed);
    fault();
    fault();
    expect(stopped).toHaveBeenCalledTimes(1);
    await expect(key.sign(message)).rejects.toThrow("the worker stopped");
    await expect(signer.key(seed)).rejects.toThrow("the worker stopped");
  });

  it("Astra's review of step 5 (5): what's pending fails even when the host's observer throws", async () => {
    const { host, worker, fault } = pair();
    mlDsaWorkerMain(worker);
    const key = await new MlDsaWorker(host, () => { throw new Error("the observer's own"); }).key(seed);
    const signing = key.sign(message);
    fault();
    await expect(signing).rejects.toThrow("the worker stopped");
  });

  it("Astra's review of step 5 (3): a released key is wiped in the worker: signing with it fails, others sign on", async () => {
    const { host, worker } = pair();
    mlDsaWorkerMain(worker);
    const signer = new MlDsaWorker(host);
    const one = await signer.key(seed);
    const two = await signer.key(new Uint8Array(32).fill(4));
    await one.release();
    await expect(one.sign(message)).rejects.toThrow("no such key");
    expect(ml_dsa65.verify(await two.sign(message), message, two.publicKey)).toBe(true);
  });
});
