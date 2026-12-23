import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 386's intro pager, rendered by hand: its hooks are stand-ins (state kept across renders here, the scroll view's
 * handle a spy) and the test reads the elements each render returns. Nothing is mounted.
 */
const WIDTH = 390;
let width = WIDTH;
const scrollTo = vi.fn();
let reduced = false;
const pushed: unknown[] = [];
let plan: unknown = undefined;
let storeKit = false;
let shown = true;
let states: unknown[] = [];
// each state change asked for (a render, in React)
let sets = 0;
let hook = 0;
// refs kept across renders as state is; effects run at their call when their deps changed (in order, as React's do)
let refs: { current: unknown }[] = [];
let refHook = 0;
let deps: (unknown[] | undefined)[] = [];
let effectHook = 0;

vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useState: (init: unknown) => {
    const k = hook++;
    if (!(k in states)) states[k] = typeof init === "function" ? (init as () => unknown)() : init;
    return [states[k], (v: unknown) => (sets++, (states[k] = typeof v === "function" ? (v as (x: unknown) => unknown)(states[k]) : v))];
  },
  useRef: (init: unknown) => {
    const k = refHook++;
    if (!(k in refs)) refs[k] = { current: init === null ? { scrollTo } : init };
    return refs[k];
  },
  useEffect: (effect: () => void, on: unknown[]) => {
    const k = effectHook++;
    const before = deps[k];
    deps[k] = on;
    if (!before || on.some((d, i) => !Object.is(d, before[i]))) effect();
  },
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width, height: 844, fontScale: 1 }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: (to: unknown) => pushed.push(to) }) }));
vi.mock("../../modules/terno-iap", () => ({
  get appStore() {
    return storeKit ? {} : null;
  },
}));
vi.mock("../lib/boot", () => ({ useBoot: () => ({ plan, settings: { hideAi: false } }) }));
let asks = false;
vi.mock("../lib/notify-turn-on", () => ({ useSetupAsks: () => asks }));
const record = { introSeen: false, mailShown: false, proHandedOff: false };
vi.mock("../host/onboarding-record", () => ({ onboardingRecord: { read: () => record, note: (change: Partial<typeof record>) => Object.assign(record, change) } }));
let which = "mail";
const switched: unknown[] = [];
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which, landOnMail: "landOnMail" }), useSwitchMailbox: () => async (to: unknown) => switched.push(to) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./ask-reel", () => ({ AskReel: "AskReel" }));
vi.mock("./brand-mark", () => ({ BrandMark: "BrandMark" }));
vi.mock("./connect-choices", () => ({ ConnectChoices: "ConnectChoices" }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./matters-reel", () => ({ MattersReel: "MattersReel" }));
vi.mock("./primary-button", () => ({ PrimaryButton: "PrimaryButton" }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => reduced }));
vi.mock("./thread-row", () => ({ ThreadRowStill: "ThreadRowStill" }));
vi.mock("./type", () => ({ type: {} }));
vi.mock("../lib/use-shown", () => ({ useShown: () => shown }));
// Welcome's flow, or Show Setup Again's preview (plan 400): the real ways, the record as the stand-in above
const { WELCOME_WAY, PREVIEW_WAY } = await import("../lib/onboarding");
const closed = vi.fn();
let preview = false;
vi.mock("./onboarding-flow", () => ({
  useOnboardingFlow: () => (preview ? { way: PREVIEW_WAY, note: () => {}, close: closed } : { way: WELCOME_WAY, note: (change: Partial<typeof record>) => Object.assign(record, change), close: null }),
}));
vi.mock("./onboarding-stack", () => ({ CloseButton: "CloseButton" }));

const { AddYourMail, IntroPager } = await import("./onboarding");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const render = () => {
  hook = 0;
  refHook = 0;
  effectHook = 0;
  const tree = [...elements(IntroPager())];
  return { tree, pager: tree.find((e) => e.type === "ScrollView" && e.props.horizontal)!, next: tree.find((e) => e.type === "PrimaryButton")!, reel: tree.find((e) => e.type === "MattersReel")!, ask: tree.find((e) => e.type === "AskReel")! };
};

beforeEach(() => {
  Object.assign(record, { introSeen: false, mailShown: false, proHandedOff: false });
  states = [];
  refs = [];
  deps = [];
  width = WIDTH;
  scrollTo.mockClear();
  pushed.length = 0;
  plan = undefined;
  storeKit = false;
  shown = true;
  preview = false;
  asks = false;
  closed.mockClear();
  which = "mail";
  switched.length = 0;
});

describe("plan 386: the intro's Continue (Astra's code review, 4)", () => {
  it("slides to page 2 by scrollTo alone: the render after it writes no offset that would cut the slide short", () => {
    (render().next.props.onPress as () => void)();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ x: WIDTH, animated: true });
    const after = render();
    expect(after.pager.props.contentOffset).toBeUndefined();
    // the dots follow
    expect(states[0]).toBe(1);
  });

  it("with Reduce Motion, the page changes without moving", () => {
    reduced = true;
    (render().next.props.onPress as () => void)();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ x: WIDTH, animated: false });
    reduced = false;
  });
});

describe("plan 386 §3: the last page's Continue (plan 497: page 3)", () => {
  const free = { plan: { tier: "free" }, offer: { available: true, tiers: [{ id: "pro" }], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
  const finish = () => {
    for (let k = 0; k < 3; k++) (render().next.props.onPress as () => void)();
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

  it("goes by the notifications step while they're unanswered, after Terno Pro's where that's offered; Skip goes past it (plan 540)", () => {
    asks = true;
    plan = free;
    finish();
    storeKit = true;
    states = [];
    finish();
    expect(pushed).toEqual(["/welcome/notify", "/welcome/pro"]);
    states = [];
    (render().tree.find((e) => e.type === "Pressable" && e.props.accessibilityRole === "button")!.props.onPress as () => void)();
    expect(pushed.at(-1)).toBe("/welcome/add-mail");
  });

  // the step noted it (pro-step.test.tsx): Ask to Buy, or a purchase Terno couldn't confirm yet, leaves the plan Free and offered
  for (const outcome of ["pending", "later"]) {
    it(`after the Pro step handed a purchase off (${outcome}), Back from Add your mail and Continue go to Add your mail, not Get Pro (Astra's code review of step 3, 2)`, () => {
      plan = free;
      storeKit = true;
      finish();
      expect(pushed).toEqual(["/welcome/pro"]);
      // the step's purchase: Add your mail in its place, and noted
      record.proHandedOff = true;
      // Back from Add your mail: page 3 again, still offered as the plan reads, and Continue
      (render().next.props.onPress as () => void)();
      expect(pushed).toEqual(["/welcome/pro", "/welcome/add-mail"]);
    });
  }
});

describe("plan 398: the reel plays while page 2 is in view (Astra's review, 1 and 2)", () => {
  const scroll = (x: number) => (render().pager.props.onScroll as (e: unknown) => void)({ nativeEvent: { contentOffset: { x } } });

  it("not from Continue's press, but once the slide reaches page 2; a drag away stops it", () => {
    (render().next.props.onPress as () => void)();
    // Continue moved the dots at once; the slide is still on its way
    expect(states[0]).toBe(1);
    expect(render().reel.props.playing).toBe(false);
    scroll(WIDTH / 2);
    expect(render().reel.props.playing).toBe(false);
    scroll(WIDTH);
    expect(render().reel.props.playing).toBe(true);
    scroll(WIDTH - 40);
    expect(render().reel.props.playing).toBe(false);
  });

  it("only while its screen is in front and the app active", () => {
    scroll(WIDTH);
    shown = false;
    expect(render().reel.props.playing).toBe(false);
  });

  it("with Reduce Motion, Continue's page change is the arrival (no slide to wait for)", () => {
    reduced = true;
    (render().next.props.onPress as () => void)();
    expect(render().reel.props.playing).toBe(true);
    reduced = false;
  });

  it("isn't built until the pages first move toward page 2 (Astra's code review, 9)", () => {
    expect(render().reel.props.armed).toBe(false);
    scroll(12);
    expect(render().reel.props.armed).toBe(true);
    // and stays built, back on page 1
    scroll(0);
    expect(render().reel.props.armed).toBe(true);
  });

  it("page 3's film has its own turn: built as page 3 is neared, playing only there, while page 2's has stopped (plan 497)", () => {
    scroll(WIDTH);
    expect(render().ask.props).toMatchObject({ armed: false, playing: false });
    scroll(WIDTH + 12);
    expect(render().ask.props).toMatchObject({ armed: true, playing: false });
    expect(render().reel.props.playing).toBe(false);
    scroll(2 * WIDTH);
    expect(render().ask.props.playing).toBe(true);
    expect(render().reel.props.playing).toBe(false);
    shown = false;
    expect(render().ask.props.playing).toBe(false);
    shown = true;
    // back to page 2: its reel again, and both stay built
    scroll(WIDTH);
    expect(render().reel.props).toMatchObject({ armed: true, playing: true });
    expect(render().ask.props).toMatchObject({ armed: true, playing: false });
  });

  it("a drag changes state only as it reaches or leaves a page's edge, not on each event between (plan 400, Astra's review, 19)", () => {
    scroll(12);
    // armed, and page 1 left
    expect(sets).toBeGreaterThan(0);
    sets = 0;
    for (const x of [40, 120, 200, 300, WIDTH - 1]) scroll(x);
    expect(sets).toBe(0);
    scroll(WIDTH);
    expect(sets).toBe(1);
    expect(render().reel.props.playing).toBe(true);
    scroll(WIDTH);
    expect(sets).toBe(1);
    scroll(WIDTH - 40);
    scroll(WIDTH - 80);
    expect(sets).toBe(2);
  });

  it("a new width puts page 2 back in place, without a slide, and keeps it in view (Astra's code review, 7)", () => {
    render();
    expect(scrollTo).not.toHaveBeenCalled();
    (render().next.props.onPress as () => void)();
    scroll(WIDTH);
    scrollTo.mockClear();
    width = 844;
    // the rotation's first render: the offset still at the old width, between pages
    render();
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ x: 844, animated: false });
    expect(render().reel.props.playing).toBe(true);
  });
});

describe("plan 400: Settings' Show Setup Again, a preview of the intro", () => {
  const free = { plan: { tier: "free" }, offer: { available: true, tiers: [{ id: "pro" }], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
  const finish = () => {
    for (let k = 0; k < 3; k++) (render().next.props.onPress as () => void)();
  };

  it("walks its own steps and notes nothing: the real Welcome still opens on the intro", () => {
    preview = true;
    finish();
    expect(pushed).toEqual(["/setup/add-mail"]);
    states = [];
    const skip = render().tree.find((e) => e.type === "Pressable" && e.props.accessibilityRole === "button")!;
    (skip.props.onPress as () => void)();
    expect(pushed).toEqual(["/setup/add-mail", "/setup/add-mail"]);
    expect(record).toEqual({ introSeen: false, mailShown: false, proHandedOff: false });
  });

  it("offers Terno Pro wherever the build sells it, whatever the plan reads or a purchase handed off", () => {
    preview = true;
    storeKit = true;
    plan = { ...free, plan: { tier: "pro" } };
    record.proHandedOff = true;
    finish();
    expect(pushed).toEqual(["/setup/pro"]);
    // no StoreKit (Android): no step to show
    storeKit = false;
    states = [];
    finish();
    expect(pushed).toEqual(["/setup/pro", "/setup/add-mail"]);
  });

  it("has Close on the pages, Welcome none", () => {
    expect(render().tree.some((e) => e.type === "CloseButton")).toBe(false);
    preview = true;
    const close = render().tree.find((e) => e.type === "CloseButton")!;
    (close.props.onPress as () => void)();
    expect(closed).toHaveBeenCalledOnce();
  });
});

describe("plan 400: Add your mail in Show Setup Again (Astra's code review, 1)", () => {
  const add = () => {
    hook = 0;
    refHook = 0;
    effectHook = 0;
    return [...elements(AddYourMail())];
  };

  it("Welcome's choices land on Mail and offer the sample mail; the preview's close it and don't", () => {
    const welcome = add().find((e) => e.type === "ConnectChoices")!;
    expect([welcome.props.sample, welcome.props.onConnected]).toEqual([true, "landOnMail"]);
    preview = true;
    const shown = add().find((e) => e.type === "ConnectChoices")!;
    expect([shown.props.sample, shown.props.onConnected]).toEqual([false, closed]);
  });

  it("over the sample mail it connects nothing: the way to your own mail in its place", () => {
    preview = true;
    which = "demo";
    const tree = add();
    expect(tree.some((e) => e.type === "ConnectChoices")).toBe(false);
    (tree.find((e) => e.type === "PrimaryButton")!.props.onPress as () => void)();
    expect(switched).toEqual(["mail"]);
  });
});
