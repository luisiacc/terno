// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 436: Back in the reader's bottom bar. On iOS the system toolbar gets Back in a glass of its own, a flexible spacer,
 * then the acts side by side (one capsule); on Android Back leads the bar. Back is never disabled while an act runs, and
 * moves down only where Expo's bottom toolbar shows (iOS 18 and later, Android).
 */
const h = vi.hoisted(() => ({ os: "ios", items: [] as { kind: string; props: Record<string, unknown> }[] }));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void; disabled?: boolean };
  return {
    Platform: {
      get OS() {
        return h.os;
      },
      Version: "26.0",
    },
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 0.5 },
    View: (p: P) => createElement("div", null, p.children),
    Pressable: (p: P) => {
      h.items.push({ kind: "pressable", props: p as Record<string, unknown> });
      return createElement("button", { "aria-label": p.accessibilityLabel }, p.children);
    },
  };
});
vi.mock("expo-router", () => {
  const record = (kind: string) => (p: Record<string, unknown> & { children?: ReactNode }) => {
    h.items.push({ kind, props: p });
    return createElement("i", null, p.children as ReactNode);
  };
  const Toolbar = Object.assign((p: { children?: ReactNode }) => createElement("div", null, p.children), { Button: record("button"), Spacer: record("spacer"), Menu: record("menu"), MenuAction: record("action") });
  return { Stack: { Toolbar } };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./icon", () => ({ Icon: () => null, sfSymbol: (n: string) => n }));
vi.mock("./kit", () => ({ ripple: () => ({}) }));
vi.mock("./menu-store", () => ({ useOwnedMenu: () => () => {}, choicesOf: (e: { choices?: unknown[] }) => e.choices ?? null }));

const { ReaderToolbar, backBelow } = await import("./reader-toolbar");

let root: Root;
const back = vi.fn();
const buttons = [
  { key: "archive", label: "Archive", icon: "archive", onPress: () => {} },
  { key: "trash", label: "Delete", icon: "trash", onPress: () => {} },
  { key: "reply", label: "Reply", icon: "reply", onPress: () => {} },
  { key: "more", label: "More", icon: "more", choices: [{ key: "forward", label: "Forward", onPress: () => {} }] },
] as never[];
const render = (b: (() => void) | null, disabled = false) => act(async () => root.render(createElement(ReaderToolbar, { id: 1, buttons, disabled, back: b })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.createElement("div"));
  h.items.length = 0;
  back.mockClear();
});
afterEach(() => act(() => root.unmount()));

describe("plan 436: Back in the reader's bar", () => {
  it("iOS: Back in its own glass, a flexible spacer, then the four acts with no spacer between them", async () => {
    h.os = "ios";
    await render(back, true);
    expect(h.items.filter((i) => i.kind !== "action").map((i) => i.kind)).toEqual(["button", "spacer", "button", "button", "button", "menu"]);
    const [first, spacer] = h.items;
    expect(first!.props).toMatchObject({ icon: "back", accessibilityLabel: t("menu.back"), separateBackground: true });
    expect(first!.props.disabled).toBeUndefined();
    expect(spacer!.props.width).toBeUndefined();
    (first!.props.onPress as () => void)();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("iOS without Back (a header has it): only the acts", async () => {
    h.os = "ios";
    await render(null);
    expect(h.items.filter((i) => i.kind !== "action").map((i) => i.kind)).toEqual(["button", "button", "button", "menu"]);
  });

  it("Android: Back leads the bar, and stays pressable while the acts are disabled", async () => {
    h.os = "android";
    await render(back, true);
    const pressables = h.items.filter((i) => i.kind === "pressable").map((i) => i.props);
    expect(pressables.map((p) => p.accessibilityLabel)).toEqual([t("menu.back"), "Archive", "Delete", "Reply", "More"]);
    expect(pressables[0]!.disabled).toBeUndefined();
    expect(pressables.slice(1).every((p) => p.disabled === true)).toBe(true);
  });

  it("Back moves down only where the bottom toolbar shows: iOS 18 and later, and Android", () => {
    expect(backBelow("ios", "16.4")).toBe(false);
    expect(backBelow("ios", "17.6.1")).toBe(false);
    expect(backBelow("ios", "18.0")).toBe(true);
    expect(backBelow("ios", "26.1")).toBe(true);
    expect(backBelow("android", 35)).toBe(true);
  });
});
