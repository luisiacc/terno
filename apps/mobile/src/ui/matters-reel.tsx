import type { OnboardingSample, ReelRow } from "@terno/client/onboarding-sample";
import type { ReplyAnswerOffer } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, useColorScheme, View, type HostInstance, type LayoutChangeEvent } from "react-native";
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { haptic } from "../lib/haptics";
import { REEL, reelGeometry, reelPlan, resolveAt, type ReelLit } from "../lib/matters-reel";
import { wordEnds } from "../lib/reel";
import { metrics, usePalette, type Palette } from "../theme";
import { AiCard } from "./ai-card";
import { FeedItemStill } from "./feed-row";
import { ripple, showsPressed } from "./kit";
import { AiCardView } from "./reader-ai";
import { ReaderAnswers } from "./reader-answers";
import { useReduceMotion, useScreenReader } from "./reduce-motion";
import { clamp01, inQuad, outCubic, outQuart, outQuint, span, through, useReel, useSteps } from "./reel";
import { feedRowText } from "./row-text";
import { type } from "./type";
import { WrittenWords } from "./written-words";

const none = () => {};
/** a landed stack's inset from its row's place, and how far each card behind its lead peeks out below it */
const INSET = 5;
const PEEK = 4;
/** the stream's ink while its count stands over it */
const FAINT = 0.16;
/** the count's steps as it runs up */
const RUSH_STEPS = 40;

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
 * Plan 398: page 2, What matters shown. Forty-three Inbox rows rush up and brake, their count running up over them; the
 * seven that matter light one by one while the rest recede; the rest fall away as the seven gather into stacks on the
 * What matters rows' places; each stack resolves into its row; Maya's card rises under them. The rows and the card are
 * the real ones, laid out in flow (they hold the picture's height, and the reel lands on where they measured); the reel
 * is an overlay above them. `playing`: page 2 is in view, its screen in front and the app active; each time it becomes
 * so, the reel runs from the start. `armed`: page 2 has been neared once; until then the overlay (forty-three rows,
 * seven cards) isn't built. Reduce Motion or a screen reader: the end, still and silent.
 *
 * Plan 497: one thing moves at a time. The stream has the whole page, its count in its middle where the eye is, and the
 * words under the picture (what's left, in one line) come once, when the picture is done.
 *
 * `card`: there's room for Maya's card (a small phone or large text has the three rows alone: "only 3" is always three).
 * `room`: the page's height in view, which the stream never runs past. `finished`: text too large for the reel to fit it:
 * the end, still.
 *
 * Plan 463: once the run has ended (at once, still), Maya's answers work on the sample: a tap writes a sample reply into
 * her card, and nothing is sent. The overlay and the rows stay hidden from screen readers; the rows are said as one
 * element (the sample, the bill, the three in full), the card is read and its answers pressed.
 */
export function MattersReel({ sample, card, room, finished, playing, armed }: { sample: OnboardingSample; card: boolean; room: number; finished: boolean; playing: boolean; armed: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const reader = useScreenReader();
  const still = reduced || reader || finished;
  const plan = useMemo(() => reelPlan(sample.reel, sample.feed), [sample]);
  const [measured, setMeasured] = useState<Measured>({ height: 0, rows: [] });
  const ready = measured.height > 0 && (!card || !!measured.card) && sample.feed.every((_, i) => measured.rows[i]);
  // what the reel lands on: a change mid-run (a rotation, a font) starts it again on the new places
  const layout = [measured.height, room, ...sample.feed.map((_, i) => measured.rows[i]), card ? measured.card : undefined].map((r) => (typeof r === "object" ? `${r.y}:${r.height}` : String(r))).join("|");
  // plan 463: the answer tried, if one was
  const [answer, setAnswer] = useState<SampleAnswer | null>(null);
  // the answer last taken back (Change answer): a screen reader goes back to it
  const [back, setBack] = useState<SampleAnswer | undefined>(undefined);
  // a run from the start puts the answers back (left mid-draft, the page comes back to the pills)
  const { clock, ended, times } = useReel({ cues: plan.cues, end: REEL.end, active: playing && ready && armed, still, layout, onStart: () => setAnswer(null) });
  // the page left: back to the answers, under Reduce Motion too, where no run starts again (Codex's review of plan 463, 1)
  useEffect(() => {
    if (!playing) setAnswer(null);
  }, [playing]);

  // the stream's stage: the page, down to the dots
  const onStage = (e: LayoutChangeEvent) => {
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
  // the rows as one element, in full (Codex's critique of plan 463, 7), what the words under them then say
  const spoken = useMemo(
    () => [t("mobile.onboarding.matters.sample"), t("mobile.onboarding.matters.unread", { count: counts.unread }), t("mobile.onboarding.matters.bill"), t("mobile.onboarding.matters.only", { count: counts.count }), ...sample.feed.map((r) => feedRowText(r, sample.now)).flatMap((r) => (r?.kind === "open" ? [r.label] : []))].map((said) => said.replace(/[.?!]$/, "")).join(". "),
    [sample.feed, sample.now, counts.unread, counts.count],
  );
  // the card with its answers, so a tried answer keeps its height
  const [answersHeight, setAnswersHeight] = useState(0);
  const maya = sample.card.reply.to[0]?.name?.split(" ")[0] ?? "";
  const tryAnswer = (a: ReplyAnswerOffer | null) => {
    if (!a || !ended) return;
    haptic.selection();
    setAnswer(a.kind === "no" ? "no" : "yes");
  };
  return (
    <View pointerEvents="box-none" style={styles.stage} onLayout={onStage}>
      <View pointerEvents="none" accessible accessibilityLabel={spoken}>
        {sample.feed.map((row, i) => (
          <EndRow key={row.id} clock={clock} slot={i} onLayout={onRow(i)}>
            <FeedItemStill row={row} now={sample.now} first={i === 0} />
          </EndRow>
        ))}
      </View>
      {card ? (
        <EndCard clock={clock} onLayout={onCard} live={ended}>
          {/* an answer tried holds the card's height, so the words under it stay where they are (plan 497) */}
          {answer ? (
            <SampleDraft name={maya} text={t(answer === "no" ? "mobile.onboarding.draft.no" : "mobile.onboarding.draft.yes")} still={still} height={answersHeight} onChange={() => (setBack(answer), setAnswer(null))} />
          ) : (
            <View onLayout={(e) => setAnswersHeight(e.nativeEvent.layout.height)}>
              <AiCardView still summary={{ kind: "ready", summary: sample.card.summary }} onRetry={none} />
              <ReaderAnswers reply={{ phase: "ready", row: sample.card.reply }} onAnswer={tryAnswer} disabled={!ended} focus={back} />
            </View>
          )}
        </EndCard>
      ) : null}
      <ReelWords clock={clock} count={counts.count} card={card} />
      {ready && !still && armed ? <Overlay p={p} clock={clock} reel={sample.reel} lit={plan.lit} run={times} measured={{ ...measured, height: Math.min(measured.height, room) }} /> : null}
    </View>
  );
}

type SampleAnswer = "yes" | "no";

// ── the words, once the picture is done (plan 497) ──────────────────────────────────────────────────────────────────

/** what's left, in one line, and what it is; then what it comes with. In together, once, and never changed after. */
function ReelWords({ clock, count, card }: { clock: SharedValue<number>; count: number; card: boolean }) {
  const p = usePalette();
  const style = useAnimatedStyle(() => {
    const u = span(clock.value, REEL.words[0], REEL.words[1]);
    return { opacity: u, transform: [{ translateY: 8 * (1 - u) }] };
  });
  const note = [type.footnote, styles.center, { color: p.ink2 }];
  return (
    <Animated.View style={[styles.pageWords, style]}>
      <Text accessibilityRole="header" style={[type.largeTitle, styles.center, { color: p.ink }]}>{t("mobile.onboarding.matters.only", { count })}</Text>
      <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.matters.lede")}</Text>
      <View style={styles.notes}>
        <Text lineBreakStrategyIOS="push-out" style={note}>{t(card ? "mobile.onboarding.matters.try" : "mobile.onboarding.matters.sample")}</Text>
        <Text lineBreakStrategyIOS="push-out" style={note}>{t("mobile.onboarding.matters.proAll")}</Text>
      </View>
    </Animated.View>
  );
}

// ── the answer, tried on the sample (plan 463) ──────────────────────────────────────────────────────────────────────

/**
 * Maya's card once an answer is tried: the sample reply, written in place word by word (its final layout from the
 * first word, so nothing under it moves while it writes; at once under Reduce Motion or a screen reader), that it's a
 * sample and nothing is sent, and Change answer, back to the answers. No composer, no draft kept, no outbox.
 */
function SampleDraft({ name, text, still, height, onChange }: { name: string; text: string; still: boolean; height: number; onChange: () => void }) {
  const p = usePalette();
  const written = useWordsIn(text, still);
  const head = useRef<HostInstance>(null);
  // VoiceOver goes to the draft as the pressed answer goes (Codex's critique of plan 463, 8)
  useEffect(() => {
    const to = head.current;
    if (to) AccessibilityInfo.sendAccessibilityEvent(to, "focus");
  }, []);
  return (
    <View style={[styles.draftWrap, { minHeight: height }]}>
      <AiCard>
        {/* one label, focused on both platforms: the sample and that nothing is sent (Codex's review of plan 463, 5) */}
        <View ref={head} accessible accessibilityRole="header" accessibilityLabel={t("mobile.onboarding.draft.said", { name })}>
          <Text style={[type.footnote, styles.draftTitle, { color: p.ink2 }]}>{t("mobile.onboarding.draft.title", { name })}</Text>
        </View>
        <WrittenWords text={text} words={written} style={[styles.draftText, { color: p.ink }]} />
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

/** a word every 45 ms (≈ 1 s for the sample's reply), at once when `still` */
function useWordsIn(text: string, still: boolean): number {
  const words = useMemo(() => wordEnds(text).length, [text]);
  const [n, setN] = useState(still ? words : 0);
  const done = n >= words;
  useEffect(() => {
    if (still || done) return;
    const timer = setInterval(() => setN((k) => Math.min(k + 1, words)), 45);
    return () => clearInterval(timer);
  }, [still, done, words]);
  return still ? words : n;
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

function Overlay({ p, clock, reel, lit, run, measured }: { p: Palette; clock: SharedValue<number>; reel: readonly ReelRow[]; lit: ReelLit[]; run: number; measured: Measured }) {
  const dark = useColorScheme() === "dark";
  const geo = reelGeometry(measured.height, reel.length);
  const litAt = new Set(lit.map((l) => l.index));
  const strip = useAnimatedStyle(() => {
    const t = clock.value;
    const dim = through(t, REEL.dim[0], REEL.dim[1]);
    const out = inQuad(through(t, REEL.exhale[0], REEL.exhale[1]));
    return {
      opacity: inkAt(t) * (1 - 0.82 * dim) * (1 - out),
      transform: [{ translateY: stripY(t, geo.from, geo.to) + 28 * out }, { scale: 1 - 0.025 * out }],
    };
  });
  // the stream's soft edges, gone once it has
  const edges = useAnimatedStyle(() => ({ opacity: 1 - clamp01((clock.value - REEL.exhale[0]) / (REEL.exhale[1] - REEL.exhale[0])) }));
  const order = [...lit].sort((a, b) => b.depth - a.depth);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.overlay, { height: measured.height }]}>
      <Animated.View style={[styles.strip, strip]}>
        {reel.map((row, i) => (litAt.has(i) ? <View key={row.id} style={{ height: geo.rowHeight }} /> : <MiniRow key={row.id} p={p} row={row} height={geo.rowHeight} />))}
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, edges]}>
        <Edge p={p} side="top" />
        <Edge p={p} side="bottom" />
      </Animated.View>
      {order.map((l) => (
        <LitRow key={reel[l.index]!.id} p={p} dark={dark} clock={clock} lit={l} stackSize={lit.filter((x) => x.slot === l.slot).length} row={reel[l.index]!} rowHeight={geo.rowHeight} from={geo.from} to={geo.to} target={measured.rows[l.slot]!} />
      ))}
      <Count key={run} p={p} clock={clock} total={reel.length} />
    </View>
  );
}

/** the stream's ink: faint under its count, then full once the count has gone */
function inkAt(t: number): number {
  "worklet";
  return FAINT + (1 - FAINT) * through(t, REEL.ink[0], REEL.ink[1]);
}

/** how many are unread, over the middle of the stream, running up with it as it rushes by (plan 497: in the picture, not under it) */
function Count({ p, clock, total }: { p: Palette; clock: SharedValue<number>; total: number }) {
  const n = useSteps(clock, REEL.rush, RUSH_STEPS);
  const count = Math.round(total * outCubic(n / RUSH_STEPS));
  const style = useAnimatedStyle(() => {
    const out = span(clock.value, REEL.countOut[0], REEL.countOut[1]);
    return { opacity: 1 - out, transform: [{ scale: 1 + 0.03 * out }] };
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.count, style]}>
      {/* the page's ground behind it, so no row runs through the number */}
      <View style={styles.countGround}>
        <Edge p={p} side="bottom" name="over" fill />
        <View style={[styles.countBand, { backgroundColor: p.bg }]} />
        <Edge p={p} side="top" name="under" fill />
      </View>
      <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.countText, { color: p.ink }]}>
        {t("mobile.onboarding.matters.unread", { count })}
      </Text>
    </Animated.View>
  );
}

/** one of the seven: lit in the stream, then a card that glides onto its row's place, squares into its stack and resolves */
function LitRow({ p, dark, clock, lit, stackSize, row, rowHeight, from, to, target }: { p: Palette; dark: boolean; clock: SharedValue<number>; lit: ReelLit; stackSize: number; row: ReelRow; rowHeight: number; from: number; to: number; target: Rect2 }) {
  const { index, depth, litAt, slot } = lit;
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
    const before = inkAt(t) * (1 - 0.82 * dim);
    let opacity = before + (1 - before) * on;
    if (back) opacity = opacity * (1 - (1 - (depth === 1 ? 0.55 : 0.3)) * g) * (1 - tuck);
    else opacity = opacity * (1 - clamp01((t - resolve - 40) / 160));
    const shift = back ? -PEEK * depth * tuck : 0;
    return { opacity, height, transform: [{ translateY: y + shift }, { scale }] };
  });
  const wash = useAnimatedStyle(() => ({ opacity: washMax * outCubic(clamp01((clock.value - litAt) / REEL.litFade)) }));
  const bar = useAnimatedStyle(() => ({ opacity: outCubic(clamp01((clock.value - litAt) / REEL.litFade)) * (1 - clamp01((clock.value - REEL.gather[0]) / 300)) }));
  const words = useAnimatedStyle(() => ({ opacity: 1 - clamp01((clock.value - resolve) / 120) }));
  // a card behind its lead has an edge, once it's a card: in the stream it's a row like any other (plan 497)
  const edge = useAnimatedStyle(() => ({ opacity: through(clock.value, REEL.gather[0], REEL.gather[0] + 200) }));
  return (
    <Animated.View style={[styles.lit, { backgroundColor: p.bg }, card]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: p.ai }, wash]} />
      <Animated.View style={[styles.bar, { backgroundColor: p.ai }, bar]} />
      <Animated.View style={[styles.litWords, words]}>
        <RowWords p={p} row={row} height={rowHeight} />
      </Animated.View>
      {back ? <Animated.View style={[StyleSheet.absoluteFill, styles.litEdge, { borderColor: p.hair }, edge]} /> : null}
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

/** a soft edge where the stream enters and leaves (`fill`: in flow, over and under its count): the page's ground fading to clear */
function Edge({ p, side, name = "stream", fill = false }: { p: Palette; side: "top" | "bottom"; name?: string; fill?: boolean }) {
  const id = `reel-edge-${name}-${side}`;
  return (
    <View style={fill ? styles.countFade : [styles.edge, side === "top" ? styles.top : styles.bottom]}>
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

// ── the strip, on the UI thread ─────────────────────────────────────────────────────────────────────────────────────

/** the strip's offset at `t`: from the pile's top to where it settles */
function stripY(t: number, from: number, to: number): number {
  "worklet";
  return interpolate(outQuint(through(t, REEL.rush[0], REEL.rush[1])), [0, 1], [from, to]);
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: metrics.gutter, paddingTop: 12 },
  // plan 463: the page's words (onboarding.tsx's page layout: centered, flexing under the picture)
  center: { textAlign: "center" },
  stage: { flexGrow: 1 },
  pageWords: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: metrics.gutter + 12, paddingTop: 20 },
  notes: { gap: 4, marginTop: 2 },
  draftWrap: { paddingBottom: 8 },
  draftTitle: { fontWeight: "600", marginBottom: 4 },
  draftText: { fontSize: 15.5, lineHeight: 21.5, letterSpacing: -0.28 },
  // wraps at large text sizes, so Change answer never runs off the screen (Codex's review of plan 463, 8)
  draftFoot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4, marginTop: 8 },
  change: { fontWeight: "600" },
  pressed: { opacity: 0.6 },
  overlay: { position: "absolute", left: 0, right: 0, top: 0, overflow: "hidden" },
  count: { alignItems: "center", justifyContent: "center", paddingHorizontal: metrics.gutter },
  countGround: { position: "absolute", left: 0, right: 0 },
  countBand: { height: 64 },
  countFade: { height: 56 },
  countText: { fontSize: 52, fontWeight: "700", letterSpacing: -1.2, fontVariant: ["tabular-nums"] },
  strip: { position: "absolute", left: 0, right: 0, top: 0 },
  mini: { flexDirection: "row", alignItems: "center", paddingHorizontal: metrics.gutter },
  lit: { position: "absolute", top: 0, left: metrics.gutter - 8, right: metrics.gutter - 8, borderRadius: 10, overflow: "hidden" },
  litEdge: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  litWords: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0, width: 2.5 },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 8 },
  words: { flex: 1 },
  from: { fontWeight: "600" },
  edge: { position: "absolute", left: 0, right: 0, height: 28 },
  top: { top: 0 },
  bottom: { bottom: 0 },
});
