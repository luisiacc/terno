/** Plan 587: TinyASR off the page's thread: made for one dictation and gone with it, model and all. */
import type { RecognizerEvent } from "@terno/core/speech";
import { TinyAsr } from "./engine";
import vadUrl from "./silero-vad.onnx?url";
import wasmUrl from "./tinyasr.wasm?url";

export type TinyRequest = { type: "open"; pack: ArrayBuffer; language: string; names: string[] } | { type: "samples"; samples: Float32Array } | { type: "finish" };

const scope = self as unknown as { postMessage(e: RecognizerEvent): void; onmessage: ((e: MessageEvent<TinyRequest>) => void) | null };
const bytes = async (url: string) => (await fetch(url)).arrayBuffer();
const unpack = async (pack: ArrayBuffer) => new Uint8Array(await new Response(new Blob([pack]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

let engine: Promise<TinyAsr> | null = null;
let failed = false;
/** one after another, whatever the opening takes */
let turn: Promise<void> = Promise.resolve();

const then = (step: () => Promise<RecognizerEvent[]>) => {
  turn = turn.then(async () => {
    if (failed) return;
    try {
      for (const event of await step()) scope.postMessage(event);
    } catch {
      failed = true;
      scope.postMessage({ type: "error", code: "recognizer" });
    }
  });
};

scope.onmessage = ({ data }) => {
  if (data.type === "open") {
    engine = Promise.all([bytes(wasmUrl), bytes(vadUrl), unpack(data.pack)]).then(([wasm, vad, model]) => TinyAsr.open({ wasm, vad: new Uint8Array(vad), model, language: data.language, names: data.names }));
    then(async () => (await engine, [{ type: "ready" }]));
  } else if (data.type === "samples") then(async () => (await engine)!.push(data.samples));
  else then(async () => (await engine)!.finish());
};
