import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ focused: true, reduced: false, os: "ios" }));
vi.mock("expo-router", () => ({ Stack: () => null, useIsFocused: () => h.focused }));
vi.mock("react-native", () => ({ Platform: { get OS() { return h.os; } } }));
vi.mock("../lib/nav-feedback", () => ({ feltLayout: () => null }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));

const { default: MailStack } = await import("../app/(tabs)/mail/_layout");
const { TabStack } = await import("./stack");
const animation = () => TabStack(MailStack().props).props.screenOptions.animation;

it("a page popped from the hidden iPhone Mail stack cannot animate over the tab switch", () => {
  expect(animation()).toBeUndefined();
  h.focused = false;
  expect(animation()).toBe("none");
  h.os = "android";
  expect(animation()).toBeUndefined();
  h.focused = true;
  h.reduced = true;
  expect(animation()).toBe("none");
});
