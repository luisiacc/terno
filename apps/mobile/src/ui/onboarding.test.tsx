import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 386's intro pager, rendered by hand: its hooks are stand-ins (state kept across renders here, the scroll view's
 * handle a spy) and the test reads the elements each render returns. Nothing is mounted.
 */
const WIDTH = 390;
const scrollTo = vi.fn();
let reduced = false;
const pushed: unknown[] = [];
let plan: unknown = undefined;
let storeKit = false;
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
vi.mock("expo-router", () => ({ useRouter: () => ({ push: (to: unknown) => pushed.push(to) }) }));
vi.mock("../../modules/terno-iap", () => ({
  get appStore() {
    return storeKit ? {} : null;
  },
}));
vi.mock("../lib/boot", () => ({ useBoot: () => ({ plan }) }));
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
  pushed.length = 0;
  plan = undefined;
  storeKit = false;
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

describe("plan 386 §3: page 2's Continue", () => {
  const free = { plan: { tier: "free" }, offer: { available: true, tiers: [{ id: "pro" }], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
  const finish = () => {
    (render().next.props.onPress as () => void)();
    (render().next.props.onPress as () => void)();
  };

  it("opens Terno Pro where the App Store offers it", () => {
    plan = free;
    storeKit = true;
    finish();
    expect(pushed).toEqual(["/welcome/pro"]);
  });

  it("opens Add your mail without StoreKit, or when the plan offers nothing", () => {
    plan = free;
    finish();
    storeKit = true;
    plan = { ...free, purchase: { ...free.purchase, claim: "paid" } };
    states = [];
    finish();
    expect(pushed).toEqual(["/welcome/add-mail", "/welcome/add-mail"]);
  });
});
