import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { RecognizerEvent } from "@terno/core/speech";
import { expect, it } from "vitest";
import { TinyAsr } from "./engine";

const here = (f: string) => readFileSync(new URL(f, import.meta.url));
const wasm = () => new Uint8Array(here("./tinyasr.wasm")).buffer as ArrayBuffer;
const vad = () => new Uint8Array(here("./silero-vad.onnx"));

it("a file that isn't a model is refused, not run (plan 587)", async () => {
  await expect(TinyAsr.open({ wasm: wasm(), vad: vad(), model: new Uint8Array(1000), language: "en", names: [] })).rejects.toThrow("couldn't be read");
});

/**
 * The real model on a real voice, where someone has both: TERNO_TINYASR_PACK (a downloaded .tzf.gz) and TERNO_TINYASR_CLIP
 * (32-bit float samples, 16 kHz mono), with the words it should hold in TERNO_TINYASR_WORDS.
 */
const { TERNO_TINYASR_PACK: pack, TERNO_TINYASR_CLIP: clip, TERNO_TINYASR_WORDS: words = "", TERNO_TINYASR_LANGUAGE: language = "en" } = process.env;
it.skipIf(!pack || !clip || !existsSync(pack) || !existsSync(clip))("hears a real clip", async () => {
  const engine = await TinyAsr.open({ wasm: wasm(), vad: vad(), model: new Uint8Array(gunzipSync(readFileSync(pack!))), language, names: [] });
  const bytes = readFileSync(clip!);
  const samples = new Float32Array(new Uint8Array(bytes).buffer, 0, Math.floor(bytes.length / 4));
  const events: RecognizerEvent[] = [];
  for (let i = 0; i < samples.length; i += 1600) events.push(...engine.push(samples.slice(i, i + 1600)));
  events.push(...engine.finish());
  const said = events.flatMap((e) => (e.type === "final" ? [e.text] : [])).join(" ").toLowerCase();
  for (const w of words.toLowerCase().split(" ").filter(Boolean)) expect(said).toContain(w);
  expect(events.some((e) => e.type === "partial")).toBe(true);
  expect(events.at(-1)).toEqual({ type: "done" });
});
