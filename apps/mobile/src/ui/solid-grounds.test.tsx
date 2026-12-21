// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

/** Plan 530: Reduce Transparency and more contrast, as the system says them now, on each platform. */
const h = vi.hoisted(() => ({ os: "ios", now: {} as Record<string, boolean>, listeners: new Map<string, (on: boolean) => void>() }));
vi.mock("react-native", () => ({
  Platform: { get OS() { return h.os; } },
  AccessibilityInfo: {
    addEventListener: (event: string, l: (on: boolean) => void) => (h.listeners.set(event, l), { remove: () => h.listeners.delete(event) }),
    isReduceTransparencyEnabled: async () => h.now.transparency ?? false,
    isDarkerSystemColorsEnabled: async () => h.now.darker ?? false,
    isHighTextContrastEnabled: async () => h.now.text ?? false,
  },
}));
vi.mock("react-native-reanimated", () => ({ useReducedMotion: () => false }));

it.each([["ios", "darkerSystemColorsChanged", "darker"], ["android", "highTextContrastChanged", "text"]] as const)("on %s either setting asks for solid grounds, at the start and as it changes", async (os, contrast, start) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(h, { os, now: { [start]: true } });
  h.listeners.clear();
  vi.resetModules();
  const { useSolidGrounds } = await import("./reduce-motion");
  const root = createRoot(document.createElement("div"));
  let solid: boolean | null = null;
  const Probe = () => ((solid = useSolidGrounds()), null);
  // before the system has said, they count as asked: no glass that then goes
  act(() => root.render(createElement(Probe)));
  expect(solid).toBe(true);
  await act(async () => {});
  expect(solid).toBe(true);
  act(() => h.listeners.get(contrast)!(false));
  expect(solid).toBe(false);
  act(() => h.listeners.get("reduceTransparencyChanged")!(true));
  expect(solid).toBe(true);
  // neither asked, as most phones: glass
  act(() => h.listeners.get("reduceTransparencyChanged")!(false));
  expect(solid).toBe(false);
  act(() => root.unmount());
  expect(h.listeners.size).toBe(0);
});
