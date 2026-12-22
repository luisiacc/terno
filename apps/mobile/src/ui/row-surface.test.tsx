import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

/** A list row's surface, rendered by hand: a finger landing readies the opening's haptic (plan 437 §11) */
const h = vi.hoisted(() => ({ readied: [] as string[], pressed: [] as boolean[], down: false, lift: "lift" as string | null }));
vi.mock("react-native", () => ({ Platform: { OS: "ios", Version: "26.1" }, Pressable: "Pressable", View: "View", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 } }));
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useState: (v: unknown) => [h.down || v, (n: boolean) => void h.pressed.push(n)] }));
vi.mock("../lib/haptics", () => ({ readyHaptic: (name: string) => void h.readied.push(name) }));
vi.mock("../theme", () => ({ fieldOf: () => ({ pressed: "glassPressed", hair: "glassHair" }), usePalette: () => ({ fill: "fill", pressed: "pressed", hair: "hair", rowHair: "row-hair", bg: "bg", card: "card", cardShadow: h.lift }), metrics: { hairInset: 16, gutter: 20, cardInset: 16, face: 40 } }));
vi.mock("./kit", () => ({ ripple: (p: { hair: string }, shape?: string) => ({ android_ripple: [p.hair, shape].join(" ").trim() }), showsPressed: (p: boolean) => p }));

const { RowCard, RowStill, RowSurface } = await import("./row-surface");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

describe("plan 437 §11: a row readies the opening as the finger lands", () => {
  it("press-in fills the row and readies the open haptic, never feels it; press-out only unfills", () => {
    const row = [...elements(RowSurface({ label: "Ada", first: true, onPress: () => {}, children: null }))].find((e) => e.type === "Pressable")!;
    (row.props.onPressIn as () => void)();
    (row.props.onPressOut as () => void)();
    expect([h.pressed, h.readied]).toEqual([[true, false], ["open"]]);
  });
});

describe("a row's hairline", () => {
  const hair = (props: { first: boolean; hair?: "face" | "text" }) => [...elements(RowSurface({ label: "Ada", onPress: () => {}, children: null, ...props }))].find((e) => e.type === "View");
  it("draws none over the first row, one over every other", () => {
    expect(hair({ first: true })).toBeUndefined();
    expect(hair({ first: false })).toBeDefined();
  });
  it("a conversation's (the owner, 2026-12-13) starts at the gutter in the fainter hair; others past the face in the usual one", () => {
    const flat = (e: ReturnType<typeof hair>) => Object.assign({}, ...(e!.props.style as object[]));
    expect(flat(hair({ first: false, hair: "text" }))).toMatchObject({ left: 20, backgroundColor: "row-hair" });
    expect(flat(hair({ first: false }))).toMatchObject({ left: 16, backgroundColor: "hair" });
  });
});

describe("plan 454: a card", () => {
  const flat = (style: unknown) => Object.assign({}, ...([style].flat(2).filter(Boolean) as object[]));
  it("a card's surface paints the card and draws no hairline, live or as a picture, first or not", () => {
    for (const first of [true, false]) {
      const live = [...elements(RowSurface({ label: "Ada", first, card: true, onPress: () => {}, children: null }))];
      expect(live.find((e) => e.type === "View")).toBeUndefined();
      expect(flat(live.find((e) => e.type === "Pressable")!.props.style).backgroundColor).toBe("card");
      const still = [...elements(RowStill({ first, card: true, children: null }))];
      expect(still.filter((e) => e.type === "View")).toHaveLength(1);
      expect(flat(still[0]!.props.style).backgroundColor).toBe("card");
    }
    // a row, as before: the page's ground and its hairline
    const row = [...elements(RowStill({ first: false, children: null }))];
    expect([flat(row[0]!.props.style).backgroundColor, row.length]).toEqual(["bg", 2]);
  });

  it("under a finger a card takes the opaque pressed color, a row the fill (plan 530)", () => {
    h.down = true;
    const ground = (card: boolean) => flat([...elements(RowSurface({ label: "Ada", first: true, card, onPress: () => {}, children: null }))].find((e) => e.type === "Pressable")!.props.style).backgroundColor;
    const seen = [ground(true), ground(false)];
    h.down = false;
    expect(seen).toEqual(["pressed", "fill"]);
  });

  it("the card sits on the page's margins with the lift; its inner frame clips to the same corners", () => {
    const outer = RowCard({ children: null }) as ReactElement<Record<string, unknown>>;
    expect(flat(outer.props.style)).toMatchObject({ marginHorizontal: 20, backgroundColor: "card", boxShadow: "0 1px 3px lift" });
    const inner = outer.props.children as ReactElement<Record<string, unknown>>;
    expect(flat(inner.props.style)).toMatchObject({ overflow: "hidden", borderRadius: flat(outer.props.style).borderRadius });
    expect(flat((RowCard({ margin: 12, children: null }) as ReactElement<Record<string, unknown>>).props.style).marginHorizontal).toBe(12);
  });

  it("no lift where the palette has none (dark): no shadow layer at all (Codex's code review, 3)", () => {
    h.lift = null;
    const style = flat((RowCard({ children: null }) as ReactElement<Record<string, unknown>>).props.style);
    h.lift = "lift";
    expect(style).not.toHaveProperty("boxShadow");
    expect(style).not.toHaveProperty("elevation");
  });
});

describe("plan 530: a row on the glass panel", () => {
  const flat = (style: unknown) => Object.assign({}, ...([style].flat(2).filter(Boolean) as object[]));
  const drawn = (glass?: boolean) => {
    const all = [...elements(RowSurface({ label: "Ada", first: false, onPress: () => {}, children: null, ...(glass === undefined ? {} : { glass }) }))];
    const row = all.find((e) => e.type === "Pressable")!;
    return { ground: flat(row.props.style).backgroundColor, ripple: row.props.android_ripple, hair: flat(all.find((e) => e.type === "View")!.props.style) };
  };
  it("has no ground of its own, and the panel's hairline and ripple; off it, all as before", () => {
    expect(drawn(true)).toMatchObject({ ground: "transparent", ripple: "glassPressed under", hair: { backgroundColor: "glassHair" } });
    for (const off of [false, undefined]) expect(drawn(off)).toMatchObject({ ground: "bg", ripple: "hair", hair: { left: 16, backgroundColor: "hair" } });
  });
});
