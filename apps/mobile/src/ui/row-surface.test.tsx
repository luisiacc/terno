import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

/** A list row's surface, rendered by hand: a finger landing readies the opening's haptic (plan 437 §11) */
const h = vi.hoisted(() => ({ readied: [] as string[], pressed: [] as boolean[] }));
vi.mock("react-native", () => ({ Pressable: "Pressable", View: "View", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 } }));
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useState: (v: unknown) => [v, (n: boolean) => void h.pressed.push(n)] }));
vi.mock("../lib/haptics", () => ({ readyHaptic: (name: string) => void h.readied.push(name) }));
vi.mock("../theme", () => ({ usePalette: () => ({ hair: "hair", rowHair: "row-hair" }), metrics: { hairInset: 16, gutter: 20 } }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: (p: boolean) => p }));

const { RowSurface } = await import("./row-surface");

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
