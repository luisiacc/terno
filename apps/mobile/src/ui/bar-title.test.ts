import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ glass: true }));
vi.mock("expo-router", () => ({ Stack: {} }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, StyleSheet: { create: <T,>(s: T) => s }, Text: "Text" }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./glass", () => ({ get GLASS() { return h.glass; } }));
const { barTitled, plainBar, seeThroughBar } = await import("./bar-title");

it("plan 530: a page shows under its bar only where the bar is glass; elsewhere the bar is flat, in the page's ground", () => {
  const p = { bg: "white", ground: "white" } as never;
  expect(seeThroughBar("What matters", p, "field", true)).toMatchObject({ headerTransparent: true, headerStyle: undefined, scrollEdgeEffects: { top: "hard" } });
  // set as the list comes, never before there's one to set it on
  expect(seeThroughBar("What matters", p, "field", false)).toMatchObject({ scrollEdgeEffects: { top: "automatic" } });
  // the same object each render: a new one is set on the navigator again (plan 425)
  expect(seeThroughBar("What matters", p, "field", true)).toBe(seeThroughBar("What matters", p, "field", true));
  // a screen's options merge: turned off, nothing of it is left
  expect({ ...seeThroughBar("What matters", p, "field", true), ...plainBar("What matters", p) }).toEqual({ ...barTitled("What matters", p), scrollEdgeEffects: { top: "automatic" } });
  h.glass = false;
  expect(seeThroughBar("What matters", p, "field", true)).toMatchObject({ headerTransparent: false, headerStyle: { backgroundColor: "field" } });
  // and the plain bar never learns of it
  expect(barTitled("What matters", p)).toMatchObject({ headerTransparent: false, headerStyle: { backgroundColor: "white" } });
});
