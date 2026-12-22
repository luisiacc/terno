import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The Inbox's pills, rendered by hand: what a press is felt as (plan 419; plan 437: soft down, crisp up) */
const felt: string[] = [];
const h = vi.hoisted(() => ({ field: null as object | null, glass: true, reduced: false, scale: { value: 1 } as { value: unknown }, down: { current: false } }));
// one pill's ref, kept across its renders (the tests press one pill at a time)
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useRef: () => h.down }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, Pressable: "Pressable", ScrollView: "ScrollView", StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 }, Text: "Text", View: "View" }));
vi.mock("expo-glass-effect", () => ({ GlassView: "GlassView", isLiquidGlassAvailable: () => h.glass }));
vi.mock("react-native-reanimated", () => ({
  default: { View: "Animated.View" },
  Easing: { out: () => "out", inOut: () => "inOut", quad: "quad" },
  useSharedValue: () => h.scale,
  useAnimatedStyle: () => ({}),
  withTiming: (to: number, config: { duration: number }) => ({ timing: to, duration: config.duration }),
  withSequence: (...steps: unknown[]) => ({ sequence: steps }),
}));
vi.mock("../lib/haptics", () => ({
  haptic: { press: () => void felt.push("press"), pop: () => void felt.push("pop") },
  readyHaptic: (name: string) => void felt.push(`ready:${name}`),
}));
vi.mock("../theme", () => ({ usePalette: () => ({ pill: "pill", fill: "fill", pressed: "pressed", card: "card", field: h.field }), metrics: { gutter: 20 } }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));
vi.mock("./type", () => ({ type: {} }));

const { PillTabs, Pill, RELEASE } = await import("./pill-tabs");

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

/** each pill's Pressable, as the row's `Pill`s draw them */
function pressables(chosen: "main" | "newsletters", onChoose: (k: string) => void = () => {}, cards = false) {
  const pills = [...elements(PillTabs({ tabs, chosen, onChoose, label: "Inbox", cards }))].filter((e) => e.type === Pill);
  return pills.map((pill) => [...elements(Pill(pill.props as Parameters<typeof Pill>[0]))].find((e) => e.type === "Pressable")!);
}

/** what a pill draws, pressed or not */
function drawn(pressable: ReactElement<Record<string, unknown>>, pressed: boolean) {
  return (pressable.props.children as (s: { pressed: boolean }) => ReactElement<{ style: unknown[] }>)({ pressed });
}

beforeEach(() => {
  felt.length = 0;
  h.reduced = false;
  h.scale.value = 1;
  h.down.current = false;
});

describe("plan 419 §2, plan 437 §4: the pills", () => {
  it("another pill: soft as the finger lands, the pop readied, and it squishes, a pop as it's chosen, a spring back as it's let go; the one chosen does nothing", () => {
    const onChoose = vi.fn();
    const [main, newsletters] = pressables("main", onChoose);
    (newsletters!.props.onPressIn as () => void)();
    expect(felt).toEqual(["press", "ready:pop"]);
    expect(h.scale.value).toEqual({ timing: 0.94, duration: 90 });
    (newsletters!.props.onPress as () => void)();
    expect(felt).toEqual(["press", "ready:pop", "pop"]);
    expect(onChoose).toHaveBeenCalledWith("newsletters");
    // the bounce with the pop, not after it
    expect(h.scale.value).toEqual({ sequence: [{ timing: 1.02, duration: 55 }, { timing: 1, duration: 45 }] });
    h.scale.value = 1;
    (newsletters!.props.onPressOut as () => void)();
    // once
    expect(h.scale.value).toBe(1);
    (main!.props.onPressIn as () => void)();
    (main!.props.onPress as () => void)();
    (main!.props.onPressOut as () => void)();
    expect(felt).toEqual(["press", "ready:pop", "pop"]);
    expect(h.scale.value).toBe(1);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it("a quick tap: its press-out comes after it's chosen, and it still comes home; a finger slid off without choosing comes home too (Codex's review of §11, 11)", () => {
    const [, newsletters] = pressables("main");
    (newsletters!.props.onPressIn as () => void)();
    (newsletters!.props.onPress as () => void)();
    // drawn again as the chosen one before React Native sends the press-out: home all the same, never left at 0.94
    const [, chosen] = pressables("newsletters");
    (chosen!.props.onPressOut as () => void)();
    expect(h.scale.value).toEqual({ sequence: [{ timing: 1.02, duration: 55 }, { timing: 1, duration: 45 }] });
    h.scale.value = 1;
    const [, other] = pressables("main");
    (other!.props.onPressIn as () => void)();
    (other!.props.onPressOut as () => void)();
    expect(h.scale.value).toEqual({ sequence: [{ timing: 1.02, duration: 55 }, { timing: 1, duration: 45 }] });
  });

  it("let go, it's home at full size within the 100 ms motion cap, a little past it on the way (Astra's code review, 4)", () => {
    expect(RELEASE.reduce((ms, step) => ms + step.duration, 0)).toBeLessThanOrEqual(100);
    expect(RELEASE.at(-1)!.to).toBe(1);
    expect(Math.max(...RELEASE.map((s) => s.to))).toBeGreaterThan(1);
  });

  it("Reduce Motion: the haptics and the dim without the squish", () => {
    h.reduced = true;
    const [, newsletters] = pressables("main");
    (newsletters!.props.onPressIn as () => void)();
    (newsletters!.props.onPressOut as () => void)();
    expect(felt).toEqual(["press", "ready:pop"]);
    expect(h.scale.value).toBe(1);
    expect(drawn(newsletters!, true).props.style).toContainEqual(expect.objectContaining({ opacity: 0.7 }));
    expect(drawn(newsletters!, false).props.style).toContainEqual(expect.objectContaining({ opacity: 1 }));
  });

  it("VoiceOver's activation (a press without a press-in) still pops and chooses", () => {
    const onChoose = vi.fn();
    const [, newsletters] = pressables("main", onChoose);
    (newsletters!.props.onPress as () => void)();
    expect(felt).toEqual(["pop"]);
    expect(onChoose).toHaveBeenCalledWith("newsletters");
  });

  it("an answer among answers (plan 467): a radio, checked to VoiceOver, saying what it's an answer to, and not to be pressed while disabled", () => {
    const onChoose = vi.fn();
    const radio = (on: boolean, disabled: boolean) => [...elements(Pill({ tab: { key: "accepted", label: "Accept", count: 0 }, on, onChoose, role: "radio", disabled, hint: "Your answer" }))].find((e) => e.type === "Pressable")!;
    expect(radio(true, false).props).toMatchObject({ accessibilityRole: "radio", accessibilityLabel: "Accept", accessibilityHint: "Your answer", accessibilityState: { checked: true, selected: true, disabled: false }, disabled: false });
    expect(radio(false, true).props).toMatchObject({ accessibilityState: { checked: false, selected: false, disabled: true }, disabled: true });
    (radio(false, false).props.onPress as () => void)();
    expect(onChoose).toHaveBeenCalledTimes(1);
    // a tab stays a tab, said selected, with no hint
    expect(pressables("main")[0]!.props).toMatchObject({ accessibilityRole: "tab", accessibilityState: { selected: true }, accessibilityHint: undefined });
  });

  it("says each pill's unread, and which is chosen", () => {
    expect(pressables("main").map((p) => [p.props.accessibilityLabel, (p.props.accessibilityState as { selected: boolean }).selected])).toEqual([["Inbox, 3", true], ["Newsletters", false]]);
  });

  it("the chosen pill is iOS's own glass on the accent's tint, the others the quiet fill (the owner, 2026-12-13)", () => {
    const surfaces = pressables("main").map((p) => [...elements(drawn(p, false))].find((e) => e.type === "GlassView" || e.type === "View")!);
    expect(surfaces.map((e) => [e.type, e.props.tintColor ?? (e.props.style as { backgroundColor: string }[])[1]!.backgroundColor])).toEqual([["GlassView", "pill"], ["View", "fill"]]);
  });

  it("without Liquid Glass (Android, iOS before 26) the chosen pill keeps its flat tint (Codex code review, 1)", async () => {
    h.glass = false;
    vi.resetModules();
    const flat = await import("./pill-tabs");
    h.glass = true;
    const pills = [...elements(flat.PillTabs({ tabs, chosen: "main", onChoose: () => {}, label: "Inbox" }))].filter((e) => e.type === flat.Pill);
    const surfaces = pills.map((pill) => {
      const pressable = [...elements(flat.Pill(pill.props as Parameters<typeof Pill>[0]))].find((e) => e.type === "Pressable")!;
      return [...elements(drawn(pressable, false))].find((e) => e.type === "GlassView" || e.type === "View")!;
    });
    expect(surfaces.map((e) => [e.type, (e.props.style as { backgroundColor: string }[])[1]!.backgroundColor])).toEqual([["View", "pill"], ["View", "fill"]]);
  });

  it("each pill's target is 44 pt tall round its 32 pt pill (Astra's review of plan 419, 13)", () => {
    for (const pill of pressables("main")) expect((pill.props.style as { minHeight: number }).minHeight).toBeGreaterThanOrEqual(44);
  });

  it("plan 454: on the cards' canvas the others sit on the card's color, and a press steps the fill down with the words whole", () => {
    const [main, newsletters] = pressables("main", () => {}, true);
    const surface = (pressable: ReactElement<Record<string, unknown>>, pressed: boolean) => [...elements(drawn(pressable, pressed))].find((e) => e.type === "GlassView" || e.type === "View")!;
    const fill = (e: ReactElement<Record<string, unknown>>) => (e.props.style as { backgroundColor: string }[])[1]!.backgroundColor;
    expect(fill(surface(newsletters!, false))).toBe("card");
    expect(fill(surface(newsletters!, true))).toBe("pressed");
    expect(drawn(newsletters!, true).props.style).toContainEqual(expect.objectContaining({ opacity: 1 }));
    // on the field (plan 530) too, off the quiet fill
    h.field = {};
    const lit = pressables("main")[1]!;
    const seen = [fill(surface(lit, false)), fill(surface(lit, true)), drawn(lit, true).props.style];
    h.field = null;
    expect(seen).toEqual(["fill", "pressed", expect.arrayContaining([expect.objectContaining({ opacity: 1 })])]);
    // the chosen one is the bar's glass as before
    expect(surface(main!, false).props.tintColor).toBe("pill");
  });
});
