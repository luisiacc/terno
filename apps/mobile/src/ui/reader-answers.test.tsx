import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The reply answers, rendered by hand: not pressable while disabled (plan 463: the onboarding's sample until its reel
 * ends, Codex's review 3), and a screen reader goes back to the answer named (Change answer, its review 6).
 */
const h = vi.hoisted(() => ({ focused: [] as unknown[], ref: { current: "chip" as unknown } }));
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useRef: () => h.ref, useEffect: (effect: () => void) => effect() }));
vi.mock("react-native", () => ({
  AccessibilityInfo: { sendAccessibilityEvent: (to: unknown, kind: string) => void h.focused.push([to, kind]) },
  Pressable: "Pressable",
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
}));
vi.mock("../theme", () => ({ usePalette: () => ({ hair: "hair", fill: "fill", ink2: "ink2", ink3: "ink3" }) }));
// plan 477 §4: each entering animation as what it was built from
vi.mock("react-native-reanimated", () => {
  const build = (made: Record<string, unknown>) => ({
    made,
    duration: (ms: number) => build({ ...made, duration: ms }),
    delay: (ms: number) => build({ ...made, delay: ms }),
    easing: () => build(made),
    withInitialValues: (v: unknown) => build({ ...made, from: v }),
  });
  return { default: { View: "Animated.View" }, Easing: { bezier: () => () => 0 }, FadeInDown: build({}) };
});
vi.mock("./icon", () => ({ Icon: "Icon" }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: (p: boolean) => p }));

const { ReaderAnswers } = await import("./reader-answers");

function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) for (const n of node) yield* elements(n);
  else if (isValidElement<Record<string, unknown>>(node)) {
    yield node;
    yield* elements(node.props.children as ReactNode);
  }
}

const reply = {
  phase: "ready",
  row: {
    body: "",
    answers: [
      { kind: "yes", label: "I'll be there" },
      { kind: "no", label: "Can't make it" },
    ],
  },
} as unknown as Parameters<typeof ReaderAnswers>[0]["reply"];

/** each chip's Pressable, its component rendered */
function chips(props: Partial<Parameters<typeof ReaderAnswers>[0]> = {}) {
  const list = [...elements(ReaderAnswers({ reply, onAnswer: () => {}, ...props }))].filter((e) => typeof e.type === "function");
  return list.map((chip) => [...elements((chip.type as (p: unknown) => ReactNode)(chip.props))].find((e) => e.type === "Pressable")!);
}

beforeEach(() => {
  h.focused = [];
});

describe("ReaderAnswers", () => {
  it("can be pressed by default", () => {
    for (const c of chips()) expect(c.props).toMatchObject({ disabled: false, focusable: true });
  });

  it("can't be pressed or reached by keyboard while disabled", () => {
    for (const c of chips({ disabled: true })) expect(c.props).toMatchObject({ disabled: true, focusable: false });
  });

  it("moves a screen reader's focus to the answer named, and only to it", () => {
    chips({ focus: "no" });
    expect(h.focused).toEqual([["chip", "focus"]]);
    h.focused = [];
    chips();
    expect(h.focused).toEqual([]);
  });

  it("plan 477: prepared while the reader was open, each chip comes in a beat after the one before; otherwise they're there", () => {
    const slots = (props: Partial<Parameters<typeof ReaderAnswers>[0]> = {}) => [...elements(ReaderAnswers({ reply, onAnswer: () => {}, ...props }))].filter((e) => e.type === "Animated.View").map((e) => (e.props.entering as { made?: unknown } | undefined)?.made);
    expect(slots({ arrives: true })).toEqual([
      { duration: 180, delay: 0, from: { opacity: 0, transform: [{ translateY: 4 }] } },
      { duration: 180, delay: 40, from: { opacity: 0, transform: [{ translateY: 4 }] } },
    ]);
    expect(slots()).toEqual([undefined, undefined]);
  });
});
