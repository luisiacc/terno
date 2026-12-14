// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

/** Plan 425 (Codex code review, 8): the offline countdown ticks only where it's seen */
const h = vi.hoisted(() => ({
  shown: true,
  connection: { state: "offline", retryAt: Date.now() + 600_000 } as { state: string; retryAt: number | null; host?: string },
  pills: [] as { label: string; disabled?: boolean; onPress(): void }[],
  pressables: [] as {
    accessibilityRole?: string;
    accessibilityLabel?: string;
    onLongPress?(): void;
    onAccessibilityAction?(e: { nativeEvent: { actionName: string } }): void;
  }[],
  calls: [] as string[],
  copied: [] as string[],
  detailsFail: false,
  failed: 0,
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: { announceForAccessibility() {} },
  ActivityIndicator: () => null,
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  Pressable: (p: { children?: ReactNode }) => {
    h.pressables.push(p as never);
    return createElement("div", null, p.children);
  },
}));
vi.mock("../lib/boot", () => ({
  useBoot: () => ({
    accounts: [{ id: 1, displayName: "Work", syncState: { status: "offline", connection: h.connection, lastError: "secret@example.com refused" } }],
  }),
}));
vi.mock("../client-context", () => ({
  useClient: () => ({
    call: async (method: string) => {
      h.calls.push(method);
      if (method === "sync.details" && h.detailsFail) throw new Error("engine gone");
      return method === "sync.details" ? { online: true, accounts: [] } : { ok: true };
    },
  }),
}));
vi.mock("../lib/copy", () => ({
  useCopied: () => ({ said: null, copy: (text: string) => h.copied.push(text), failed: () => h.failed++ }),
}));
vi.mock("../lib/use-shown", () => ({ useShown: () => h.shown }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({
  Pill: (p: { label: string; disabled?: boolean; onPress(): void }) => {
    h.pills.push(p);
    return null;
  },
}));
vi.mock("./type", () => ({ type: {} }));

const { ConnectionLine } = await import("./connection-line");
const { listSight, SightContext } = await import("./list-sight");

afterEach(() => vi.useRealTimers());

it("ticks while its list is shown and its screen in front; a pill not chosen, or a screen behind, stops it", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const sight = listSight();
  const root = createRoot(document.createElement("div"));
  const draw = () => root.render(createElement(SightContext.Provider, { value: sight }, createElement(ConnectionLine)));
  await act(async () => draw());
  expect(vi.getTimerCount()).toBe(1);
  // another pill chosen: told, not drawn
  act(() => sight.set(false));
  expect(vi.getTimerCount()).toBe(0);
  act(() => sight.set(true));
  expect(vi.getTimerCount()).toBe(1);
  // a conversation pushed over the Inbox
  h.shown = false;
  await act(async () => draw());
  expect(vi.getTimerCount()).toBe(0);
  act(() => root.unmount());
});

it("plan 451: Retry Now works while it reconnects; a long press, or VoiceOver's action, copies what the line shows and the backend's details", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.shown = true;
  // a stored connection may carry more than the line reads (Codex code review 3): only known facts are copied
  h.connection = { state: "reconnecting", retryAt: null, host: "imap.secret.example" };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(ConnectionLine)));
  const retry = h.pills.at(-1)!;
  expect(retry.disabled).toBeFalsy();
  retry.onPress();
  const words = h.pressables.at(-1)!;
  // one element for VoiceOver, still a summary that reads the line's words (Codex code review 10)
  expect(words.accessibilityRole).toBe("summary");
  expect(words.accessibilityLabel).toBe("Reconnecting…");
  await act(async () => words.onLongPress!());
  await act(async () => words.onAccessibilityAction!({ nativeEvent: { actionName: "copyDetails" } }));
  expect(h.calls).toEqual(["sync.now", "sync.details", "sync.details"]);
  expect(h.copied).toHaveLength(2);
  expect(JSON.parse(h.copied[0]!)).toMatchObject({ shown: { accounts: [{ id: 1, status: "offline", connection: { state: "reconnecting", retryAt: null } }] }, details: { online: true } });
  expect(h.copied[0]).not.toContain("secret");
  // details that can't be had say so, and nothing is copied (Codex code review 9)
  h.detailsFail = true;
  await act(async () => words.onLongPress!());
  expect(h.failed).toBe(1);
  expect(h.copied).toHaveLength(2);
  act(() => root.unmount());
});
