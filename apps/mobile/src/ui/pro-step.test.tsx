// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, useEffect, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 386 step 3 (Astra's review, 1–4): Terno Pro before the account, rendered as a screen. React Native's views are DOM
 * elements (a pressable is a button named as VoiceOver names it); StoreKit, the backend's two Apple calls, the boot and
 * the router are given here.
 */
type Answer = { finish: boolean; state: "active" | "later" | "linked" | "ended" | "refused" };
const h = vi.hoisted(() => ({
  boot: null as unknown,
  product: null as null | (() => Promise<{ id: string; displayPrice: string } | null>),
  /** plan 461: StoreKit's yearly product too (none: monthly alone) */
  yearly: null as null | { id: string; displayPrice: string; price?: string; currency?: string; locale?: string; periodUnit?: string; periodValue?: number },
  prepared: [] as unknown[],
  purchase: null as null | (() => Promise<unknown>),
  submit: null as null | (() => Promise<Answer>),
  prepare: null as null | (() => Promise<unknown>),
  current: [] as { id: string; jws: string }[],
  pushed: [] as unknown[],
  replaced: [] as unknown[],
  shown: [] as string[],
  errors: [] as string[],
  haptic: vi.fn(),
  readPlans: vi.fn(),
  prevent: [] as boolean[],
  screen: {} as Record<string, unknown>,
  client: null as unknown,
  pro: null as unknown,
  store: null as unknown,
  noted: [] as unknown[],
  announced: [] as string[],
  os: "ios",
  asked: 0,
  asks: false,
}));
h.pro = { readPlans: h.readPlans };
h.client = {
  call: (method: string, args?: { interval?: string }) => {
    if (method === "plan.applePrepare") {
      h.prepared.push(args);
      return h.prepare ? h.prepare() : Promise.resolve({ appAccountToken: "6f1c1f4e-4a3e-4c55-9a40-6b1f0e0c9a11", productId: args?.interval === "year" ? "app.terno.pro.yearly" : "app.terno.pro.monthly" });
    }
    if (method === "plan.appleSubmit") return h.submit!();
    return new Promise(() => {});
  },
};
h.store = {
  products: async (ids: string[]) => {
    h.asked++;
    const month = await (h.product ? h.product() : Promise.resolve({ id: ids[0]!, displayPrice: "$11.99", price: "11.99", currency: "USD", periodUnit: "month", periodValue: 1 }));
    return [...(month ? [month] : []), ...(h.yearly ? [h.yearly] : [])];
  },
  purchase: () => h.purchase!(),
  unfinished: async () => [],
  current: async () => h.current,
  sync: async () => {},
  finish: async () => {},
  onTransaction: () => () => {},
};

vi.mock("react-native", () => {
  type P = { ref?: Ref<unknown>; children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { checked?: boolean }; accessibilityElementsHidden?: boolean };
  const roles: Record<string, string> = { header: "heading", alert: "alert", radio: "radio", radiogroup: "radiogroup" };
  const aria = (p: P) => ({
    ref: p.ref as Ref<HTMLElement>,
    "aria-label": p.accessibilityLabel,
    role: p.accessibilityRole ? roles[p.accessibilityRole] : undefined,
    ...(p.accessibilityRole === "radio" ? { "aria-checked": String(!!p.accessibilityState?.checked) } : {}),
    ...(p.accessibilityElementsHidden ? { "aria-hidden": "true" } : {}),
  });
  return {
    Platform: {
      get OS() {
        return h.os;
      },
      select: (o: Record<string, unknown>) => o.ios ?? o.default,
    },
    AccessibilityInfo: { announceForAccessibility: (text: string) => h.announced.push(text) },
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    useColorScheme: () => "light",
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    View: (p: P & { testID?: string }) => createElement("div", { ...aria(p), "data-testid": p.testID }, p.children),
    Text: (p: P) => createElement("span", aria(p), p.children),
    Pressable: (p: P & { onPress?: () => void; disabled?: boolean }) => createElement("button", { ...aria(p), disabled: p.disabled, onClick: p.onPress }, p.children),
    ScrollView: (p: P) => createElement("div", null, p.children),
    ActivityIndicator: () => null,
    Linking: { openURL: vi.fn(async () => {}) },
  };
});
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false, useSolidGrounds: () => false }));
// plan 584: the page's light and the AI's mark are pictures (react-native-svg)
vi.mock("./field", () => ({ Ground: () => null, Lights: () => null }));
vi.mock("./ai-mark", () => ({ AiMark: () => null }));
// plan 477 §5: the welcome's check as plain views (its animations' builders chain to nothing)
vi.mock("react-native-reanimated", () => {
  const chain: Record<string, () => unknown> = {};
  for (const k of ["duration", "delay", "easing"]) chain[k] = () => chain;
  type P = { children?: ReactNode; testID?: string };
  return {
    default: { View: (p: P) => createElement("div", { "data-testid": p.testID }, p.children) },
    Easing: { bezier: () => () => 0, out: () => () => 0, quad: () => 0 },
    Keyframe: function Keyframe() {
      return chain;
    },
    useReducedMotion: () => false,
    ReduceMotion: { Never: "never" },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: (f: () => object) => f(),
    withTiming: (v: number) => v,
  };
});

vi.mock("./onboarding-stack", () => ({ CloseButton: () => null }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock("expo-router", () => {
  const router = { push: (to: unknown) => h.pushed.push(to), replace: (to: unknown) => h.replaced.push(to) };
  return {
    Stack: { Screen: ({ options }: { options: Record<string, unknown> }) => ((h.screen = options), null) },
    useRouter: () => router,
    Redirect: ({ href }: { href: unknown }) => (useEffect(() => void h.replaced.push(href), [href]), null),
    usePreventRemove: (on: boolean) => h.prevent.push(on),
    useFocusEffect: () => {},
  };
});
vi.mock("../../modules/terno-iap", () => ({ appStore: h.store }));
vi.mock("../host/expo", () => ({ restoreMark: { get: async () => false, set: async () => {} } }));
vi.mock("../host/onboarding-record", () => ({ onboardingRecord: { note: (change: unknown) => h.noted.push(change) } }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot, useCounts: () => (h.boot as { counts?: unknown } | null)?.counts ?? null }));
vi.mock("../lib/notify-turn-on", () => ({ useSetupAsks: () => h.asks }));
vi.mock("../lib/pro", () => ({ usePro: () => h.pro }));
vi.mock("../lib/haptics", () => ({ successHaptic: h.haptic, haptic: { press() {}, pop() {} }, readyHaptic() {} }));
vi.mock("../client-context", () => ({ useClient: () => h.client }));
vi.mock("./snack-store", () => ({ snack: { show: (s: string) => h.shown.push(s), error: (s: string) => h.errors.push(s) } }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));

const { ProStep } = await import("./pro-step");
const { WELCOME_HOLD_MS } = await import("./pro-welcome");
/** the welcome's check held before the step goes on (plan 477 §5) */
const welcomeHeld = () => act(() => new Promise((r) => setTimeout(r, WELCOME_HOLD_MS + 20)));

const tier = { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: null, yearly: null };
const free = { plan: { tier: "free" }, offer: { available: true, tiers: [tier], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
const ADD_MAIL = "/welcome/add-mail";
const GET = t("pro.get", { price: "$11.99" });

let root: Root;
let host: HTMLElement;
const render = async () => {
  await act(async () => root.render(createElement(ProStep)));
  // StoreKit's product, read in an effect
  await act(async () => {});
};
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name);
const press = (name: string) => act(async () => button(name)!.click());
/** what's on screen: the page's unseen measuring copies left out (Astra's code review, 10) */
const text = () => {
  const visible = host.cloneNode(true) as HTMLElement;
  visible.querySelector("[data-testid=pro-offer-measure]")?.remove();
  // plan 461: the other length's terms, there for their height only
  for (const hidden of visible.querySelectorAll("[aria-hidden=true]")) hidden.remove();
  return visible.textContent ?? "";
};
const alert = () => host.querySelector("[role=alert]")?.textContent ?? null;
const held = <T,>() => {
  let release: (v: T) => void = () => {};
  const p = new Promise<T>((r) => (release = r));
  return { p, release: (v: T) => act(async () => release(v)) };
};

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  h.boot = { plan: free, counts: { inboxUnread: 0 } };
  h.product = null;
  h.yearly = null;
  h.prepared.length = 0;
  h.prepare = null;
  h.purchase = async () => ({ kind: "purchased", transaction: { id: "1", jws: "h.1.s" } });
  h.submit = async () => ({ finish: true, state: "active" });
  h.current = [];
  for (const list of [h.pushed, h.replaced, h.shown, h.errors, h.prevent, h.noted, h.announced]) list.length = 0;
  h.os = "ios";
  h.asked = 0;
  h.asks = false;
  h.screen = {};
  vi.clearAllMocks();
});
afterEach(() => act(() => root.unmount()));

describe("plan 386 step 3: what Terno Pro shows", () => {
  it("plan 421: the problem first (the sample's count before there's mail), what Pro is and what Terno AI sends; Get Pro, its terms, then the ways on", async () => {
    await render();
    expect(host.querySelector("[role=heading]")?.getAttribute("aria-label")).toBe(`43 ${t("mobile.pro.offer.sample")} ${t("mobile.pro.offer.sample.few")}`);
    for (const line of [t("mobile.pro.offer.what"), t("mobile.pro.offer.free"), t("pro.buy.ai"), t("mobile.pro.offer.terms", { price: "$11.99" })]) expect(text()).toContain(line);
    const names = [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([GET, t("mobile.onboarding.pro.skip"), t("mobile.pro.apple.restore"), t("mobile.settings.terms"), t("mobile.settings.privacy")]);
    // Terno's plans read as a Pro screen opens
    expect(h.readPlans).toHaveBeenCalledTimes(1);
  });

  it("no Get Pro without StoreKit's price: none while it's read, a line when there's no such product; Restore and Continue stay", async () => {
    h.product = () => new Promise(() => {});
    await render();
    expect(button(GET)).toBeUndefined();
    expect(text()).not.toContain("$11.99");
    expect(button(t("mobile.pro.apple.restore"))).toBeDefined();
    expect(button(t("mobile.onboarding.pro.skip"))).toBeDefined();
    await act(() => root.unmount());
    root = createRoot(host);
    h.product = async () => null;
    await render();
    expect(button(GET)).toBeUndefined();
    expect(text()).toContain(t("mobile.pro.apple.missing"));
    expect(button(t("mobile.pro.apple.restore"))).toBeDefined();
    expect(button(t("mobile.onboarding.pro.skip"))).toBeDefined();
  });

  it("plans 461, 584: with StoreKit's yearly product, Yearly or Monthly above Get Pro, yearly first and chosen; the terms and the purchase follow the choice", async () => {
    // without it: no choice, monthly with its price on the button
    await render();
    expect(host.querySelector("[role=radiogroup]")).toBeNull();
    expect(button(GET)!.textContent).toBe(GET);
    await act(() => root.unmount());
    root = createRoot(host);
    h.yearly = { id: "app.terno.pro.yearly", displayPrice: "$94.99", price: "94.99", currency: "USD", locale: "en-US", periodUnit: "year", periodValue: 1 };
    await render();
    const radios = [...host.querySelectorAll("[role=radio]")];
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["Yearly, $94.99 a year, $7.92 a month, Save 34%", "Monthly, $11.99 a month"]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    // the button is two words; VoiceOver hears what it charges
    const yearly = t("pro.getYearly", { price: "$94.99" });
    expect(button(yearly)!.textContent).toBe(t("mobile.pro.offer.get"));
    expect(text()).toContain(t("mobile.pro.offer.termsYearly", { price: "$94.99" }));
    expect(text()).not.toContain(t("mobile.pro.offer.terms", { price: "$11.99" }));
    await act(async () => (radios[1] as HTMLElement).click());
    expect(text()).toContain(t("mobile.pro.offer.terms", { price: "$11.99" }));
    expect(button(yearly)).toBeUndefined();
    h.purchase = async () => ({ kind: "cancelled" });
    await press(GET);
    await act(async () => (radios[0] as HTMLElement).click());
    h.purchase = async () => ({ kind: "purchased", transaction: { id: "1", jws: "h.1.s" } });
    await press(yearly);
    expect(h.prepared).toEqual([{ interval: "month" }, { interval: "year" }]);
    await welcomeHeld();
    expect(h.replaced).toEqual([ADD_MAIL]);
  });

  it("plan 584: Pro already on (Show Setup Again) is said, and the way on is Continue, never \"without Pro\"", async () => {
    h.boot = { plan: { ...free, plan: { tier: "pro" } }, counts: { inboxUnread: 319 } };
    await render();
    expect(host.querySelector("[role=heading]")?.getAttribute("aria-label")).toBe(`319 ${t("mobile.pro.offer.own")} ${t("mobile.pro.offer.own.few")}`);
    expect(text()).toContain(t("mobile.onboarding.pro.have"));
    expect(button(GET)).toBeUndefined();
    expect(button(t("mobile.onboarding.pro.skip"))).toBeUndefined();
    // Restore finding nothing on this Apple Account takes neither away, nor asks them to sign in (Codex's code review, 1)
    await press(t("mobile.pro.apple.restore"));
    expect(text()).toContain(t("mobile.onboarding.pro.have"));
    expect(alert()).toBe(t("mobile.pro.apple.none"));
    await press(t("common.continue"));
    expect(h.pushed).toEqual([ADD_MAIL]);
  });

  it("Continue without Pro opens Add your mail, Back still to this step", async () => {
    await render();
    await press(t("mobile.onboarding.pro.skip"));
    expect(h.pushed).toEqual([ADD_MAIL]);
    expect(h.replaced).toEqual([]);
  });

  it("notifications unanswered: Continue without Pro and a purchase go by their step (plan 540)", async () => {
    h.asks = true;
    await render();
    await press(t("mobile.onboarding.pro.skip"));
    expect(h.pushed).toEqual(["/welcome/notify"]);
    // waiting for approval isn't Pro: no faster checks for it (Codex's review of the step, 1)
    const bought = h.purchase;
    h.purchase = async () => ({ kind: "pending" });
    await press(GET);
    h.purchase = bought;
    await press(GET);
    await welcomeHeld();
    expect(h.replaced).toEqual(["/welcome/notify", "/welcome/notify?pro=1"]);
  });
});

describe("plan 386 step 3: what a purchase comes to (Astra's review, 1 and 3)", () => {
  it("bought: the haptic, \"Purchase received\" (never \"Pro is on\"), and Add your mail in this step's place", async () => {
    await render();
    await press(GET);
    // Pro confirmed: its check in the buttons' place, felt, and the step goes on once it's been seen (plan 477 §5)
    expect(host.querySelector('[data-testid="pro-welcome"]')).not.toBeNull();
    expect(h.replaced).toEqual([]);
    await welcomeHeld();
    expect(h.replaced).toEqual([ADD_MAIL]);
    expect(h.pushed).toEqual([]);
    expect(h.shown).toEqual([t("mobile.onboarding.pro.received")]);
    expect(h.shown).not.toContain(t("mobile.pro.apple.bought"));
    expect(h.haptic).toHaveBeenCalledTimes(1);
    expect(h.noted).toEqual([{ proHandedOff: true }]);
  });

  it("waiting for approval, or bought with Terno's word to come: their lines, then Add your mail in this step's place", async () => {
    h.purchase = async () => ({ kind: "pending" });
    await render();
    await press(GET);
    h.submit = async () => ({ finish: false, state: "later" });
    h.purchase = async () => ({ kind: "purchased", transaction: { id: "2", jws: "h.2.s" } });
    await press(GET);
    expect(h.shown).toEqual([t("mobile.onboarding.pro.pending"), t("mobile.onboarding.pro.later")]);
    expect(h.replaced).toEqual([ADD_MAIL, ADD_MAIL]);
    // noted with the onboarding, so Back from Add your mail and page 2's Continue skip this step (Astra's code review of step 3, 2)
    expect(h.noted).toEqual([{ proHandedOff: true }, { proHandedOff: true }]);
    // the haptic is a confirmed purchase's: not for one waiting for approval, nor one Terno hasn't confirmed (Astra's code review of step 3, 3)
    expect(h.haptic).not.toHaveBeenCalled();
  });

  it("a closed sheet says nothing and stays, Get Pro there again", async () => {
    h.purchase = async () => ({ kind: "cancelled" });
    await render();
    await press(GET);
    expect(h.replaced).toEqual([]);
    expect(h.shown).toEqual([]);
    expect(h.errors).toEqual([]);
    expect(alert()).toBeNull();
    expect(button(GET)).toBeDefined();
    expect(h.noted).toEqual([]);
  });

  it("a failure, or a subscription that's another account's, is said under the buttons; the step stays", async () => {
    h.prepare = async () => {
      throw new Error("Terno’s server can’t be reached. Check your connection and try again.");
    };
    await render();
    await press(GET);
    expect(alert()).toBe("Terno’s server can’t be reached. Check your connection and try again.");
    h.prepare = null;
    h.submit = async () => ({ finish: true, state: "linked" });
    await press(GET);
    expect(alert()).toBe(t("mobile.pro.apple.linked"));
    expect(h.replaced).toEqual([]);
    expect(h.shown).toEqual([]);
    expect(h.noted).toEqual([]);
  });

  it("Restore Purchases that finds a subscription goes on as a purchase; one that finds none says so", async () => {
    await render();
    await press(t("mobile.pro.apple.restore"));
    expect(alert()).toBe(t("mobile.onboarding.pro.none"));
    h.current = [{ id: "3", jws: "h.3.s" }];
    await press(t("mobile.pro.apple.restore"));
    await welcomeHeld();
    expect(h.replaced).toEqual([ADD_MAIL]);
    expect(h.shown).toEqual([t("mobile.onboarding.pro.received")]);
    expect(h.haptic).toHaveBeenCalledTimes(1);
  });

  it("Restore that finds a subscription Terno can't confirm yet: its own line and no success haptic, never \"Purchase received\" (Astra's code review of step 3, 3)", async () => {
    h.current = [{ id: "4", jws: "h.4.s" }];
    h.submit = async () => ({ finish: false, state: "later" });
    await render();
    await press(t("mobile.pro.apple.restore"));
    expect(h.shown).toEqual([t("mobile.onboarding.pro.restoreLater")]);
    expect(h.shown).not.toContain(t("mobile.onboarding.pro.received"));
    expect(h.shown).not.toContain(t("mobile.onboarding.pro.later"));
    expect(h.haptic).not.toHaveBeenCalled();
    expect(h.replaced).toEqual([ADD_MAIL]);
  });

  it("the plan stops offering Pro mid-purchase: the step and its button stay, can't be left, and the outcome comes once", async () => {
    const answer = held<Answer>();
    h.submit = () => answer.p;
    await render();
    await press(GET);
    // what the purchase does to the plan before its answer: a paid purchase waiting, so no longer offered
    h.boot = { plan: { ...free, purchase: { ...free.purchase, claim: "paid" } }, counts: { inboxUnread: 0 } };
    await render();
    expect(button(t("mobile.pro.apple.buying"))).toBeDefined();
    expect(h.prevent.at(-1)).toBe(true);
    expect(h.screen).toMatchObject({ gestureEnabled: false, headerBackVisible: false });
    // nothing else can start meanwhile
    expect(button(t("mobile.onboarding.pro.skip"))?.disabled).toBe(true);
    expect(button(t("mobile.pro.apple.restoring"))).toBeUndefined();
    await answer.release({ finish: true, state: "active" });
    await render();
    await welcomeHeld();
    expect(h.replaced).toEqual([ADD_MAIL]);
    expect(h.shown).toEqual([t("mobile.onboarding.pro.received")]);
    expect(h.haptic).toHaveBeenCalledTimes(1);
    expect(h.prevent.at(-1)).toBe(false);
  });

  it("VoiceOver hears each finished action's line under the buttons once, the same words twice too; a closed sheet and a purchase made say nothing there (Astra's code review of step 3, 4)", async () => {
    await render();
    await press(t("mobile.pro.apple.restore"));
    await press(t("mobile.pro.apple.restore"));
    expect(alert()).toBe(t("mobile.onboarding.pro.none"));
    expect(h.announced).toEqual([t("mobile.onboarding.pro.none"), t("mobile.onboarding.pro.none")]);
    h.prepare = async () => {
      throw new Error("Terno’s server can’t be reached. Check your connection and try again.");
    };
    await press(GET);
    expect(h.announced.at(-1)).toBe("Terno’s server can’t be reached. Check your connection and try again.");
    h.prepare = null;
    h.purchase = async () => ({ kind: "cancelled" });
    await press(GET);
    expect(h.announced).toHaveLength(3);
    // a purchase made goes on with its snack, which announces itself
    h.purchase = async () => ({ kind: "purchased", transaction: { id: "5", jws: "h.5.s" } });
    await press(GET);
    expect(h.announced).toHaveLength(3);
  });

  it("on Android the line's live region says it: nothing announced on top", async () => {
    h.os = "android";
    await render();
    await press(t("mobile.pro.apple.restore"));
    expect(alert()).toBe(t("mobile.onboarding.pro.none"));
    expect(h.announced).toEqual([]);
  });
});

describe("plan 400: Terno Pro in Settings' Show Setup Again", () => {
  it("a purchase is a real one, but the record stays as it was and Add your mail is the preview's", async () => {
    const { OnboardingFlowProvider } = await import("./onboarding-flow");
    const { PREVIEW_WAY } = await import("../lib/onboarding");
    const flow = { way: PREVIEW_WAY, note: () => {}, close: () => {} };
    await act(async () => root.render(createElement(OnboardingFlowProvider, { value: flow, children: createElement(ProStep) })));
    await act(async () => {});
    await press(t("mobile.onboarding.pro.skip"));
    await press(GET);
    expect(h.pushed).toEqual(["/setup/add-mail"]);
    await welcomeHeld();
    expect(h.replaced).toEqual(["/setup/add-mail"]);
    expect(h.shown).toEqual([t("mobile.onboarding.pro.received")]);
    expect(h.noted).toEqual([]);
  });
});

describe("plan 421: Show Setup Again's Close while an action runs (Astra's code review, 5)", () => {
  it("is gone while Get Pro runs, as Back is, and back once it ends", async () => {
    const { OnboardingFlowProvider } = await import("./onboarding-flow");
    const { PREVIEW_WAY } = await import("../lib/onboarding");
    const flow = { way: PREVIEW_WAY, note: () => {}, close: () => {} };
    const answer = held<Answer>();
    h.submit = () => answer.p;
    const draw = () => act(async () => root.render(createElement(OnboardingFlowProvider, { value: flow, children: createElement(ProStep) })));
    await draw();
    await act(async () => {});
    expect(h.screen.headerRight).toBeTypeOf("function");
    await press(GET);
    await draw();
    expect(h.screen.headerRight).toBeUndefined();
    await answer.release({ finish: true, state: "refused" });
    await draw();
    expect(h.screen.headerRight).toBeTypeOf("function");
  });
});

describe("plan 400: Terno Pro in Show Setup Again over the sample mail (Astra's code review, 6)", () => {
  it("says nothing's bought there: no Get Pro, and Restore held", async () => {
    const { OnboardingFlowProvider } = await import("./onboarding-flow");
    const { MailboxProvider } = await import("../lib/mailbox-context");
    const { PREVIEW_WAY } = await import("../lib/onboarding");
    const flow = { way: PREVIEW_WAY, note: () => {}, close: () => {} };
    const mailbox = { which: "demo" as const, switchTo: async () => "busy" as const, landOnMail: async () => {} };
    await act(async () => root.render(createElement(MailboxProvider, { value: mailbox, children: createElement(OnboardingFlowProvider, { value: flow, children: createElement(ProStep) }) })));
    await act(async () => {});
    expect(button(GET)).toBeUndefined();
    expect(text()).toContain(t("mobile.pro.sample.note"));
    expect(button(t("mobile.pro.apple.restore"))!.disabled).toBe(true);
    // neither StoreKit nor Terno's plans asked for the sample mail (Astra's code review of plan 421, 8)
    expect(h.asked).toBe(0);
    expect(h.readPlans).not.toHaveBeenCalled();
  });
});

describe("plan 505: the step while AI is hidden", () => {
  it("gives way to Add your mail, but never under a purchase that's running", async () => {
    const hidden = { ...(h.boot as object), settings: { hideAi: true } };
    const shown = h.boot;
    h.boot = hidden;
    await render();
    expect(h.replaced).toEqual(["/welcome/add-mail"]);
    expect(host.querySelectorAll("button")).toHaveLength(0);
    h.replaced.length = 0;
    h.boot = shown;
    let done!: (v: unknown) => void;
    h.purchase = () => new Promise((r) => (done = r));
    await render();
    await act(async () => button(GET)!.click());
    h.boot = { ...hidden };
    await render();
    expect(h.replaced).toEqual([]);
    expect(button(t("mobile.pro.apple.buying"))).toBeDefined();
    await act(async () => done({ kind: "cancelled" }));
    await render();
    expect(h.replaced).toEqual(["/welcome/add-mail"]);
  });
});
