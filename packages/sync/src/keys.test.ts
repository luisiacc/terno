import { verifySharedSignature } from "@terno/cloud-protocol";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveShareKeys } from "./keys";
import { MlDsaWorker, mlDsaWorkerMain, type SignerPort } from "./ml-dsa-worker";
import { signRequest } from "./sign";

// counts noble's keygens (its object is frozen, so the module is wrapped)
const keygen = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@noble/post-quantum/ml-dsa.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@noble/post-quantum/ml-dsa.js")>();
  return { ...real, ml_dsa65: { ...real.ml_dsa65, keygen: (seed?: Uint8Array) => (keygen.calls++, real.ml_dsa65.keygen(seed)) } };
});

afterEach(() => {
  vi.restoreAllMocks();
  keygen.calls = 0;
});

const ROOT = new Uint8Array(32).fill(1);
const body = new TextEncoder().encode("{}");

/** a worker's two ends in one thread (the sign gate runs a real one) */
function channel(): { host: SignerPort; worker: SignerPort } {
  const { port1, port2 } = new MessageChannel();
  const listeners = new Map<MessagePort, ((event: { data: unknown }) => void)[]>();
  const end = (p: MessagePort): SignerPort => {
    p.on("message", (data) => listeners.get(p)?.forEach((fn) => fn({ data })));
    return { postMessage: (v) => p.postMessage(v), addEventListener: (_type, fn) => listeners.set(p, [...(listeners.get(p) ?? []), fn]) };
  };
  return { host: end(port1), worker: end(port2) };
}

/** WebCrypto's import failing as a platform would */
const importFails = (error: Error) => {
  const real = crypto.subtle.importKey.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, "importKey").mockImplementation(((format: string, ...rest: unknown[]) => (format === "raw-seed" ? Promise.reject(error) : (real as (...a: unknown[]) => Promise<unknown>)(format, ...rest))) as typeof crypto.subtle.importKey);
};

describe("plan 320 §4.1 (the post-quantum review, A5, G6): an epoch's ML-DSA key", () => {
  it("is WebCrypto's where the platform has it, with one keygen for the public key whose secret is wiped", async () => {
    const keys = await deriveShareKeys(ROOT);
    expect("webCrypto" in keys.signingKey.mlDsa).toBe(true);
    expect(keygen.calls).toBe(1);
    // noble alone: one keygen gives both halves
    keygen.calls = 0;
    const noble = await deriveShareKeys(ROOT, { webCrypto: false });
    expect("noble" in noble.signingKey.mlDsa).toBe(true);
    expect(keygen.calls).toBe(1);
    expect(noble.verifyKey).toEqual(keys.verifyKey);
  });

  it("falls back only where WebCrypto has no ML-DSA: any other failure surfaces", async () => {
    importFails(new DOMException("bad key data", "DataError"));
    await expect(deriveShareKeys(ROOT)).rejects.toThrow("bad key data");
    vi.restoreAllMocks();
    importFails(new DOMException("Unrecognized algorithm name", "NotSupportedError"));
    expect("noble" in (await deriveShareKeys(ROOT)).signingKey.mlDsa).toBe(true);
    vi.restoreAllMocks();
    // a format the platform doesn't know is WebIDL's TypeError
    importFails(new TypeError("'raw-seed' is not a valid enum value of type KeyFormat"));
    expect("noble" in (await deriveShareKeys(ROOT)).signingKey.mlDsa).toBe(true);
  });

  it("without WebCrypto's, is held by the host's signing worker (asked for only then), and signs alike", async () => {
    const { host, worker } = channel();
    mlDsaWorkerMain(worker);
    let made = 0;
    const make = () => (made++, new MlDsaWorker(host));
    expect("webCrypto" in (await deriveShareKeys(ROOT, { worker: make })).signingKey.mlDsa).toBe(true);
    expect(made).toBe(0);
    keygen.calls = 0;
    const keys = await deriveShareKeys(ROOT, { webCrypto: false, worker: make });
    expect(made).toBe(1);
    expect("worker" in keys.signingKey.mlDsa).toBe(true);
    // one keygen, the worker's
    expect(keygen.calls).toBe(1);
    expect(keys.verifyKey).toEqual((await deriveShareKeys(ROOT)).verifyKey);
    const sig = await signRequest(keys.signingKey, "records/push", 1, "inst_abcdef12", body);
    expect(await verifySharedSignature(keys.verifyKey, sig, "records/push", 1, "inst_abcdef12", body)).toBe(true);
  });
});
