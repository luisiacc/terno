import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * To sort's screen (`app/(tabs)/mail/to-sort.tsx`; a test can't sit in `app`, where every file is a route), rendered by
 * hand: its hooks are stand-ins, state kept across renders, and the test reads the elements each render returns.
 */
const felt: string[] = [];
const glides = vi.fn();
let states: unknown[] = [];
let hook = 0;
let addAllDone: () => void = () => {};
let addAllResult: { filed: unknown[]; notRejected: unknown[] } = { filed: [], notRejected: [] };

vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useMemo: (make: () => unknown) => make(),
  useState: (init: unknown) => {
    const k = hook++;
    if (!(k in states)) states[k] = typeof init === "function" ? (init as () => unknown)() : init;
    return [states[k], (v: unknown) => (states[k] = typeof v === "function" ? (v as (x: unknown) => unknown)(states[k]) : v)];
  },
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, Pressable: "Pressable", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View" }));
vi.mock("@shopify/flash-list", () => ({ FlashList: "FlashList" }));
vi.mock("expo-router", () => ({ Stack: { Screen: "Screen", Toolbar: Object.assign(() => null, { Button: "Button" }) }, useRouter: () => ({}) }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
const categories = [
  { id: 1, name: "Bills", position: 0 },
  { id: 2, name: "Travel", position: 1 },
];
vi.mock("../lib/boot", () => ({ useBoot: () => ({ categories }) }));
vi.mock("../lib/followups", () => ({ inboxAccounts: () => ({}) }));
vi.mock("../lib/mail-scope", () => ({ useMailScope: () => ({ accounts: [], ids: null, accountId: null }) }));
vi.mock("../lib/use-rpc", () => ({ useRpc: () => ({ data: { items: [] }, error: null }) }));
vi.mock("../lib/haptics", () => ({ haptic: { act: () => void felt.push("act"), selection: () => void felt.push("selection") } }));
const row = (key: string, suggested: number) => ({ key, thread: { id: Number(key), subject: key }, threadIds: [Number(key)], suggested });
const rows = [row("1", 1), row("2", 1), row("3", 2)];
vi.mock("../lib/to-sort", () => ({
  sortRows: () => rows,
  rowsLeft: (all: { key: string }[], answered: ReadonlySet<string>) => all.filter((r) => !answered.has(r.key)),
  emailsIn: (r: unknown[]) => r.length,
  addAll: () => new Promise((resolve) => (addAllDone = () => resolve(addAllResult))),
  addRow: async () => "filed",
  rejectRow: async () => true,
}));
vi.mock("../routes", () => ({ readerHref: () => "" }));
vi.mock("../theme", () => ({ usePalette: () => ({}), markOf: () => "", metrics: { gutter: 16, hairInset: 72, face: 40 } }));
vi.mock("./avatar", () => ({ Avatar: "Avatar", colorOf: () => "" }));
vi.mock("./empty", () => ({ Empty: "Empty" }));
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./kit", () => ({ Loading: "Loading", ripple: () => ({}), showsPressed: () => false }));
vi.mock("./list-motion", () => ({ animateNextListChange: glides, useFlashListMotion: () => ({ current: null }) }));
vi.mock("./menu-store", () => ({ useOwnedMenu: () => () => {} }));
vi.mock("./type", () => ({ type: {} }));

const { default: ToSort } = await import("../app/(tabs)/mail/to-sort");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const render = () => {
  hook = 0;
  const tree = [...elements(ToSort())];
  const list = tree.find((e) => e.type === "FlashList")!;
  const screen = tree.find((e) => e.type === "Screen")!;
  const headerRight = (screen.props.options as { headerRight?: () => ReactElement<{ onPress: () => void }> }).headerRight;
  const item = (i: number) => (list.props.renderItem as (x: { item: unknown; index: number }) => ReactElement<Record<string, (...a: unknown[]) => void>>)({ item: (list.props.data as unknown[])[i], index: i }).props;
  return { keys: (list.props.data as { key: string }[]).map((r) => r.key), addAll: () => headerRight!().props.onPress(), item };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  states = [];
  felt.length = 0;
  glides.mockClear();
  addAllResult = { filed: [], notRejected: [] };
});

describe("plan 400: To sort's rows glide as they leave and come back (Astra's review, 20)", () => {
  it("Add All: every row leaves in one glide, felt once", async () => {
    render().addAll();
    expect(render().keys).toEqual([]);
    expect(glides).toHaveBeenCalledTimes(1);
    expect(felt).toEqual(["act"]);
    // all filed: nothing comes back, so no second glide is armed
    addAllResult = { filed: rows, notRejected: [] };
    addAllDone();
    await flush();
    expect(glides).toHaveBeenCalledTimes(1);
  });

  it("the rows Add All couldn't file come back in one glide", async () => {
    render().addAll();
    addAllResult = { filed: [rows[0]], notRejected: [] };
    addAllDone();
    await flush();
    expect(render().keys).toEqual(["2", "3"]);
    expect(glides).toHaveBeenCalledTimes(2);
    expect(felt).toEqual(["act"]);
  });

  it("Add and Not: the row glides out, felt as an act", () => {
    const r = render();
    r.item(0).onAdd!(rows[0]);
    render().item(0).onReject!(rows[1]);
    expect(render().keys).toEqual(["3"]);
    expect(glides).toHaveBeenCalledTimes(2);
    expect(felt).toEqual(["act", "act"]);
  });

  it("a category chosen is ticked only when it changes", () => {
    render().item(0).onChoose!(rows[0], 1);
    expect(felt).toEqual([]);
    render().item(0).onChoose!(rows[0], 2);
    expect(felt).toEqual(["selection"]);
  });
});
