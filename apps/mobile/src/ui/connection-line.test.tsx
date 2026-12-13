// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

/** Plan 425 (Codex code review, 8): the offline countdown ticks only where it's seen */
const h = vi.hoisted(() => ({ shown: true }));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: { announceForAccessibility() {} },
  ActivityIndicator: () => null,
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
}));
vi.mock("../lib/boot", () => ({
  useBoot: () => ({ accounts: [{ id: 1, displayName: "Work", syncState: { connection: { state: "offline", retryAt: Date.now() + 600_000 } } }] }),
}));
vi.mock("../client-context", () => ({ useClient: () => ({ call: async () => {} }) }));
vi.mock("../lib/use-shown", () => ({ useShown: () => h.shown }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ Pill: () => null }));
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
