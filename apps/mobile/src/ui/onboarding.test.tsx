import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 386's intro pager, rendered by hand: its hooks are stand-ins (state kept across renders here, the scroll view's
 * handle a spy) and the test reads the elements each render returns. Nothing is mounted.
 */
const WIDTH = 390;
const scrollTo = vi.fn();
let reduced = false;
let states: unknown[] = [];
let hook = 0;

vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useState: (init: unknown) => {
    const k = hook++;
    if (!(k in states)) states[k] = typeof init === "function" ? (init as () => unknown)() : init;
    return [states[k], (v: unknown) => (states[k] = typeof v === "function" ? (v as (x: unknown) => unknown)(states[k]) : v)];
  },
  useRef: () => ({ current: { scrollTo } }),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: WIDTH, height: 844, fontScale: 1 }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push() {} }) }));
vi.mock("../host/onboarding-record", () => ({ onboardingRecord: { note() {} } }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({}) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./brand-mark", () => ({ BrandMark: "BrandMark" }));
vi.mock("./connect-choices", () => ({ ConnectChoices: "ConnectChoices" }));
vi.mock("./feed-row", () => ({ FeedItemStill: "FeedItemStill" }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./primary-button", () => ({ PrimaryButton: "PrimaryButton" }));
vi.mock("./reader-ai", () => ({ AiCardView: "AiCardView" }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => reduced }));
vi.mock("./thread-row", () => ({ ThreadRowStill: "ThreadRowStill" }));
vi.mock("./type", () => ({ type: {} }));

const { IntroPager } = await import("./onboarding");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const render = () => {
  hook = 0;
  const tree = [...elements(IntroPager())];
  return { pager: tree.find((e) => e.type === "ScrollView" && e.props.horizontal)!, next: tree.find((e) => e.type === "PrimaryButton")! };
};

beforeEach(() => {
  states = [];
  scrollTo.mockClear();
});

describe("plan 386: the intro's Continue (Astra's code review, 4)", () => {
  it("slides to page 2 by scrollTo alone: the render after it writes no offset that would cut the slide short", () => {
    (render().next.props.onPress as () => void)();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ x: WIDTH, animated: true });
    const after = render();
    expect(after.pager.props.contentOffset).toBeUndefined();
    // the dots follow: Continue now finishes the intro
    expect(states[0]).toBe(1);
  });

  it("with Reduce Motion, the page changes without moving", () => {
    reduced = true;
    (render().next.props.onPress as () => void)();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ x: WIDTH, animated: false });
    reduced = false;
  });
});
