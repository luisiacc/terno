// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, useColorScheme: () => "dark" }));
const { OffField, OnField, onField, palettes, usePalette } = await import("./theme");

it("plan 530: a page on the field reads the field's palette; a conversation's preview or a menu inside it, the plain one", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const seen: unknown[] = [];
  const Probe = () => (seen.push(usePalette()), null);
  const root = createRoot(document.createElement("div"));
  act(() => root.render([createElement(Probe, { key: 0 }), createElement(OnField.Provider, { key: 1, value: true }, createElement(Probe), createElement(OffField, null, createElement(Probe)))]));
  act(() => root.unmount());
  expect(seen).toEqual([palettes.dark, onField.dark, palettes.dark]);
});
