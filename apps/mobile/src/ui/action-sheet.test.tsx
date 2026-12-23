// @vitest-environment jsdom
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 422: the menu sheet's head and what waits for the sheet to go. React Native's views are DOM elements (a pressable
 * is a button named by its words); the modal is drawn while visible, and iOS's word that it has gone (`onDismiss`) is
 * given by the test, as the system gives it after the modal's window is down. Motion ends at once.
 */
const h = vi.hoisted(() => ({ os: "ios", dismiss: undefined as undefined | (() => void), did: [] as string[], hold: false, finish: null as null | ((finished: boolean) => void) }));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; accessibilityLabel?: string };
  return {
    Platform: {
      get OS() {
        return h.os;
      },
    },
    StyleSheet: { create: <T,>(s: T) => s, absoluteFill: {} },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    Modal: (p: P & { visible: boolean; onDismiss?: () => void }) => ((h.dismiss = p.onDismiss), p.visible ? createElement("div", { "data-testid": "modal" }, p.children) : null),
    View: (p: P) => createElement("div", null, p.children),
    Text: (p: P) => createElement("span", null, p.children),
    Pressable: (p: P & { onPress?: () => void }) => createElement("button", { "aria-label": p.accessibilityLabel, onClick: p.onPress }, p.children as ReactNode),
  };
});
vi.mock("react-native-gesture-handler", () => ({
  FlatList: (p: { data: unknown[]; renderItem: (x: { item: unknown }) => ReactNode; ListHeaderComponent?: ReactNode }) => createElement("div", { "data-testid": "list" }, p.ListHeaderComponent, ...p.data.map((item, i) => createElement("div", { key: i }, p.renderItem({ item })))),
  GestureDetector: (p: { children: ReactNode }) => p.children,
  GestureHandlerRootView: (p: { children: ReactNode }) => createElement("div", null, p.children),
  usePanGesture: () => ({}),
}));
vi.mock("react-native-reanimated", () => {
  const View = (p: { children?: ReactNode }) => createElement("div", null, p.children);
  return {
    default: { View, createAnimatedComponent: (c: unknown) => c },
    useSharedValue: (v: unknown) => useState(() => ({ value: v }))[0],
    cancelAnimation: () => {},
    Easing: { bezier: () => () => 0 },
    useAnimatedScrollHandler: () => undefined,
    useAnimatedStyle: () => ({}),
    withSpring: (v: unknown) => v,
    // (held: the sheet's way out ends when the test says)
    withTiming: (v: unknown, _c: unknown, done?: (finished: boolean) => void) => (h.hold && done ? (h.finish = done) : done?.(true), v),
  };
});
vi.mock("react-native-worklets", () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false }));
vi.mock("./type", () => ({ type: {} }));

const { MenuSheetHost, useMenuSheetClose } = await import("./action-sheet");
const { menuSheet } = await import("./menu-store");

/** a head with a press of its own, as the person card's rows */
function Head() {
  const closeThen = useMenuSheetClose();
  return createElement("button", { "aria-label": "In the head", onClick: () => closeThen(() => h.did.push("head")) });
}

let root: Root;
let host: HTMLElement;
/** the sheet's buttons, the scrim's Close (a tap outside) left out */
const names = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent).filter((n) => n !== "Close");
const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!.click());
const entries = [
  { key: "now", label: "Now", onPress: () => void h.did.push("now") },
  { key: "after", label: "After", after: true, onPress: () => void h.did.push("after") },
  { key: "sub", label: "Sub", choices: [{ key: "in", label: "Inside", onPress: () => void h.did.push("inside") }] },
];

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.os = "ios";
  h.did.length = 0;
  h.hold = false;
  h.finish = null;
  menuSheet.clear();
  await act(async () => root.render(createElement(MenuSheetHost)));
});
afterEach(() => act(() => root.unmount()));

describe("plan 422: a menu's head", () => {
  it("drawn above the entries, in the list with them; not inside a submenu", async () => {
    await act(async () => void menuSheet.open(entries, undefined, createElement(Head)));
    expect(names().slice(0, 4)).toEqual(["In the head", "Now", "After", "Sub"]);
    await press("Sub");
    expect(names()).not.toContain("In the head");
    expect(names()).toContain("Inside");
  });

  it("a menu without one draws none", async () => {
    await act(async () => void menuSheet.open(entries));
    expect(names().slice(0, 3)).toEqual(["Now", "After", "Sub"]);
  });
});

describe("plan 422: what waits for the sheet to go (Codex's critique, 3)", () => {
  it("an entry that opens a screen or the composer: on iOS, once the system says the modal is gone; another runs at once", async () => {
    await act(async () => void menuSheet.open(entries));
    await press("After");
    expect(host.querySelector("[data-testid=modal]")).toBeNull();
    expect(h.did).toEqual([]);
    await act(async () => h.dismiss?.());
    expect(h.did).toEqual(["after"]);
    // (once)
    await act(async () => h.dismiss?.());
    expect(h.did).toEqual(["after"]);
    await act(async () => void menuSheet.open(entries));
    await press("Now");
    expect(h.did).toEqual(["after", "now"]);
  });

  it("on Android, once the sheet is no longer drawn: never while it leaves, and once (Astra's review, 8)", async () => {
    h.os = "android";
    await act(async () => void menuSheet.open(entries));
    h.hold = true;
    await press("After");
    expect(host.querySelector("[data-testid=modal]")).not.toBeNull();
    expect(h.did).toEqual([]);
    await act(async () => h.finish!(true));
    expect(host.querySelector("[data-testid=modal]")).toBeNull();
    expect(h.did).toEqual(["after"]);
    await act(async () => root.render(createElement(MenuSheetHost)));
    expect(h.did).toEqual(["after"]);
  });

  it("a press in the head closes the sheet, then does its work once it's gone", async () => {
    await act(async () => void menuSheet.open(entries, undefined, createElement(Head)));
    await press("In the head");
    expect(menuSheet.current()).toBeNull();
    expect(h.did).toEqual([]);
    await act(async () => h.dismiss?.());
    expect(h.did).toEqual(["head"]);
  });

  it("plan 449: a head alone is a sheet (a picker, a send being cancelled), with Cancel; nothing at all is none", async () => {
    expect(menuSheet.open([])).toBeNull();
    await act(async () => void menuSheet.open([], undefined, createElement(Head)));
    expect(names()).toEqual(["In the head", "Cancel"]);
  });

  it("plan 540: a question has its own buttons, no Cancel, and is told once that the person closed it, never that the app did", async () => {
    const ask = () => act(async () => void menuSheet.open([], undefined, createElement(Head), { bare: true, onClosed: () => void h.did.push("closed") }));
    await ask();
    expect(names()).toEqual(["In the head"]);
    await press("Close");
    expect([menuSheet.current(), h.did]).toEqual([null, ["closed"]]);
    await act(async () => h.dismiss?.());
    await ask();
    await press("In the head");
    expect(h.did).toEqual(["closed", "closed"]);
    await act(async () => h.dismiss?.());
    await ask();
    await act(async () => menuSheet.close(menuSheet.current()!.id));
    expect(h.did).toEqual(["closed", "closed", "head"]);
  });
});
