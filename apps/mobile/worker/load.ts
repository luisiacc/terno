/**
 * Plan 376 step 5: evaluated first in every worker runtime. It gives the runtime what the worker bundles use and a
 * worklet runtime lacks (measured at terno://dev/runtime: no URL, Blob, structuredClone, AbortController, DOMException,
 * streams, events, or Intl's plural, segmenter, locale and list services), each only where it's missing:
 * - URL and URLSearchParams, Expo's own (the screens' thread has the same): the parse keeps a List-Unsubscribe link only
 *   if it parses as https;
 * - Blob, bytes only: postal-mime joins a part's decoded chunks in one.
 * The parse calls nothing else on the list (the catalog's plurals only format messages). Then it opens the gzipped
 * bundles, on the runtime's own thread.
 *
 * In the incoming runtime, `TextDecoder` for every charset mail comes in, over terno-text's decoder (plan 384 §2), which
 * the runtime is handed before this runs.
 */
import { gunzipSync, strFromU8 } from "fflate";
import { URL, URLSearchParams } from "whatwg-url-minimum";
import { makeTextDecoder, type DecoderClass, type NativeDecoder } from "../src/host/text-decoder";
import { BytesBlob } from "./blob";

const g = globalThis as Record<string, unknown>;
const give = (name: string, value: unknown) => {
  if (typeof g[name] === "undefined") g[name] = value;
};
give("URL", URL);
give("URLSearchParams", URLSearchParams);
give("Blob", BytesBlob);
if (g.__ternoTextDecoder) g.TextDecoder = makeTextDecoder(g.TextDecoder as DecoderClass, g.__ternoTextDecoder as NativeDecoder);
g.__ternoInflate = (bytes: Uint8Array) => strFromU8(gunzipSync(bytes));
