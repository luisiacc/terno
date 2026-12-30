// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 421 (Astra's code review, 2, 4 and 10): the offer's page laid out by hand. React Native's views are DOM elements;
 * each `onLayout` and the scroll view's props are kept here, so a test gives the page its sizes and reads what it shows.
 */
type Layout = (e: { nativeEvent: { layout: { height: number } } }) => void;
const h = vi.hoisted(() => ({
  layouts: {} as Record<string, Layout>,
  scroll: {} as { scrollEnabled?: boolean; onLayout?: Layout; onContentSizeChange?: (w: number, h: number) => void },
  focus: null as null | (() => void | (() => void)),
  bars: 0,
  dockStyle: null as unknown,
}));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; testID?: string; onLayout?: Layout; accessibilityLabel?: string };
  return {
    Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    useColorScheme: () => "light",
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    View: (p: P) => {
      if (p.testID && p.onLayout) h.layouts[p.testID] = p.onLayout;
      return createElement("div", { "data-testid": p.testID }, p.children);
    },
    Text: (p: P) => createElement("span", null, p.children),
    Pressable: (p: P & { onPress?: () => void }) => createElement("button", { "aria-label": p.accessibilityLabel, onClick: p.onPress }, p.children),
    ScrollView: (p: P & typeof h.scroll) => {
      h.scroll = { scrollEnabled: p.scrollEnabled, onLayout: p.onLayout, onContentSizeChange: p.onContentSizeChange };
      return createElement("div", null, p.children);
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("expo-router", () => ({ useFocusEffect: (f: () => void | (() => void)) => (h.focus = f) }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => (h.bars++, createElement("i", { "data-testid": "status-bar" })) }));
// its key and the haptics it feels (primary-button.test.tsx)
vi.mock("./primary-button", () => ({ PrimaryButton: (p: { label: string; disabled?: boolean; onPress: () => void }) => createElement("button", { "aria-label": p.label, disabled: p.disabled, onClick: p.onPress }, p.label) }));
// plan 584: the page's light and the AI's mark are pictures (react-native-svg)
vi.mock("./field", () => ({ Ground: () => null, Lights: () => null }));
vi.mock("./ai-mark", () => ({ AiMark: () => null }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false, useSolidGrounds: () => false }));
vi.mock("react-native-reanimated", () => ({
  default: { View: (p: { children?: ReactNode }) => createElement("div", null, p.children) },
  Easing: { bezier: () => () => 0 },
  ReduceMotion: { Never: "never" },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (f: () => object) => f(),
  withTiming: (v: number) => v,
}));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
// plan 477 §5: the welcome's dock lays the buttons out (its own test draws it)
vi.mock("./pro-welcome", () => ({ WelcomeDock: (p: { style: unknown; children: ReactNode }) => ((h.dockStyle = p.style), p.children) }));

const { ProOfferPage } = await import("./pro-offer");

let root: Root;
let host: HTMLElement;
const size = (id: string, height: number) => act(async () => h.layouts[id]!({ nativeEvent: { layout: { height } } }));
/** the benefits on screen: the measuring copies left out */
const shown = () => {
  const visible = host.cloneNode(true) as HTMLElement;
  visible.querySelector("[data-testid=pro-offer-measure]")?.remove();
  return [t("mobile.pro.offer.promise"), t("mobile.pro.offer.summary"), t("mobile.pro.offer.ask")].filter((line) => visible.textContent!.includes(line)).length;
};
const render = async (dock: ReactNode = createElement("span", null, "dock")) => {
  await act(async () => root.render(createElement(ProOfferPage, { unread: null, sample: false, dock })));
  for (const i of [0, 1, 2]) await size(`pro-offer-benefit-${i}`, 40);
  await size("pro-offer-top", 300);
};
const screen = (height: number) => act(async () => h.scroll.onLayout!({ nativeEvent: { layout: { height } } }));

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  h.layouts = {};
  h.focus = null;
});
afterEach(() => act(() => root.unmount()));

describe("plan 421: the offer never scrolls at the default size; the benefits give way", () => {
  it("as many benefits as the screen leaves under the title and over the buttons, counted from the screen, not from what shows", async () => {
    await render();
    await size("pro-offer-dock", 200);
    // 800 less the bar (44), the bottom (8), the title block (300), the buttons (200), 16 below and 20 above the benefits: 212
    await screen(800);
    expect(shown()).toBe(3);
    // a price, its terms and a line arrive under the buttons: the benefits already shown don't keep their room (review, 2)
    await size("pro-offer-dock", 340);
    expect(shown()).toBe(1);
    await size("pro-offer-dock", 400);
    expect(shown()).toBe(0);
    await size("pro-offer-dock", 200);
    expect(shown()).toBe(3);
  });

  it("scrolls only when what can't give way is taller than the screen", async () => {
    await render();
    await size("pro-offer-dock", 200);
    await screen(800);
    await act(async () => h.scroll.onContentSizeChange!(390, 800));
    expect(h.scroll.scrollEnabled).toBe(false);
    await act(async () => h.scroll.onContentSizeChange!(390, 920));
    expect(h.scroll.scrollEnabled).toBe(true);
  });
});

describe("plan 421: the light status bar only while the page is in front (Astra's code review, 4)", () => {
  it("the dock's buttons keep their gap inside the welcome's dock (plan 477, Codex's code review, 8)", async () => {
    await render();
    expect(h.dockStyle).toEqual({ gap: 6 });
  });

  it("a page pushed over it takes it away; back in front, it's there again", async () => {
    await render();
    expect(host.querySelector("[data-testid=status-bar]")).not.toBeNull();
    let leave: void | (() => void);
    await act(async () => {
      leave = h.focus!();
    });
    await act(async () => (leave as () => void)());
    expect(host.querySelector("[data-testid=status-bar]")).toBeNull();
    await act(async () => void h.focus!());
    expect(host.querySelector("[data-testid=status-bar]")).not.toBeNull();
  });
});
