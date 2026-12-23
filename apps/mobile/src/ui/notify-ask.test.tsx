// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { menuSheet, useOwnModal } from "./menu-store";

/** Plan 540 stage 1: the notifications pop-up: when it comes up, what its press turns on, and that closing it is an answer */
const h = vi.hoisted(() => ({
  boot: null as unknown,
  push: false,
  permission: "notDetermined" as string | null,
  answer: "granted" as string | null,
  saved: [] as unknown[],
  saving: null as Promise<void> | null,
  which: "mail",
  segments: ["(tabs)", "(matters)"],
  front: true,
  fontScale: 1,
  height: 874,
  record: { answered: false, fasterAnswered: false },
  listeners: new Set<() => void>(),
}));
const button = ({ label, onPress }: { label: string; onPress: () => void }) => createElement("button", { onClick: onPress }, label);
vi.mock("react-native", async () => {
  const { createElement: e } = await import("react");
  const box = ({ children }: { children?: unknown }) => e("div", null, children as never);
  return { View: box, Text: box, StyleSheet: { create: <T,>(s: T) => s }, useWindowDimensions: () => ({ fontScale: h.fontScale, height: h.height }) };
});
vi.mock("react-native-reanimated", () => {
  const frame = { duration: () => frame, delay: () => frame };
  return { default: { View: ({ children }: { children?: never }) => children ?? null }, Easing: { bezier: () => 0 }, Keyframe: function () { return frame; } };
});
vi.mock("react-native-svg", () => ({ default: () => null, Defs: () => null, LinearGradient: () => null, Rect: () => null, Stop: () => null }));
vi.mock("expo-router", () => ({ useSegments: () => h.segments }));
vi.mock("../host/notify-record", () => ({
  notifyRecord: {
    read: () => h.record,
    note: (change: object) => { h.record = { ...h.record, ...change }; for (const l of h.listeners) l(); },
    subscribe: (l: () => void) => (h.listeners.add(l), () => h.listeners.delete(l)),
  },
}));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot, useChangeSettings: () => async (patch: unknown) => (await h.saving, h.saved.push(patch), true) }));
vi.mock("../lib/composer", () => ({ composer: { current: () => null, subscribe: () => () => {} } }));
vi.mock("../lib/mailbox-context", () => ({ useMailbox: () => ({ which: h.which }) }));
vi.mock("../lib/notify-permission", () => ({ useNotifyPermission: () => ({ permission: h.permission, request: async () => h.answer }) }));
vi.mock("../lib/pro", () => ({ useDevicesState: () => ({ state: { pushEligible: h.push } }) }));
vi.mock("../lib/use-shown", () => ({ useShown: () => h.front }));
vi.mock("../theme", () => ({ metrics: { gutter: 20 }, usePalette: () => ({}) }));
// the sheet's own close: it goes, whoever opened it is told, then the press's work (action-sheet.test.tsx)
const close = () => {
  const shown = menuSheet.current();
  menuSheet.clear();
  shown?.onClosed?.();
};
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => (close(), then()) }));
vi.mock("./brand-mark", () => ({ BrandMark: () => null }));
vi.mock("./primary-button", () => ({ PrimaryButton: button }));
vi.mock("./pro-offer", () => ({ OfferTextButton: button }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false }));
vi.mock("./snack-store", () => ({ snack: { error() {} } }));
vi.mock("./type", () => ({ type: {} }));

const { ASK_AFTER_MS, NotifyAsk, thisLaunch } = await import("./notify-ask");

/** the app, and the sheet at its root */
function App() {
  const sheet = useSyncExternalStore(menuSheet.subscribe, menuSheet.current);
  return createElement("div", null, createElement(NotifyAsk), sheet?.head as never);
}

let root: Root;
let page: HTMLElement;
const draw = () => act(async () => root.render(createElement(App, { key: undefined })));
const wait = (ms = ASK_AFTER_MS) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (label: string) => act(async () => [...page.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
/** another launch */
const again = async () => {
  thisLaunch.asked = false;
  await act(async () => root.unmount());
  menuSheet.clear();
  root = createRoot(page);
  await draw();
  await wait();
};

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  page = document.createElement("div");
  root = createRoot(page);
  menuSheet.clear();
  thisLaunch.asked = false;
  Object.assign(h, { push: false, permission: "notDetermined", answer: "granted", saved: [], saving: null, which: "mail", segments: ["(tabs)", "(matters)"], front: true, fontScale: 1, height: 874, record: { answered: false, fasterAnswered: false } });
  h.boot = { settings: { notifications: true, phoneMailPush: false, hideAi: false }, accounts: [{ kind: "gmail" }] };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("plan 540 stage 1: the notifications pop-up", () => {
  it("comes up once the page has been seen; its press turns on notifications, and it goes", async () => {
    await draw();
    await wait(ASK_AFTER_MS - 1);
    expect(menuSheet.current()).toBeNull();
    await wait(1);
    expect(page.textContent).toContain(t("mobile.notify.title"));
    await press(t("mobile.notify.turnOn"));
    expect([h.saved, h.record, menuSheet.current()]).toEqual([[{ notifications: true }], { answered: true, fasterAnswered: false }, null]);
  });

  it("with Pro, known only after it came up, one press turns on faster checks too; refused, neither", async () => {
    await draw();
    await wait();
    h.push = true;
    await draw();
    await press(t("mobile.notify.turnOn"));
    expect(h.saved).toEqual([{ notifications: true, phoneMailPush: true }]);
    Object.assign(h, { saved: [], answer: "denied", record: { answered: false, fasterAnswered: false } });
    await again();
    await press(t("mobile.notify.turnOn"));
    expect([h.saved, h.record]).toEqual([[], { answered: true, fasterAnswered: false }]);
  });

  it("asks a phone that notifies already once, for faster checks alone", async () => {
    Object.assign(h, { push: true, permission: "granted" });
    await draw();
    await wait();
    expect(page.textContent).toContain(t("mobile.notify.faster.lede"));
    // and says which (Codex's review of the pop-up, 4)
    await press(t("mobile.notify.faster.turnOn"));
    expect([h.saved, h.record.fasterAnswered, menuSheet.current()]).toEqual([[{ phoneMailPush: true }], true, null]);
  });

  it("Not Now or closing it is an answer; iOS giving none isn't, and it asks again at the next launch only", async () => {
    await draw();
    await wait();
    await press(t("install.offer.notNow"));
    expect([h.saved, h.record.answered]).toEqual([[], true]);
    await again();
    expect(menuSheet.current()).toBeNull();
    Object.assign(h, { record: { answered: false, fasterAnswered: false }, answer: null });
    await again();
    await press(t("mobile.notify.turnOn"));
    await wait();
    expect([h.record.answered, menuSheet.current()]).toEqual([false, null]);
    await again();
    expect(menuSheet.current()).not.toBeNull();
    await act(async () => close());
    expect(h.record.answered).toBe(true);
  });

  it("keeps its picture at the largest text; only a small phone gives its room to the words, so the buttons stay in sight", async () => {
    await draw();
    await wait();
    expect(page.textContent).toContain("9:41");
    h.fontScale = 3;
    await again();
    expect(page.textContent).toContain("9:41");
    h.height = 667;
    await again();
    expect(page.textContent).toContain(t("mobile.notify.title"));
    expect(page.textContent).not.toContain("9:41");
  });

  it("waits while something else has the screen, and never asks in the sample mail", async () => {
    const quiet = async (change: object) => {
      Object.assign(h, { segments: ["(tabs)", "mail"], front: true, which: "mail" }, change);
      await again();
      return menuSheet.current() === null;
    };
    expect([await quiet({ segments: ["(tabs)", "mail", "[id]"] }), await quiet({ front: false }), await quiet({ which: "demo" })]).toEqual([true, true, true]);
    // a menu open as it was about to ask keeps its place; it asks once that has gone
    Object.assign(h, { which: "mail" });
    await act(async () => root.unmount());
    root = createRoot(page);
    await draw();
    await act(async () => void menuSheet.open([{ key: "a", label: "A" }]));
    await wait();
    expect(menuSheet.current()!.entries).toHaveLength(1);
    await act(async () => menuSheet.clear());
    await wait();
    expect(menuSheet.current()!.bare).toBe(true);
  });

  it("goes, unanswered, when its question no longer holds or something else takes the screen, the other tab too (Codex's reviews of the pop-up, 2 and 3, and of the step, 4)", async () => {
    Object.assign(h, { push: true, permission: "granted" });
    for (const change of [{ permission: "denied" }, { segments: ["(tabs)", "mail", "[id]"] }, { segments: ["(tabs)", "(matters)"] }]) {
      Object.assign(h, { permission: "granted", segments: ["(tabs)", "mail"] });
      await again();
      expect(menuSheet.current()).not.toBeNull();
      Object.assign(h, change);
      await draw();
      expect([menuSheet.current(), h.saved, h.record.fasterAnswered]).toEqual([null, [], false]);
    }
  });

  it("stays until what was pressed is saved (Codex's review of the step, 3)", async () => {
    let saved = () => {};
    Object.assign(h, { push: true, permission: "granted", saving: new Promise<void>((r) => (saved = r)) });
    await draw();
    await wait();
    await press(t("mobile.notify.faster.turnOn"));
    expect([h.record.fasterAnswered, menuSheet.current() !== null]).toEqual([true, true]);
    await act(async () => saved());
    expect([h.saved, menuSheet.current()]).toEqual([[{ phoneMailPush: true }], null]);
  });

  it("asks once a launch, though the last account is removed and setup comes back between (Codex's review of the pop-up, 5)", async () => {
    h.answer = null;
    await draw();
    await wait();
    await press(t("mobile.notify.turnOn"));
    await act(async () => root.render(null));
    await draw();
    await wait();
    expect(menuSheet.current()).toBeNull();
  });

  it("waits for the Mail menu, a modal of its own (Codex's review of the pop-up, 1)", async () => {
    const Menu = ({ open }: { open: boolean }) => (useOwnModal(open), null);
    const both = (open: boolean) => act(async () => root.render(createElement("div", null, createElement(App), createElement(Menu, { open }))));
    await both(true);
    await wait();
    expect(menuSheet.current()).toBeNull();
    await both(false);
    await wait();
    expect(menuSheet.current()).not.toBeNull();
  });
});
