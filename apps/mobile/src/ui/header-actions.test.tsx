import { t } from "@terno/i18n";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// plain stand-ins: the test reads the elements a render returns, nothing is mounted
const h = vi.hoisted(() => ({ os: "ios", pushed: [] as unknown[] }));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return h.os;
    },
  },
  StyleSheet: { create: <T,>(s: T) => s },
  Pressable: "Pressable",
  View: "View",
}));
const Toolbar = Object.assign((p: { children: ReactNode }) => p.children, { Button: "ToolbarButton", View: "ToolbarView" });
vi.mock("expo-router", () => ({ Stack: { Toolbar, Screen: "Screen" }, useRouter: () => ({ push: (to: unknown) => h.pushed.push(to) }) }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
vi.mock("../lib/boot", () => ({ useBoot: () => null }));
vi.mock("../lib/composer", () => ({ composer: { open: vi.fn() } }));
vi.mock("../lib/space", () => ({ useSpace: () => ({ ids: null }) }));
vi.mock("../lib/settings", () => ({ whoAmI: () => null }));
vi.mock("../theme", () => ({ usePalette: () => ({ accent: "accent" }) }));
vi.mock("./avatar", () => ({ Avatar: "Avatar", colorOf: () => "c" }));
vi.mock("./icon", () => ({ Icon: "Icon", sfSymbol: (n: string) => `sf:${n}` }));
vi.mock("./kit", () => ({ ripple: () => ({}) }));

const { HeaderActions, HeaderClose } = await import("./header-actions");
type Props = Parameters<typeof HeaderActions>[0];
const render = (props: Props) => (HeaderActions as unknown as { type: (p: Props) => ReactElement }).type(props);

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

describe("plan 431: Search in the Mail bar", () => {
  beforeEach(() => void (h.pushed = []));

  it("iOS: Search, named, just before Compose, pushing Search on the Mail stack", () => {
    const buttons = [...elements(render({ search: true, compose: {}, settings: true }))].filter((e) => e.type === "ToolbarButton");
    expect(buttons.map((b) => [b.props.icon, b.props.accessibilityLabel])).toEqual([
      ["sf:search", t("common.search")],
      ["sf:compose", t("compose.newMessage")],
    ]);
    (buttons[0]!.props.onPress as () => void)();
    expect(h.pushed).toEqual(["/mail/search"]);
  });

  it("Android: the same, in the bar's end", () => {
    h.os = "android";
    const screen = render({ search: true, compose: {} }) as ReactElement<{ options: { headerRight: () => ReactElement } }>;
    const presses = [...elements(screen.props.options.headerRight())].filter((e) => e.type === "Pressable");
    expect(presses.map((b) => b.props.accessibilityLabel)).toEqual([t("common.search"), t("compose.newMessage")]);
    (presses[0]!.props.onPress as () => void)();
    expect(h.pushed).toEqual(["/mail/search"]);
    h.os = "ios";
  });

  it("no Search where it isn't asked for", () => {
    expect([...elements(render({ compose: {} }))].some((e) => e.props.accessibilityLabel === t("common.search"))).toBe(false);
  });
});

describe("plan 438: a screen's own buttons", () => {
  const pressed: string[] = [];
  const actions = [
    { key: "new", icon: "compose" as const, label: "New", onPress: () => pressed.push("new") },
    { key: "past", icon: "history" as const, label: "Past", onPress: () => pressed.push("past") },
  ];

  it("iOS: each its own named button, in order, before you", () => {
    const tree = [...elements(render({ settings: true, actions }))];
    const buttons = tree.filter((e) => e.type === "ToolbarButton");
    expect(buttons.map((b) => [b.props.icon, b.props.accessibilityLabel])).toEqual([
      ["sf:compose", "New"],
      ["sf:history", "Past"],
    ]);
    (buttons[1]!.props.onPress as () => void)();
    expect(pressed).toEqual(["past"]);
    expect(tree.some((e) => e.props.accessibilityLabel === t("threadMenu.more"))).toBe(false);
  });

  it("Android: the same, as icons in the bar's end", () => {
    h.os = "android";
    const screen = render({ actions }) as ReactElement<{ options: { headerRight: () => ReactElement } }>;
    const presses = [...elements(screen.props.options.headerRight())].filter((e) => e.type === "Pressable");
    expect(presses.map((b) => b.props.accessibilityLabel)).toEqual(["New", "Past"]);
    h.os = "ios";
  });
});

describe("plan 438: an X at the bar's start", () => {
  const renderClose = (props: { onPress: () => void }) => (HeaderClose as unknown as { type: (p: { onPress: () => void }) => ReactElement }).type(props);

  it("iOS: a named xmark at the start, closing what's shown", () => {
    const pressed = vi.fn();
    const bar = renderClose({ onPress: pressed }) as ReactElement<{ placement: string }>;
    expect(bar.props.placement).toBe("left");
    const button = [...elements(bar)].find((e) => e.type === "ToolbarButton")!;
    expect([button.props.icon, button.props.accessibilityLabel]).toEqual(["sf:close", t("common.close")]);
    (button.props.onPress as () => void)();
    expect(pressed).toHaveBeenCalledOnce();
  });

  it("Android: the same in the bar's start slot", () => {
    h.os = "android";
    const screen = renderClose({ onPress: () => {} }) as ReactElement<{ options: { headerLeft: () => ReactElement } }>;
    const press = [...elements(screen.props.options.headerLeft())].find((e) => e.type === "Pressable")!;
    expect(press.props.accessibilityLabel).toBe(t("common.close"));
    h.os = "ios";
  });
});
