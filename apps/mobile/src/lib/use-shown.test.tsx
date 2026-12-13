// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ currentState: "background", listeners: new Set<(s: string) => void>(), onSubscribe: () => {} }));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.currentState;
    },
    addEventListener: (_: string, l: (s: string) => void) => {
      app.listeners.add(l);
      app.onSubscribe();
      return { remove: () => app.listeners.delete(l) };
    },
  },
}));
vi.mock("expo-router/react-navigation", async () => ({ NavigationContext: (await import("react")).createContext(undefined) }));

const { useShown } = await import("./use-shown");

/** Plan 425 (Codex code review, 6): the app coming to the front between a screen's first draw and its subscription */
it("a return to the front before the app's state is subscribed is still heard", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const seen: boolean[] = [];
  function Probe() {
    seen.push(useShown());
    return null;
  }
  // the change comes as the screen subscribes, and its event went before
  app.onSubscribe = () => {
    app.currentState = "active";
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  expect(seen.at(-1)).toBe(true);
  app.onSubscribe = () => {};
  await act(async () => app.listeners.forEach((l) => ((app.currentState = "background"), l("background"))));
  expect(seen.at(-1)).toBe(false);
  act(() => root.unmount());
});
