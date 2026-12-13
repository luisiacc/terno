import Svg, { Path } from "react-native-svg";
import { ASK_ICON } from "../lib/ask-icon";

/** Ask's icon as a vector (plan 438), where it isn't the tab bar's: the empty Ask page. Decoration: the line under it says what Ask does. */
export function AskIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${ASK_ICON.box} ${ASK_ICON.box}`} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {ASK_ICON.paths.map((p) => (
        <Path key={p.d} d={p.d} strokeWidth={p.width} />
      ))}
    </Svg>
  );
}
