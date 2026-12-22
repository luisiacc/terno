import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";

/** Plans 475 and 505: the tab bar is away while Mail is the only tab: with AI hidden, unless Calendar is on. */
const h = vi.hoisted(() => ({ boot: null as unknown, covered: false }));

vi.mock("react-native", () => ({ Platform: { OS: "ios", Version: "26.0" } }));
vi.mock("expo-router/native-tabs", () => ({ NativeTabs: Object.assign(() => null, { Trigger: Object.assign(() => null, { Icon: () => null, Label: () => null }) }) }));
vi.mock("../../assets/icons/ask.png", () => ({ default: 1 }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/tab-feedback", () => ({ tabPressed() {} }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("../ui/tab-bar", () => ({ useTabBarHidden: () => h.covered }));

const { default: Tabs } = await import("../app/(tabs)/_layout");
const bar = (hideAi: boolean, calendarEnabled: boolean) => {
  h.boot = { settings: { hideAi, calendarEnabled } };
  return (Tabs() as ReactElement<{ hidden: boolean }>).props.hidden;
};

it("shows whenever there's more than Mail to go to, and never over a covered screen", () => {
  expect([bar(false, false), bar(false, true), bar(true, true), bar(true, false)]).toEqual([false, false, false, true]);
  h.covered = true;
  expect(bar(true, true)).toBe(true);
});
