import type { DesktopSpeech, RecognizerEvent } from "@terno/core/speech";
import { pcm16 } from "./microphone";
import type { TinyRequest } from "./tinyasr/worker";

/** Plan 587: what turns samples into words, whichever it is. Samples may come before it's `ready`: they wait. */
export interface Recognizer {
  push(samples: Float32Array): void;
  /** the last words, then `done` */
  finish(): void;
  /** gone at once, nothing more said */
  cancel(): void;
}

export interface RecognizerOptions {
  language: string;
  names: string[];
  on: (event: RecognizerEvent) => void;
}

/** TinyASR, in a worker of its own. `read`: the pack, from the disk. */
export function tinyRecognizer(read: () => Promise<ArrayBuffer | null>, { language, names, on }: RecognizerOptions): Recognizer {
  const worker = new Worker(new URL("./tinyasr/worker.ts", import.meta.url), { type: "module", name: "terno-speech" });
  const tell = (m: TinyRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
  let over = false;
  const end = () => {
    over = true;
    worker.terminate();
  };
  const say = (event: RecognizerEvent) => {
    if (over) return;
    if (event.type === "done" || event.type === "error") end();
    on(event);
  };
  worker.onmessage = (e: MessageEvent<RecognizerEvent>) => say(e.data);
  worker.onerror = () => say({ type: "error", code: "recognizer" });
  // said while the model is read from the disk: after it
  let waiting: TinyRequest[] | null = [];
  const send = (m: TinyRequest) => {
    if (over) return;
    if (waiting) waiting.push(m);
    else tell(m, m.type === "samples" ? [m.samples.buffer] : []);
  };
  void read().then(
    (pack) => {
      if (over) return;
      if (!pack) return say({ type: "error", code: "model" });
      tell({ type: "open", pack, language, names }, [pack]);
      const held = waiting ?? [];
      waiting = null;
      held.forEach(send);
    },
    () => say({ type: "error", code: "model" }),
  );
  return { push: (samples) => send({ type: "samples", samples }), finish: () => send({ type: "finish" }), cancel: end };
}

let runs = 0;

/** Apple's, which main runs. */
export function appleRecognizer(host: Pick<DesktopSpeech, "appleStart" | "appleAudio" | "appleFinish" | "appleCancel" | "onApple">, { language, names, on }: RecognizerOptions): Recognizer {
  const run = ++runs;
  let over = false;
  const say = (event: RecognizerEvent) => {
    if (over) return;
    if (event.type === "done" || event.type === "error") end();
    on(event);
  };
  const off = host.onApple((id, event) => id === run && say(event));
  const end = () => {
    over = true;
    off();
  };
  let started = false;
  let waiting: ArrayBuffer[] = [];
  let finished = false;
  void host.appleStart(run, language, names).then(
    (ok) => {
      if (over) return ok ? host.appleCancel(run) : undefined;
      if (!ok) return say({ type: "error", code: "unavailable" });
      started = true;
      for (const samples of waiting) host.appleAudio(run, samples);
      waiting = [];
      if (finished) host.appleFinish(run);
    },
    () => say({ type: "error", code: "recognizer" }),
  );
  return {
    push(samples) {
      if (over) return;
      if (started) host.appleAudio(run, pcm16(samples));
      else waiting.push(pcm16(samples));
    },
    finish() {
      finished = true;
      if (started && !over) host.appleFinish(run);
    },
    cancel() {
      if (over) return;
      end();
      if (started) host.appleCancel(run);
    },
  };
}
