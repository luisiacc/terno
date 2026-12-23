import { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedProps, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { usePalette } from "../theme";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

const Wave = Animated.createAnimatedComponent(Path);
/** a phone's buzz, as a line: eight half-waves across the word, whatever its width */
const WAVES = 8;
const WAVE = `M2 5 ${Array.from({ length: WAVES }, (_, i) => `q6 ${i % 2 ? 7 : -7} 12 0`).join(" ")}`;
const REACH = 12 * WAVES + 4;
/** its length, a little over, so none of it shows before it's drawn */
const LENGTH = 130;

/**
 * Plan 540: the notifications question's title, one word of it in Terno's blue on a buzzing line that draws itself as the
 * picture's notification lands (`after`). `mark` is that word as the title has it; VoiceOver reads the title whole.
 */
export function MarkedTitle({ text, mark, after, grows }: { text: string; mark: string; after: number; grows: number }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const drawn = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    drawn.value = reduced ? 1 : withDelay(after, withTiming(1, { duration: 300, easing: Easing.out(Easing.quad) }));
  }, [reduced, after, drawn]);
  const line = useAnimatedProps(() => ({ strokeDashoffset: LENGTH * (1 - drawn.value) }));
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={text} style={styles.title}>
      {text.split(" ").map((word, i) => (
        <View key={i}>
          <Text maxFontSizeMultiplier={grows} style={[type.largeTitle, styles.word, { color: word === mark ? p.pop : p.ink }]}>{word}</Text>
          {word === mark && (
            <Svg viewBox={`0 0 ${REACH} 10`} preserveAspectRatio="none" style={styles.wave}>
              <Wave animatedProps={line} d={WAVE} fill="none" stroke={p.pop} strokeWidth={3.5} strokeLinecap="round" strokeDasharray={[LENGTH, LENGTH]} />
            </Svg>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 8, paddingBottom: 13 },
  word: { fontFamily: "ui-rounded", fontWeight: "800", letterSpacing: 0 },
  wave: { position: "absolute", left: 0, right: 0, bottom: -11, height: 10 },
});
