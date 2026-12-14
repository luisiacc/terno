// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 449 §3: the composer's Send and its Send later sheet. React Native's views are DOM elements (a pressable is a
 * button named by its words, a hold is its own event); the system's pickers are stand-ins the test answers.
 */
const h = vi.hoisted(() => ({ os: "ios", remembered: false, listeners: new Set<() => void>(), android: [] as ((value: Date) => void)[], inline: null as null | ((d: Date) => void) }));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { checked?: boolean } };
  return {
    Platform: {
      get OS() {
        return h.os;
      },
    },
    StyleSheet: { create: <T,>(s: T) => s, absoluteFill: {}, hairlineWidth: 1 },
    View: (p: P) => createElement("div", null, p.children),
    ScrollView: (p: P) => createElement("div", null, p.children),
    Text: (p: P) => createElement("span", { role: p.accessibilityRole }, p.children),
    Switch: () => null,
    ActivityIndicator: () => null,
    Pressable: (p: P & { onPress?: () => void; onPressIn?: () => void; onLongPress?: () => void; onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: { name: string }[] }) =>
      createElement(
        "button",
        {
          "aria-label": p.accessibilityLabel,
          role: p.accessibilityRole === "switch" ? "switch" : undefined,
          "aria-checked": p.accessibilityRole === "switch" ? String(p.accessibilityState?.checked) : undefined,
          "data-actions": (p.accessibilityActions ?? []).map((a) => a.name).join(),
          onClick: p.onPress,
          onMouseDown: p.onPressIn,
          // a hold: what the system gives once the finger stays (and no press after)
          onContextMenu: p.onLongPress,
          onDoubleClick: () => p.onAccessibilityAction?.({ nativeEvent: { actionName: "sendLater" } }),
        },
        p.children as ReactNode,
      ),
  };
});
vi.mock("react-native-reanimated", () => ({ default: { View: (p: { children?: ReactNode }) => createElement("div", null, p.children) }, FadeIn: { duration: () => ({}) } }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock("@react-native-community/datetimepicker", () => ({
  default: (p: { onValueChange: (e: unknown, d: Date) => void }) => ((h.inline = (d) => p.onValueChange({}, d)), null),
  DateTimePickerAndroid: { open: (o: { onValueChange: (e: unknown, d: Date) => void }) => h.android.push((d) => o.onValueChange({}, d)) },
}));
vi.mock("../host/send-later-record", () => ({
  sendLaterRecord: {
    unlessReply: () => h.remembered,
    setUnlessReply: (on: boolean) => {
      h.remembered = on;
      for (const l of h.listeners) l();
    },
    subscribe: (l: () => void) => (h.listeners.add(l), () => h.listeners.delete(l)),
  },
}));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false, Pill: (p: { label: string; onPress: () => void }) => createElement("button", { "aria-label": p.label, onClick: p.onPress }) }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false }));
vi.mock("./type", () => ({ type: {} }));

const { SendButton, SendLaterSheet } = await import("./send-later");

let root: Root;
let host: HTMLElement;
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const names = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")).filter((n) => n !== "Close");
const press = (name: string) => act(async () => button(name)!.click());
const render = (el: ReactNode) => act(async () => root.render(el));
const TOMORROW = "Tomorrow at 8:00 AM";

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 13, 9, 0));
  h.os = "ios";
  h.remembered = false;
  h.android = [];
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("plan 449 §3: the composer's Send", () => {
  it("a press sends; a hold, and VoiceOver's Send later, open Send later and never send (Codex 10)", async () => {
    const onSend = vi.fn();
    const onLater = vi.fn();
    await render(createElement(SendButton, { sending: false, held: false, onSend, onLater }));
    const send = button("Send")!;
    expect(send.dataset.actions).toBe("sendLater");
    await act(async () => void send.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
    await act(async () => void send.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(onLater).toHaveBeenCalledTimes(2);
    expect(onSend).not.toHaveBeenCalled();
    await press("Send");
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("Codex review 1: a hold that drifted (no long press, yet a press on release) is still a hold, never a send", async () => {
    const onSend = vi.fn();
    const onLater = vi.fn();
    await render(createElement(SendButton, { sending: false, held: false, onSend, onLater }));
    const send = button("Send")!;
    const tap = async (ms: number) => {
      await act(async () => void send.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
      vi.setSystemTime(Date.now() + ms);
      await act(async () => send.click());
    };
    await tap(650);
    expect(onLater).toHaveBeenCalledOnce();
    expect(onSend).not.toHaveBeenCalled();
    await tap(120);
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("while it's held (sending, a file coming), there's no Send later to reach", async () => {
    await render(createElement(SendButton, { sending: true, held: true, onSend: vi.fn(), onLater: vi.fn() }));
    expect(button("Send")!.dataset.actions).toBe("");
  });
});

describe("plan 449 §3: Send later's sheet", () => {
  const sheet = (reply: boolean, onLater = vi.fn()) => render(createElement(SendLaterSheet, { reply, onLater, onNow: vi.fn(), onClose: vi.fn() }));

  it("a reply: the switch first, the times after; the time picked takes the switch with it", async () => {
    const onLater = vi.fn();
    await sheet(true, onLater);
    expect(names()).toEqual(["Don’t send if they reply", `${TOMORROW}, Dec 14`, "Pick a date…"]);
    expect(host.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    await press("Don’t send if they reply");
    expect(host.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
    await press(`${TOMORROW}, Dec 14`);
    expect(onLater).toHaveBeenCalledWith({ at: new Date(2026, 11, 14, 8, 0).getTime(), unlessReply: true });
  });

  it("a new message has no switch, and the remembered one isn't taken", async () => {
    h.remembered = true;
    const onLater = vi.fn();
    await sheet(false, onLater);
    expect(host.querySelector('[role="switch"]')).toBeNull();
    await press(`${TOMORROW}, Dec 14`);
    expect(onLater).toHaveBeenCalledWith({ at: new Date(2026, 11, 14, 8, 0).getTime() });
  });

  it("iOS: Pick a date… shows the picker; a moment gone by is said and nothing is scheduled, one ahead is", async () => {
    const onLater = vi.fn();
    await sheet(false, onLater);
    await press("Pick a date…");
    await act(async () => h.inline!(new Date(2026, 11, 13, 8, 0)));
    await press("Schedule send");
    expect(host.textContent).toContain("Pick a time in the future.");
    expect(onLater).not.toHaveBeenCalled();
    await act(async () => h.inline!(new Date(2026, 11, 20, 14, 30, 41)));
    await press("Schedule send");
    expect(onLater).toHaveBeenCalledWith({ at: new Date(2026, 11, 20, 14, 30).getTime() });
  });

  it("Android: the day, then the time; one gone by is said in the sheet", async () => {
    h.os = "android";
    const onLater = vi.fn();
    await sheet(false, onLater);
    await press("Pick a date…");
    await act(async () => h.android.shift()!(new Date(2026, 11, 13)));
    await act(async () => h.android.shift()!(new Date(2026, 11, 13, 7, 0)));
    expect(host.textContent).toContain("Pick a time in the future.");
    expect(onLater).not.toHaveBeenCalled();
    await press("Pick a date…");
    await act(async () => h.android.shift()!(new Date(2026, 11, 15)));
    await act(async () => h.android.shift()!(new Date(2026, 0, 1, 18, 5)));
    expect(onLater).toHaveBeenCalledWith({ at: new Date(2026, 11, 15, 18, 5).getTime() });
  });
});
