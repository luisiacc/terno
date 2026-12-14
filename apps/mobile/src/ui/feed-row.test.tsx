import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { FeedLineText, FeedOpenText } from "./row-text";

// the row's surroundings as plain stand-ins: the test reads the elements a render returns, nothing is mounted
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push() {} }) }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
vi.mock("../lib/act", () => ({ actOnTask() {} }));
vi.mock("../routes", () => ({ NEWSLETTERS_ROUTE: "/n", readerHref: () => "/r" }));
vi.mock("../theme", () => ({ usePalette: () => ({ swipe: {}, ink2: "ink2", inkRead: "inkRead", sentence: "sentence", danger: "danger", fill: "fill" }), metrics: { gutter: 20, face: 40 } }));
vi.mock("./avatar", () => ({ Avatar: "Avatar", colorOf: () => 1, NEUTRAL: 7 }));
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./context-row", () => ({ ContextRow: "ContextRow" }));
vi.mock("./menu-store", () => ({ useOwnedMenu: () => () => {} }));
vi.mock("./row-surface", () => ({ RowStill: "RowStill", RowSurface: "RowSurface" }));
vi.mock("./leaving", () => ({ useLeave: () => null }));
vi.mock("./swipe-row", () => ({ SwipeRow: "SwipeRow" }));
let words: FeedOpenText | FeedLineText | null = null;
vi.mock("./row-text", () => ({ feedRowText: () => words }));

const { FeedItemView } = await import("./feed-row");

type El = ReactElement<Record<string, unknown>>;

/** the row drawn down to its host elements: function components called in place */
function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!isValidElement<Record<string, unknown>>(node)) return node;
  if (typeof node.type === "function") return expand((node.type as (p: unknown) => ReactNode)(node.props));
  return { ...node, props: { ...node.props, children: expand(node.props.children as ReactNode) } } as El;
}

function* elements(node: ReactNode): Generator<El> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const flat = (style: unknown) => Object.assign({}, ...([style].flat(3).filter(Boolean) as object[])) as { fontSize?: number; color?: string; fontWeight?: string };
const textOf = (e: El): string => [e.props.children].flat(3).filter((c) => typeof c === "string").join("");

const open = (when: string, tone: FeedOpenText["when"]["tone"]): FeedOpenText => ({
  kind: "open",
  sentence: "Reply to Priya about the venue deposit before they release the date.",
  also: null,
  when: { text: when, tone },
  later: false,
  face: { initials: "PS", seed: "priya@example.com", email: "priya@example.com", icon: false },
  label: "",
});

/** the row's text column (the View that holds the sentence) and the other lines drawn in it */
function drawn(text: FeedOpenText | FeedLineText) {
  words = text;
  const all = [...elements(expand(FeedItemView({ row: {} as never, now: 0 })))];
  const sentence = all.find((e) => e.type === "Text" && e.props.numberOfLines === 2)!;
  const column = all.find((e) => e.type === "View" && ([e.props.children].flat() as unknown[]).includes(sentence))!;
  const kids = [column.props.children].flat().filter(Boolean) as El[];
  return { all, sentence, kids, inColumn: kids.filter((e) => e !== sentence && e.type === "Text") };
}

describe("a What matters row on the phone (plan 450: Fable's footnote)", () => {
  it("puts every when under the sentence, in its column, short or long, never beside it", () => {
    for (const [when, tone] of [["Thu", "missed"], ["2:00 PM", "today"], ["since Dec 10", "none"], ["since yesterday", "none"]] as const) {
      const { kids, inColumn, sentence } = drawn(open(when, tone));
      expect(kids[0]).toBe(sentence);
      expect(inColumn.map(textOf)).toEqual([when]);
    }
  });

  it("draws the sentence as the subhead, two lines at most, and the when as a footnote in its tone", () => {
    const missed = drawn(open("Thu", "missed"));
    expect(missed.sentence.props.numberOfLines).toBe(2);
    expect(flat(missed.sentence.props.style)).toMatchObject({ fontSize: 15, fontWeight: "500", color: "sentence" });
    expect(flat(missed.inColumn[0]!.props.style)).toMatchObject({ fontSize: 13, color: "danger", fontWeight: "500" });
    expect(flat(drawn(open("2:00 PM", "today")).inColumn[0]!.props.style)).toMatchObject({ fontSize: 13, color: "inkRead" });
    expect(flat(drawn(open("since Dec 10", "none")).inColumn[0]!.props.style)).toMatchObject({ fontSize: 13, color: "ink2" });
  });

  it("puts an Earlier line's when under its sentence too", () => {
    const { kids, inColumn, sentence } = drawn({ kind: "line", done: true, from: "Priya Shah", sentence: "Reply to Priya about the venue deposit.", when: "Mon", label: "" });
    expect(kids[0]).toBe(sentence);
    expect(inColumn.map(textOf)).toEqual(["Mon"]);
    expect(flat(inColumn[0]!.props.style).fontSize).toBe(13);
  });
});
