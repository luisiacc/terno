import { memo } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useAurora, type AuroraLight } from "../theme";

/**
 * Glow's field (theme's `auroras`): soft lights on a ground, behind a screen and fixed to it while the page scrolls over.
 * Each light fades out on a long, eased falloff, so it reads as blurred light rather than a shape. Drawn once and still:
 * no motion, no timer, nothing to hear for a screen reader.
 */
export const Aurora = memo(function Aurora() {
  const field = useAurora();
  const { width, height } = useWindowDimensions();
  const reach = Math.max(width, height);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { backgroundColor: field.base }]}>
      <Svg width={width} height={height}>
        <Defs>
          {field.lights.map((l, i) => (
            <RadialGradient key={i} id={`l${i}`} cx={l.x * width} cy={l.y * height} r={l.r * reach} gradientUnits="userSpaceOnUse">
              {FALLOFF.map(([at, k]) => (
                <Stop key={at} offset={at} stopColor={l.color} stopOpacity={l.strength * k} />
              ))}
            </RadialGradient>
          ))}
        </Defs>
        {field.lights.map((l: AuroraLight, i) => (
          <Rect key={l.color + i} x={0} y={0} width={width} height={height} fill={`url(#l${i})`} />
        ))}
      </Svg>
    </View>
  );
});

/** a light's strength from its middle out: a gaussian's shape in five steps, so there's no ring where it ends */
const FALLOFF = [
  [0, 1],
  [0.25, 0.78],
  [0.5, 0.4],
  [0.75, 0.12],
  [1, 0],
] as const;
