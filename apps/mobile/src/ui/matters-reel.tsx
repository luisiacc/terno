import type { OnboardingSample, ReelRow } from "@terno/client/onboarding-sample";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, useColorScheme, View, type LayoutChangeEvent } from "react-native";
import Animated, { cancelAnimation, Easing, interpolate, ReduceMotion, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { reelCues } from "../host/reel-cues";
import { LATE_CUE, REEL, reelGeometry, reelPlan, reelRunner, resolveAt, type ReelLit } from "../lib/matters-reel";
import { metrics, usePalette, type Palette } from "../theme";
import { FeedItemStill } from "./feed-row";
import { AiCardView } from "./reader-ai";
import { ReaderAnswers } from "./reader-answers";
import { useReduceMotion, useScreenReader } from "./reduce-motion";

const none = () => {};
/** a landed stack's inset from its row's place, and how far each card behind its lead peeks out below it */
const INSET = 5;
const PEEK = 4;

interface Rect2 {
  y: number;
  height: number;
}
interface Measured {
  height: number;
  rows: (Rect2 | undefined)[];
  card?: Rect2;
}

/**
 * Plan 398: page 2's picture, What matters shown. Forty Inbox rows rush up and brake; the seven that matter light one by
 * one while the rest recede; the rest fall away as the seven gather into stacks on the What matters rows' places; each
 * stack resolves into its row; Maya's card rises under them. The rows and the card are the real ones, laid out in flow
 * (they hold the picture's height, and the reel lands on where they measured); the reel is an overlay above them.
 * `playing`: page 2 is in view, its screen in front and the app active; each time it becomes so, the reel runs from
 * the start. `armed`: page 2 has been neared once; until then the overlay (forty rows, seven cards) isn't built. Reduce Motion or a screen reader: the end, still and silent. Decorative: hidden from screen readers, as
 * page 1's picture is; the page's words say what it shows.
 */
export function MattersReel({ sample, rows, playing, armed }: { sample: OnboardingSample; rows: number; playing: boolean; armed: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const reader = useScreenReader();
  const still = reduced || reader;
  const plan = useMemo(() => reelPlan(sample.reel, sample.feed, rows), [sample, rows]);
  const kept = sample.feed.slice(0, rows);
  const [measured, setMeasured] = useState<Measured>({ height: 0, rows: [] });
  const ready = measured.height > 0 && !!measured.card && kept.every((_, i) => measured.rows[i]);
  // what the reel lands on: a change mid-run (rows, a rotation, a font) starts it again on the new places
  const layout = [rows, measured.height, ...kept.map((_, i) => measured.rows[i]), measured.card].map((r) => (typeof r === "object" ? `${r.y}:${r.height}` : String(r))).join("|");

  const clock = useSharedValue<number>(still ? REEL.end : 0);
  const run = useSharedValue(0);
  const planRef = useRef(plan);
  useEffect(() => {
    planRef.current = plan;
  }, [plan]);
  const [runner] = useState(() =>
    reelRunner(reelCues(), {
      start(r) {
        run.value = r;
        clock.value = 0;
        // the reel decides for itself (still under Reduce Motion), so the clock never jumps to the end on its own
        clock.value = withTiming(REEL.end, { duration: REEL.end, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
      },
      finish() {
        cancelAnimation(clock);
        clock.value = REEL.end;
      },
      cancel: () => cancelAnimation(clock),
    }, () => planRef.current),
  );
  useEffect(() => () => runner.release(), [runner]);
  const active = playing && !still && ready && armed;
  useEffect(() => runner.set({ active, still, layout }), [runner, active, still, layout]);
  // how late a cue arrives on this thread is measured here, after the hop, not on the UI thread before it
  const fire = (r: number, i: number, sent: number) => runner.cue(r, i, Date.now() - sent);

  // the cues on the picture's own clock: each fires as the clock crosses its mark, never late, never twice
  const marks = plan.cues.map((c) => c.at);
  useAnimatedReaction(
    () => clock.value,
    (now, before) => {
      if (before === null || now <= before) return;
      for (let i = 0; i < marks.length; i++) {
        const at = marks[i]!;
        if (before < at && now >= at && now - at <= LATE_CUE) scheduleOnRN(fire, run.value, i, Date.now());
      }
    },
  );

  const onBox = (e: LayoutChangeEvent) => {
    const height = e.nativeEvent.layout.height;
    setMeasured((m) => (m.height === height ? m : { ...m, height }));
  };
  const onRow = (i: number) => (e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    setMeasured((m) => (m.rows[i]?.y === y && m.rows[i]?.height === height ? m : { ...m, rows: Object.assign([...m.rows], { [i]: { y, height } }) }));
  };
  const onCard = (e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    setMeasured((m) => (m.card?.y === y && m.card?.height === height ? m : { ...m, card: { y, height } }));
  };

  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={onBox}>
      {kept.map((row, i) => (
        <EndRow key={row.id} clock={clock} slot={i} onLayout={onRow(i)}>
          <FeedItemStill row={row} now={sample.now} first={i === 0} />
        </EndRow>
      ))}
      <EndCard clock={clock} onLayout={onCard}>
        <AiCardView still summary={{ kind: "ready", summary: sample.card.summary }} onRetry={none} />
        <ReaderAnswers reply={{ phase: "ready", row: sample.card.reply }} onAnswer={none} />
      </EndCard>
      {ready && !still && armed ? <Overlay p={p} clock={clock} reel={sample.reel} lit={plan.lit} rows={rows} measured={measured} /> : null}
    </View>
  );
}

// ── the end, in flow ─────────────────────────────────────────────────────────────────────────────────────────────────

/** a What matters row: in as its stack resolves (a short rise) */
function EndRow({ clock, slot, onLayout, children }: { clock: SharedValue<number>; slot: number; onLayout: (e: LayoutChangeEvent) => void; children: ReactNode }) {
  const at = resolveAt(slot);
  const style = useAnimatedStyle(() => {
    const u = clamp01((clock.value - at - 40) / 140);
    return { opacity: u, transform: [{ translateY: 4 * (1 - outCubic(u)) }] };
  });
  return (
    <Animated.View style={style} onLayout={onLayout}>
      {children}
    </Animated.View>
  );
}

/** Maya's card, rising in under the rows once they've landed */
function EndCard({ clock, onLayout, children }: { clock: SharedValue<number>; onLayout: (e: LayoutChangeEvent) => void; children: ReactNode }) {
  const style = useAnimatedStyle(() => {
    const u = outCubic(clamp01((clock.value - REEL.card[0]) / (REEL.card[1] - REEL.card[0])));
    return { opacity: u, transform: [{ translateY: 12 * (1 - u) }, { scale: 0.985 + 0.015 * u }] };
  });
  return (
    <Animated.View style={[styles.card, style]} onLayout={onLayout}>
      {children}
    </Animated.View>
  );
}

// ── the reel, over it ────────────────────────────────────────────────────────────────────────────────────────────────

function Overlay({ p, clock, reel, lit, rows, measured }: { p: Palette; clock: SharedValue<number>; reel: readonly ReelRow[]; lit: ReelLit[]; rows: number; measured: Measured }) {
  const dark = useColorScheme() === "dark";
  const geo = reelGeometry(measured.height, reel.length);
  const litAt = new Set(lit.map((l) => l.index));
  const strip = useAnimatedStyle(() => {
    const t = clock.value;
    const dim = clamp01((t - REEL.dim[0]) / (REEL.dim[1] - REEL.dim[0]));
    const out = inQuad(clamp01((t - REEL.exhale[0]) / (REEL.exhale[1] - REEL.exhale[0])));
    return {
      opacity: (1 - 0.82 * dim) * (1 - out),
      transform: [{ translateY: stripY(t, geo.from, geo.to) + 28 * out }, { scale: (1 - 0.015 * dim) * (1 - 0.025 * out) }],
    };
  });
  // the stream's soft edges, gone once it has
  const edges = useAnimatedStyle(() => ({ opacity: 1 - clamp01((clock.value - REEL.exhale[0]) / (REEL.exhale[1] - REEL.exhale[0])) }));
  // a stack whose row isn't on the page lands under the last one, then leaves
  // (only the rows on the page now: a place measured when there were more is stale)
  const last = measured.rows[rows - 1]!;
  const target = (slot: number): Rect2 => (slot < rows ? measured.rows[slot]! : { y: last.y + last.height, height: last.height });
  const order = [...lit].sort((a, b) => b.depth - a.depth);
  return (
    <View style={[StyleSheet.absoluteFill, styles.clip]}>
      <Animated.View style={[styles.strip, strip]}>
        {reel.map((row, i) => (litAt.has(i) ? <View key={row.id} style={{ height: geo.rowHeight }} /> : <MiniRow key={row.id} p={p} row={row} height={geo.rowHeight} />))}
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, edges]}>
        <Edge p={p} side="top" />
        <Edge p={p} side="bottom" />
      </Animated.View>
      {order.map((l) => (
        <LitRow key={reel[l.index]!.id} p={p} dark={dark} clock={clock} lit={l} stackSize={lit.filter((x) => x.slot === l.slot).length} row={reel[l.index]!} rowHeight={geo.rowHeight} from={geo.from} to={geo.to} target={target(l.slot)} />
      ))}
    </View>
  );
}

/** one of the seven: lit in the stream, then a card that glides onto its row's place, squares into its stack and resolves */
function LitRow({ p, dark, clock, lit, stackSize, row, rowHeight, from, to, target }: { p: Palette; dark: boolean; clock: SharedValue<number>; lit: ReelLit; stackSize: number; row: ReelRow; rowHeight: number; from: number; to: number; target: Rect2 }) {
  const { index, depth, litAt, kept, slot } = lit;
  const resolve = resolveAt(slot);
  const back = depth > 0;
  const washMax = dark ? 0.16 : 0.08;
  const card = useAnimatedStyle(() => {
    const t = clock.value;
    const on = outCubic(clamp01((t - litAt) / REEL.litFade));
    const g = outQuart(clamp01((t - REEL.gather[0]) / (REEL.gather[1] - REEL.gather[0])));
    // in the stream until the gather, then onto the row's place (behind its lead, a little lower and smaller)
    // landed: inset on its row's place so the stacks stand apart, the ones behind peeking out below their lead
    const rest = index * rowHeight + to;
    const landY = target.y + INSET + PEEK * depth;
    const landHeight = target.height - 2 * INSET - PEEK * (stackSize - 1);
    const y = t < REEL.gather[0] ? index * rowHeight + stripY(t, from, to) : rest + (landY - rest) * g;
    const height = rowHeight + (landHeight - rowHeight) * g;
    // resolving: the lead settles (1.018 → 1) and fades into the row beneath; the ones behind slide under it and go
    const r = clamp01((t - resolve) / REEL.resolveFor);
    const settle = outCubic(r);
    const tuck = clamp01((t - resolve) / 200);
    let scale = 1 + 0.015 * on;
    if (back) scale = scale + ((1 - 0.03 * depth) - scale) * g;
    else scale = scale + (1.018 - scale) * g - 0.018 * settle;
    let opacity = 1;
    if (back) opacity = (1 - (1 - (depth === 1 ? 0.55 : 0.3)) * g) * (1 - tuck);
    else opacity = 1 - clamp01((t - resolve - 40) / 160);
    let shift = back ? -PEEK * depth * tuck : 0;
    // a small phone's third stack forms, then leaves (its row isn't on the page)
    if (!kept) {
      opacity = opacity * (1 - r);
      shift = shift + 12 * settle;
    }
    return { opacity, height, transform: [{ translateY: y + shift }, { scale }] };
  });
  const wash = useAnimatedStyle(() => ({ opacity: washMax * outCubic(clamp01((clock.value - litAt) / REEL.litFade)) }));
  const bar = useAnimatedStyle(() => ({ opacity: outCubic(clamp01((clock.value - litAt) / REEL.litFade)) * (1 - clamp01((clock.value - REEL.gather[0]) / 300)) }));
  const words = useAnimatedStyle(() => ({ opacity: 1 - clamp01((clock.value - resolve) / 120) }));
  return (
    <Animated.View style={[styles.lit, { backgroundColor: p.bg, borderColor: back ? p.hair : "transparent" }, card]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: p.ai }, wash]} />
      <Animated.View style={[styles.bar, { backgroundColor: p.ai }, bar]} />
      <Animated.View style={[styles.litWords, words]}>
        <RowWords p={p} row={row} height={rowHeight} />
      </Animated.View>
    </Animated.View>
  );
}

function MiniRow({ p, row, height }: { p: Palette; row: ReelRow; height: number }) {
  return (
    <View style={[styles.mini, { height }]}>
      <RowWords p={p} row={row} height={height} />
    </View>
  );
}

/** the sender, then the subject, on one line; an unread dot in the gutter */
function RowWords({ p, row, height }: { p: Palette; row: ReelRow; height: number }) {
  const size = Math.min(13, Math.round(height * 0.48));
  return (
    <>
      <View style={[styles.dot, { backgroundColor: row.unread ? p.unread : "transparent" }]} />
      <Text allowFontScaling={false} numberOfLines={1} style={[styles.words, { fontSize: size, color: p.ink2 }]}>
        <Text style={[styles.from, { color: p.ink }]}>{row.from}</Text>
        {"  "}
        {row.subject}
      </Text>
    </>
  );
}

/** a soft edge where the stream enters and leaves: the page's ground fading to clear */
function Edge({ p, side }: { p: Palette; side: "top" | "bottom" }) {
  const id = `reel-edge-${side}`;
  return (
    <View style={[styles.edge, side === "top" ? styles.top : styles.bottom]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1={side === "top" ? "0" : "1"} x2="0" y2={side === "top" ? "1" : "0"}>
            <Stop offset="0" stopColor={p.bg} stopOpacity="1" />
            <Stop offset="1" stopColor={p.bg} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

// ── curves, on the UI thread ────────────────────────────────────────────────────────────────────────────────────────

function clamp01(u: number): number {
  "worklet";
  return u < 0 ? 0 : u > 1 ? 1 : u;
}
/** the rush's brake: fast, then a long settle */
function outQuint(u: number): number {
  "worklet";
  return 1 - (1 - u) ** 5;
}
function outQuart(u: number): number {
  "worklet";
  return 1 - (1 - u) ** 4;
}
function outCubic(u: number): number {
  "worklet";
  return 1 - (1 - u) ** 3;
}
function inQuad(u: number): number {
  "worklet";
  return u * u;
}
/** the strip's offset at `t`: from the pile's top to where it settles */
function stripY(t: number, from: number, to: number): number {
  "worklet";
  return interpolate(outQuint(clamp01((t - REEL.rush[0]) / (REEL.rush[1] - REEL.rush[0]))), [0, 1], [from, to]);
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: metrics.gutter, paddingTop: 12 },
  clip: { overflow: "hidden" },
  strip: { position: "absolute", left: 0, right: 0, top: 0 },
  mini: { flexDirection: "row", alignItems: "center", paddingHorizontal: metrics.gutter },
  lit: { position: "absolute", top: 0, left: metrics.gutter - 8, right: metrics.gutter - 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  litWords: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0, width: 2.5 },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 8 },
  words: { flex: 1 },
  from: { fontWeight: "600" },
  edge: { position: "absolute", left: 0, right: 0, height: 28 },
  top: { top: 0 },
  bottom: { bottom: 0 },
});
