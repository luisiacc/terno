// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 540 stage 1: the notifications step and card: what their one press turns on, and that sharing is said before it is */
const h = vi.hoisted(() => ({
  boot: null as unknown,
  push: false,
  permission: "notDetermined" as string | null,
  answer: "granted" as string | null,
  saved: [] as unknown[],
  back: 0,
  which: "mail",
  record: { answered: false, fasterAnswered: false },
  listeners: new Set<() => void>(),
}));
const button = ({ label, onPress }: { label: string; onPress: () => void }) => createElement("button", { onClick: onPress }, label);
vi.mock("react-native", async () => {
  const { createElement: e } = await import("react");
  const box = ({ children }: { children?: unknown }) => e("div", null, children as never);
  return { ScrollView: box, View: box, Text: box, StyleSheet: { create: <T,>(s: T) => s } };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("expo-router", () => ({ useRouter: () => ({ canGoBack: () => true, back: () => void h.back++, replace() {} }) }));
vi.mock("../host/notify-record", () => ({
  notifyRecord: {
    read: () => h.record,
    note: (change: object) => { h.record = { ...h.record, ...change }; for (const l of h.listeners) l(); },
    subscribe: (l: () => void) => (h.listeners.add(l), () => h.listeners.delete(l)),
  },
}));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot, useChangeSettings: () => async (patch: unknown) => (h.saved.push(patch), true) }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: h.which }) }));
vi.mock("../lib/notify-permission", () => ({ useNotifyPermission: () => ({ permission: h.permission, request: async () => h.answer }) }));
vi.mock("../lib/pro", () => ({ useDevicesState: () => ({ state: { pushEligible: h.push } }) }));
vi.mock("../theme", () => ({ metrics: { gutter: 20 }, usePalette: () => ({}) }));
vi.mock("./brand-mark", () => ({ BrandMark: () => null }));
vi.mock("./kit", () => ({ Pill: button }));
vi.mock("./primary-button", () => ({ PrimaryButton: button }));
vi.mock("./pro-offer", () => ({ OfferTextButton: button }));
vi.mock("./snack-store", () => ({ snack: { error() {} } }));
vi.mock("./type", () => ({ type: {} }));

const { NotifyCard, NotifyStep } = await import("./notify-ask");

let root: Root;
let page: HTMLElement;
const draw = (el: Parameters<Root["render"]>[0]) => act(async () => root.render(el));
const press = async (label: string) => act(async () => [...page.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  page = document.createElement("div");
  root = createRoot(page);
  Object.assign(h, { push: false, permission: "notDetermined", answer: "granted", saved: [], back: 0, which: "mail", record: { answered: false, fasterAnswered: false } });
  h.boot = { settings: { notifications: true, phoneMailPush: false, hideAi: false }, accounts: [{ kind: "gmail" }] };
});
afterEach(() => act(() => root.unmount()));

describe("plan 540 stage 1: the step", () => {
  it("turns on notifications alone, with nothing said of sharing, where faster checks can't run", async () => {
    await draw(createElement(NotifyStep));
    expect(page.textContent).not.toContain(t("mobile.notify.shares"));
    await press(t("mobile.notify.turnOn"));
    expect(h.saved).toEqual([{ notifications: true }]);
    expect([h.record, h.back]).toEqual([{ answered: true, fasterAnswered: false }, 1]);
  });

  it("with Pro, says what faster checks share and turns them on with the same press; refused, it turns on neither", async () => {
    h.push = true;
    await draw(createElement(NotifyStep));
    expect(page.textContent).toContain(t("mobile.notify.shares"));
    h.answer = "denied";
    await press(t("mobile.notify.turnOn"));
    expect(h.saved).toEqual([]);
    expect(h.record).toEqual({ answered: true, fasterAnswered: false });
    h.answer = "granted";
    await draw(createElement(NotifyStep, { key: "again" }));
    await press(t("mobile.notify.turnOn"));
    expect(h.saved).toEqual([{ notifications: true, phoneMailPush: true }]);
  });

  it("Not Now is an answer: the card doesn't ask again", async () => {
    await draw(createElement(NotifyStep));
    await press(t("install.offer.notNow"));
    expect([h.back, h.saved]).toEqual([1, []]);
    await draw(createElement(NotifyCard, { on: "matters" }));
    expect(page.textContent).toBe("");
  });
});

describe("plan 540 stage 1: the card", () => {
  it("offers faster checks once to a phone that notifies, after saying what they share", async () => {
    Object.assign(h, { push: true, permission: "granted" });
    await draw(createElement(NotifyCard, { on: "matters" }));
    expect(page.textContent).toContain(t("mobile.notify.shares"));
    await press(t("mobile.notify.faster.turnOn"));
    expect(h.saved).toEqual([{ phoneMailPush: true }]);
    expect(page.textContent).toBe("");
  });

  it("is on What matters, on the Inbox while AI is hidden, and never in the sample mail", async () => {
    const shown = async (on: "matters" | "mail") => {
      await draw(createElement(NotifyCard, { on, key: Math.random() }));
      return page.textContent !== "";
    };
    expect([await shown("matters"), await shown("mail")]).toEqual([true, false]);
    h.boot = { ...(h.boot as object), settings: { notifications: true, phoneMailPush: false, hideAi: true } };
    expect([await shown("matters"), await shown("mail")]).toEqual([false, true]);
    h.which = "demo";
    expect([await shown("matters"), await shown("mail")]).toEqual([false, false]);
  });
});
