import { EventEmitter } from "node:events";
import type { RecognizerEvent } from "@terno/core/speech";
import { describe, expect, it, vi } from "vitest";
import { AppleSpeech, recognizerEvent, type SpeechChild } from "./apple";

function helper() {
  const made: { args: string[]; child: EventEmitter & { kill: ReturnType<typeof vi.fn> }; written: (string | Uint8Array)[]; ended: () => boolean; say: (text: string) => void; stdin: { writableLength: number } }[] = [];
  const speech = new AppleSpeech<object>({
    path: "/helper",
    spawn: (_path, args) => {
      const written: (string | Uint8Array)[] = [];
      let ended = false;
      const stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} });
      const stdin = { writableLength: 0, on: () => {}, write: (d: string | Uint8Array) => (written.push(d), true), end: () => void (ended = true) };
      const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() });
      made.push({ args, child, written, ended: () => ended, say: (text) => void stdout.emit("data", text), stdin });
      return child as unknown as SpeechChild;
    },
  });
  return { speech, made };
}
const page = {}, other = {};

describe("AppleSpeech (plan 587)", () => {
  it("runs for one page: its names on the first line, never an argument; its samples; its words, cut anywhere, back as events", () => {
    const { speech, made } = helper();
    const heard: RecognizerEvent[] = [];
    expect(speech.start(page, 1, "en-US", ["Priya Shah"], (e) => heard.push(e))).toBe(true);
    const h = made[0]!;
    expect(h.args).toEqual(["listen", "en-US"]);
    expect(h.written).toEqual(['{"names":["Priya Shah"]}\n']);
    speech.audio(page, 1, new Uint8Array([1, 2]));
    // another page's, or an earlier run's, samples aren't this one's
    speech.audio(other, 1, new Uint8Array([9]));
    speech.audio(page, 2, new Uint8Array([9]));
    expect(h.written).toHaveLength(2);
    h.say('{"type":"ready"}\n{"type":"part');
    h.say('ial","text":"see you"}\nnot json\n{"type":"final","text":"See you."}\n');
    speech.finish(page, 1);
    expect(h.ended()).toBe(true);
    h.say('{"type":"done"}\n');
    h.child.emit("close", 0);
    expect(heard).toEqual([{ type: "ready" }, { type: "partial", text: "see you" }, { type: "final", text: "See you." }, { type: "done" }]);
  });

  it("a crash is said once; a cancelled, replaced or left run is killed and says nothing more", () => {
    const { speech, made } = helper();
    const first = vi.fn(), second = vi.fn(), third = vi.fn();
    speech.start(page, 1, "en-US", [], first);
    made[0]!.child.emit("close", 5);
    made[0]!.child.emit("error", new Error());
    expect(first.mock.calls).toEqual([[{ type: "error", code: "recognizer" }]]);
    speech.start(page, 2, "en-US", [], second);
    speech.start(page, 3, "es-ES", [], third);
    expect(made[1]!.child.kill).toHaveBeenCalledWith("SIGKILL");
    made[1]!.child.emit("close", null);
    speech.leave(other);
    expect(made[2]!.child.kill).not.toHaveBeenCalled();
    speech.leave(page);
    expect(made[2]!.child.kill).toHaveBeenCalled();
    made[2]!.child.emit("close", null);
    expect(second).not.toHaveBeenCalled();
    expect(third).not.toHaveBeenCalled();
  });

  it("a recognizer that takes no more samples is ended, so nothing piles up", () => {
    const { speech, made } = helper();
    const heard = vi.fn();
    speech.start(page, 1, "en-US", [], heard);
    made[0]!.stdin.writableLength = 5 * 1024 * 1024;
    speech.audio(page, 1, new Uint8Array(2));
    expect(heard).toHaveBeenCalledWith({ type: "error", code: "recognizer" });
    expect(made[0]!.child.kill).toHaveBeenCalled();
  });

  it("lists the languages it says and no others; a system without it has none, and a bad language never runs", async () => {
    const { speech, made } = helper();
    const asked = speech.languages();
    made[0]!.say('[{"tag":"en-US","ready":true},{"tag":"es-MX"},{"tag":"--rm"},7]');
    made[0]!.child.emit("close", 0);
    expect(await asked).toEqual([{ tag: "en-US", ready: true }, { tag: "es-MX", ready: false }]);
    expect(speech.start(page, 1, "--help", [], () => {})).toBe(false);
    const none = new AppleSpeech<object>({ path: null, spawn: () => { throw new Error("spawned"); } });
    expect(await none.languages()).toEqual([]);
    expect(none.start(page, 1, "en-US", [], () => {})).toBe(false);
  });

  it("reads only its own lines", () => {
    expect(recognizerEvent('{"type":"partial"}')).toBeNull();
    expect(recognizerEvent("null")).toBeNull();
    expect(recognizerEvent('{"type":"error","code":"unavailable"}')).toEqual({ type: "error", code: "unavailable" });
  });
});
