import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ focused: true, reduced: false, fun: false, os: "ios" }));
vi.mock("expo-router", () => ({ Stack: () => null, useIsFocused: () => h.focused }));
vi.mock("react-native", () => ({ Platform: { get OS() { return h.os; } } }));
vi.mock("../lib/nav-feedback", () => ({ feltLayout: (screen: { children: unknown }) => screen.children }));
vi.mock("./field", () => ({ FieldPage: "FieldPage", useFunMode: () => h.fun }));
vi.mock("../theme", () => ({ fieldOf: () => ({ base: "field" }), usePalette: () => ({ bg: "bg" }) }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));

const { default: MailStack } = await import("../app/(tabs)/mail/_layout");
const { TabStack } = await import("./stack");
const animation = () => TabStack(MailStack().props).props.screenOptions({ route: { name: "index" } }).animation;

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

it("plan 530: every page but a conversation and the developer's is drawn on the field, a root that draws its own left to it", async () => {
  const { default: Matters } = await import("../app/(tabs)/(matters)/_layout");
  const { default: Ask } = await import("../app/(tabs)/ask/_layout");
  const drawn = (stack: { props: object }, name: string) => {
    const { screenLayout, screenOptions } = TabStack(stack.props).props;
    const page = screenLayout({ route: { name }, children: "page" });
    return [page === "page" ? null : page.props.glow, screenOptions({ route: { name } }).contentStyle.backgroundColor];
  };
  for (const fun of [false, true]) {
    h.fun = fun;
    const ground = fun ? "field" : "bg";
    for (const name of ["index", "list", "search", "people", "drafts"]) expect(drawn(MailStack(), name)).toEqual(["blue", ground]);
    expect(drawn(Ask(), "index")).toEqual(["ask", ground]);
    for (const name of ["[id]", "dev/sqlite"]) expect(drawn(MailStack(), name)).toEqual([null, "bg"]);
    expect(drawn(Matters(), "index")).toEqual([null, "bg"]);
    expect(drawn(Matters(), "newsletters")).toEqual(["blue", ground]);
  }
});
