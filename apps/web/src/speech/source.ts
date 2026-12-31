import type { SpeechEndReason, SpeechEvents, SpeechPermission, SpeechSource, SpeechSubscription } from "@terno/client/dictation";
import type { RecognizerEvent } from "@terno/core/speech";
import { loudness, microphoneError, type Microphone, type MicrophoneEvents } from "./microphone";
import type { Recognizer, RecognizerOptions } from "./recognizers";

/**
 * Plan 587: this computer's microphone and the chosen model as the `SpeechSource` a `DictationSession` listens to (the
 * phone's module is another). `start` resolves once the microphone is open: a model still loading gets what was said
 * meanwhile. A minute without a word ends it, so a microphone forgotten open closes.
 */
export const SILENCE_MS = 60_000;

export interface SourceDeps {
  permission(): Promise<SpeechPermission>;
  /** `device`: that one or none (microphones.ts); without it, the one picked */
  microphone(events: MicrophoneEvents, signal: AbortSignal, device?: string): Promise<Microphone>;
  recognizer(options: RecognizerOptions): Recognizer;
}

/** Trimmed; a mark with no word (Apple's writes "." for a silence) is nothing said. */
const wordsIn = (text: string): string => (/[\p{L}\p{N}]/u.test(text) ? text.trim() : "");

interface Run {
  session: number;
  phrase: number;
  recognizer: Recognizer;
  microphone: Microphone | null;
  /** microphones are numbered as they're asked for: the one heard, and the last one asked for */
  heard: number;
  asked: number;
  /** one taking another's place: what it hears waits until the old one's last samples are in */
  turning: { to: number; held: Float32Array[]; done: Promise<void> } | null;
  /** ends an opening microphone */
  opening: AbortController;
  reason: SpeechEndReason;
  stopping: boolean;
  ready: boolean;
}

export class ComputerSpeech implements SpeechSource {
  private run: Run | null = null;
  private silence: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners: { [E in keyof SpeechEvents]: Set<SpeechEvents[E]> } = { partial: new Set(), final: new Set(), level: new Set(), end: new Set(), error: new Set() };

  constructor(private readonly deps: SourceDeps) {}

  /** the model has loaded: what's said now comes back at once */
  get ready(): boolean {
    return this.run?.ready ?? false;
  }

  available(): Promise<boolean> {
    return Promise.resolve(true);
  }

  permission(): Promise<SpeechPermission> {
    return this.deps.permission();
  }

  request(): Promise<SpeechPermission> {
    return this.deps.permission();
  }

  async start(session: number, language: string, names: string[]): Promise<void> {
    if (this.run) this.close("cancelled");
    const run: Run = { session, phrase: 1, microphone: null, heard: 1, asked: 1, turning: null, opening: new AbortController(), reason: "stopped", stopping: false, ready: false, recognizer: null! };
    this.run = run;
    // the model loads while the microphone opens
    run.recognizer = this.deps.recognizer({ language, names, on: (event) => this.run === run && this.heard(run, event) });
    let microphone: Microphone;
    try {
      microphone = await this.deps.microphone(this.events(run, 1), run.opening.signal);
    } catch (e) {
      if (this.run !== run) throw Object.assign(new Error("cancelled"), { code: "cancelled" });
      this.drop();
      throw Object.assign(new Error("the microphone didn't open"), { code: microphoneError(e) });
    }
    // cancelled, or failed, while it opened: it closes, and nothing was heard
    if (this.run !== run) {
      microphone.close();
      throw Object.assign(new Error("cancelled"), { code: "cancelled" });
    }
    run.microphone = microphone;
    if (run.stopping) void this.drain(run);
    else this.quiet(run);
  }

  /** Listens through another microphone from now on, in the same session; one that doesn't open leaves the old one on. */
  async move(device: string): Promise<"moved" | "failed" | "over"> {
    const { run } = this;
    if (!run?.microphone || run.stopping) return "over";
    const n = ++run.asked;
    let next: Microphone;
    try {
      next = await this.deps.microphone(this.events(run, n), run.opening.signal, device);
    } catch {
      return this.run === run && !run.stopping && run.asked === n ? "failed" : "over";
    }
    await run.turning?.done;
    // ended, or another one asked for, meanwhile
    if (this.run !== run || run.stopping || run.asked !== n) {
      next.close();
      return "over";
    }
    const before = run.microphone;
    run.microphone = next;
    const turning = { to: n, held: [] as Float32Array[], done: Promise.resolve() };
    run.turning = turning;
    turning.done = before.finish().then(() => {
      before.close();
      run.turning = null;
      if (this.run !== run) return;
      run.heard = n;
      for (const frame of turning.held) run.recognizer.push(frame);
    });
    await turning.done;
    return this.run === run ? "moved" : "over";
  }

  stop(): void {
    if (this.run) this.finish(this.run, "stopped");
  }

  cancel(session: number): void {
    if (this.run?.session === session) this.close("cancelled");
  }

  addListener<E extends keyof SpeechEvents>(event: E, listener: SpeechEvents[E]): SpeechSubscription {
    this.listeners[event].add(listener);
    return { remove: () => void this.listeners[event].delete(listener) };
  }

  private events(run: Run, n: number): MicrophoneEvents {
    const here = () => this.run === run && run.heard === n;
    return {
      samples: (frame) => {
        if (this.run === run && run.turning?.to === n) return void run.turning.held.push(frame);
        if (!here()) return;
        if (!run.stopping) this.emit("level", { session: run.session, level: loudness(frame) });
        run.recognizer.push(frame);
      },
      lost: () => here() && this.finish(run, "stopped"),
    };
  }

  private heard(run: Run, event: RecognizerEvent): void {
    const { session, phrase } = run;
    const text = "text" in event ? wordsIn(event.text) : "";
    if (event.type === "ready") {
      run.ready = true;
      this.quiet(run);
    } else if (event.type === "partial") {
      if (text) this.quiet(run);
      this.emit("partial", { session, phrase, text });
    } else if (event.type === "final") {
      if (!text) return this.emit("partial", { session, phrase, text });
      this.quiet(run);
      run.phrase++;
      this.emit("final", { session, phrase, text });
    } else if (event.type === "done") this.close(run.reason);
    else if (event.type === "error") {
      this.emit("error", { session, code: event.code, message: "" });
      this.close("error");
    }
  }

  private finish(run: Run, reason: SpeechEndReason): void {
    if (run.stopping) return;
    run.stopping = true;
    run.reason = reason;
    clearTimeout(this.silence);
    // still opening: `start` drains it
    if (run.microphone) void this.drain(run);
  }

  /** the samples still on their way, then the end of them */
  private async drain(run: Run): Promise<void> {
    await run.turning?.done;
    // some of what was said never came: the words are kept, but nothing is sent on them
    if (!(await run.microphone!.finish())) run.reason = "error";
    if (this.run === run) run.recognizer.finish();
  }

  private quiet(run: Run): void {
    clearTimeout(this.silence);
    if (!run.stopping) this.silence = setTimeout(() => this.finish(run, "silence"), SILENCE_MS);
  }

  private drop(): number | null {
    const run = this.run;
    this.run = null;
    clearTimeout(this.silence);
    run?.recognizer.cancel();
    run?.opening.abort();
    run?.microphone?.close();
    return run?.session ?? null;
  }

  private close(reason: SpeechEndReason): void {
    const session = this.drop();
    if (session !== null) this.emit("end", { session, reason });
  }

  private emit<E extends keyof SpeechEvents>(event: E, payload: Parameters<SpeechEvents[E]>[0]): void {
    for (const listener of this.listeners[event]) (listener as (p: typeof payload) => void)(payload);
  }
}
