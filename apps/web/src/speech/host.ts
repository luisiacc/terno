import { SPEECH_PACKS, speechPack, speechPackFile, speechPackUrl, type DesktopSpeech, type SpeechPack, type SpeechPackResult } from "@terno/core/speech";
import vadUrl from "./tinyasr/silero-vad.onnx?url";
import wasmUrl from "./tinyasr/tinyasr.wasm?url";

/**
 * Plan 587: where the models are kept and who fetches them: main on the desktop (its page reaches nothing), the page
 * itself in a browser, where the models sit in Cache Storage. A name of its own, not `terno-…`: the service worker
 * drops those with each new build.
 */
const CACHE = "speech-models";

const place = (p: SpeechPack) => `/speech-models/${speechPackFile(p)}`;
const downloads = new Map<string, AbortController>();
const progress = new Set<(id: string, received: number) => void>();

async function download(p: SpeechPack, abort: AbortController): Promise<SpeechPackResult> {
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  try {
    const res = await fetch(speechPackUrl(p), { signal: abort.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok || !res.body) return "offline";
    const reader = res.body.getReader();
    for (;;) {
      const piece = await reader.read();
      if (piece.done) break;
      received += piece.value.byteLength;
      if (received > p.bytes) {
        abort.abort();
        return "damaged";
      }
      pieces.push(piece.value);
      for (const tell of progress) tell(p.id, received);
    }
  } catch {
    return abort.signal.aborted ? "cancelled" : "offline";
  }
  if (received < p.bytes) return "offline";
  const file = await new Blob(pieces).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", file));
  if (Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") !== p.sha256) return "damaged";
  try {
    // what runs it, too: the service worker keeps them, so it works offline from now on
    // (put by hand: a page still under an older build's worker has nobody to keep them)
    const engine = await Promise.all([wasmUrl, vadUrl].map((url) => fetch(url).catch(() => null)));
    if (!engine.every((r) => r?.ok)) return "offline";
    const kept = await caches.open("speech-engine");
    await Promise.all([wasmUrl, vadUrl].map((url, i) => kept.put(url, engine[i]!)));
    await (await caches.open(CACHE)).put(place(p), new Response(file));
    return "done";
  } catch (e) {
    return (e as { name?: string }).name === "QuotaExceededError" ? "space" : "failed";
  }
}

const browserSpeech: DesktopSpeech = {
  async packs() {
    if (typeof caches === "undefined") return [];
    const cache = await caches.open(CACHE);
    const kept = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
    return SPEECH_PACKS.filter((p) => kept.has(place(p))).map((p) => p.id);
  },
  async get(id) {
    const p = speechPack(id);
    if (!p || typeof caches === "undefined" || downloads.has(id)) return "failed";
    const abort = new AbortController();
    downloads.set(id, abort);
    return download(p, abort).finally(() => downloads.delete(id));
  },
  cancel: (id) => downloads.get(id)?.abort(),
  async remove(id) {
    const p = speechPack(id);
    return !!p && (await caches.open(CACHE)).delete(place(p));
  },
  async read(id) {
    const p = speechPack(id);
    const kept = p && (await (await caches.open(CACHE)).match(place(p)));
    return kept ? kept.arrayBuffer() : null;
  },
  onProgress(listener) {
    progress.add(listener);
    return () => progress.delete(listener);
  },
  // the browser asks as the microphone opens, and has the switch in its own address bar
  microphone: async () => "granted",
  openMicrophoneSettings: async () => false,
  appleLanguages: async () => [],
  appleStart: async () => false,
  appleAudio: () => {},
  appleFinish: () => {},
  appleCancel: () => {},
  onApple: () => () => {},
};

export const speechHost = (): DesktopSpeech => window.ternoDesktop?.speech ?? browserSpeech;
