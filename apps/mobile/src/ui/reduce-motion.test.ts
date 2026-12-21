import { describe, expect, it, vi } from "vitest";

type Listener = (on: boolean) => void;
const listeners = new Set<Listener>();
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AccessibilityInfo: {
    addEventListener: (_event: string, l: Listener) => {
      listeners.add(l);
      return { remove: () => listeners.delete(l) };
    },
  },
}));
vi.mock("react-native-reanimated", () => ({ useReducedMotion: () => false }));

const { systemSetting } = await import("./reduce-motion");

describe("plan 398: a system setting's store (Astra's code review, 4)", () => {
  it("a read from a subscription since replaced counts for nothing", async () => {
    const reads: ((on: boolean) => void)[] = [];
    const setting = systemSetting("screenReaderChanged", () => new Promise<boolean>((r) => reads.push(r)));
    const off = setting.subscribe(() => {});
    off();
    setting.subscribe(() => {});
    expect(reads).toHaveLength(2);
    // the second read answers first; the first, stale, answers after
    reads[1]!(false);
    await Promise.resolve();
    reads[0]!(true);
    await Promise.resolve();
    expect(setting.known()).toBe(false);
  });

  it("a change heard while the read is out is newer than the read", async () => {
    let answer = (_on: boolean) => {};
    const setting = systemSetting("reduceMotionChanged", () => new Promise<boolean>((r) => (answer = r)));
    const told = vi.fn();
    setting.subscribe(told);
    for (const l of listeners) l(true);
    answer(false);
    await Promise.resolve();
    expect(setting.known()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
  });
});
