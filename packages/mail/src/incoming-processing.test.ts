import { afterEach, describe, expect, it, vi } from "vitest";
import { createIncomingProcessor, INCOMING_IDLE_RETIRE_MS, type IncomingProcessorOptions, type IncomingProcessingResult, type IncomingWorkerEvents, type IncomingWorkerHost, type IncomingWorkerRequest } from "./incoming-processing";

const input = () => ({ kind: "mime" as const, chunks: [new TextEncoder().encode("Subject: ordinary\r\n\r\nbody")] });
const result = { kind: "mime", message: { subject: "ordinary", attachments: [] } } as unknown as IncomingProcessingResult;
const turn = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
function harness() {
  return createIncomingProcessorHarness();
}
function createIncomingProcessorHarness(options: IncomingProcessorOptions = {}) {
  const hosts: { events: IncomingWorkerEvents; sent: IncomingWorkerRequest[]; terminated: number; active: boolean[] }[] = [];
  const factory = vi.fn((events: IncomingWorkerEvents): IncomingWorkerHost => {
    const state = { events, sent: [] as IncomingWorkerRequest[], terminated: 0, active: [] as boolean[] };
    hosts.push(state);
    return {
      postMessage: (request, transfer) => state.sent.push(structuredClone(request, { transfer })),
      terminate: () => { state.terminated++; },
      setActive: (active) => { state.active.push(active); },
    };
  });
  const processor = createIncomingProcessor(factory, options);
  const answer = (host = hosts.at(-1)!, value = result) => {
    const request = host.sent.at(-1)!;
    host.events.message({ type: "result", incarnation: request.incarnation, job: request.job, result: value });
  };
  return { hosts, factory, processor, answer };
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
describe("incoming processor client", () => {
  it("starts lazily, transfers exact owned bytes and reuses idle worker without timers", async () => {
    vi.useFakeTimers();
    const timers = vi.spyOn(globalThis, "setTimeout");
    const h = harness();
    expect(h.factory).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    const first = input();
    const pending = h.processor.run(first, new AbortController().signal);
    await turn();
    expect(first.chunks[0]!.byteLength).toBe(0);
    expect(new TextDecoder().decode(h.hosts[0]!.sent[0]!.input.chunks[0])).toContain("ordinary");
    h.answer();
    expect(await pending).toEqual(result);
    const next = h.processor.run(input(), new AbortController().signal);
    await turn();
    h.answer();
    await next;
    expect(h.factory).toHaveBeenCalledTimes(1);
    expect(h.hosts[0]!.active).toEqual([true, false, true, false]);
    expect(timers).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await h.processor.close();
    expect(h.hosts[0]!.terminated).toBe(1);
  });

  it("plan 338: with idleRetireMs an idle worker ends after the period (one timer); a job before it keeps it; the next starts a fresh one", async () => {
    vi.useFakeTimers();
    const h = createIncomingProcessorHarness({ idleRetireMs: INCOMING_IDLE_RETIRE_MS });
    const job = async () => {
      const pending = h.processor.run(input(), new AbortController().signal);
      await turn();
      h.answer();
      return pending;
    };
    await job();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(INCOMING_IDLE_RETIRE_MS - 1);
    await job();
    vi.advanceTimersByTime(INCOMING_IDLE_RETIRE_MS - 1);
    expect(h.hosts[0]!.terminated).toBe(0);
    vi.advanceTimersByTime(1);
    expect(h.hosts[0]!.terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    await h.processor.whenIdle();
    // a late reply from the ended worker is ignored; the next job is a fresh worker's, and succeeds
    h.answer(h.hosts[0]);
    expect(await job()).toEqual(result);
    expect(h.factory).toHaveBeenCalledTimes(2);
    expect(h.hosts[1]!.sent[0]!.incarnation).toBeGreaterThan(h.hosts[0]!.sent[0]!.incarnation);
    await h.processor.close();
    expect(h.hosts.map((host) => host.terminated)).toEqual([1, 1]);
  });

  it("plan 338: a job in flight is never retired, however long it runs; a refused run leaves the idle timer", async () => {
    vi.useFakeTimers();
    const h = createIncomingProcessorHarness({ idleRetireMs: INCOMING_IDLE_RETIRE_MS, jobTimeoutMs: INCOMING_IDLE_RETIRE_MS * 4 });
    const pending = h.processor.run(input(), new AbortController().signal);
    await turn();
    vi.advanceTimersByTime(INCOMING_IDLE_RETIRE_MS * 3);
    expect(h.hosts[0]!.terminated).toBe(0);
    h.answer();
    expect(await pending).toEqual(result);
    // a run refused before it starts (bad input) doesn't keep the idle worker alive
    await expect(h.processor.run({ kind: "mime", chunks: [new Uint8Array(4).subarray(1)] }, new AbortController().signal)).rejects.toMatchObject({ code: "input-limit" });
    vi.advanceTimersByTime(INCOMING_IDLE_RETIRE_MS);
    expect(h.hosts[0]!.terminated).toBe(1);
    await h.processor.close();
  });

  it("plan 338: a resting worker is let go: a job while it ends is served at once by a fresh one (never refused, never waiting), whenIdle is about jobs, close waits for the ending, a failed ending is no fault (Codex review #2–#4)", async () => {
    vi.useFakeTimers();
    const endings: { resolve(): void; reject(e: Error): void }[] = [];
    const hosts: { events: IncomingWorkerEvents; sent: IncomingWorkerRequest[] }[] = [];
    const factory = vi.fn((events: IncomingWorkerEvents): IncomingWorkerHost => {
      const state = { events, sent: [] as IncomingWorkerRequest[] };
      hosts.push(state);
      return {
        postMessage: (request, transfer) => state.sent.push(structuredClone(request, { transfer })),
        terminate: () => new Promise<void>((resolve, reject) => endings.push({ resolve, reject })),
      };
    });
    const processor = createIncomingProcessor(factory, { idleRetireMs: INCOMING_IDLE_RETIRE_MS });
    const answer = (host = hosts.at(-1)!) => { const r = host.sent.at(-1)!; host.events.message({ type: "result", incarnation: r.incarnation, job: r.job, result }); };
    const first = processor.run(input(), new AbortController().signal);
    await turn(); answer(); await first;
    vi.advanceTimersByTime(INCOMING_IDLE_RETIRE_MS);
    expect(endings).toHaveLength(1);
    // the ending hasn't finished: the next job goes to a fresh worker now
    const second = processor.run(input(), new AbortController().signal);
    await turn();
    expect(factory).toHaveBeenCalledTimes(2);
    // the old worker's late fault or reply is another incarnation's: the job in flight is untouched
    hosts[0]!.events.fault();
    answer(hosts[0]);
    let settled = false;
    void second.then(() => { settled = true; });
    await turn();
    expect(settled).toBe(false);
    answer();
    expect(await second).toEqual(result);
    // whenIdle is about jobs: none runs, so it doesn't wait for the ending
    await expect(processor.whenIdle()).resolves.toBeUndefined();
    // that one rests too while the first is still ending; close waits for both, the older one included (second review #8)
    vi.advanceTimersByTime(INCOMING_IDLE_RETIRE_MS);
    expect(endings).toHaveLength(2);
    let closed = false;
    void processor.close().then(() => { closed = true; });
    endings[1]!.resolve();
    await turn();
    expect(closed).toBe(false);
    // the older ending fails: no fault, close completes
    endings[0]!.reject(new Error("terminate failed"));
    await turn();
    expect(closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("plan 338: a resting worker that faults leaves no rest timer behind (second review #7)", async () => {
    vi.useFakeTimers();
    const h = createIncomingProcessorHarness({ idleRetireMs: INCOMING_IDLE_RETIRE_MS });
    const pending = h.processor.run(input(), new AbortController().signal);
    await turn(); h.answer(); await pending;
    expect(vi.getTimerCount()).toBe(1);
    h.hosts[0]!.events.fault();
    await turn();
    expect(h.hosts[0]!.terminated).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    await h.processor.close();
  });

  it("deduplicates whole backing buffers and refuses neighboring/pooled views before transfer", async () => {
    const h = harness();
    const bytes = new Uint8Array([65, 66, 67]);
    await expect(h.processor.run({ kind: "mime", chunks: [bytes.subarray(1)] }, new AbortController().signal)).rejects.toMatchObject({ code: "input-limit" });
    expect(bytes.byteLength).toBe(3);
    expect(h.factory).not.toHaveBeenCalled();
    const pending = h.processor.run({ kind: "mime", chunks: [bytes, bytes] }, new AbortController().signal);
    await turn();
    expect(bytes.byteLength).toBe(0);
    expect(h.hosts[0]!.sent[0]!.input.chunks[0]!.buffer).toBe(h.hosts[0]!.sent[0]!.input.chunks[1]!.buffer);
    h.answer();
    await pending;
    await h.processor.close();
  });

  it("bounds descriptors and rejects shared backing stores before starting a worker", async () => {
    const h = harness();
    for (const chunks of [Array.from({ length: 4097 }, () => new Uint8Array(0)), [new Uint8Array(new SharedArrayBuffer(8))]]) {
      await expect(h.processor.run({ kind: "mime", chunks }, new AbortController().signal)).rejects.toMatchObject({ code: "input-limit" });
    }
    expect(h.factory).not.toHaveBeenCalled();
    await h.processor.close();
  });

  it("projects the protocol payload so host-only configuration cannot cross the boundary", async () => {
    const h = harness();
    const supplied = { ...input(), config: "private-token-marker", url: "https://private.test" };
    const pending = h.processor.run(supplied, new AbortController().signal);
    await turn();
    expect(Object.keys(h.hosts[0]!.sent[0]!.input).sort()).toEqual(["chunks", "kind"]);
    h.answer();
    await pending;
    await h.processor.close();
  });

  it("has no hidden queue and a canceled account cannot terminate the active sibling", async () => {
    const h = harness();
    const b = h.processor.run(input(), new AbortController().signal);
    await turn();
    const a = new AbortController();
    a.abort(new Error("private-token-marker"));
    await expect(h.processor.run(input(), a.signal)).rejects.toMatchObject({ name: "AbortError", message: "Incoming processing canceled" });
    await expect(h.processor.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-busy" });
    expect(h.hosts[0]!.terminated).toBe(0);
    h.answer();
    await b;
    await h.processor.close();
  });

  it("terminates the canceled incarnation once and ignores its late replies during a later job", async () => {
    const h = harness();
    const cancel = new AbortController();
    const first = h.processor.run(input(), cancel.signal);
    const rejected = expect(first).rejects.toMatchObject({ name: "AbortError" });
    await turn();
    cancel.abort();
    await rejected;
    expect(h.hosts[0]!.terminated).toBe(1);
    const next = h.processor.run(input(), new AbortController().signal);
    await turn();
    let finished = false;
    void next.then(() => { finished = true; });
    h.answer(h.hosts[0]);
    h.hosts[0]!.events.fault();
    await turn();
    expect(finished).toBe(false);
    h.answer(h.hosts[1]);
    await next;
    await h.processor.close();
    expect(h.hosts.map((host) => host.terminated)).toEqual([1, 1]);
  });

  it("keeps a canceled startup and retiring host bounded until termination completes", async () => {
    let started!: (host: IncomingWorkerHost) => void;
    let retired!: () => void;
    const factory = vi.fn(() => new Promise<IncomingWorkerHost>((resolve) => { started = resolve; }));
    const processor = createIncomingProcessor(factory);
    const cancel = new AbortController();
    const pending = processor.run(input(), cancel.signal);
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    cancel.abort();
    await rejected;
    const idle = processor.whenIdle();
    expect(processor.whenIdle()).toBe(idle);
    let reusable = false;
    void idle.then(() => { reusable = true; });
    await expect(processor.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-busy" });
    started({ postMessage: () => {}, terminate: () => new Promise<void>((resolve) => { retired = resolve; }) });
    await turn();
    await expect(processor.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-busy" });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(reusable).toBe(false);
    retired();
    await idle;
    expect(reusable).toBe(true);
    await turn();
    await processor.close();
  });

  it.each([{ type: "unexpected" }, { type: "result", result: { kind: "gmail", message: {} } }, { type: "result", result: null }])("settles malformed current-job protocol replies: %j", async (reply) => {
    const h = harness();
    const pending = h.processor.run(input(), new AbortController().signal);
    const failure = expect(pending).rejects.toMatchObject({ code: "worker-fault" });
    await turn();
    const request = h.hosts[0]!.sent[0]!;
    h.hosts[0]!.events.message({ incarnation: request.incarnation, job: request.job, ...reply });
    await failure;
    await h.processor.close();
  });

  it("revalidates input ownership after asynchronous factory startup", async () => {
    let ready!: (host: IncomingWorkerHost) => void;
    const processor = createIncomingProcessor(() => new Promise<IncomingWorkerHost>((resolve) => { ready = resolve; }));
    const source = input();
    const pending = processor.run(source, new AbortController().signal);
    const failure = expect(pending).rejects.toMatchObject({ code: "input-limit" });
    structuredClone(source.chunks[0], { transfer: [source.chunks[0]!.buffer] });
    const postMessage = vi.fn();
    ready({ postMessage, terminate: () => {} });
    await failure;
    expect(postMessage).not.toHaveBeenCalled();
    await processor.close();
  });

  it("settles crashes and permits only a fresh explicit demand, with fixed private errors", async () => {
    const h = harness();
    const first = h.processor.run(input(), new AbortController().signal);
    const failure = expect(first).rejects.toMatchObject({ code: "worker-fault", message: "Incoming processing failed (worker-fault)" });
    await turn();
    h.hosts[0]!.events.fault();
    await failure;
    expect(h.factory).toHaveBeenCalledTimes(1);
    const next = h.processor.run(input(), new AbortController().signal);
    await turn();
    h.answer();
    await next;
    await h.processor.close();
  });

  it("never serializes arbitrary error codes/messages from a worker", async () => {
    const h = harness();
    const pending = h.processor.run(input(), new AbortController().signal);
    const failure = expect(pending).rejects.toMatchObject({ code: "worker-fault" });
    await turn();
    const request = h.hosts[0]!.sent[0]!;
    h.hosts[0]!.events.message({ type: "error", incarnation: request.incarnation, job: request.job, code: "private-token-marker", message: "https://private.test/token" });
    await failure;
    await h.processor.close();
  });

  it("cancels async startup without hanging close and terminates a late-created worker", async () => {
    let resolve!: (host: IncomingWorkerHost) => void;
    const terminate = vi.fn();
    const processor = createIncomingProcessor(() => new Promise((done) => { resolve = done; }));
    const pending = processor.run(input(), new AbortController().signal);
    const failed = expect(pending).rejects.toMatchObject({ code: "worker-closed" });
    await processor.close();
    await failed;
    resolve({ terminate, postMessage: () => { throw new Error("must not post after close"); } });
    await turn();
    expect(terminate).toHaveBeenCalledTimes(1);
    await expect(processor.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-closed" });
  });

  it("retires an idle worker after a sanitized global failure notification", async () => {
    const h = harness();
    const first = h.processor.run(input(), new AbortController().signal);
    await turn();
    h.answer();
    await first;
    h.hosts[0]!.events.message({ type: "fault", code: "worker-fault" });
    await h.processor.whenIdle();
    const next = h.processor.run(input(), new AbortController().signal);
    await turn();
    expect(h.factory).toHaveBeenCalledTimes(2);
    h.answer();
    await next;
    await h.processor.close();
  });

  it("quarantines failed retirement and reports fixed owner readiness failures", async () => {
    const processor = createIncomingProcessor(() => ({ postMessage: () => {}, terminate: () => Promise.reject(new Error("private-token-marker")) }));
    const abort = new AbortController();
    const pending = processor.run(input(), abort.signal);
    const canceled = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    abort.abort();
    await canceled;
    await expect(processor.whenIdle()).rejects.toMatchObject({ code: "worker-unavailable", message: "Incoming processing failed (worker-unavailable)" });
    await expect(processor.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-unavailable" });
    await expect(processor.close()).rejects.toMatchObject({ code: "worker-unavailable" });
  });

  it("settles startup rejection and postMessage exceptions without leaking private details", async () => {
    const processor = createIncomingProcessor(() => { throw new Error("private-token-marker"); });
    await expect(processor.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-unavailable", message: "Incoming processing failed (worker-unavailable)" });
    await processor.close();
    const terminate = vi.fn();
    const broken = createIncomingProcessor(() => ({ terminate, postMessage: () => { throw new Error("private-token-marker"); } }));
    await expect(broken.run(input(), new AbortController().signal)).rejects.toMatchObject({ code: "worker-fault" });
    await broken.close();
    expect(terminate).toHaveBeenCalledTimes(1);
  });
});

it("reconstructs exact transferred UTF16 text, including a surrogate pair crossing a transfer boundary", async () => {
  const h = harness();
  try {
    const pending = h.processor.run(input(), new AbortController().signal);
    const first = new Uint16Array(32768).fill(65); first[32767] = 0xd83d;
    const second = new Uint16Array([0xde00, 0x00e9, 13, 10]);
    const parts = [first, second];
    const packed = { kind: "mime" as const, message: { ...result.message, text: null, html: null }, textParts: { text: parts } };
    h.answer(h.hosts[0]!, packed);
    const parsed = await pending;
    expect(parsed.message.text === "A".repeat(32767) + "😀é\r\n").toBe(true);
    expect(parsed).not.toHaveProperty("textParts");
    expect(parts).toEqual([]);
    await h.processor.whenIdle();
  } finally { await h.processor.close(); }
});

it("plan 376, Astra's review of step 2 (5): restores text in parts on a runtime with no MessageChannel (React Native's)", async () => {
  const h = harness();
  vi.stubGlobal("MessageChannel", undefined);
  try {
    const pending = h.processor.run(input(), new AbortController().signal);
    const parts = [new Uint16Array(32768).fill(67), new Uint16Array([68])];
    const packed = { kind: "mime" as const, message: { ...result.message, text: null, html: null }, textParts: { text: parts } };
    h.answer(h.hosts[0]!, packed);
    expect((await pending).message.text === "C".repeat(32768) + "D").toBe(true);
    await h.processor.whenIdle();
  } finally { vi.unstubAllGlobals(); await h.processor.close(); }
});

it("restores a part exactly across its internal decoding chunks: a pair split at 8,192 units, lone surrogates kept", async () => {
  const h = harness();
  try {
    const pending = h.processor.run(input(), new AbortController().signal);
    const part = new Uint16Array(32768).fill(66);
    part[8191] = 0xd83d; part[8192] = 0xde00; // one pair across the seam
    part[16384] = 0xdc00; part[32767] = 0xd800; // lone halves (a TextDecoder would make them U+FFFD)
    const expected = String.fromCharCode.apply(null, Array.from(part));
    const packed = { kind: "mime" as const, message: { ...result.message, text: null, html: null }, textParts: { text: [part] } };
    h.answer(h.hosts[0]!, packed);
    const parsed = await pending;
    expect(parsed.message.text === expected).toBe(true);
    await h.processor.whenIdle();
  } finally { await h.processor.close(); }
});

it("rejects a small text view retaining a larger backing buffer and retires that host", async () => {
  const h = harness();
  try {
    const pending = h.processor.run(input(), new AbortController().signal);
    const outcome = expect(pending).rejects.toMatchObject({ code: "worker-fault" });
    const backing = new Uint16Array(65536);
    const packed = { kind: "mime" as const, message: { ...result.message, text: null, html: null }, textParts: { text: [backing.subarray(0, 32768)] } };
    h.answer(h.hosts[0]!, packed);
    await outcome;
    await h.processor.whenIdle();
    expect(h.hosts[0]!.terminated).toBe(1);
  } finally { await h.processor.close(); }
});

it("keeps promotion quarantined until canceled parent text decoding releases its backing buffers", async () => {
  const { IncomingPipeline } = await import("./incoming");
  const deliveries: (() => void)[] = [];
  class HeldChannel {
    port1 = { onmessage: null as (() => void) | null, close() {} };
    port2 = { postMessage: () => { deliveries.push(() => this.port1.onmessage?.()); }, close() {} };
  }
  vi.stubGlobal("MessageChannel", HeldChannel);
  const h = harness(), pipeline = new IncomingPipeline(h.processor);
  let release: (() => void) | undefined;
  try {
    release = await pipeline.promote(1, new AbortController().signal);
    const pending = h.processor.run(input(), new AbortController().signal);
    const outcome = expect(pending).rejects.toMatchObject({ code: "worker-closed" });
    const parts = [new Uint16Array(32768).fill(65), new Uint16Array(32768).fill(66)];
    const packed = { kind: "mime" as const, message: { ...result.message, text: null, html: null }, textParts: { text: parts } };
    h.answer(h.hosts[0]!, packed);
    expect(deliveries).toHaveLength(1);
    const closing = h.processor.close();
    await outcome;
    release();
    let admitted = false;
    const waiting = pipeline.promote(2, new AbortController().signal).then((owned) => { admitted = true; return owned; });
    await turn();
    expect(h.hosts[0]!.terminated).toBe(1);
    expect(admitted).toBe(false);
    deliveries[0]!();
    await closing;
    (await waiting)();
    expect(parts).toEqual([]);
    expect(admitted).toBe(true);
  } finally {
    for (const deliver of deliveries) deliver();
    release?.(); pipeline.close(); await h.processor.close(); vi.unstubAllGlobals();
  }
});
