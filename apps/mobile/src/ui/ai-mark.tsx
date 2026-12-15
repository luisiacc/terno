import Svg, { Circle, Path } from "react-native-svg";

/**
 * Plan 447's AI mark, "Quadrant", on the phone (plan 462: the composer's AI button): two opposite quarters of a circle
 * and a dot in the open one, drawn as `packages/ui/src/iconset/drawn/ai-mark.ts` draws it, in one line weight.
 */
export function AiMark({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d="M4 12A8 8 0 0 1 12 4V12H4Z" />
      <Path d="M12 12H20A8 8 0 0 1 12 20V12Z" />
      <Circle cx={17.5} cy={6.5} r={1.85} fill={color} stroke="none" />
    </Svg>
  );
}
