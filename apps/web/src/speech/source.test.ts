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

describe("another microphone meanwhile (plan 589)", () => {
  function two() {
    const mics: { events: MicrophoneEvents; closed: ReturnType<typeof vi.fn>; device?: string }[] = [];
    const waits: Record<string, Promise<void>> = {};
    /** by device ("" the first): how long its last samples take */
    const drains: Record<string, Promise<void>> = {};
    const pushed: number[] = [];
    let on!: (e: RecognizerEvent) => void;
    const source = new ComputerSpeech({
      permission: async () => "granted",
      microphone: async (events, _signal, device) => {
        if (device) await waits[device];
        const mic = { events, closed: vi.fn(), ...(device && { device }) };
        mics.push(mic);
        return { finish: async () => (await drains[device ?? ""], events.samples(new Float32Array([-1])), true), close: mic.closed };
      },
      recognizer: (r) => ((on = r.on), { push: (s) => void pushed.push(s[0]!), finish: () => on({ type: "done" }), cancel: () => {} }),
    });
    const session = new DictationSession(source, { locale: () => "en-US", commit: () => {} });
    return { source, session, mics, waits, drains, pushed };
  }
  const say = (m: { events: MicrophoneEvents }, n: number) => m.events.samples(new Float32Array([n]));

  it("the new one is heard once it's open and the old one closes; the session goes on", async () => {
    const c = two();
    await c.session.start();
    let open!: () => void;
    c.waits.b = new Promise((r) => (open = r));
    const moving = c.source.move("b");
    say(c.mics[0]!, 1);
    open();
    expect(await moving).toBe("moved");
    say(c.mics[0]!, 2);
    c.mics[0]!.events.lost();
    say(c.mics[1]!, 3);
    // -1: the old one's last samples
    expect(c.pushed).toEqual([1, -1, 3]);
    expect(c.mics.map((m) => m.closed.mock.calls.length)).toEqual([1, 0]);
    expect(c.session.state.phase).toBe("listening");
    c.session.end();
  });

  it("one that fails leaves the old one on; one that opens too late, or after another, closes", async () => {
    const c = two();
    await c.session.start();
    c.waits.bad = Promise.reject(new Error("busy"));
    expect(await c.source.move("bad")).toBe("failed");
    say(c.mics[0]!, 1);
    let open!: () => void;
    c.waits.slow = new Promise((r) => (open = r));
    const slow = c.source.move("slow");
    expect(await c.source.move("b")).toBe("moved");
    open();
    expect(await slow).toBe("over");
    expect(c.mics.map((m) => [m.device, m.closed.mock.calls.length])).toEqual([[undefined, 1], ["b", 0], ["slow", 1]]);
    say(c.mics[1]!, 2);
    expect(c.pushed).toEqual([1, -1, 2]);
    c.waits.late = new Promise((r) => (open = r));
    const late = c.source.move("late");
    c.session.stop();
    await settled();
    open();
    expect(await late).toBe("over");
    expect(c.mics.at(-1)!.closed).toHaveBeenCalled();
    expect(await c.source.move("b")).toBe("over");
  });

  it("nothing said is lost between the two: the old one's last samples, then what the new one heard meanwhile, also when it's stopped then", async () => {
    const c = two();
    await c.session.start();
    let drained!: () => void;
    c.drains[""] = new Promise((r) => (drained = r));
    const moving = c.source.move("b");
    await settled();
    say(c.mics[1]!, 5);
    c.session.stop();
    await settled();
    expect(c.pushed).toEqual([]);
    drained();
    await moving;
    await settled();
    expect(c.pushed).toEqual([-1, 5, -1]);
    expect(c.session.state.phase).toBe("idle");
  });

  it("of two asked for, the first one's failure says nothing", async () => {
    const c = two();
    await c.session.start();
    let fail!: (e: Error) => void;
    c.waits.bad = new Promise((_, r) => (fail = r));
    const bad = c.source.move("bad");
    expect(await c.source.move("b")).toBe("moved");
    fail(new Error("busy"));
    expect(await bad).toBe("over");
    c.session.end();
  });
});
