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
  product: vi.fn(async () => ({ id: "app.terno.pro.monthly", displayPrice: "$14.99" })),
  scrollTo: vi.fn(),
  focus: vi.fn(),
  // the providers' values stay the same object from render to render, as theirs do
  client: { call: () => new Promise(() => {}) },
  pro: {} as object,
  devices: {} as object,
  store: null as object | null,
  success: vi.fn(),
  outcome: null as { outcome: string | null; error: string | null } | null,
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
    AccessibilityInfo: { sendAccessibilityEvent: h.focus },
  };
});
vi.mock("expo-router", () => {
  const Stack = { Screen: () => null, Toolbar: Object.assign(() => null, { Button: () => null }) };
  const router = { push: (to: unknown) => h.pushed.push(to), back() {}, canDismiss: () => false, dismissAll() {} };
  return { Stack, useRouter: () => router, useNavigation: () => ({ isFocused: () => true }) };
});
vi.mock("../ui/icon", () => ({ Icon: () => null }));
vi.mock("../../modules/terno-iap", () => ({
  get appStore() {
    const none = async () => [];
    h.store ??= { product: h.product, purchase: vi.fn(), unfinished: none, current: none, sync: async () => {}, finish: async () => {}, onTransaction: () => () => {}, showManageSubscriptions: async () => {} };
    return h.storeKit ? h.store : null;
  },
}));
vi.mock("../host/expo", () => ({ restoreMark: { get: async () => false, set: async () => {} } }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: h.which }), useSwitchMailbox: () => async () => true }));
vi.mock("../lib/pro", () => ({
  usePro: () => h.pro,
  useDevicesCommands: () => h.devices,
  useDevicesState: () => ({ state: null, notMe: false }),
}));
vi.mock("../client-context", () => ({ useClient: () => h.client }));
vi.mock("../lib/haptics", () => ({ haptic: { success: h.success, act() {}, armed() {}, destructive() {}, selection() {}, warning() {}, error() {} }, successHaptic: h.success }));
// what Get Pro came to, given here (apple-purchase.test.ts has how it's read)
vi.mock("../lib/apple-purchase", async (actual) => ({ ...(await actual<typeof import("../lib/apple-purchase")>()), appleAct: async () => h.outcome }));

const { default: Settings } = await import("../app/settings/index");
const { default: MyAccount } = await import("../app/settings/my-account");

// Free with a server whose catalog sells, as the phone's sample mail can boot with (its `demo` is false: plan 385, Astra's review)
const free = { plan: { tier: "free" }, offer: { available: true, tiers: [{ id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: null, yearly: null }], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
const boot = { demo: false, plan: free, owner: null, accounts: [], settings: { ai: { managed: null }, useSpaces: false } };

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
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.boot = boot;
  h.which = "demo";
  h.storeKit = true;
  h.pushed.length = 0;
  vi.clearAllMocks();
});
afterEach(() => act(() => root.unmount()));

describe("My Account in the sample mail (plan 385 §4; a demo never sells, plan 347)", () => {
  it("opened from the sample Settings, shows Pro's card with its price, its way to your own mail, and neither Get Pro nor Restore", async () => {
    await render(Settings);
    await act(async () => button(t("mobile.pro.title"))!.click());
    expect(h.pushed).toEqual(["/settings/my-account"]);

    await render(MyAccount);
    expect(text()).toContain(t("pro.plan.adds"));
    expect(text()).toContain(t("mobile.pro.sample.note"));
    expect(text()).toContain("$14.99");
    expect(button(t("mobile.pro.sample.add"))).toBeDefined();
    expect(button(t("pro.get", { price: "$14.99" }))).toBeUndefined();
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
    // nothing read from Terno's server for the sample mail
    expect(h.readPlans).not.toHaveBeenCalled();
    expect(h.readDevices).not.toHaveBeenCalled();
  });

  it("with your own mail, the same plan sells, and Terno's plans and devices are read", async () => {
    h.which = "mail";
    await render(MyAccount);
    expect(button(t("pro.get", { price: "$14.99" }))).toBeDefined();
    expect(button(t("mobile.pro.apple.restore"))).toBeDefined();
    expect(h.readPlans).toHaveBeenCalled();
    expect(h.readDevices).toHaveBeenCalled();
  });
});

describe("the Free row leads to the offer (Astra's review of §1–4, 4)", () => {
  it.each(["demo", "mail"] as const)("in the %s mailbox, it scrolls to the card and moves VoiceOver's focus to its heading", async (which) => {
    h.which = which;
    await render(MyAccount);
    await act(async () => button(t("pro.plan.free"))!.click());
    expect(h.scrollTo).toHaveBeenCalledWith({ y: 400, animated: false });
    expect(h.focus).toHaveBeenCalledTimes(1);
    const [heading, event] = h.focus.mock.calls[0] as unknown as [HTMLElement, string];
    expect(event).toBe("focus");
    expect(heading.getAttribute("role")).toBe("heading");
    expect(heading.textContent).toBe(t("pro.plan.adds"));
  });
});

describe("My Account without StoreKit (Android; Astra's review of §1–4, 2)", () => {
  it("the sample mail shows Pro's card without a price, and nothing to buy", async () => {
    h.storeKit = false;
    await render(MyAccount);
    expect(text()).toContain(t("pro.plan.adds"));
    expect(button(t("mobile.pro.sample.add"))).toBeDefined();
    expect(text()).not.toContain("$14.99");
    expect(h.product).not.toHaveBeenCalled();
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
  });

  it("with your own mail, the Free row says in one line that Pro can't be bought here", async () => {
    h.storeKit = false;
    h.which = "mail";
    await render(MyAccount);
    expect(text()).toContain(t("mobile.pro.noStore"));
    expect(text()).not.toContain(t("pro.plan.adds"));
    expect(button(t("mobile.pro.apple.restore"))).toBeUndefined();
  });
});

describe("Get Pro in My Account (plan 400, Astra's review 23)", () => {
  it.each([
    ["pro", 1],
    ["pending", 0],
    ["later", 0],
  ] as const)("a purchase that comes to %s plays success %i times", async (outcome, times) => {
    h.which = "mail";
    h.outcome = { outcome, error: null };
    await render(MyAccount);
    await act(async () => button(t("pro.get", { price: "$14.99" }))!.click());
    expect(h.success).toHaveBeenCalledTimes(times);
  });

  it("a closed sheet is silent", async () => {
    h.which = "mail";
    h.outcome = null;
    await render(MyAccount);
    await act(async () => button(t("pro.get", { price: "$14.99" }))!.click());
    expect(h.success).not.toHaveBeenCalled();
  });
});
