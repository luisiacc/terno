import type { RecognizerEvent } from "@terno/core/speech";

/**
 * Plan 587: TinyASR's WebAssembly engine (Telegram's, Apache 2.0: LICENSE beside this) for one live session. Its interface
 * is include/tinyasr.h's; its only import is a clock. Apart from the worker, so it's tested in Node.
 */
interface Exports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_load(model: number, modelLen: number, vad: number, vadLen: number, err: number, errLen: number): number;
  tinyasr_clock(): number;
  tinyasr_session_new(model: number, lang: number, clock: number, beam: number, lowCpu: number, err: number, errLen: number): number;
  tinyasr_session_set_context(session: number, title: number, description: number, caption: number, score: number): void;
  tinyasr_session_push(session: number, samples: number, n: number): number;
  tinyasr_session_finish(session: number): number;
}

interface Word {
  text: string;
}
type EngineEvent = { type: "commit" | "replace"; words: Word[] } | { type: "partial"; open?: Word[]; tail?: Word[] } | { type: "eou" };

const ERROR = 512;
/** scripts written without spaces between words */
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** The engine's words as text. A sentence it takes for unfinished ends "...": nobody said that. */
export function wordsText(words: readonly Word[]): string {
  let text = "";
  for (const { text: word } of words) text += (text && !(UNSPACED.test(word) && UNSPACED.test(text.slice(-1))) ? " " : "") + word;
  return text.replace(/(\.\.\.|…)$/, "");
}

export class TinyAsr {
  private constructor(
    private readonly x: Exports,
    private readonly session: number,
  ) {}

  static async open(o: { wasm: BufferSource; model: Uint8Array; vad: Uint8Array; language: string; names: readonly string[] }): Promise<TinyAsr> {
    const { instance } = await WebAssembly.instantiate(o.wasm, { env: { now: () => performance.now() / 1000 } });
    const x = instance.exports as unknown as Exports;
    const put = (bytes: Uint8Array): [number, number] => {
      const p = x.tinyasr_alloc(bytes.length);
      new Uint8Array(x.memory.buffer).set(bytes, p);
      return [p, bytes.length];
    };
    const word = (text: string) => put(new TextEncoder().encode(`${text}\0`));
    const err = x.tinyasr_alloc(ERROR);
    const model = put(o.model);
    const vad = put(o.vad);
    const loaded = x.tinyasr_load(...model, ...vad, err, ERROR);
    // it keeps its own copy, unpacked
    x.tinyasr_dealloc(...model);
    x.tinyasr_dealloc(...vad);
    if (!loaded) throw new Error("the speech model couldn't be read");
    const session = x.tinyasr_session_new(loaded, word(o.language)[0], x.tinyasr_clock(), 0, 0, err, ERROR);
    if (!session) throw new Error("the speech model has no such language");
    if (o.names.length) x.tinyasr_session_set_context(session, word(o.names.join(", "))[0], 0, 0, 0);
    return new TinyAsr(x, session);
  }

  push(samples: Float32Array): RecognizerEvent[] {
    const bytes = samples.length * 4;
    const p = this.x.tinyasr_alloc(bytes);
    new Float32Array(this.x.memory.buffer, p, samples.length).set(samples);
    const events = this.read(this.x.tinyasr_session_push(this.session, p, samples.length));
    this.x.tinyasr_dealloc(p, bytes);
    return events;
  }

  finish(): RecognizerEvent[] {
    return [...this.read(this.x.tinyasr_session_finish(this.session)), { type: "done" }];
  }

  private read(p: number): RecognizerEvent[] {
    const memory = new Uint8Array(this.x.memory.buffer);
    let end = p;
    while (memory[end]) end++;
    const out: RecognizerEvent[] = [];
    for (const e of JSON.parse(new TextDecoder().decode(memory.slice(p, end))) as EngineEvent[]) {
      if (e.type === "commit" && e.words.length) out.push({ type: "final", text: wordsText(e.words) });
      else if (e.type === "partial") out.push({ type: "partial", text: wordsText([...(e.open ?? []), ...(e.tail ?? [])]) });
    }
    return out;
  }
}
