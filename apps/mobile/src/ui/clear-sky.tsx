import { ARC, nextChange, nextUp, sunPlace, type Moment } from "@terno/client/clear";
import { freeUntil } from "@terno/client/when";
import { useEffect, useId, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, ClipPath, Defs, G, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { metrics, usePalette } from "../theme";
import { useShown } from "../lib/use-shown";

/**
 * Plan 424: a clear What matters on the phone, the desktop's sky (plan 222): the horizon with the sun where the clock has it,
 * and what you're free until, in the same words (`nextUp`, `freeUntil`). The same scene in light and dark (the palette's
 * colours, never the clock's night). The clock is read when the screen is shown (in front, the app active) and at the one
 * moment the words would change by the clock alone (`nextChange`); while it's hidden nothing waits. The clear-day number
 * needs a count kept on the device, which the phone hasn't: not shown.
 */
export function ClearSky({ moments }: { moments: readonly Moment[] }) {
  const p = usePalette();
  const now = useClearNow(moments);
  const d = new Date(now);
  return (
    <View style={styles.sky} testID="wm-clear">
      <Horizon hour={d.getHours() + d.getMinutes() / 60} line={p.ink} sun={p.star} />
      <Text accessibilityRole="summary" style={[styles.words, { color: p.ink }]}>
        {freeUntil(nextUp(moments, now), now)}
      </Text>
    </View>
  );
}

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
function Horizon({ hour, line, sun: color }: { hour: number; line: string; sun: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const sun = sunPlace(hour);
  const y = ARC.from[1];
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
          <Circle cx={sun.x} cy={sun.y} r="40" fill={`url(#${id}glow)`} />
          <Circle cx={sun.x} cy={sun.y} r="8.5" fill={color} />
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
