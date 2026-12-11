import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Settings' grouped row, rendered by hand (its one hook a stand-in): what a press on a choice is felt as */
const felt: string[] = [];
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useState: (init: unknown) => [init, () => {}] }));
vi.mock("react-native", () => ({ Pressable: "Pressable", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Switch: "Switch", Text: "Text", View: "View" }));
vi.mock("../lib/haptics", () => ({ haptic: { selection: () => void felt.push("selection") } }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: {} }));

const { Row } = await import("./grouped");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const press = (props: Parameters<typeof Row>[0]) => {
  const pressable = [...elements(Row(props))].find((e) => e.type === "Pressable")!;
  (pressable.props.onPress as () => void)();
};

beforeEach(() => {
  felt.length = 0;
});

describe("plan 400: a choice that really changes is felt (Astra's review, 20)", () => {
  it("one of a choice: a tick for another, nothing for the one already chosen; the press goes on either way", () => {
    const onPress = vi.fn();
    press({ label: "Blue", first: true, accessory: { kind: "check", on: false }, onPress });
    expect(felt).toEqual(["selection"]);
    press({ label: "Blue", first: true, accessory: { kind: "check", on: true }, onPress });
    expect(felt).toEqual(["selection"]);
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("one of a set: each press turns it on or off, so each is felt", () => {
    press({ label: "a@x.com", first: true, accessory: { kind: "check", on: false, many: true }, onPress: () => {} });
    press({ label: "a@x.com", first: true, accessory: { kind: "check", on: true, many: true }, onPress: () => {} });
    expect(felt).toEqual(["selection", "selection"]);
  });

  it("a page's row and a switch are the system's to feel", () => {
    press({ label: "Color", first: true, accessory: { kind: "next" }, onPress: () => {} });
    press({ label: "Notify", first: true, accessory: { kind: "switch", on: false, onChange: () => {} } });
    expect(felt).toEqual([]);
  });
});
