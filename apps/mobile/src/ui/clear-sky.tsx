import { ARC, nextChange, nextUp, sunPlace, type Moment } from "@terno/client/clear";
import { freeUntil } from "@terno/client/when";
import { useEffect, useId, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn, useAnimatedProps, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Circle, ClipPath, Defs, G, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { metrics, usePalette } from "../theme";
import { useShown } from "../lib/use-shown";
import { useReduceMotion } from "./reduce-motion";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
/** plan 460's strong ease-out: the sun is quick off the line and settles into its place */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** the sun coming up: the owner's pick of a longer beat for this one rare moment (plan 477 §2) */
const RISE = { duration: 600, easing: EASE_OUT };
/** at night it rests at the horizon's foot: it only fades in */
const SHOW = { duration: 300, easing: EASE_OUT };
const WORDS_IN = FadeIn.delay(160).duration(220).easing(EASE_OUT);
const DISC = 8.5;
const GLOW = 40;

/**
 * Plan 424: a clear What matters on the phone, the desktop's sky (plan 222): the horizon with the sun where the clock has it,
 * and what you're free until, in the same words (`nextUp`, `freeUntil`). The same scene in light and dark (the palette's
 * colours, never the clock's night). The clock is read when the screen is shown (in front, the app active) and at the one
 * moment the words would change by the clock alone (`nextChange`); while it's hidden nothing waits. The clear-day number
 * needs a count kept on the device, which the phone hasn't: not shown.
 * Plan 477 §2: `rises`, the list went clear while you watched: the sun comes up from under the horizon to its place and
 * the words follow (at night, when it rests at the horizon's foot, it fades in). Read once, as it mounts: the clock moving
 * it later never plays it again. Reduce Motion: drawn as it is.
 */
export function ClearSky({ moments, rises = false }: { moments: readonly Moment[]; rises?: boolean }) {
  const p = usePalette();
  const now = useClearNow(moments);
  const d = new Date(now);
  const hour = d.getHours() + d.getMinutes() / 60;
  const reduced = useReduceMotion();
  // how it came, fixed as it mounts
  const [entry] = useState<Entry>(() => (!rises || reduced ? "still" : hour >= 6 && hour <= 18 ? "rise" : "show"));
  return (
    <View style={styles.sky} testID="wm-clear">
      <Horizon hour={hour} line={p.ink} sun={p.star} entry={entry} />
      <Animated.View entering={entry === "still" ? undefined : WORDS_IN}>
        <Text accessibilityRole="summary" style={[styles.words, { color: p.ink }]}>
          {freeUntil(nextUp(moments, now), now)}
        </Text>
      </Animated.View>
    </View>
  );
}

/** the sky as it came: there already, the sun rising (by day), or fading in where it rests (at night) */
type Entry = "still" | "rise" | "show";

/** the moment it's drawn for: read whenever the screen is shown, and again at the clock's next change while it is */
function useClearNow(moments: readonly Moment[]): number {
  const shown = useShown();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shown) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const at = Date.now();
      setNow(at);
      // (a timer's longest wait is about 24.8 days; midnight comes first)
      timer = setTimeout(read, Math.max(1000, nextChange(moments, at) - at));
    };
    read();
    return () => clearTimeout(timer);
  }, [shown, moments]);
  return now;
}

/**
 * The horizon (the desktop's, plan 222): a hairline, the sun's dotted track over it, and the sun on it in the palette's
 * warm `star` with a soft glow. Before 6:00 and after 18:00 it rests half-hidden at the track's feet. Decorative: the
 * words under it say everything.
 */
function Horizon({ hour, line, sun: color, entry }: { hour: number; line: string; sun: string; entry: Entry }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const sun = sunPlace(hour);
  const y = ARC.from[1];
  // 0 → 1 as it comes; 1 for a sky that was there
  const came = useSharedValue(entry === "still" ? 1 : 0);
  useEffect(() => {
    if (entry !== "still") came.value = withTiming(1, entry === "rise" ? RISE : SHOW);
  }, [entry, came]);
  // rising, from just under the line (the disc wholly below it, clipped) to where the clock has it
  const under = y + DISC;
  const to = sun.y;
  const rising = entry === "rise";
  const fading = entry === "show";
  const discProps = useAnimatedProps(() => ({ cy: rising ? under + (to - under) * came.value : to, opacity: fading ? came.value : 1 }), [to, under, rising, fading]);
  const glowProps = useAnimatedProps(() => ({ cy: rising ? under + (to - under) * came.value : to, opacity: came.value }), [to, under, rising]);
  return (
    <View style={styles.horizon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="wm-horizon">
      <Svg width="100%" height="100%" viewBox="0 -24 440 120">
        <Defs>
          <RadialGradient id={`${id}glow`}>
            <Stop offset="0" stopColor={color} stopOpacity={0.22} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
          <ClipPath id={`${id}sky`}>
            <Rect x="0" y="-24" width="440" height={y + 24} />
          </ClipPath>
        </Defs>
        <Path d={`M${ARC.from.join(" ")} Q${ARC.top.join(" ")} ${ARC.to.join(" ")}`} fill="none" stroke={line} strokeOpacity={0.14} strokeDasharray="1 5" strokeLinecap="round" />
        <G clipPath={`url(#${id}sky)`}>
          <AnimatedCircle cx={sun.x} r={GLOW} fill={`url(#${id}glow)`} animatedProps={glowProps} />
          <AnimatedCircle cx={sun.x} r={DISC} fill={color} animatedProps={discProps} />
        </G>
        <Path d={`M0 ${y}H440`} stroke={line} strokeOpacity={0.18} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  sky: { alignItems: "center", paddingHorizontal: metrics.gutter },
  // the desktop's 440 × 120 box, never wider than it is there
  horizon: { width: "100%", maxWidth: 440, aspectRatio: 440 / 120 },
  // the desktop's sentence (text-lg, semibold, tight)
  words: { marginTop: 12, fontSize: 20, lineHeight: 25, fontWeight: "600", letterSpacing: -0.45, textAlign: "center" },
});
