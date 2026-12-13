import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

/** A list row's surface, rendered by hand: a finger landing readies the opening's haptic (plan 437 §11) */
const h = vi.hoisted(() => ({ readied: [] as string[], pressed: [] as boolean[] }));
vi.mock("react-native", () => ({ Pressable: "Pressable", View: "View", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 } }));
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useState: (v: unknown) => [v, (n: boolean) => void h.pressed.push(n)] }));
vi.mock("../lib/haptics", () => ({ readyHaptic: (name: string) => void h.readied.push(name) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { hairInset: 16 } }));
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
