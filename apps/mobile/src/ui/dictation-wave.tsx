import { t } from "@terno/i18n";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { LEVEL_STALE_MS, type DictationSession } from "@terno/client/dictation";
import { usePalette } from "../theme";
import { type } from "./type";

const Bars = Animated.createAnimatedComponent(Path);
const COUNT = 40;
const PITCH = 6;
const WIDTH = COUNT * PITCH;
const HEIGHT = 32;

/** One path, centered on the midline. A silent sample leaves a dot, a normal speaking voice uses most of the height. */
function wavePath(samples: readonly number[]): string {
  "worklet";
  let d = "";
  for (let i = 0; i < samples.length; i++) {
    const half = Math.max(0.25, Math.round(13 * Math.min(1, samples[i]! * 1.45)));
    d += `M${i * PITCH + PITCH / 2} ${HEIGHT / 2 - half}V${HEIGHT / 2 + half}`;
  }
  return d;
}

/** Plan 494: one sample per native level event. No redraw of the composer, no independent animation loop. */
export function DictationWave({ subscribe }: { subscribe: DictationSession["subscribeLevel"] }) {
  const p = usePalette();
  const levels = useSharedValue<number[]>([]);
  const bars = useAnimatedProps(() => ({ d: wavePath(levels.get()) }));
  const fallback = useAnimatedStyle(() => ({ opacity: levels.get().length ? 0 : 1 }));
  useEffect(() => {
    const silence = Array.from({ length: COUNT }, () => 0);
    let samples = silence;
    let stale: ReturnType<typeof setTimeout> | undefined;
    const off = subscribe((level) => {
      const next = [...samples.slice(1), level];
      // At most 15 samples/s. Finish each step before the next one, and stay still through silence.
      if (stale === undefined) levels.set(next);
      else if (next.some((v, i) => v !== samples[i])) levels.set(withTiming(next, { duration: 60, easing: Easing.linear }));
      samples = next;
      // Android needn't provide continuous RMS callbacks. Never leave an old peak on screen.
      clearTimeout(stale);
      stale = setTimeout(() => {
        stale = undefined;
        samples = silence;
        levels.set([]);
      }, LEVEL_STALE_MS);
    });
    return () => {
      off();
      clearTimeout(stale);
    };
  }, [subscribe, levels]);

  const label = t("mobile.compose.dictate.listening");
  return (
    <View accessible accessibilityLabel={label} accessibilityLiveRegion="polite" style={styles.slot}>
      <Animated.Text numberOfLines={1} style={[type.subhead, { color: p.ink2 }, fallback]}>{label}</Animated.Text>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.wave}>
        <Svg width="100%" height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="voice" x1="0%" x2="100%" y1="0%" y2="0%">
              <Stop offset="0" stopColor={p.accent} stopOpacity={0.3} />
              <Stop offset="0.65" stopColor={p.accent} />
            </LinearGradient>
          </Defs>
          <Bars animatedProps={bars} stroke="url(#voice)" strokeWidth={3} strokeLinecap="round" fill="none" />
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, height: HEIGHT, justifyContent: "center" },
  wave: { ...StyleSheet.absoluteFill, left: 6, right: 6, maxWidth: 360, marginHorizontal: "auto" },
});
