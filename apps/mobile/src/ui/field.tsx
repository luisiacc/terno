import { memo, useEffect, useId, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { FALLOFF, warmthOf } from "../light-falloff";
import { metrics, useField, type FieldLight } from "../theme";
import { useReduceMotion } from "./reduce-motion";

/**
 * What matters' field: still, soft light in Terno's blue, and a warm one over it as strong as what's late (`warmthOf`), so
 * the page cools as you clear it. Only that light's opacity ever moves, once per change. Decorative: the lead says it all.
 */
export const LightField = memo(function LightField({ late }: { late: number }) {
  const field = useField();
  const reduced = useReduceMotion();
  const warmth = warmthOf(late);
  const shown = useSharedValue(warmth);
  useEffect(() => {
    shown.value = reduced ? warmth : withTiming(warmth, { duration: 220 });
  }, [shown, warmth, reduced]);
  const warm = useAnimatedStyle(() => ({ opacity: shown.value }));
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { backgroundColor: field.base }]}>
      <Lights lights={field.blue} />
      <Animated.View style={[StyleSheet.absoluteFill, warm]}>
        <Lights lights={field.warm} />
      </Animated.View>
    </View>
  );
});

function Lights({ lights }: { lights: readonly FieldLight[] }) {
  const { width, height } = useWindowDimensions();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      <Defs>
        {lights.map((l, i) => (
          <RadialGradient key={i} id={`${id}${i}`} cx={l.x * width} cy={l.y * height} r={l.r * Math.max(width, height)} gradientUnits="userSpaceOnUse">
            {FALLOFF.map(([at, k]) => (
              <Stop key={at} offset={at} stopColor={l.color} stopOpacity={l.strength * k} />
            ))}
          </RadialGradient>
        ))}
      </Defs>
      {lights.map((_, i) => (
        <Rect key={i} width={width} height={height} fill={`url(#${id}${i})`} />
      ))}
    </Svg>
  );
}

/** One row's part of the glass panel a run of rows makes: rounded where the run starts and ends, one sheet between */
export function PanelCell({ first, last, children }: { first: boolean; last: boolean; children: ReactNode }) {
  const field = useField();
  return <View style={[styles.cell, first && styles.first, last && styles.last, { backgroundColor: field.panel, borderColor: field.edge }]}>{children}</View>;
}

const RADIUS = 24;
const EDGE = StyleSheet.hairlineWidth;
const styles = StyleSheet.create({
  cell: { marginHorizontal: metrics.gutter, borderLeftWidth: EDGE, borderRightWidth: EDGE, borderCurve: "continuous", overflow: "hidden" },
  first: { borderTopWidth: EDGE, borderTopLeftRadius: RADIUS, borderTopRightRadius: RADIUS },
  last: { borderBottomWidth: EDGE, borderBottomLeftRadius: RADIUS, borderBottomRightRadius: RADIUS },
});
