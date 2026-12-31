import { afterEach, expect, it, vi } from "vitest";
import { openMicrophone } from "./microphone";

afterEach(() => vi.unstubAllGlobals());

const track = () => ({ stop: vi.fn(), onended: null });
function computer(o: { module?: Promise<void>; context?: () => void } = {}) {
  const t = track();
  let given!: () => void;
  const asked = new Promise<void>((r) => (given = r));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => (await asked, { getTracks: () => [t], getAudioTracks: () => [t] }) } });
  const close = vi.fn(async () => {});
  vi.stubGlobal("AudioContext", class {
    audioWorklet = { addModule: () => o.module ?? Promise.resolve() };
    close = close;
    constructor() { o.context?.(); }
  });
  return { track: t, given, close };
}
const events = { samples: () => {}, lost: () => {} };
const tick = () => new Promise((r) => setTimeout(r, 0));

it("not wanted any more while it opens, the microphone closes at once, whatever it was waiting for (plan 587's review)", async () => {
  // the audio never finishes starting
  const c = computer({ module: new Promise(() => {}) });
  const abort = new AbortController();
  const opening = openMicrophone(events, abort.signal);
  opening.catch(() => {});
  c.given();
  await tick();
  expect(c.track.stop).not.toHaveBeenCalled();
  abort.abort();
  expect(c.track.stop).toHaveBeenCalled();
  expect(c.close).toHaveBeenCalled();
  await expect(opening).rejects.toBeDefined();
});

it("allowed only after it was given up, or with no audio to be had, it closes too", async () => {
  const late = computer();
  const abort = new AbortController();
  const opening = openMicrophone(events, abort.signal);
  abort.abort();
  late.given();
  await expect(opening).rejects.toBeDefined();
  expect(late.track.stop).toHaveBeenCalled();
  const none = computer({ context: () => { throw new Error("no audio"); } });
  none.given();
  await expect(openMicrophone(events, new AbortController().signal)).rejects.toThrow("no audio");
  expect(none.track.stop).toHaveBeenCalled();
});
