import type { RecognizerEvent } from "@terno/core/speech";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loudness, pcm16 } from "./microphone";
import { appleRecognizer, tinyRecognizer } from "./recognizers";

const tick = () => new Promise((r) => setTimeout(r, 0));
const frame = (n: number) => new Float32Array(n);

function host(start: () => Promise<boolean> = async () => true) {
  let tell!: (run: number, e: RecognizerEvent) => void;
  let run = 0;
  const calls: string[] = [];
  return {
    calls,
    say: (e: RecognizerEvent, of = run) => tell(of, e),
    api: {
      appleStart: async (r: number) => ((run = r), calls.push("start"), start()),
      appleAudio: (_r: number, s: ArrayBuffer) => void calls.push(`audio ${s.byteLength}`),
      appleFinish: () => void calls.push("finish"),
      appleCancel: () => void calls.push("cancel"),
      onApple: (l: typeof tell) => ((tell = l), () => void calls.push("off")),
    },
  };
}

describe("appleRecognizer (plan 587)", () => {
  it("keeps the samples and the end said while it starts, in order; another run's words aren't its own", async () => {
    const h = host(), on = vi.fn();
    const r = appleRecognizer(h.api, { language: "en-US", names: [], on });
    r.push(frame(2));
    r.finish();
    await tick();
    expect(h.calls).toEqual(["start", "audio 4", "finish"]);
    h.say({ type: "final", text: "not mine" }, -1);
    h.say({ type: "final", text: "mine" });
    h.say({ type: "done" });
    h.say({ type: "partial", text: "late" });
    expect(on.mock.calls.map(([e]) => (e as { text?: string }).text ?? (e as RecognizerEvent).type)).toEqual(["mine", "done"]);
  });

  it("cancelled while it starts, it's ended as it comes; one that can't start says so", async () => {
    const h = host(), on = vi.fn();
    appleRecognizer(h.api, { language: "en-US", names: [], on }).cancel();
    await tick();
    expect(h.calls).toEqual(["start", "off", "cancel"]);
    expect(on).not.toHaveBeenCalled();
    appleRecognizer(host(async () => false).api, { language: "en-US", names: [], on });
    await tick();
    expect(on).toHaveBeenCalledWith({ type: "error", code: "unavailable" });
  });
});

describe("tinyRecognizer", () => {
  afterEach(() => vi.unstubAllGlobals());
  const workers: { sent: { type: string }[]; terminated: boolean; onmessage: (e: { data: RecognizerEvent }) => void }[] = [];
  const stub = () => {
    workers.length = 0;
    vi.stubGlobal("Worker", class {
      sent: { type: string }[] = [];
      terminated = false;
      constructor() { workers.push(this as never); }
      postMessage(m: { type: string }) { this.sent.push(m); }
      terminate() { this.terminated = true; }
    });
  };

  it("what's said while the model is read follows it; done, its worker goes", async () => {
    stub();
    const on = vi.fn();
    const r = tinyRecognizer(async () => new ArrayBuffer(8), { language: "en", names: [], on });
    r.push(frame(1));
    r.finish();
    await tick();
    expect(workers[0]!.sent.map((m) => m.type)).toEqual(["open", "samples", "finish"]);
    workers[0]!.onmessage({ data: { type: "done" } });
    expect(workers[0]!.terminated).toBe(true);
    r.push(frame(1));
    expect(workers[0]!.sent).toHaveLength(3);
  });

  it("a model gone from the disk is said, and a cancel ends the worker", async () => {
    stub();
    const on = vi.fn();
    tinyRecognizer(async () => null, { language: "en", names: [], on });
    await tick();
    expect(on).toHaveBeenCalledWith({ type: "error", code: "model" });
    tinyRecognizer(async () => new ArrayBuffer(8), { language: "en", names: [], on }).cancel();
    await tick();
    expect(workers.map((w) => [w.terminated, w.sent.length])).toEqual([[true, 0], [true, 0]]);
    expect(on).toHaveBeenCalledOnce();
  });
});

it("samples and loudness stay in range", () => {
  expect([...new Int16Array(pcm16(new Float32Array([0, 1, -1, 3])))]).toEqual([0, 32767, -32767, 32767]);
  expect(loudness(frame(100))).toBe(0);
  expect(loudness(frame(100).fill(1))).toBe(1);
  // a loud voice still has room to move (plan 588: every bar stood at its top)
  expect(loudness(frame(100).fill(0.003))).toBe(0);
  expect(loudness(frame(100).fill(0.1))).toBeCloseTo(0.67, 1);
  expect(loudness(frame(100).fill(0.3))).toBeLessThan(0.9);
});
