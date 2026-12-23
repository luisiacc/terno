// @vitest-environment jsdom
import { LOCALE_IDS, loadLocale, t } from "@terno/i18n";
import { contrast, parseColor } from "@terno/ui/themes/color";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { KEY, palettes } from "../theme";

const h = vi.hoisted(() => ({ felt: [] as string[], sunk: [] as number[], reduced: false, pressed: () => {} }));
vi.mock("react-native", async () => {
  const { createElement: e } = await import("react");
  const Pressable = ({ children, onPress, onPressIn, onPressOut, disabled }: { children?: never; onPress: () => void; onPressIn: () => void; onPressOut: () => void; disabled?: boolean }) => ((h.pressed = onPress), e("button", { disabled, onMouseDown: onPressIn, onMouseUp: onPressOut, onClick: onPress }, children));
  return { Pressable, Text: ({ children }: { children?: never }) => children, View: () => null, ActivityIndicator: () => "…", StyleSheet: { create: <T,>(s: T) => s }, Platform: { OS: "ios" }, useColorScheme: () => "light" };
});
vi.mock("react-native-reanimated", () => ({ default: { View: ({ children }: { children?: never }) => children }, Easing: { out: () => 0, quad: 0, bezier: () => 0 }, useAnimatedStyle: () => ({}), useSharedValue: () => ({ set value(v: number) { h.sunk.push(v); } }), withTiming: (v: number) => v }));
vi.mock("../lib/haptics", () => ({ haptic: { pop: () => h.felt.push("pop") }, readyHaptic: () => {} }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));
const { PrimaryButton } = await import("./primary-button");

it("the filled key sinks under the finger, springs back and acts once, felt as it acts; busy it does nothing; with Reduce Motion it stays put", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const page = document.createElement("div");
  const root = createRoot(page);
  const onPress = vi.fn();
  const press = async (busy = false) => {
    Object.assign(h, { felt: [], sunk: [] });
    await act(async () => root.render(createElement(PrimaryButton, { label: "Continue", onPress, busy })));
    const b = page.querySelector("button")!;
    await act(async () => {
      for (const event of ["mousedown", "mouseup"]) b.dispatchEvent(new MouseEvent(event, { bubbles: true }));
      b.click();
    });
  };
  await press();
  expect([h.felt, h.sunk, onPress.mock.calls.length]).toEqual([["pop"], [4, 0], 1]);
  await press(true);
  expect([h.felt, h.sunk, onPress.mock.calls.length]).toEqual([[], [], 1]);
  // turned off while held: React Native still says it was pressed (Codex's review)
  await act(async () => h.pressed());
  expect([h.felt, onPress.mock.calls.length]).toEqual([[], 1]);
  h.reduced = true;
  await press();
  expect([h.sunk, onPress.mock.calls.length]).toEqual([[], 2]);
  await act(async () => root.unmount());
});

it("reads at AA: white on the key's face, and the title's blue word on a page and on a sheet", () => {
  for (const face of [KEY.top, KEY.bottom]) expect(contrast(parseColor(KEY.ink), parseColor(face))).toBeGreaterThanOrEqual(4.5);
  for (const p of [palettes.light, palettes.dark]) for (const under of [p.bg, p.cell]) expect(contrast(parseColor(p.pop), parseColor(under))).toBeGreaterThanOrEqual(4.5);
});

it("the notifications title has its marked word, in every language", async () => {
  for (const id of LOCALE_IDS) {
    await loadLocale(id);
    expect(t("mobile.notify.title").split(" ")).toContain(t("mobile.notify.title.mark"));
  }
  await loadLocale("en");
});
