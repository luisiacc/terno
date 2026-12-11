import { MAX_INCOMING_MIME_BYTES, type CaptureReason } from "@terno/core";
import type { ParsedMessage } from "./mime";

export type IncomingProcessingInput =
  | { kind: "gmail"; expectedId: string; bodyFormat?: "parts"; chunks: Uint8Array[] }
  | { kind: "mime"; profile?: "imap"; bodyFormat?: "parts"; chunks: Uint8Array[] };

export interface IncomingGmailMetadata {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  sizeEstimate?: number;
}

export type IncomingProcessingResult =
  | { kind: "gmail"; metadata: IncomingGmailMetadata; message: ParsedMessage }
  | { kind: "mime"; message: ParsedMessage };

export interface IncomingProcessingLimits {
  maxResultTextCodeUnits?: number;
  maxResultMetadataCodeUnits?: number;
}

export interface IncomingProcessorOptions extends IncomingProcessingLimits {
  jobTimeoutMs?: number;
  /**
   * Plan 338: how long the worker waits for another job before it ends, its isolate's memory with it; the next job
   * starts a fresh one. Unset, it stays for the processor's life (the browser's, whose memory wasn't measured).
   */
  idleRetireMs?: number;
}

/**
 * Plan 338, desktop: an idle worker kept its isolate (25 MB) for the app's whole life. Longer than two of the sync's
 * 40 s ticks, so a long first sync's passes keep one worker instead of starting one each.
 */
export const INCOMING_IDLE_RETIRE_MS = 90_000;

export interface IncomingProcessor {
  run(input: IncomingProcessingInput, signal: AbortSignal): Promise<IncomingProcessingResult>;
  whenIdle(): Promise<void>;
  close(): Promise<void>;
}

export const INCOMING_GMAIL_WIRE_BYTES = 4 * Math.ceil(MAX_INCOMING_MIME_BYTES / 3) + 256 * 1024;
const FAILURE_CODES = [
  "malformed-json", "malformed-resource", "malformed-base64", "envelope-unavailable",
  "mime-limit-parts", "mime-limit-depth", "mime-limit-headers", "mime-limit-addresses",
  "input-limit", "result-limit", "worker-unavailable", "worker-fault", "worker-timeout", "worker-busy", "worker-closed",
] as const;
export type IncomingProcessingFailureCode = typeof FAILURE_CODES[number];

/**
 * Plan 267: the parser's limits, one message's own verdict (its structure, the same on every try), as the repair each
 * becomes, for both providers: the worker's codes, and the parser's own when a message is parsed in place. Size isn't
 * one (a big message is stored envelope-only; the size refusals left are malformed input), nor are worker faults and
 * timeouts (a timeout can pass on a quieter machine).
 */
export function captureReasonOf(error: unknown): CaptureReason | undefined {
  switch ((error as { code?: unknown } | null)?.code) {
    case "mime-limit-parts": case "EMAXPARTCOUNT": return "mime-parts";
    case "mime-limit-depth": case "EMAXNESTINGDEPTH": return "mime-depth";
    case "mime-limit-headers": case "EMAXHEADERSIZE": return "mime-headers";
    case "mime-limit-addresses": case "EMAXFORWARDEDADDRESSES": return "mime-addresses";
  }
}

export class IncomingProcessingError extends Error {
  constructor(readonly code: IncomingProcessingFailureCode) {
    super(`Incoming processing failed (${code})`);
    this.name = "IncomingProcessingError";
  }
}

/** Exact UTF-16 code units, each backing allocation at most64KiB. */
export interface IncomingTextParts { text?: Uint16Array[]; html?: Uint16Array[] }
export type IncomingWireResult = IncomingProcessingResult & { textParts?: IncomingTextParts };
export const INCOMING_TEXT_UNITS = 32768;

export interface IncomingWorkerRequest {
  type: "process";
  incarnation: number;
  job: number;
  input: IncomingProcessingInput;
  limits?: IncomingProcessingLimits;
}
export type IncomingWorkerReply =
  | { type: "fault"; code: "worker-fault" }
  | { type: "result"; incarnation: number; job: number; result: IncomingWireResult }
  | { type: "error"; incarnation: number; job: number; code: IncomingProcessingFailureCode };

export interface IncomingWorkerEvents {
  message(value: unknown): void;
  fault(): void;
}
export interface IncomingWorkerHost {
  postMessage(request: IncomingWorkerRequest, transfer: ArrayBuffer[]): void;
  terminate(): void | Promise<void>;
  setActive?(active: boolean): void;
}
export type IncomingWorkerFactory = (events: IncomingWorkerEvents) => IncomingWorkerHost | Promise<IncomingWorkerHost>;

export function isIncomingFailureCode(value: unknown): value is IncomingProcessingFailureCode {
  return typeof value === "string" && (FAILURE_CODES as readonly string[]).includes(value);
}

/** The collector owns exact buffers; no host-side copy can hide pooled neighbors. */
export function incomingInputTransfers(input: IncomingProcessingInput): ArrayBuffer[] {
  if (!input || (input.kind !== "gmail" && input.kind !== "mime") || !Array.isArray(input.chunks) || input.chunks.length > 4096) throw new IncomingProcessingError("input-limit");
  if (input.bodyFormat !== undefined && input.bodyFormat !== "parts") throw new IncomingProcessingError("input-limit");
  if (input.kind === "gmail" && (typeof input.expectedId !== "string" || !input.expectedId.trim())) throw new IncomingProcessingError("malformed-resource");
  if (input.kind === "mime" && input.profile !== undefined && input.profile !== "imap") throw new IncomingProcessingError("input-limit");
  const buffers = new Set<ArrayBuffer>();
  const cap = input.kind === "gmail" ? INCOMING_GMAIL_WIRE_BYTES : MAX_INCOMING_MIME_BYTES + 1;
  let bytes = 0;
  for (const chunk of input.chunks) {
    if (!(chunk instanceof Uint8Array) || !(chunk.buffer instanceof ArrayBuffer) || chunk.byteOffset !== 0 || chunk.byteLength !== chunk.buffer.byteLength) throw new IncomingProcessingError("input-limit");
    try { new Uint8Array(chunk.buffer, 0, 0); } catch { throw new IncomingProcessingError("input-limit"); }
    bytes += chunk.byteLength;
    if (bytes > cap) throw new IncomingProcessingError("input-limit");
    buffers.add(chunk.buffer);
  }
  return [...buffers];
}

function processingLimits(limits: IncomingProcessingLimits): IncomingProcessingLimits {
  const result: IncomingProcessingLimits = {};
  for (const key of ["maxResultTextCodeUnits", "maxResultMetadataCodeUnits"] as const) {
    const value = limits[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0) throw new IncomingProcessingError("input-limit");
    result[key] = value;
  }
  return result;
}

function canceled(): Error {
  const error = new Error("Incoming processing canceled");
  error.name = "AbortError";
  return error;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

interface WorkerSlot {
  incarnation: number;
  host?: IncomingWorkerHost;
  retiring: boolean;
  termination?: Promise<void>;
  retirementFailed?: boolean;
  restoring?: Promise<void>;
}
interface Job {
  id: number;
  slot: WorkerSlot;
  input?: IncomingProcessingInput;
  timer?: ReturnType<typeof setTimeout>;
  restoring?: boolean;
  signal: AbortSignal;
  abort(): void;
  resolve(result: IncomingProcessingResult): void;
  reject(error: Error): void;
}

export function createIncomingProcessor(factory: IncomingWorkerFactory, options: IncomingProcessorOptions = {}): IncomingProcessor {
  const limits = processingLimits(options);
  const jobTimeoutMs = options.jobTimeoutMs ?? 30_000;
  if (!Number.isInteger(jobTimeoutMs) || jobTimeoutMs < 1 || jobTimeoutMs > 2_147_483_647) throw new IncomingProcessingError("input-limit");
  const idleRetireMs = options.idleRetireMs;
  if (idleRetireMs !== undefined && (!Number.isInteger(idleRetireMs) || idleRetireMs < 1 || idleRetireMs > 2_147_483_647)) throw new IncomingProcessingError("input-limit");
  let incarnation = 0;
  let jobId = 0;
  let slot: WorkerSlot | undefined;
  let active: Job | undefined;
  let closed = false;
  let closing: Promise<void> | undefined;
  let idleEpisode: { promise: Promise<void>; resolve(): void; reject(error: Error): void } | undefined;
  const notifyIdle = () => {
    if (!idleEpisode) return;
    if (slot?.retirementFailed) {
      const waiting = idleEpisode;
      idleEpisode = undefined;
      waiting.reject(new IncomingProcessingError("worker-unavailable"));
    } else if (!active && !slot?.retiring) {
      const waiting = idleEpisode;
      idleEpisode = undefined;
      waiting.resolve();
    }
  };

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const busy = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
  };
  /** plan 338: workers ended for rest and still ending; close waits for them */
  const resting = new Set<Promise<void>>();
  /**
   * One timer once the worker has nothing to do; a job clears it. When it fires the worker is let go: no job is its,
   * the next starts a fresh one at once (never waiting on an ending, never "worker-busy"), its late messages are
   * another incarnation's, and an ending that fails is no fault of the processor's (it was serving fine).
   */
  const rest = () => {
    busy();
    const owned = slot;
    if (idleRetireMs === undefined || closed || active || !owned || owned.retiring) return;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (closed || active || slot !== owned || owned.retiring || owned.restoring || !owned.host) return;
      slot = undefined;
      owned.retiring = true;
      let ending: Promise<void>;
      try { ending = Promise.resolve(owned.host.terminate()).then(() => {}, () => {}); } catch { ending = Promise.resolve(); }
      resting.add(ending);
      void ending.then(() => resting.delete(ending));
    }, idleRetireMs);
    (idleTimer as { unref?: () => void }).unref?.();
  };

  const retire = (owned: WorkerSlot): Promise<void> => {
    owned.retiring = true;
    if (owned.termination) return owned.termination;
    // A canceled startup keeps its slot until the factory answers.
    if (!owned.host) return Promise.resolve();
    const clear = () => { if (slot === owned) slot = undefined; notifyIdle(); };
    const drained = () => owned.restoring ? owned.restoring.then(clear) : clear();
    try {
      const ending = owned.host.terminate();
      if (!ending) { const pending = drained(); return owned.termination = pending ?? Promise.resolve(); }
      owned.termination = ending.then(drained, () => { owned.retirementFailed = true; notifyIdle(); });
    } catch {
      owned.retirementFailed = true;
      owned.termination = Promise.resolve();
      notifyIdle();
    }
    return owned.termination;
  };
  const finish = (job: Job, result?: IncomingProcessingResult, error?: Error) => {
    if (active !== job) return;
    active = undefined;
    if (job.timer !== undefined) { clearTimeout(job.timer); job.timer = undefined; }
    job.input = undefined;
    job.signal.removeEventListener("abort", job.abort);
    if (!job.slot.retiring) job.slot.host?.setActive?.(false);
    if (error) job.reject(error);
    else job.resolve(result!);
    notifyIdle();
    rest();
  };
  const fault = (owned: WorkerSlot) => {
    if (slot !== owned || owned.retiring) return;
    // retired for its fault: no rest timer is left for it (second review #7)
    busy();
    const job = active;
    owned.retiring = true;
    if (job?.slot === owned) finish(job, undefined, new IncomingProcessingError("worker-fault"));
    void retire(owned);
  };
  const reply = (owned: WorkerSlot, value: unknown) => {
    if (slot === owned && !owned.retiring && record(value) && value.type === "fault" && value.code === "worker-fault") { fault(owned); return; }
    const job = active;
    if (slot !== owned || owned.retiring || !job || job.slot !== owned) return;
    if (!record(value)) { fault(owned); return; }
    if (!Number.isSafeInteger(value.incarnation) || !Number.isSafeInteger(value.job)) { fault(owned); return; }
    if (value.incarnation !== owned.incarnation || value.job !== job.id) return;
    if (job.signal.aborted) { job.abort(); return; }
    if (job.restoring) { fault(owned); return; }
    if (value.type === "error" && isIncomingFailureCode(value.code)) {
      const broken = value.code === "worker-fault" || value.code === "worker-unavailable" || value.code === "worker-timeout";
      if (broken) owned.retiring = true;
      finish(job, undefined, new IncomingProcessingError(value.code));
      if (broken) void retire(owned);
      return;
    }
    const result = value.result;
    if (value.type !== "result" || !record(result) || result.kind !== job.input?.kind || !record(result.message) || !Array.isArray(result.message.attachments) || (result.kind === "gmail" && !record(result.metadata))) { fault(owned); return; }
    const preparedTokens = result.message.preparedBodyTokens;
    if (preparedTokens !== undefined && (!Array.isArray(preparedTokens) || !preparedTokens.length || preparedTokens.some((part) => !(part instanceof Uint16Array) || !(part.buffer instanceof ArrayBuffer) || !part.length || part.length > INCOMING_TEXT_UNITS || part.byteOffset !== 0 || part.byteLength !== part.buffer.byteLength))) { fault(owned); return; }
    if (result.textParts !== undefined) {
      job.restoring = true;
      const restoring = restoreIncomingText(result as unknown as IncomingWireResult, () => {
        if (active !== job || owned.retiring || slot !== owned || job.signal.aborted) throw canceled();
      }, job.input?.bodyFormat === "parts").then((complete) => {
        if (active === job && !owned.retiring && slot === owned) finish(job, complete);
      }, () => { if (active === job) fault(owned); }).finally(() => { if (owned.restoring === restoring) owned.restoring = undefined; });
      owned.restoring = restoring;
    } else finish(job, result as unknown as IncomingProcessingResult);
  };
  const post = (job: Job) => {
    const owned = job.slot;
    if (active !== job || owned.retiring || !owned.host) return;
    if (job.signal.aborted) { job.abort(); return; }
    let transfer: ArrayBuffer[];
    try { transfer = incomingInputTransfers(job.input!); }
    catch (error) {
      finish(job, undefined, error instanceof IncomingProcessingError ? error : new IncomingProcessingError("input-limit"));
      return;
    }
    try {
      owned.host.setActive?.(true);
      owned.host.postMessage({ type: "process", incarnation: owned.incarnation, job: job.id, input: job.input!, limits }, transfer);
    } catch { fault(owned); }
  };
  const attach = (owned: WorkerSlot, host: IncomingWorkerHost) => {
    owned.host = host;
    if (closed || owned.retiring || slot !== owned) { void retire(owned); return; }
    if (active?.slot === owned) post(active);
  };
  const unavailable = (owned: WorkerSlot) => {
    if (slot !== owned) return;
    slot = undefined;
    if (active?.slot === owned) finish(active, undefined, new IncomingProcessingError("worker-unavailable"));
    notifyIdle();
  };

  return {
    async run(input, signal) {
      if (signal.aborted) throw canceled();
      if (closed) throw new IncomingProcessingError("worker-closed");
      if (active || slot?.retiring) throw new IncomingProcessingError(slot?.retirementFailed ? "worker-unavailable" : "worker-busy");
      incomingInputTransfers(input);
      const projected: IncomingProcessingInput = input.kind === "gmail"
        ? { kind: "gmail", expectedId: input.expectedId, ...(input.bodyFormat && { bodyFormat: input.bodyFormat }), chunks: [...input.chunks] }
        : { kind: "mime", ...(input.profile && { profile: input.profile }), ...(input.bodyFormat && { bodyFormat: input.bodyFormat }), chunks: [...input.chunks] };
      // a job: the idle timer goes (a refusal above leaves it, so an idle worker still retires)
      busy();
      const owned = slot ?? { incarnation: ++incarnation, retiring: false };
      const fresh = slot === undefined;
      slot = owned;
      return new Promise<IncomingProcessingResult>((resolve, reject) => {
        const job: Job = {
          id: ++jobId, slot: owned, input: projected, signal, resolve, reject,
          abort: () => {
            if (active !== job) return;
            owned.retiring = true;
            finish(job, undefined, canceled());
            void retire(owned);
          },
        };
        active = job;
        job.timer = setTimeout(() => {
          if (active !== job) return;
          owned.retiring = true;
          finish(job, undefined, new IncomingProcessingError("worker-timeout"));
          void retire(owned);
        }, jobTimeoutMs);
        signal.addEventListener("abort", job.abort, { once: true });
        if (signal.aborted) { job.abort(); return; }
        if (!fresh) { post(job); return; }
        try {
          const started = factory({ message: (value) => reply(owned, value), fault: () => fault(owned) });
          if (started instanceof Promise) void started.then((host) => attach(owned, host), () => unavailable(owned));
          else attach(owned, started);
        } catch { unavailable(owned); }
      });
    },
    whenIdle() {
      if (slot?.retirementFailed) return Promise.reject(new IncomingProcessingError("worker-unavailable"));
      if (!active && !slot?.retiring) return Promise.resolve();
      if (!idleEpisode) {
        let resolve!: () => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
        idleEpisode = { promise, resolve, reject };
      }
      return idleEpisode.promise;
    },
    close() {
      busy();
      if (closing) return closing;
      closed = true;
      if (slot) slot.retiring = true;
      if (active) finish(active, undefined, new IncomingProcessingError("worker-closed"));
      const owned = slot;
      closing = (owned ? retire(owned) : Promise.resolve()).then(async () => {
        await Promise.all(resting);
        if (owned?.retirementFailed) throw new IncomingProcessingError("worker-unavailable");
      });
      return closing;
    },
  };
}



/**
 * Exact UTF-16 units as a string (a lone surrogate kept, where TextDecoder would replace it), a few thousand units a
 * call: spreading a whole part's 32,768 as arguments cost ten times as much and held the loop past a frame
 */
function unitsText(units: Uint16Array): string {
  let text = "";
  for (let at = 0; at < units.length; at += 8192) text += String.fromCharCode.apply(null, units.subarray(at, at + 8192) as unknown as number[]);
  return text;
}

async function restoreIncomingText(result: IncomingWireResult, check: () => void, preserveParts = false): Promise<IncomingProcessingResult> {
  const fields = result.textParts!;
  if (!record(fields) || Object.keys(fields).some((key) => key !== "text" && key !== "html")) throw new IncomingProcessingError("worker-fault");
  // a macrotask between parts: a MessageChannel's where there is one (no 4 ms clamp), a timer's on the phone, whose
  // React Native has none (plan 376, Astra's review of step 2, 5)
  const channel = typeof MessageChannel === "function" ? new MessageChannel() : undefined;
  const nextTask = () => new Promise<void>((resolve) => {
    if (!channel) { setTimeout(resolve, 0); return; }
    (channel.port1 as typeof channel.port1 & { onmessage: (() => void) | null }).onmessage = () => resolve();
    channel.port2.postMessage(0);
  });
  let complete = false;
  try {
    for (const field of ["text", "html"] as const) {
      const parts = fields[field];
      if (parts === undefined) continue;
      if (!Array.isArray(parts) || !parts.length || result.message[field] !== null) throw new IncomingProcessingError("worker-fault");
      const levels: (string | undefined)[] = [];
      const decoded: string[] = [];
      for (let index = 0; index < parts.length; index++) {
        check();
        const part = parts[index]!;
        if (!(part instanceof Uint16Array) || !(part.buffer instanceof ArrayBuffer) || !part.length || part.length > INCOMING_TEXT_UNITS || part.byteOffset !== 0 || part.byteLength !== part.buffer.byteLength) throw new IncomingProcessingError("worker-fault");
        let text = unitsText(part), level = 0;
        if (preserveParts) decoded.push(text);
        else {
          while (levels[level] !== undefined) { text = levels[level]! + text; levels[level] = undefined; level++; }
          levels[level] = text;
        }
        parts[index] = new Uint16Array(0);
        await nextTask();
      }
      parts.length = 0;
      let text = "";
      for (let level = levels.length - 1; level >= 0; level--) if (levels[level] !== undefined) text += levels[level];
      if (preserveParts) (result.message.bodyParts ??= {})[field] = decoded;
      else result.message[field] = text;
    }
    check();
    delete result.textParts;
    complete = true;
    return result;
  } finally {
    if (!complete && result.message.bodyParts) { for (const parts of Object.values(result.message.bodyParts)) parts.length = 0; delete result.message.bodyParts; }
    for (const field of ["text", "html"] as const) if (Array.isArray(fields[field])) fields[field]!.length = 0;
    channel?.port1.close(); channel?.port2.close();
  }
}
