/** Plan 430: a People row's lines hold still as its "Last email" date comes in, and as mail changes. */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// the row's surroundings as plain stand-ins: the test reads the elements a render returns, nothing is mounted
vi.mock("react-native", () => ({ Platform: { OS: "ios", select: (o: Record<string, unknown>) => o.ios ?? o.default }, StyleSheet: { create: <T,>(s: T) => s }, Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push() {} }) }));
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "ink", ink2: "ink2", inkRead: "inkRead", sentence: "sentence", danger: "danger" }), metrics: { gutter: 16 } }));
vi.mock("./avatar", () => ({ Avatar: "Avatar", colorOf: () => 1 }));
vi.mock("./row-surface", () => ({ RowSurface: "RowSurface" }));

const { PersonListRow } = await import("./person-list-row");
const { t } = await import("@terno/i18n");
const { listDate } = await import("@terno/client/format");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const now = Date.UTC(2026, 11, 12, 12);
const row = { kind: "person", key: "ana", email: "ana@x.test", name: "Ana Ruiz", open: null } as never;
/** each line's words, in order: the first line's texts, then the second's */
const lines = (last: number | undefined) => {
  const view = PersonListRow({ row, first: false, now, last, onOpen() {} }) as ReactElement<Record<string, unknown>>;
  const main = [...elements(view)].find((e) => e.type === "View" && Array.isArray(e.props.children))!;
  const [l1, l2] = main.props.children as ReactElement<Record<string, unknown>>[];
  const texts = (n: ReactElement<Record<string, unknown>>) => [...elements(n)].filter((e) => e.type === "Text").map((e) => e.props.children);
  return { first: texts(l1!), second: texts(l2!), label: view.props.label as string };
};

describe("a People row with nothing open (plan 430)", () => {
  it("keeps the address under the name, before its date comes and after; the date takes the first line's end", () => {
    const before = lines(undefined);
    const after = lines(now - 3 * 86_400_000);
    expect(before.second).toEqual(["ana@x.test"]);
    expect(after.second).toEqual(before.second);
    expect(before.first).toEqual(["Ana Ruiz"]);
    expect(after.first).toEqual(["Ana Ruiz", t("people.lastEmail", { when: listDate(now - 3 * 86_400_000, now) })]);
    expect(after.label).toBe(`Ana Ruiz, ana@x.test, ${after.first[1]}`);
    // none at all: no date, the address still
    expect(lines(0)).toEqual(before);
  });
});
