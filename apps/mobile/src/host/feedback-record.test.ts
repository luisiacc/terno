import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
let broken = false;

vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///phone/Documents/" } },
  File: class {
    constructor(private url: string) {
      if (broken) throw new Error("no Documents");
    }
    get exists() {
      return disk.has(this.url);
    }
    textSync() {
      return disk.get(this.url)!;
    }
    writeSync(text: string) {
      disk.set(this.url, text);
    }
  },
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-web-browser", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

/** a cold launch: the module (and what it held) anew, over the same disk */
async function launch() {
  vi.resetModules();
  return (await import("./feedback-record")).feedbackRecord;
}

beforeEach(() => {
  disk.clear();
  broken = false;
});

describe("plan 437: this phone's feedback record (Documents/feedback.json)", () => {
  it("all on until changed; a change shows at once, tells who listens, and a later launch reads it", async () => {
    const record = await launch();
    expect(record.get()).toEqual({ haptics: true, sounds: true, open: "felt", back: "wood" });
    const heard = vi.fn();
    const stop = record.subscribe(heard);
    record.change({ sounds: false, open: "glass", back: "air" });
    expect(record.get()).toEqual({ haptics: true, sounds: false, open: "glass", back: "air" });
    expect(heard).toHaveBeenCalledTimes(1);
    expect([...disk.keys()]).toEqual(["file:///phone/Documents/feedback.json"]);
    // nothing new: nothing written or told
    disk.clear();
    record.change({ sounds: false });
    expect(disk.size).toBe(0);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    record.change({ haptics: false });
    expect(heard).toHaveBeenCalledTimes(1);
    // a Back sound other than the default survives a launch (Codex's code review of §11, 7)
    expect((await launch()).get()).toEqual({ haptics: false, sounds: false, open: "glass", back: "air" });
  });

  it("a disk that can't be read or written: the defaults, and a change still counts for this launch", async () => {
    broken = true;
    const record = await launch();
    expect(record.get().haptics).toBe(true);
    record.change({ haptics: false });
    expect(record.get().haptics).toBe(false);
  });
});
