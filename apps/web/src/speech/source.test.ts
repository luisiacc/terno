import { DictationSession } from "@terno/client/dictation";
import type { RecognizerEvent } from "@terno/core/speech";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrophoneEvents } from "./microphone";
import { ComputerSpeech, SILENCE_MS } from "./source";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function computer(o: { mic?: Promise<void>; drained?: boolean } = {}) {
  let on!: (e: RecognizerEvent) => void;
  let mic!: MicrophoneEvents;
  const closed = vi.fn(), pushed: number[] = [], finished = vi.fn(), cancelled = vi.fn();
  const source = new ComputerSpeech({
    permission: async () => "granted",
    microphone: async (events) => {
      await o.mic;
      mic = events;
      // the frame on its way when it's told to end
      return { finish: async () => (events.samples(new Float32Array([0.5])), o.drained ?? true), close: closed };
    },
    recognizer: (r) => ((on = r.on), { push: (s) => pushed.push(s.length), finish: finished, cancel: cancelled }),
  });
  const words: string[] = [];
  const session = new DictationSession(source, { locale: () => "en-US", commit: (w) => words.push(w), finishMs: () => (source.ready ? 3000 : 30_000) });
  return { source, session, words, closed, pushed, finished, cancelled, say: (e: RecognizerEvent) => on(e), mic: () => mic };
}
const settled = () => vi.advanceTimersByTimeAsync(0);

describe("ComputerSpeech (plan 587)", () => {
  it("phrases come in one after another; Stop hands over the last samples, then waits for the last words", async () => {
    const c = computer();
    await c.session.start();
    expect(c.session.state.phase).toBe("listening");
    // said before the model is ready: it gets them all the same
    c.mic().samples(new Float32Array(4));
    c.say({ type: "ready" });
    c.say({ type: "partial", text: " see you" });
    expect(c.session.state.ghost).toBe("see you");
    c.say({ type: "final", text: "See you." });
    c.say({ type: "partial", text: "bye" });
    c.session.stop();
    await settled();
    expect(c.pushed).toEqual([4, 1]);
    expect(c.finished).toHaveBeenCalledOnce();
    c.say({ type: "final", text: "Bye." });
    c.say({ type: "done" });
    expect(c.words).toEqual(["See you.", "Bye."]);
    expect(c.session.state.phase).toBe("idle");
    expect(c.closed).toHaveBeenCalled();
  });

  it("stopped while the model still loads, the words said meanwhile come in when it's ready", async () => {
    const c = computer();
    await c.session.start();
    c.session.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(c.session.state.phase).toBe("finishing");
    c.say({ type: "ready" });
    c.say({ type: "final", text: "Hello." });
    c.say({ type: "done" });
    expect(c.words).toEqual(["Hello."]);
  });

  it("a flush keeps what's heard once, though the source answers its cancel at once", async () => {
    const c = computer();
    await c.session.start();
    c.say({ type: "partial", text: "hello there" });
    c.session.flush();
    c.say({ type: "final", text: "Hello there." });
    expect(c.words).toEqual(["hello there"]);
    expect(c.cancelled).toHaveBeenCalled();
    expect(c.closed).toHaveBeenCalled();
  });

  it("last samples that never came: what was heard is kept, and it isn't said to be whole", async () => {
    const c = computer({ drained: false });
    await c.session.start();
    const whole = c.session.settle();
    await settled();
    c.say({ type: "final", text: "Only half" });
    c.say({ type: "done" });
    expect(await whole).toBe(false);
    expect(c.words).toEqual(["Only half"]);
  });

  it("ended while the microphone opens, it closes as it comes", async () => {
    let open!: () => void;
    const c = computer({ mic: new Promise((r) => (open = r)) });
    void c.session.start();
    await settled();
    c.session.cancel();
    expect(c.closed).not.toHaveBeenCalled();
    open();
    await settled();
    expect(c.closed).toHaveBeenCalledOnce();
    expect(c.session.state.phase).toBe("idle");
  });

  it("a minute without a word ends it, words put it off; a microphone unplugged ends it with what was heard", async () => {
    const c = computer();
    await c.session.start();
    await vi.advanceTimersByTimeAsync(SILENCE_MS - 1000);
    c.say({ type: "partial", text: "still here" });
    await vi.advanceTimersByTimeAsync(SILENCE_MS - 1000);
    expect(c.finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.finished).toHaveBeenCalledOnce();
    const d = computer();
    await d.session.start();
    d.say({ type: "partial", text: "and so" });
    d.mic().lost();
    await settled();
    expect(d.finished).toHaveBeenCalledOnce();
    d.say({ type: "done" });
    expect(d.words).toEqual(["and so"]);
  });

  it("a silence heard as a full stop is nothing said, and doesn't put the minute off", async () => {
    const c = computer();
    await c.session.start();
    await vi.advanceTimersByTimeAsync(SILENCE_MS - 1000);
    c.say({ type: "partial", text: "." });
    expect(c.session.state.ghost).toBe("");
    c.say({ type: "final", text: " . " });
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.finished).toHaveBeenCalledOnce();
    c.say({ type: "done" });
    expect(c.words).toEqual([]);
  });

  it("a recognizer that fails keeps what was heard and says so", async () => {
    const c = computer();
    await c.session.start();
    c.say({ type: "partial", text: "half a" });
    c.say({ type: "error", code: "recognizer" });
    expect(c.words).toEqual(["half a"]);
    expect(c.session.state).toMatchObject({ phase: "failed", code: "recognizer" });
    expect(c.closed).toHaveBeenCalled();
  });

  it("a denied microphone is told apart from none", async () => {
    for (const [name, phase] of [["NotAllowedError", "denied"], ["NotFoundError", "failed"]] as const) {
      const c = computer({ mic: Promise.reject(Object.assign(new Error(), { name })) });
      await c.session.start();
      expect(c.session.state.phase).toBe(phase);
    }
  });
});
