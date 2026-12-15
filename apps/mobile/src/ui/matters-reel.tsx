import type { OnboardingSample, ReelRow } from "@terno/client/onboarding-sample";
import type { ReplyAnswerOffer } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, useColorScheme, View, type HostInstance, type LayoutChangeEvent } from "react-native";
import Animated, { cancelAnimation, Easing, interpolate, ReduceMotion, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { reelCues } from "../host/reel-cues";
import { haptic } from "../lib/haptics";
import { LATE_CUE, REEL, reelGeometry, reelPlan, reelRunner, resolveAt, wordEnds, type ReelLit } from "../lib/matters-reel";
import { metrics, usePalette, type Palette } from "../theme";
import { AiCard } from "./ai-card";
import { FeedItemStill } from "./feed-row";
import { ripple, showsPressed } from "./kit";
import { AiCardView } from "./reader-ai";
import { ReaderAnswers } from "./reader-answers";
import { useReduceMotion, useScreenReader } from "./reduce-motion";
import { feedRowText } from "./row-text";
import { type } from "./type";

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
 * Plan 398: page 2's picture, What matters shown. Forty-three Inbox rows rush up and brake; the seven that matter light
 * one by one while the rest recede; the rest fall away as the seven gather into stacks on the What matters rows' places;
 * each stack resolves into its row; Maya's card rises under them. The rows and the card are the real ones, laid out in
 * flow (they hold the picture's height, and the reel lands on where they measured); the reel is an overlay above them.
 * `playing`: page 2 is in view, its screen in front and the app active; each time it becomes so, the reel runs from
 * the start. `armed`: page 2 has been neared once; until then the overlay (forty-three rows, seven cards) isn't built.
 * Reduce Motion or a screen reader: the end, still and silent.
 *
 * Plan 463: the page's words are the reel's too (`ReelWords`, on the same clock): 43 unread, three emails one bill, only
 * 3 need you, then the view's name. Once the run has ended (at once, still), Maya's answers work on the sample: a tap
 * writes a sample reply into her card, and nothing is sent. The overlay and the rows stay hidden from screen readers;
 * the rows are said as one element (the sample, the bill, the three in full), the card is read and its answers pressed.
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
  // plan 463: the run has ended (the answers work); the answer tried, if one was
  const [ended, setEnded] = useState(still);
  const [answer, setAnswer] = useState<SampleAnswer | null>(null);
  // the answer last taken back (Change answer): a screen reader goes back to it
  const [back, setBack] = useState<SampleAnswer | undefined>(undefined);

  const clock = useSharedValue<number>(still ? REEL.end : 0);
  const run = useSharedValue(0);
  const planRef = useRef(plan);
  useEffect(() => {
    planRef.current = plan;
  }, [plan]);
  const [runner] = useState(() =>
    reelRunner(
      reelCues(),
      {
        start(r) {
          // a run from the start puts the answers back (left mid-draft, the page comes back to the pills)
          setEnded(false);
          setAnswer(null);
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
      },
      () => planRef.current,
      () => setEnded(true),
    ),
  );
  useEffect(() => () => runner.release(), [runner]);
  const active = playing && !still && ready && armed;
  // the page left: back to the answers, under Reduce Motion too, where no run starts again (Codex's review of plan 463, 1)
  useEffect(() => {
    if (!playing) setAnswer(null);
  }, [playing]);
  // a screen reader found off (it's assumed on until asked): the scene goes back to its start, so the page never slides
  // in on the end and snaps back (Codex's review of plan 463, 2). Before the runner hears of it, which starts a run.
  useEffect(() => {
    if (still) return;
    cancelAnimation(clock);
    clock.value = 0;
    setEnded(false);
  }, [still, clock]);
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

  const counts = { unread: sample.reel.length, count: sample.feed.length };
  // the rows as one element, in full (Codex's critique of plan 463, 7), all three though a small phone draws two (its review, 4)
  const spoken = useMemo(
    () => [t("mobile.onboarding.matters.sample"), t("mobile.onboarding.matters.unread", { count: counts.unread }), t("mobile.onboarding.matters.bill"), t("mobile.onboarding.matters.only", { count: counts.count }), ...sample.feed.map((r) => feedRowText(r, sample.now)).flatMap((r) => (r?.kind === "open" ? [r.label] : []))].map((said) => said.replace(/[.?!]$/, "")).join(". "),
    [sample.feed, sample.now, counts.unread, counts.count],
  );
  const maya = sample.card.reply.to[0]?.name?.split(" ")[0] ?? "";
  const tryAnswer = (a: ReplyAnswerOffer | null) => {
    if (!a || !ended) return;
    haptic.selection();
    setAnswer(a.kind === "no" ? "no" : "yes");
  };
  const sampleLine = answer ? "mobile.onboarding.matters.tried" : ended ? "mobile.onboarding.matters.try" : "mobile.onboarding.matters.sample";

  return (
    <>
      <View pointerEvents="box-none" onLayout={onBox}>
        <View pointerEvents="none" accessible accessibilityLabel={spoken}>
          {kept.map((row, i) => (
            <EndRow key={row.id} clock={clock} slot={i} onLayout={onRow(i)}>
              <FeedItemStill row={row} now={sample.now} first={i === 0} />
            </EndRow>
          ))}
        </View>
        <EndCard clock={clock} onLayout={onCard} live={ended}>
          {answer ? (
            <SampleDraft name={maya} text={t(answer === "no" ? "mobile.onboarding.draft.no" : "mobile.onboarding.draft.yes")} still={still} onChange={() => (setBack(answer), setAnswer(null))} />
          ) : (
            <>
              <AiCardView still summary={{ kind: "ready", summary: sample.card.summary }} onRetry={none} />
              <ReaderAnswers reply={{ phase: "ready", row: sample.card.reply }} onAnswer={tryAnswer} disabled={!ended} focus={back} />
            </>
          )}
        </EndCard>
        {ready && !still && armed ? <Overlay p={p} clock={clock} reel={sample.reel} lit={plan.lit} rows={rows} measured={measured} /> : null}
      </View>
      {/* sample mail, said from the first frame (Codex's critique of plan 463, 11) */}
      <SampleLine shown={sampleLine} />
      <ReelWords clock={clock} counts={counts} />
    </>
  );
}

type SampleAnswer = "yes" | "no";
type SampleLineKey = "mobile.onboarding.matters.sample" | "mobile.onboarding.matters.try" | "mobile.onboarding.matters.tried";
const SAMPLE_LINES: SampleLineKey[] = ["mobile.onboarding.matters.sample", "mobile.onboarding.matters.try", "mobile.onboarding.matters.tried"];

/** the sample line, as tall as its tallest wording, so nothing under it moves as it changes (Codex's review of plan 463, 7) */
function SampleLine({ shown }: { shown: SampleLineKey }) {
  const p = usePalette();
  const [heights, setHeights] = useState<Partial<Record<SampleLineKey, number>>>({});
  const tallest = Math.max(0, ...Object.values(heights));
  return (
    <View style={[styles.sampleLine, tallest ? { height: tallest } : null]}>
      {SAMPLE_LINES.map((key) => (
        <Text
          key={key}
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            setHeights((m) => (m[key] === h ? m : { ...m, [key]: h }));
          }}
          accessibilityElementsHidden={key !== shown}
          importantForAccessibility={key === shown ? "auto" : "no-hide-descendants"}
          style={[type.footnote, styles.center, styles.beat, { color: p.ink2, opacity: key === shown ? 1 : 0 }]}
        >
          {t(key)}
        </Text>
      ))}
    </View>
  );
}

// ── the words, on the reel's clock (plan 463) ───────────────────────────────────────────────────────────────────────

/**
 * The page's words, in the title's own place: each beat crossfades in place on the reel's clock (no box, no badge). The
 * titles stack in one slot and the lines in another, each slot as tall as its tallest beat (measured, so a long Spanish
 * line or a large text size never overlaps what's under it); the Pro line stays put under them. At the end (and still)
 * only the last beat shows, and it alone is read: the view's name is the page's header.
 */
function ReelWords({ clock, counts }: { clock: SharedValue<number>; counts: { unread: number; count: number } }) {
  const p = usePalette();
  const title = [type.largeTitle, styles.center, { color: p.ink }];
  const line = [type.body, styles.center, { color: p.ink2 }];
  return (
    <View style={styles.pageWords}>
      <Slot clock={clock}>
        {[
          { key: "unread", leave: REEL.say.only, rollOut: 14, node: <Text style={title}>{t("mobile.onboarding.matters.unread", { count: counts.unread })}</Text> },
          { key: "only", enter: REEL.say.only, rollIn: 14, leave: REEL.say.named, node: <Text style={title}>{t("mobile.onboarding.matters.only", { count: counts.count })}</Text> },
          { key: "named", enter: REEL.say.named, last: true, node: <Text accessibilityRole="header" style={title}>{t("today.title")}</Text> },
        ]}
      </Slot>
      <Slot clock={clock}>
        {[
          { key: "which", leave: REEL.say.bill, node: <Text lineBreakStrategyIOS="push-out" style={line}>{t("mobile.onboarding.matters.which")}</Text> },
          { key: "bill", enter: REEL.say.bill, leave: REEL.say.only, node: <Text lineBreakStrategyIOS="push-out" style={line}>{t("mobile.onboarding.matters.bill")}</Text> },
          { key: "onlyLine", enter: REEL.say.only, leave: REEL.say.named, node: <Text lineBreakStrategyIOS="push-out" style={line}>{t("mobile.onboarding.matters.onlyLine")}</Text> },
          { key: "lede", enter: REEL.say.named, last: true, node: <Text lineBreakStrategyIOS="push-out" style={line}>{t("mobile.onboarding.matters.lede", counts)}</Text> },
        ]}
      </Slot>
      <Text lineBreakStrategyIOS="push-out" style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.matters.proAll")}</Text>
    </View>
  );
}

interface Beat {
  key: string;
  /** it comes in from the first mark to the second (none: there from the start) */
  enter?: readonly [number, number];
  /** it goes from the first mark to the second (none: it stays) */
  leave?: readonly [number, number];
  /** the number rolls: in from this far below, out this far above */
  rollIn?: number;
  rollOut?: number;
  /** the beat that stays: the one screen readers read */
  last?: boolean;
  node: ReactNode;
}

/** beats stacked in one place, the slot as tall as the tallest */
function Slot({ clock, children }: { clock: SharedValue<number>; children: Beat[] }) {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const tallest = Math.max(0, ...Object.values(heights));
  return (
    <View style={[styles.slot, tallest ? { height: tallest } : null]}>
      {children.map((beat) => (
        <BeatView key={beat.key} clock={clock} beat={beat} onHeight={(h) => setHeights((m) => (m[beat.key] === h ? m : { ...m, [beat.key]: h }))} />
      ))}
    </View>
  );
}

function BeatView({ clock, beat, onHeight }: { clock: SharedValue<number>; beat: Beat; onHeight: (height: number) => void }) {
  const { enter, leave, rollIn = 0, rollOut = 0 } = beat;
  const style = useAnimatedStyle(() => {
    const c = clock.value;
    // one after the other: the old words go in the first half of the beat, the new come in the second, never both half there
    const i = enter ? span(c, (enter[0] + enter[1]) / 2, enter[1]) : 1;
    const o = leave ? span(c, leave[0], (leave[0] + leave[1]) / 2) : 0;
    return { opacity: i * (1 - o), transform: [{ translateY: rollIn * (1 - i) - rollOut * o }] };
  });
  return (
    <Animated.View
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      accessibilityElementsHidden={!beat.last}
      importantForAccessibility={beat.last ? "auto" : "no-hide-descendants"}
      style={[styles.beat, style]}
    >
      {beat.node}
    </Animated.View>
  );
}

// ── the answer, tried on the sample (plan 463) ──────────────────────────────────────────────────────────────────────

/**
 * Maya's card once an answer is tried: the sample reply, written in place word by word (its final layout from the
 * first word, so nothing under it moves while it writes; at once under Reduce Motion or a screen reader), that it's a
 * sample and nothing is sent, and Change answer, back to the answers. No composer, no draft kept, no outbox.
 */
function SampleDraft({ name, text, still, onChange }: { name: string; text: string; still: boolean; onChange: () => void }) {
  const p = usePalette();
  const shown = useWordsIn(text, still);
  const head = useRef<HostInstance>(null);
  // VoiceOver goes to the draft as the pressed answer goes (Codex's critique of plan 463, 8)
  useEffect(() => {
    const to = head.current;
    if (to) AccessibilityInfo.sendAccessibilityEvent(to, "focus");
  }, []);
  return (
    <View style={styles.draftWrap}>
      <AiCard>
        {/* one label, focused on both platforms: the sample and that nothing is sent (Codex's review of plan 463, 5) */}
        <View ref={head} accessible accessibilityRole="header" accessibilityLabel={t("mobile.onboarding.draft.said", { name })}>
          <Text style={[type.footnote, styles.draftTitle, { color: p.ink2 }]}>{t("mobile.onboarding.draft.title", { name })}</Text>
        </View>
        <Text accessibilityLabel={text} style={[styles.draftText, { color: p.ink }]}>
          {text.slice(0, shown.settled)}
          {shown.newest > shown.settled ? <Text style={{ color: p.ink3 }}>{text.slice(shown.settled, shown.newest)}</Text> : null}
          {/* the words still to come hold their place */}
          <Text style={styles.unwritten}>{text.slice(shown.newest)}</Text>
        </Text>
        <View style={styles.draftFoot}>
          <Text style={[type.footnote, { color: p.ink2 }]}>{t("mobile.onboarding.draft.nothingSent")}</Text>
          <Pressable {...ripple(p, "icon")} accessibilityRole="button" hitSlop={10} onPress={onChange} style={({ pressed }) => showsPressed(pressed) && styles.pressed}>
            <Text style={[type.footnote, styles.change, { color: p.accent }]}>{t("mobile.onboarding.draft.change")}</Text>
          </Pressable>
        </View>
      </AiCard>
    </View>
  );
}

/** a word every 45 ms (≈ 1 s for the sample's reply): the newest a step fainter, at once when `still` */
function useWordsIn(text: string, still: boolean): { settled: number; newest: number } {
  const ends = useMemo(() => wordEnds(text), [text]);
  const [n, setN] = useState(still ? ends.length : 0);
  const done = n >= ends.length;
  useEffect(() => {
    if (still || done) return;
    const timer = setInterval(() => setN((k) => Math.min(k + 1, ends.length)), 45);
    return () => clearInterval(timer);
  }, [still, done, ends.length]);
  const all = still || done;
  const newest = all ? text.length : (ends[n - 1] ?? 0);
  const settled = all ? text.length : (ends[n - 2] ?? 0);
  return { settled, newest };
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

/**
 * Maya's card, rising in under the rows once they've landed. Plan 463: `live` once the run has ended (at once, still):
 * only then can its answers be pressed or reached by a screen reader (an answer faded in isn't one yet).
 */
function EndCard({ clock, onLayout, live, children }: { clock: SharedValue<number>; onLayout: (e: LayoutChangeEvent) => void; live: boolean; children: ReactNode }) {
  const style = useAnimatedStyle(() => {
    const u = outCubic(clamp01((clock.value - REEL.card[0]) / (REEL.card[1] - REEL.card[0])));
    return { opacity: u, transform: [{ translateY: 12 * (1 - u) }, { scale: 0.985 + 0.015 * u }] };
  });
  return (
    <Animated.View
      pointerEvents={live ? "box-none" : "none"}
      accessibilityElementsHidden={!live}
      importantForAccessibility={live ? "auto" : "no-hide-descendants"}
      style={[styles.card, style]}
      onLayout={onLayout}
    >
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
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, styles.clip]}>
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
    // plan 463 (Codex's critique, 3): until its own light, it recedes with the stream, so Maya's and Daniel's rows don't
    // stand out while Lumio's three are the ones lit
    const dim = clamp01((t - REEL.dim[0]) / (REEL.dim[1] - REEL.dim[0]));
    const before = 1 - 0.82 * dim;
    let opacity = before + (1 - before) * on;
    if (back) opacity = opacity * (1 - (1 - (depth === 1 ? 0.55 : 0.3)) * g) * (1 - tuck);
    else opacity = opacity * (1 - clamp01((t - resolve - 40) / 160));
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
/**
 * u from 0 to 1 as the clock goes from `a` to `b`, eased. Below the curves it calls: a worklet takes what it calls when
 * it's defined, and in a release bundle a curve defined later is still undefined then.
 */
function span(clock: number, a: number, b: number): number {
  "worklet";
  return outCubic(clamp01((clock - a) / (b - a)));
}
/** the strip's offset at `t`: from the pile's top to where it settles */
function stripY(t: number, from: number, to: number): number {
  "worklet";
  return interpolate(outQuint(clamp01((t - REEL.rush[0]) / (REEL.rush[1] - REEL.rush[0]))), [0, 1], [from, to]);
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: metrics.gutter, paddingTop: 12 },
  // plan 463: the page's words (onboarding.tsx's page layout: centered, flexing under the picture)
  center: { textAlign: "center" },
  sampleLine: { marginHorizontal: metrics.gutter, marginTop: 4 },
  pageWords: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: metrics.gutter + 12, paddingTop: 20 },
  slot: { alignSelf: "stretch" },
  beat: { position: "absolute", top: 0, left: 0, right: 0 },
  draftWrap: { paddingBottom: 8 },
  draftTitle: { fontWeight: "600", marginBottom: 4 },
  draftText: { fontSize: 15.5, lineHeight: 21.5, letterSpacing: -0.28 },
  unwritten: { color: "transparent" },
  // wraps at large text sizes, so Change answer never runs off the screen (Codex's review of plan 463, 8)
  draftFoot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4, marginTop: 8 },
  change: { fontWeight: "600" },
  pressed: { opacity: 0.6 },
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
