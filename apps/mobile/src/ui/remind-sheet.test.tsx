// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 448 §4: the reminder sheet Ask opens. React Native's views are DOM elements (a pressable is a button named by its
 * words); the system's pickers are stand-ins the test answers.
 */
const h = vi.hoisted(() => ({ os: "ios", remembered: false, listeners: new Set<() => void>(), android: [] as ((value: Date) => void)[], inline: null as null | ((d: Date) => void) }));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { checked?: boolean } };
  return {
    Platform: {
      get OS() {
        return h.os;
      },
    },
    StyleSheet: { create: <T,>(s: T) => s, absoluteFill: {}, hairlineWidth: 1 },
    View: (p: P) => createElement("div", null, p.children),
    ScrollView: (p: P) => createElement("div", null, p.children),
    Text: (p: P) => createElement("span", { role: p.accessibilityRole }, p.children),
    Switch: () => null,
    ActivityIndicator: () => null,
    Pressable: (p: P & { onPress?: () => void; onPressIn?: () => void; onLongPress?: () => void; onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: { name: string }[] }) =>
      createElement(
        "button",
        {
          "aria-label": p.accessibilityLabel,
          role: p.accessibilityRole === "switch" ? "switch" : undefined,
          "aria-checked": p.accessibilityRole === "switch" ? String(p.accessibilityState?.checked) : undefined,
          "data-actions": (p.accessibilityActions ?? []).map((a) => a.name).join(),
          onClick: p.onPress,
          onMouseDown: p.onPressIn,
          // a hold: what the system gives once the finger stays (and no press after)
          onContextMenu: p.onLongPress,
          onDoubleClick: () => p.onAccessibilityAction?.({ nativeEvent: { actionName: "sendLater" } }),
        },
        p.children as ReactNode,
      ),
  };
});
vi.mock("react-native-reanimated", () => ({ default: { View: (p: { children?: ReactNode }) => createElement("div", null, p.children) }, FadeIn: { duration: () => ({}) } }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock("@react-native-community/datetimepicker", () => ({
  default: (p: { onValueChange: (e: unknown, d: Date) => void }) => ((h.inline = (d) => p.onValueChange({}, d)), null),
  DateTimePickerAndroid: { open: (o: { onValueChange: (e: unknown, d: Date) => void }) => h.android.push((d) => o.onValueChange({}, d)) },
}));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false, Pill: (p: { label: string; onPress: () => void }) => createElement("button", { "aria-label": p.label, onClick: p.onPress }) }));
vi.mock("./type", () => ({ type: {} }));
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => then() }));
vi.mock("../lib/haptics", () => ({ haptic: { act: () => {} } }));

const { setLocale } = await import("@terno/i18n");
const { default: en } = await import("@terno/i18n/locales/en");
setLocale("en", en as never);
const { RemindHead } = await import("./remind-sheet");

let root: Root;
let host: HTMLElement;
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name);
const names = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
const press = (name: string) => act(async () => button(name)!.click());
const render = (el: ReactNode) => act(async () => root.render(el));
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  // a Sunday morning
  vi.setSystemTime(new Date(2026, 11, 13, 9, 0));
  h.os = "ios";
  h.android = [];
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("plan 448 §4: the reminder sheet", () => {
  it("the time the sentence gave first, then the presets; a pick sets that kind", async () => {
    const onPick = vi.fn();
    await render(createElement(RemindHead, { at: at(14, 10), onPick }));
    expect(names()).toEqual(["If no reply", "Remind me tomorrow at 10:00 AM", "Later today, 12:00 PM", "Tomorrow, 9:00 AM", "Pick a date…"]);
    await press("Remind me tomorrow at 10:00 AM");
    expect(onPick).toHaveBeenCalledWith(at(14, 10), "always");
  });

  it("If no reply turns the presets into its own, and the pick is that kind (Codex 2)", async () => {
    const onPick = vi.fn();
    await render(createElement(RemindHead, { at: null, onPick }));
    await press("If no reply");
    expect(button("If no reply")!.getAttribute("aria-checked")).toBe("true");
    expect(names().slice(1, 3)).toEqual(["In 1 day, Tomorrow 9:00 AM", "In 3 days, Wed 9:00 AM"]);
    await press("In 1 day, Tomorrow 9:00 AM");
    expect(onPick).toHaveBeenCalledWith(at(14, 9), "noReply");
  });

  it("a time the sentence gave that's gone by isn't offered; Pick a date… starts there when it's ahead, else tomorrow at 9", async () => {
    const onPick = vi.fn();
    await render(createElement(RemindHead, { at: at(12, 10), onPick }));
    expect(names()).not.toContain("Remind me yesterday at 10:00 AM");
    await press("Pick a date…");
    // the inline picker, and its button sets it
    act(() => h.inline!(new Date(at(15, 17, 30))));
    await press("Set reminder");
    expect(onPick).toHaveBeenCalledWith(at(15, 17, 30), "always");
  });

  it("a moment gone by is said and nothing is set, on iOS and on Android", async () => {
    const onPick = vi.fn();
    await render(createElement(RemindHead, { at: null, onPick }));
    await press("Pick a date…");
    act(() => h.inline!(new Date(at(13, 8))));
    await press("Set reminder");
    expect(host.textContent).toContain("Pick a time in the future.");
    await press("Back");
    h.os = "android";
    await press("Pick a date…");
    act(() => h.android.shift()!(new Date(at(13, 8))));
    act(() => h.android.shift()!(new Date(at(13, 8))));
    expect(host.textContent).toContain("Pick a time in the future.");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("a row whose time went by while the sheet stayed open sets nothing, and says so (Codex's code review, 10)", async () => {
    const onPick = vi.fn();
    await render(createElement(RemindHead, { at: at(13, 9, 30), onPick }));
    vi.setSystemTime(new Date(2026, 11, 13, 9, 31));
    await press("Remind me today at 9:30 AM");
    expect(onPick).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Pick a time in the future.");
  });
});
