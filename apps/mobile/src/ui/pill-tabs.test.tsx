import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The Inbox's pills, rendered by hand: what a press is felt as (plan 412: the owner asked for haptics on them) */
const felt: string[] = [];
vi.mock("react-native", () => ({ Pressable: "Pressable", ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View" }));
vi.mock("../lib/haptics", () => ({ haptic: { selection: () => void felt.push("selection") } }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 20 } }));
vi.mock("./type", () => ({ type: {} }));

const { PillTabs } = await import("./pill-tabs");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const tabs = [
  { key: "main", label: "Inbox", count: 3 },
  { key: "newsletters", label: "Newsletters", count: 0 },
] as const;

beforeEach(() => {
  felt.length = 0;
});

describe("plan 412 §2: the pills", () => {
  it("another pill ticks and is chosen; the one chosen does nothing", () => {
    const onChoose = vi.fn();
    const pills = [...elements(PillTabs({ tabs, chosen: "main", onChoose, label: "Inbox" }))].filter((e) => e.type === "Pressable");
    (pills[1]!.props.onPress as () => void)();
    expect(felt).toEqual(["selection"]);
    expect(onChoose).toHaveBeenCalledWith("newsletters");
    (pills[0]!.props.onPress as () => void)();
    expect(felt).toEqual(["selection"]);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it("says each pill's unread, and which is chosen", () => {
    const pills = [...elements(PillTabs({ tabs, chosen: "main", onChoose: () => {}, label: "Inbox" }))].filter((e) => e.type === "Pressable");
    expect(pills.map((p) => [p.props.accessibilityLabel, (p.props.accessibilityState as { selected: boolean }).selected])).toEqual([["Inbox, 3", true], ["Newsletters", false]]);
  });

  it("each pill's target is 44 pt tall round its 32 pt pill (Astra's review of plan 412, 13)", () => {
    const pills = [...elements(PillTabs({ tabs, chosen: "main", onChoose: () => {}, label: "Inbox" }))].filter((e) => e.type === "Pressable");
    for (const pill of pills) expect((pill.props.style as { minHeight: number }).minHeight).toBeGreaterThanOrEqual(44);
  });
});
