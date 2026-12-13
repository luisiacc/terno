import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// plain stand-ins: the test reads the elements a render returns, nothing is mounted
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, StyleSheet: { create: <T,>(s: T) => s }, Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "ink", ink2: "ink2" }) }));
vi.mock("./icon", () => ({ Icon: "Icon" }));

const { InboxTitle } = await import("./inbox-title");
const render = (InboxTitle as unknown as { type: (p: Parameters<typeof InboxTitle>[0]) => ReactElement<Record<string, unknown>> }).type;

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

describe("the Inbox's title opens the Mail menu (plan 429)", () => {
  it("is one button named by the title and the scope, with the menu's hint, expanded while it's open", () => {
    const onPress = vi.fn();
    for (const open of [false, true]) {
      const button = render({ title: "Inbox", scope: "All accounts", open, onPress });
      expect(button.type).toBe("Pressable");
      expect(button.props).toMatchObject({ accessibilityRole: "button", accessibilityLabel: "Inbox, All accounts", accessibilityHint: t("mobile.mail.menu.hint"), accessibilityState: { expanded: open } });
    }
    (render({ title: "Inbox", scope: "Work", open: false, onPress }).props.onPress as () => void)();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("draws the title with a chevron after it on its line, and the scope under them", () => {
    const button = render({ title: "Inbox", scope: "All accounts", open: false, onPress() {} });
    const [line, scope] = button.props.children as ReactElement<Record<string, unknown>>[];
    expect([...elements(line)].filter((e) => e !== line).map((e) => (e.type === "Icon" ? `icon:${e.props.name as string}` : e.props.children))).toEqual(["Inbox", "icon:down"]);
    expect(scope!.props.children).toBe("All accounts");
  });
});
