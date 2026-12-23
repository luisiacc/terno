// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ landed: vi.fn() }));
vi.mock("react-native", async () => {
  const { createElement: e } = await import("react");
  const box = ({ children }: { children?: never }) => e("div", null, children);
  return { View: box, Text: box, StyleSheet: { create: <T,>(s: T) => s }, Platform: { OS: "ios" }, useColorScheme: () => "light" };
});
vi.mock("react-native-reanimated", () => {
  const frame = { duration: () => frame, delay: () => frame };
  return { default: { View: ({ children }: { children?: never }) => children }, Easing: { bezier: () => 0 }, Keyframe: function () { return frame; }, useAnimatedStyle: () => ({}), useSharedValue: () => ({ value: 0 }), withDelay: () => 0, withSequence: () => 0, withTiming: () => 0 };
});
vi.mock("../lib/haptics", () => ({ haptic: { landed: h.landed } }));
vi.mock("./brand-mark", () => ({ BrandMark: () => null }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false }));
const { BUZZ_AT, LockScreen, pictureSize } = await import("./lock-screen");

it("plan 540: the phone is felt as the notification lands, once, and not by who closed it first (Codex's review)", async () => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  let here = true;
  const draw = (key: number) => act(async () => root.render(createElement(LockScreen, { key, size: "sheet", here: () => here })));
  await draw(1);
  await vi.advanceTimersByTimeAsync(BUZZ_AT * 2);
  expect(h.landed).toHaveBeenCalledTimes(1);
  await draw(2);
  here = false;
  await vi.advanceTimersByTimeAsync(BUZZ_AT * 2);
  expect(h.landed).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("a small phone with larger text gives the picture's room to the words, so Not Now stays in sight (Codex's review)", () => {
  const small = { height: 667, fontScale: 1.235 };
  expect([pictureSize("sheet", small), pictureSize("page", small)]).toEqual([null, "sheet"]);
  expect(pictureSize("sheet", { ...small, fontScale: 1 })).toBe("sheet");
  expect(pictureSize("sheet", { height: 874, fontScale: 3 })).toBe("sheet");
});
