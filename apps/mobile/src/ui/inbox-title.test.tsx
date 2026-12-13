import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// plain stand-ins: the test reads the elements a render returns, nothing is mounted
const announced: string[] = [];
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: (s: string) => announced.push(s) },
  Platform: { OS: "ios" },
  StyleSheet: { create: <T,>(s: T) => s },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 440 }),
}));
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "ink", ink2: "ink2", hair: "hair" }) }));
vi.mock("./bar-title", () => ({ BarTitle: "BarTitle" }));
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: (pressed: boolean) => pressed }));

const { announceScope, InboxTitle } = await import("./inbox-title");
type Props = Parameters<typeof InboxTitle>[0];
/** the bar item and the button in it */
const render = (props: Props) => {
  const item = (InboxTitle as unknown as { type: (p: Props) => ReactElement<{ children: ReactElement<Record<string, unknown>> }> }).type(props);
  return { item, button: item.props.children };
};

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}
const style = (b: ReactElement<Record<string, unknown>>, pressed = false) => Object.assign({}, ...((b.props.style as (s: { pressed: boolean }) => object[])({ pressed }).flat() as object[])) as Record<string, unknown>;

describe("the Inbox's title opens the Mail menu (plan 429)", () => {
  it("is the bar's start item: one button named by the title and the scope, with the menu's hint, expanded while it's open", () => {
    const onPress = vi.fn();
    for (const open of [false, true]) {
      const { item, button } = render({ title: "Inbox", scope: "All accounts", open, onPress });
      expect([item.type, button.type]).toEqual(["BarTitle", "Pressable"]);
      expect(button.props).toMatchObject({ accessibilityRole: "button", accessibilityLabel: "Inbox, All accounts", accessibilityHint: t("mobile.mail.menu.hint"), accessibilityState: { expanded: open } });
      // nothing under it is its own accessibility element (Neon's plan 429 critique, 7)
      expect([...elements(button)].filter((e) => e !== button && e.props.accessible)).toEqual([]);
    }
    (render({ title: "Inbox", scope: "Work", open: false, onPress }).button.props.onPress as () => void)();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("draws the title with a chevron after it, pointing up while the menu is open, and the scope under them", () => {
    const words = (open: boolean) => {
      const { button } = render({ title: "Inbox", scope: "All accounts", open, onPress() {} });
      const [line, scope] = button.props.children as ReactElement<Record<string, unknown>>[];
      return [[...elements(line)].filter((e) => e !== line).map((e) => (e.type === "Icon" ? `icon:${e.props.name as string}` : e.props.children)), scope!.props.children];
    };
    expect(words(false)).toEqual([["Inbox", "icon:down"], "All accounts"]);
    expect(words(true)).toEqual([["Inbox", "icon:up"], "All accounts"]);
  });

  it("is its own 44 pt target, never a slop past the bar item, its text capped as the bar's own (Neon's plan 429 critique, 1, 4)", () => {
    const { button } = render({ title: "Inbox", scope: "All accounts", open: false, onPress() {} });
    expect(button.props.hitSlop).toBeUndefined();
    expect(style(button)).toMatchObject({ minHeight: 44, maxWidth: 280 });
    expect(style(button, true).opacity).toBe(0.6);
    expect([...elements(button)].filter((e) => e.type === "Text").map((e) => e.props.maxFontSizeMultiplier)).toEqual([1.15, 1.15]);
  });

  it("says the new scope once the menu closes on it", () => {
    announceScope("Inbox", "Acme Studio");
    expect(announced).toEqual(["Inbox, Acme Studio"]);
  });
});
