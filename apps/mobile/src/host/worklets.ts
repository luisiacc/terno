import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime, type WorkletRuntime } from "react-native-worklets";
import { TernoText } from "terno-text";
import type { WorkerGlobal } from "../../worker/serve";
import { WORKER_BUNDLES, WORKER_LOADER } from "./worker-bundles";
import type { OpenWorker } from "./worker-port";

type RuntimeGlobal = { eval(source: string): unknown; __ternoInflate?: (bytes: Uint8Array) => string; __ternoWorker?: WorkerGlobal; __ternoTextDecoder?: object };

/** base64's bytes, on the runtime's thread (it has no atob) */
function fromBase64(text: string): Uint8Array {
  "worklet";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const values = new Uint8Array(128);
  for (let i = 0; i < alphabet.length; i++) values[alphabet.charCodeAt(i)] = i;
  let length = text.length;
  while (length > 0 && text[length - 1] === "=") length--;
  const out = new Uint8Array((length * 3) >> 2);
  for (let i = 0, at = 0; i < length; i += 4) {
    const n = (values[text.charCodeAt(i)]! << 18) | (values[text.charCodeAt(i + 1)]! << 12) | (values[text.charCodeAt(i + 2)]! << 6) | values[text.charCodeAt(i + 3)]!;
    out[at++] = n >> 16;
    if (at < out.length) out[at++] = (n >> 8) & 255;
    if (at < out.length) out[at++] = n & 255;
  }
  return out;
}

/**
 * The loader's text: esbuild writes ASCII. Not TextDecoder: the worklets Babel plugin captures a global it doesn't
 * know from the screens' runtime, and that copy can't be called here (measured: "undefined is not a function").
 */
function ascii(bytes: Uint8Array): string {
  "worklet";
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192) as unknown as number[]);
  return text;
}

/**
 * Plan 376 step 5: a worker bundle in a worklet runtime of its own (react-native-worklets 0.13, without its bundle mode).
 * The runtime is made when a job first needs it; the loader and then the bundle are evaluated there by a scheduled call
 * (never in `initializer`, which runs on the caller's thread), opened from gzip on that thread. Messages go in with
 * `scheduleOnRuntime` and come back with `scheduleOnRN`. In a release build an error that escapes a worklet ends the
 * app, so every call in and every reply out is guarded: a failure is a `{ fault: true }` reply. The worklets here name
 * no global beyond the plugin's own list (globalThis, String, Uint8Array): the bundles reach the runtime's own.
 */
export const openWorklet: OpenWorker = (bundle, reply) => {
  // let go on close: the runtime holds `back`, and `back` this scope (Astra's review of step 5, 1)
  let runtime: WorkletRuntime | null = createWorkletRuntime({ name: `terno-${bundle}`, enableNetworking: false });
  let heard: ((value: unknown) => void) | null = reply;
  const back = (value: unknown) => heard?.(value);
  // the mail's parse decodes every charset (plan 384 §2): terno-text's decoder, a host object holding no runtime, which
  // worklets passes by reference; the loader puts TextDecoder over it
  const decoder = bundle === "incoming" ? TernoText.decoder() : null;
  scheduleOnRuntime(
    runtime,
    (loader: string, source: string, text: object | null) => {
      "worklet";
      const g = globalThis as unknown as RuntimeGlobal;
      try {
        if (text) g.__ternoTextDecoder = text;
        // indirect: the bundles run in the runtime's global scope
        (0, g.eval)(ascii(fromBase64(loader)));
        (0, g.eval)(g.__ternoInflate!(fromBase64(source)));
        g.__ternoWorker!.start((value) => {
          try {
            scheduleOnRN(back, value);
          } catch {
            scheduleOnRN(back, { fault: true });
          }
        });
      } catch {
        scheduleOnRN(back, { fault: true });
      }
    },
    WORKER_LOADER,
    WORKER_BUNDLES[bundle],
    decoder,
  );
  return {
    close() {
      heard = null;
      runtime = null;
    },
    post: (value) => {
      if (!runtime) return;
      scheduleOnRuntime(
        runtime,
        (message: unknown) => {
          "worklet";
          try {
            (globalThis as unknown as RuntimeGlobal).__ternoWorker!.message(message);
          } catch {
            scheduleOnRN(back, { fault: true });
          }
        },
        value,
      );
    },
  };
};
