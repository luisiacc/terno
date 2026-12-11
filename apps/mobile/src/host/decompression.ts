import { Gunzip, Inflate, Unzlib } from "fflate";

/**
 * Plan 376, Astra's review of step 2 (8): `DecompressionStream` for an engine with none, on fflate, so the shared Gmail
 * check looks inside a .tgz on the phone as on the desktop (`gunzip` in @terno/core's gmail-blocked.ts). The input is
 * fed a slice at a time and the thread let go after each run of output, so a reader that stops at its bound (the
 * check's 32 MB) cancels a gzip bomb within a slice of it rather than after all of it: once cancelled, the next output
 * fails to enqueue and the decoding ends.
 */

type Format = "gzip" | "deflate" | "deflate-raw";
interface Decoder {
  ondata: (chunk: Uint8Array, final: boolean) => void;
  push(chunk: Uint8Array, final?: boolean): void;
}
const DECODERS: Record<Format, new () => Decoder> = { gzip: Gunzip, deflate: Unzlib, "deflate-raw": Inflate };

/** Input fed at once: deflate expands at most ~1,032 times, so a slice makes at most ~1 MB */
const INPUT_SLICE = 1024;
/** Output between turns of the thread, for the reader to read and, past its bound, cancel */
const OUTPUT_RUN = 256 * 1024;
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function bytesOf(chunk: unknown): Uint8Array {
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  if (ArrayBuffer.isView(chunk)) return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  throw new TypeError("DecompressionStream takes bytes");
}

export function installDecompression(scope: { DecompressionStream?: unknown; TransformStream?: typeof TransformStream }): void {
  const Transform = scope.TransformStream;
  if (scope.DecompressionStream || !Transform) return;
  class DecompressionStream extends Transform<BufferSource, Uint8Array> {
    constructor(format: Format) {
      const Decoder = DECODERS[format];
      if (!Decoder) throw new TypeError(`unsupported compression format: ${String(format)}`);
      const decoder = new Decoder();
      let produced = 0;
      let ended = false;
      let output: TransformStreamDefaultController<Uint8Array> | undefined;
      decoder.ondata = (chunk, final) => {
        if (final) ended = true;
        if (!chunk.length) return;
        produced += chunk.length;
        output!.enqueue(chunk);
      };
      super({
        start(controller) {
          output = controller;
        },
        async transform(chunk) {
          if (ended) throw new TypeError("data after the end of the compressed stream");
          const input = bytesOf(chunk);
          for (let at = 0; at < input.length; at += INPUT_SLICE) {
            decoder.push(input.subarray(at, at + INPUT_SLICE));
            if (produced >= OUTPUT_RUN) {
              produced = 0;
              await nextTask();
            }
          }
        },
        flush() {
          if (!ended) decoder.push(new Uint8Array(0), true);
          if (!ended) throw new TypeError("the compressed stream ended early");
        },
      });
    }
  }
  scope.DecompressionStream = DecompressionStream;
}
