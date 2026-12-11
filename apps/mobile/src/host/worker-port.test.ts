import { inThreadBodyPreparationFactory, prepareBodyTokens } from "@terno/store";
import { MlDsaWorker, mlDsaWorkerMain, type SignerPort } from "@terno/sync/ml-dsa-worker";
import { describe, expect, it, vi } from "vitest";
import type { WorkerGlobal } from "../../worker/serve";
import { WORKER_BUNDLES, WORKER_LOADER } from "./worker-bundles";
import { phoneBodyPreparation, phoneIncomingProcessor, phoneSigningWorker, type OpenWorker, type WorkerBundle } from "./worker-port";

type Global = Record<string, unknown> & { __ternoInflate?: (bytes: Uint8Array) => string; __ternoWorker?: WorkerGlobal };

/** what a worklet runtime lacks (measured on the simulator, terno://dev/runtime): hidden from the code evaluated here */
const ABSENT = ["URL", "URLSearchParams", "Blob", "structuredClone", "AbortController", "AbortSignal", "DOMException", "Response", "ReadableStream", "Event", "EventTarget", "crypto", "Buffer", "process"];
/** Intl without its plural, segmenter, locale and list services */
const runtimeIntl = () => ({ NumberFormat: Intl.NumberFormat, DateTimeFormat: Intl.DateTimeFormat, Collator: Intl.Collator });

/**
 * The shipped bundles in a stand-in for a worklet runtime: their own global, with only the globals a worklet runtime has
 * (what it lacks shadowed, unless the loader gave it), the loader and then the bundle evaluated there, every message a
 * task away and cloned on the way (as worklets' serializing is), and a call that throws a fault.
 */
function nodeRuntimes() {
  const opened: { bundle: WorkerBundle; fault(): void; posted: unknown[]; closed: boolean }[] = [];
  const open: OpenWorker = (bundle, reply) => {
    const g: Global = { Intl: runtimeIntl() };
    const run = (source: string) => new Function("globalThis", "Intl", ...ABSENT, source)(g, g.Intl, ...ABSENT.map((name) => g[name]));
    run(Buffer.from(WORKER_LOADER, "base64").toString());
    run(g.__ternoInflate!(Buffer.from(WORKER_BUNDLES[bundle], "base64")));
    // replies stop once closed, as the worklets adapter's do
    const heard = (value: unknown) => void setTimeout(() => !entry.closed && reply(value));
    g.__ternoWorker!.start((value) => heard(structuredClone(value)));
    const posted: unknown[] = [];
    const entry = { bundle, posted, closed: false, fault: () => heard({ fault: true }) };
    opened.push(entry);
    return {
      close: () => void (entry.closed = true),
      post(value) {
        posted.push(value);
        const crossed = structuredClone(value);
        setTimeout(() => {
          try { g.__ternoWorker!.message(crossed); } catch { heard({ fault: true }); }
        });
      },
    };
  };
  return { open: vi.fn(open), opened };
}

const mime = (subject: string) =>
  new TextEncoder().encode(`From: Ana <ana@example.com>\r\nTo: me@example.com\r\nSubject: ${subject}\r\nMessage-ID: <1@example.com>\r\nList-Unsubscribe: <https://example.com/u?id=1>\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nCaf=E9 at noon\r\n`);

/** the signer on this thread: the key a seed makes, to hold the bundle's against */
function inThreadSigner(): SignerPort {
  const to = { host: [] as ((e: { data: unknown }) => void)[], worker: [] as ((e: { data: unknown }) => void)[] };
  const end = (self: "host" | "worker", other: "host" | "worker"): SignerPort => ({
    postMessage: (value) => void setTimeout(() => to[other].forEach((fn) => fn({ data: value }))),
    addEventListener: (_type, fn) => void to[self].push(fn),
  });
  mlDsaWorkerMain(end("worker", "host"));
  return end("host", "worker");
}

const verifies = async (signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array) =>
  crypto.subtle.verify({ name: "ML-DSA-65" }, await crypto.subtle.importKey("raw-public" as "raw", publicKey, { name: "ML-DSA-65" }, false, ["verify"]), signature, message);

async function tokens(text: string, factory: Parameters<typeof prepareBodyTokens>[2]) {
  let all = "";
  for await (const part of prepareBodyTokens(text, async () => {}, factory)) all += String.fromCharCode(...part);
  return all;
}

describe("plan 376 step 5: the phone's workers, on the bundles it ships", () => {
  it("parses incoming mail in the incoming bundle; a job ended leaves its runtime, and the next opens another", async () => {
    const { open, opened } = nodeRuntimes();
    const processor = phoneIncomingProcessor(open);
    const result = await processor.run({ kind: "mime", bodyFormat: "parts", chunks: [mime("Lunch")] }, new AbortController().signal);
    // the quoted-printable part through postal-mime's Blob, the link through URL: both the loader's
    expect(result.message).toMatchObject({ subject: "Lunch", text: expect.stringContaining("Café at noon"), unsubscribe: { url: "https://example.com/u?id=1" } });
    expect(open).toHaveBeenCalledTimes(1);

    // a canceled job: its runtime is left (it can't be stopped), its late reply unheard
    const canceled = new AbortController();
    const second = processor.run({ kind: "mime", bodyFormat: "parts", chunks: [mime("Dinner")] }, canceled.signal);
    canceled.abort();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    const third = await processor.run({ kind: "mime", bodyFormat: "parts", chunks: [mime("Tea")] }, new AbortController().signal);
    expect(third.message.subject).toBe("Tea");
    expect(opened.length).toBeGreaterThan(1);
    // Astra's review of step 5 (1): the runtime left is let go, or its reply function would keep it alive
    expect(opened[0]!.closed).toBe(true);
    expect(opened.at(-1)!.closed).toBe(false);
    await processor.close();
    expect(opened.every((o) => o.closed)).toBe(true);
  });

  it("a runtime's fault fails its job as the worker's", async () => {
    const { open, opened } = nodeRuntimes();
    const processor = phoneIncomingProcessor((bundle, reply) => {
      const channel = open(bundle, reply);
      return { post: () => opened.at(-1)!.fault(), close: () => channel.close() };
    });
    await expect(processor.run({ kind: "mime", bodyFormat: "parts", chunks: [mime("Lunch")] }, new AbortController().signal)).rejects.toMatchObject({ code: "worker-fault" });
    await processor.close();
  });

  it("prepares a body's words in the prepare bundle as this thread does, a session each on one runtime", async () => {
    const { open } = nodeRuntimes();
    const factory = phoneBodyPreparation(open);
    const long = `${"Éclair crème brûlée, naïve façade ".repeat(4000)}end`;
    expect(await tokens(long, factory)).toBe(await tokens(long, inThreadBodyPreparationFactory));
    expect(await tokens("Señor Ñandú", factory)).toBe(await tokens("Señor Ñandú", inThreadBodyPreparationFactory));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("a prepare runtime's fault fails its sessions, and the next body opens a new runtime", async () => {
    const { open, opened } = nodeRuntimes();
    const factory = phoneBodyPreparation(open);
    const failure = vi.fn();
    const first = factory(() => {}, failure);
    first.post({ type: "part", value: new Uint16Array([104, 105]) }, []);
    opened[0]!.fault();
    await vi.waitFor(() => expect(failure).toHaveBeenCalledTimes(1));
    expect(opened[0]!.closed).toBe(true);
    expect(await tokens("hello there", factory)).toBe(await tokens("hello there", inThreadBodyPreparationFactory));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("sends each message's arrays as new ones (worklets keeps what it serialized by identity)", async () => {
    const { open, opened } = nodeRuntimes();
    const worker = phoneBodyPreparation(open)(() => {}, () => {});
    const part = new Uint16Array([104, 105]);
    worker.post({ type: "part", value: part }, []);
    worker.post({ type: "part", value: part }, []);
    const sent = opened[0]!.posted.map((m) => (m as { data: { value: Uint16Array } }).data.value);
    expect(sent[0]).toEqual(part);
    expect(sent[0]).not.toBe(part);
    expect(sent[1]).not.toBe(sent[0]);
    await worker.terminate();
  });

  it("signs in the signing bundle with the host's randomness, and wipes the seed and the randomness once sent", async () => {
    const { open, opened } = nodeRuntimes();
    const seed = new Uint8Array(32).fill(7);
    const key = await new MlDsaWorker(phoneSigningWorker(open)()).key(seed);
    // the seed crossed before it was wiped: the key is the seed's
    expect(key.publicKey).toEqual((await new MlDsaWorker(inThreadSigner()).key(new Uint8Array(32).fill(7))).publicKey);
    const message = new TextEncoder().encode("records/push");
    expect(await verifies(await key.sign(message), message, key.publicKey)).toBe(true);
    const [asked, signed] = opened[0]!.posted as { seed?: Uint8Array; entropy?: Uint8Array }[];
    expect([...asked!.seed!]).toEqual(Array.from({ length: 32 }, () => 0));
    expect([...signed!.entropy!]).toEqual(Array.from({ length: 32 }, () => 0));

    // a key let go is wiped in the bundle too (Astra's review of step 5, 3); a stopped runtime is let go (1)
    await key.release();
    await expect(key.sign(message)).rejects.toThrow("no such key");
    opened[0]!.fault();
    await vi.waitFor(() => expect(opened[0]!.closed).toBe(true));
  });
});
