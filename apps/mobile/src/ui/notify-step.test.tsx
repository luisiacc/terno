// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_WAY, WELCOME_WAY } from "../lib/onboarding";

/** Plan 540 stage 1: the notifications step of setup: what each answer notes and turns on, and that both go on */
const h = vi.hoisted(() => ({
  answer: "granted" as string | null,
  preview: false,
  focused: true,
  params: {} as { pro?: string },
  measured: [] as unknown[],
  saved: [] as unknown[],
  noted: [] as unknown[],
  replaced: [] as unknown[],
}));
const button = ({ label, onPress }: { label: string; onPress: () => void }) => createElement("button", { onClick: onPress }, label);
vi.mock("react-native", async () => {
  const { createElement: e, useEffect } = await import("react");
  // laid out at once, 130 pt tall
  const box = ({ children, onLayout }: { children?: unknown; onLayout?: (e: unknown) => void }) => (useEffect(() => onLayout?.({ nativeEvent: { layout: { height: 130 } } }), []), e("div", null, children as never));
  return { View: box, Text: box, ScrollView: box, StyleSheet: { create: <T,>(s: T) => s }, useWindowDimensions: () => ({ fontScale: 1 }) };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => h.params, useRouter: () => ({ replace: (to: unknown) => h.replaced.push(to) }), useNavigation: () => ({ isFocused: () => h.focused }) }));
vi.mock("../host/notify-record", () => ({ notifyRecord: { note: (change: unknown) => h.noted.push(change), read: () => ({}), subscribe: () => () => {} } }));
vi.mock("./overlay-stack", () => ({ GAP: 12, overlayStack: { measure: (layer: string, height: number) => h.measured.push([layer, height]) } }));
vi.mock("../lib/boot", () => ({ useBoot: () => ({ settings: { phoneMailPush: false }, accounts: [] }), useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), true) }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
vi.mock("../lib/notify-permission", () => ({ useNotifyPermission: () => ({ permission: "notDetermined", request: async () => h.answer }) }));
vi.mock("../lib/pro", () => ({ useDevicesState: () => ({ state: null }) }));
vi.mock("../theme", () => ({ metrics: { gutter: 20 }, usePalette: () => ({}) }));
vi.mock("./lock-screen", () => ({ BUZZ_AT: 0, LockScreen: () => null, GROWS: {}, pictureSize: () => null }));
vi.mock("./marked-title", () => ({ MarkedTitle: () => null }));
vi.mock("./onboarding-flow", () => ({ useOnboardingFlow: () => ({ way: h.preview ? PREVIEW_WAY : WELCOME_WAY }) }));
vi.mock("./primary-button", () => ({ PrimaryButton: button }));
vi.mock("./pro-offer", () => ({ OfferTextButton: button }));
vi.mock("./snack-store", () => ({ snack: { error() {} } }));
vi.mock("./type", () => ({ type: {} }));

const { NotifyStep } = await import("./notify-step");

let root: Root;
let page: HTMLElement;
/** the step opened anew, and one of its buttons pressed */
const answer = async (label: string) => {
  for (const list of [h.saved, h.noted, h.replaced]) list.length = 0;
  await act(async () => root.render(createElement(NotifyStep, { key: Math.random() })));
  await act(async () => [...page.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  page = document.createElement("div");
  root = createRoot(page);
  Object.assign(h, { answer: "granted", preview: false, focused: true, params: {}, measured: [] });
});
afterEach(() => act(async () => root.unmount()));

describe("plan 540 stage 1: notifications in setup", () => {
  const on = t("mobile.notify.turnOn");
  const notNow = t("install.offer.notNow");

  it("Turn On turns them on and goes on to Add your mail in its place; refused, it only goes on", async () => {
    await answer(on);
    expect([h.saved, h.noted, h.replaced]).toEqual([[{ notifications: true }], [{ answered: true }], ["/welcome/add-mail"]]);
    h.answer = "denied";
    await answer(on);
    expect([h.saved, h.noted, h.replaced]).toEqual([[], [{ answered: true }], ["/welcome/add-mail"]]);
  });

  it("after a purchase in setup, faster checks with it: nothing left to ask over What matters", async () => {
    h.params = { pro: "1" };
    await answer(on);
    expect([h.saved, h.noted]).toEqual([[{ notifications: true, phoneMailPush: true }], [{ answered: true, fasterAnswered: true }]]);
  });

  it("Not Now is an answer; iOS giving none isn't, and setup goes on all the same", async () => {
    await answer(notNow);
    expect([h.saved, h.noted, h.replaced]).toEqual([[], [{ answered: true }], ["/welcome/add-mail"]]);
    h.answer = null;
    await answer(on);
    expect([h.saved, h.noted, h.replaced]).toEqual([[], [], ["/welcome/add-mail"]]);
  });

  it("in Show Setup Again, Not Now notes nothing and the preview goes on in its own steps", async () => {
    h.preview = true;
    await answer(notNow);
    expect([h.noted, h.replaced]).toEqual([[], ["/setup/add-mail"]]);
  });

  it("keeps the purchase's snack off its buttons while it's there (Codex's review of the step, 2)", async () => {
    await act(async () => root.render(createElement(NotifyStep)));
    expect(h.measured.at(-1)).toEqual(["foot", 118]);
    await act(async () => root.render(null));
    expect(h.measured.at(-1)).toEqual(["foot", 0]);
  });

  it("left meanwhile, it takes no other screen's place", async () => {
    h.focused = false;
    await answer(on);
    expect(h.replaced).toEqual([]);
  });
});
