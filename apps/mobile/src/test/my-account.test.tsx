// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, useEffect, useImperativeHandle, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 385 §1–4 (Astra's review): Settings and My Account rendered as screens, React Native's views drawn as DOM elements
 * (a pressable is a button named as VoiceOver names it), the mailbox, the boot and StoreKit given here.
 */
const h = vi.hoisted(() => ({
  which: "demo" as "demo" | "mail",
  boot: null as unknown,
  storeKit: true,
  pushed: [] as unknown[],
  readPlans: vi.fn(),
  readDevices: vi.fn(async () => {}),
  products: vi.fn(async () => [{ id: "app.terno.pro.monthly", displayPrice: "$14.99", periodUnit: "month", periodValue: 1 }]),
  scrollTo: vi.fn(),
  focus: vi.fn(),
  // the providers' values stay the same object from render to render, as theirs do
  client: { call: () => new Promise(() => {}) },
  pro: {} as object,
  devices: {} as object,
  store: null as object | null,
  success: vi.fn(),
  outcome: null as { outcome: string | null; error: string | null } | null,
  back: vi.fn(),
  announced: [] as string[],
  acts: [] as string[],
}));
h.pro = { readPlans: h.readPlans };
h.devices = { read: h.readDevices };

vi.mock("react-native", () => {
  type P = { ref?: Ref<unknown>; children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessible?: boolean };
  const aria = (p: P) => ({ ref: p.ref as Ref<HTMLElement>, "aria-label": p.accessibilityLabel, role: p.accessibilityRole === "header" ? "heading" : undefined });
  return {
    Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default },
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    useColorScheme: () => "light",
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    // a view lays itself out once, 400 pt down the page
    View: (p: P & { onLayout?: (e: unknown) => void }) => {
      const { onLayout } = p;
      useEffect(() => onLayout?.({ nativeEvent: { layout: { y: 400 } } }), [onLayout]);
      return createElement("div", aria(p), p.children);
    },
    Text: (p: P) => createElement("span", aria(p), p.children),
    Pressable: (p: P & { onPress?: () => void; disabled?: boolean }) => createElement("button", { ...aria(p), role: p.accessibilityRole === "link" ? "link" : undefined, disabled: p.disabled, onClick: p.onPress }, p.children),
    ScrollView: (p: P) => {
      useImperativeHandle(p.ref, () => ({ scrollTo: h.scrollTo }));
      return createElement("div", null, p.children);
    },
    ActivityIndicator: () => null,
    Switch: () => null,
    TextInput: () => null,
    Alert: { alert: vi.fn() },
    Linking: { openURL: vi.fn(async () => {}) },
    AccessibilityInfo: { sendAccessibilityEvent: h.focus, announceForAccessibility: (s: string) => h.announced.push(s) },
  };
});
vi.mock("expo-router", () => {
  const Stack = { Screen: () => null, Toolbar: Object.assign(() => null, { Button: () => null }) };
  const router = { push: (to: unknown) => h.pushed.push(to), back: h.back, canDismiss: () => false, dismissAll() {} };
  return { Stack, useRouter: () => router, useNavigation: () => ({ isFocused: () => true }), usePreventRemove: () => {}, useFocusEffect: () => {} };
});
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("../ui/icon", () => ({ Icon: () => null }));
vi.mock("../ui/reduce-motion", () => ({ useReduceMotion: () => false, useSolidGrounds: () => false }));
// plan 584: the page's light and the AI's mark are pictures (react-native-svg)
vi.mock("../ui/field", () => ({ Ground: () => null, Lights: () => null }));
vi.mock("../ui/ai-mark", () => ({ AiMark: () => null }));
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

const snacks: string[] = [];
vi.mock("../ui/snack-store", () => ({ snack: { show: (s: string) => snacks.push(s), error: (s: string) => snacks.push(s) } }));
// plan 445: the avatars' icon layer (Reanimated, the native modules) isn't drawn here
vi.mock("../ui/sender-icon", () => ({ SenderIcon: () => null }));
vi.mock("../../modules/terno-iap", () => ({
  get appStore() {
    const none = async () => [];
    h.store ??= { products: h.products, purchase: vi.fn(), unfinished: none, current: none, sync: async () => {}, finish: async () => {}, onTransaction: () => () => {}, showManageSubscriptions: async () => {} };
    return h.storeKit ? h.store : null;
  },
}));
vi.mock("../host/expo", () => ({ restoreMark: { get: async () => false, set: async () => {} } }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot, useCounts: () => h.boot?.counts ?? null }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: h.which }), useSwitchMailbox: () => async () => true }));
vi.mock("../lib/pro", () => ({
  usePro: () => h.pro,
  useDevicesCommands: () => h.devices,
  useDevicesState: () => ({ state: null, notMe: false }),
}));
vi.mock("../client-context", () => ({ useClient: () => h.client }));
vi.mock("../lib/haptics", () => ({ haptic: { success: h.success, act() {}, armed() {}, destructive() {}, selection() {}, warning() {}, error() {}, press() {}, pop() {} }, readyHaptic() {}, successHaptic: h.success }));
// what Get Pro came to, given here (apple-purchase.test.ts has how it's read)
vi.mock("../lib/apple-purchase", async (actual) => ({ ...(await actual<typeof import("../lib/apple-purchase")>()), appleAct: async (_flow: unknown, action: string) => (h.acts.push(action), h.outcome) }));

const { default: Settings } = await import("../app/settings/index");
const { default: MyAccount } = await import("../app/settings/my-account");
const { default: ProOffer } = await import("../app/settings/pro");
const { WELCOME_HOLD_MS } = await import("../ui/pro-welcome");
/** the welcome's check held before the page goes (plan 477 §5) */
const held = () => act(() => new Promise((r) => setTimeout(r, WELCOME_HOLD_MS + 20)));

// Free with a server whose catalog sells, as the phone's sample mail can boot with (its `demo` is false: plan 385, Astra's review)
const free = { plan: { tier: "free" }, offer: { available: true, tiers: [{ id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: null, yearly: null }], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
const boot = { demo: false, plan: free, owner: null, accounts: [], settings: { ai: { managed: null }, useSpaces: false }, counts: { inboxUnread: 57 } };

let root: Root;
let host: HTMLElement;
const render = async (screen: () => ReactNode) => {
  await act(async () => root.render(createElement(screen)));
  // StoreKit's product, read in an effect
  await act(async () => {});
};
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith(name));
const text = () => host.textContent ?? "";

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  h.boot = boot;
  h.which = "demo";
  h.storeKit = true;
  h.pushed.length = 0;
  h.announced.length = 0;
  h.acts.length = 0;
  snacks.length = 0;
  vi.clearAllMocks();
});
afterEach(() => act(() => root.unmount()));

describe("Pro's offer from the sample mail (plan 385 §4, plan 421; a demo never sells, plan 347)", () => {
  it("Settings → My Account → the Free row opens the offer's page: its way to your own mail, neither Get Pro nor Restore, nothing read", async () => {
    await render(Settings);
    await act(async () => button(t("mobile.pro.title"))!.click());
    await render(MyAccount);
    await act(async () => button(t("pro.plan.free"))!.click());
    expect(h.pushed).toEqual(["/settings/my-account", "/settings/pro"]);

    await render(ProOffer);
    // a Monday's count, never the mailbox's (it isn't theirs)
    expect(text()).toContain(t("mobile.pro.offer.sample"));
    expect(text()).toContain("43");
    expect(text()).not.toContain("57");
    expect(text()).toContain(t("mobile.pro.sample.note"));
    expect(button(t("mobile.pro.sample.add"))).toBeDefined();
    expect(button(t("pro.get", { price: "$14.99" }))).toBeUndefined();
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
    // nothing read from Terno's server or StoreKit for the sample mail
    expect(h.readPlans).not.toHaveBeenCalled();
    expect(h.readDevices).not.toHaveBeenCalled();
    expect(h.products).not.toHaveBeenCalled();
  });

  it("without StoreKit too: the page opens, with nothing to buy and no price", async () => {
    h.storeKit = false;
    await render(MyAccount);
    await act(async () => button(t("pro.plan.free"))!.click());
    expect(h.pushed).toEqual(["/settings/pro"]);
    await render(ProOffer);
    expect(button(t("mobile.pro.sample.add"))).toBeDefined();
    expect(text()).not.toContain("$14.99");
  });
});

describe("Pro's offer with your own mail (plan 421)", () => {
  it("sells: Get Pro with StoreKit's price, its terms and what Terno AI sends, Restore; Terno's plans read; My Account reads devices", async () => {
    h.which = "mail";
    await render(MyAccount);
    expect(h.readDevices).toHaveBeenCalled();
    await act(async () => button(t("pro.plan.free"))!.click());
    expect(h.pushed).toEqual(["/settings/pro"]);
    await render(ProOffer);
    expect(button(t("pro.get", { price: "$14.99" }))).toBeDefined();
    expect(text()).toContain(t("mobile.pro.offer.terms", { price: "$14.99" }));
    expect(text()).toContain(t("pro.buy.ai"));
    expect(button(t("mobile.pro.apple.restore"))).toBeDefined();
    expect(h.readPlans).toHaveBeenCalled();
  });

  it("leads with your own unread from 20 (the desktop box's count), a Monday's below it", async () => {
    h.which = "mail";
    await render(ProOffer);
    expect(text()).toContain("57");
    expect(text()).toContain(t("mobile.pro.offer.own"));
    expect(text()).toContain(t("mobile.pro.offer.own.few"));
    await act(() => root.unmount());
    root = createRoot(host);
    h.boot = { ...boot, counts: { inboxUnread: 19 } };
    await render(ProOffer);
    expect(text()).toContain(t("mobile.pro.offer.sample"));
    expect(text()).toContain(t("mobile.pro.offer.sample.few"));
  });

  it("without StoreKit the Free row says in one line that Pro can't be bought here, and opens nothing", async () => {
    h.storeKit = false;
    h.which = "mail";
    await render(MyAccount);
    expect(text()).toContain(t("mobile.pro.noStore"));
    expect(button(t("pro.plan.free"))).toBeUndefined();
  });
});

describe("Get Pro on the offer's page (plan 400, Astra's review 23)", () => {
  it.each([
    ["pro", 1],
    ["pending", 0],
    ["later", 0],
  ] as const)("a purchase that comes to %s plays success %i times, and only Pro closes the page", async (outcome, times) => {
    h.which = "mail";
    h.outcome = { outcome, error: null };
    await render(ProOffer);
    await act(async () => button(t("pro.get", { price: "$14.99" }))!.click());
    // Pro: felt as its check settles, and the page goes once the check has been seen (plan 477 §5)
    expect(h.back).not.toHaveBeenCalled();
    await held();
    expect(h.success).toHaveBeenCalledTimes(times);
    expect(h.back).toHaveBeenCalledTimes(times);
  });

  it("a closed sheet is silent", async () => {
    h.which = "mail";
    h.outcome = null;
    await render(ProOffer);
    await act(async () => button(t("pro.get", { price: "$14.99" }))!.click());
    expect(h.success).not.toHaveBeenCalled();
    expect(h.back).not.toHaveBeenCalled();
  });
});

describe("plan 421: the offer's page in Settings (Astra's code review)", () => {
  it("reads Terno's plans once as it opens, though the answer publishes a new boot (1)", async () => {
    h.which = "mail";
    await render(ProOffer);
    h.boot = { ...boot };
    await render(ProOffer);
    h.boot = { ...boot };
    await render(ProOffer);
    expect(h.readPlans).toHaveBeenCalledTimes(1);
  });

  it("closes onto My Account once when Pro arrives while it's open, with no button pressed (6)", async () => {
    h.which = "mail";
    await render(ProOffer);
    expect(h.back).not.toHaveBeenCalled();
    h.boot = { ...boot, plan: { ...free, plan: { tier: "pro" } } };
    await render(ProOffer);
    await render(ProOffer);
    await held();
    await render(ProOffer);
    expect(h.back).toHaveBeenCalledTimes(1);
  });

  it("Pro arriving while it's open: its check over the buttons as they were, never a shorter dock (plan 477, Codex's code review, 2)", async () => {
    h.which = "mail";
    await render(ProOffer);
    const labels = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const before = labels();
    h.boot = { ...boot, plan: { ...free, plan: { tier: "pro" } } };
    await act(async () => root.render(createElement(ProOffer)));
    expect(labels()).toEqual(before);
    await held();
  });

  it("VoiceOver hears what Restore came to each time, the same words twice too (7)", async () => {
    h.which = "mail";
    h.outcome = { outcome: "none", error: null };
    await render(ProOffer);
    await act(async () => button(t("mobile.pro.apple.restore"))!.click());
    await act(async () => button(t("mobile.pro.apple.restore"))!.click());
    expect(h.announced).toEqual([t("mobile.pro.apple.none"), t("mobile.pro.apple.none")]);
  });
});

describe("plan 505: Settings and My Account while AI is hidden", () => {
  const settings = { hideAi: true, ai: { managed: null, hidden: true }, useSpaces: false };
  const hidden = { ...boot, settings };

  it("Settings names neither Terno Pro nor the setup that shows it; its AI section, the way back, stays", async () => {
    h.boot = hidden;
    await render(Settings);
    expect(button(t("mobile.pro.title"))).toBeUndefined();
    expect(button(t("menu.showSetup"))).toBeUndefined();
    expect(button(t("settings.tab.ai"))).toBeDefined();
    h.boot = boot;
    await render(Settings);
    expect(button(t("mobile.pro.title"))).toBeDefined();
    expect(button(t("menu.showSetup"))).toBeDefined();
  });

  it("your card doesn't offer to sign in to Pro", async () => {
    h.which = "mail";
    const owner = { email: "ana@example.com", displayName: "Ana" };
    h.boot = { ...boot, owner };
    await render(Settings);
    expect(text()).toContain(t("mobile.pro.signIn"));
    h.boot = { ...hidden, owner };
    await render(Settings);
    expect(text()).toContain("ana@example.com");
    expect(text()).not.toContain(t("mobile.pro.signIn"));
  });

  it("My Account: the Free row offers nothing, and Restore Purchases, on the offer's page otherwise, is a row that says what it came to", async () => {
    h.which = "mail";
    await render(MyAccount);
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
    h.boot = hidden;
    h.outcome = { outcome: "none", error: null };
    await render(MyAccount);
    expect(button(t("pro.plan.free"))).toBeUndefined();
    expect(text()).toContain(t("mobile.pro.free.hintNoAi"));
    expect(text()).not.toMatch(/\bAI\b/);
    await act(async () => button(t("mobile.pro.apple.restore"))!.click());
    expect(snacks).toEqual([t("mobile.pro.apple.none")]);
    expect(h.acts).toEqual(["restore"]);
  });

  it("Restore Purchases is there with sales closed too, and not where nothing could be bought: no StoreKit, the sample mail", async () => {
    h.which = "mail";
    h.boot = { ...hidden, plan: { ...free, offer: { ...free.offer, available: false } } };
    await render(MyAccount);
    expect(button(t("mobile.pro.apple.restore"))).toBeDefined();
    h.storeKit = false;
    await act(() => root.unmount());
    root = createRoot(host);
    await render(MyAccount);
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
    h.storeKit = true;
    h.which = "demo";
    await act(() => root.unmount());
    root = createRoot(host);
    await render(MyAccount);
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
  });

  it("the offer's page, opened by a link or open as another device hides AI, closes and sells nothing", async () => {
    h.which = "mail";
    await render(ProOffer);
    expect(button(t("pro.get", { price: "$14.99" }))).toBeDefined();
    expect(h.back).not.toHaveBeenCalled();
    h.boot = hidden;
    await render(ProOffer);
    await render(ProOffer);
    expect(h.back).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("a subscriber keeps the plan and its management, and isn't asked for Terno AI's yes", async () => {
    h.which = "mail";
    const plan = { ...free, plan: { tier: "pro", store: "apple", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" }, purchase: { claim: "none", account: "ana@example.com", signInAgain: false, aiConsent: false } };
    h.boot = { ...boot, plan };
    await render(MyAccount);
    expect(button(t("pro.ai.use"))).toBeDefined();
    h.boot = { ...hidden, plan };
    await render(MyAccount);
    expect(button(t("pro.ai.use"))).toBeUndefined();
    expect(text()).toContain(t("errors.ai.hidden"));
    expect(button(t("pro.manage"))).toBeDefined();
    expect(button(t("pro.signOut"))).toBeDefined();
  });
});
