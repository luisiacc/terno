import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { BODY_PART_UNITS } from "./body-parts";
import { bodyPreparationWorkerMain, type PreparationScope } from "./body-preparation-worker";

export { bodyPreparationWorkerMain } from "./body-preparation-worker";

const unavailable = () => new RpcError("UNAVAILABLE", L("errors.mail.processingBusy"));

export interface BodyPreparationWorker {
  post(value: unknown, transfer: ArrayBuffer[]): void;
  terminate(): Promise<void>;
}
export type BodyPreparationFactory = (message: (value: unknown) => void, failure: () => void) => BodyPreparationWorker;

export function browserBodyPreparationFactory(message: (value: unknown) => void, failure: () => void): BodyPreparationWorker {
  // The platform owns the browser APIs; the store package also typechecks without DOM ambient types.
  const host = globalThis as unknown as { Blob: new (parts: string[], options: { type: string }) => unknown; URL: { createObjectURL(blob: unknown): string; revokeObjectURL(url: string): void }; Worker: new (url: string) => { onmessage: ((event: { data: unknown }) => void) | null; onerror: (() => void) | null; postMessage(value: unknown, transfer: ArrayBuffer[]): void; terminate(): void } };
  const url = host.URL.createObjectURL(new host.Blob([`(${bodyPreparationWorkerMain.toString()})()`], { type: "text/javascript" }));
  const worker = new host.Worker(url);
  host.URL.revokeObjectURL(url);
  worker.onmessage = (event) => message(event.data); worker.onerror = failure;
  return { post: (value, transfer) => worker.postMessage(value, transfer), async terminate() { worker.terminate(); } };
}

/**
 * Plan 376: the same preparation where there are no workers (the phone, until its worklet runtime): it runs on the
 * caller's thread, every message a macrotask away, so a long body's work is cut where the worker's would be.
 */
export function inThreadBodyPreparationFactory(message: (value: unknown) => void, failure: () => void): BodyPreparationWorker {
  let ended = false;
  const later = (work: () => void) => setTimeout(() => {
    if (ended) return;
    try { work(); } catch { ended = true; failure(); }
  }, 0);
  const scope: PreparationScope = { onmessage: null, postMessage: (value) => later(() => message(value)) };
  bodyPreparationWorkerMain(scope);
  return {
    post: (value) => later(() => scope.onmessage?.({ data: value as { type: string; value?: Uint16Array } })),
    async terminate() { ended = true; },
  };
}

/** Parent work and transport are one exact UTF16 part per turn; normalization stays off-thread. */
export async function* prepareBodyTokens(text: string | readonly string[], yieldTo: () => Promise<void>, factory: BodyPreparationFactory, check?: () => void): AsyncGenerator<Uint16Array> {
  let waiting: { resolve(value: { type: string; value?: Uint16Array }): void; reject(error: Error): void } | undefined;
  let pending: { type: string; value?: Uint16Array } | undefined, failed = false;
  const fault = () => { failed = true; waiting?.reject(unavailable()); waiting = undefined; };
  const worker = factory((value) => {
    if (!value || typeof value !== "object" || !("type" in value) || typeof value.type !== "string") { fault(); return; }
    const reply = value as { type: string; value?: Uint16Array };
    if (reply.type === "fault" || pending) { fault(); return; }
    if (waiting) { const next = waiting; waiting = undefined; next.resolve(reply); } else pending = reply;
  }, fault);
  const next = async () => {
    if (failed) throw unavailable();
    if (pending) { const reply = pending; pending = undefined; return reply; }
    return new Promise<{ type: string; value?: Uint16Array }>((resolve, reject) => {
      const timer = setTimeout(() => { failed = true; waiting = undefined; reject(unavailable()); }, 30000);
      waiting = { resolve: (reply) => { clearTimeout(timer); resolve(reply); }, reject: (error) => { clearTimeout(timer); reject(error); } };
    });
  };
  try {
    const chunks = typeof text === "string" ? (function* () { for (let start = 0; start < text.length; start += BODY_PART_UNITS) yield text.slice(start, start + BODY_PART_UNITS); })() : text;
    for (const chunk of chunks) {
      check?.();
      if (chunk.length > BODY_PART_UNITS) throw new Error("Body preparation part exceeds its storage unit");
      const part = new Uint16Array(chunk.length);
      for (let i = 0; i < part.length; i++) part[i] = chunk.charCodeAt(i);
      worker.post({ type: "part", value: part }, [part.buffer]);
      if ((await next()).type !== "ack") throw unavailable();
      await yieldTo();
    }
    worker.post({ type: "end" }, []);
    for (;;) {
      check?.();
      const reply = await next();
      if (reply.type === "done") return;
      const part = reply.value;
      if (reply.type !== "tokens" || !(part instanceof Uint16Array) || !part.length || part.length > BODY_PART_UNITS || part.byteOffset || part.byteLength !== part.buffer.byteLength) throw unavailable();
      yield part;
      check?.();
      worker.post({ type: "ack" }, []);
    }
  } finally { await worker.terminate(); }
}
