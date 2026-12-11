import { MARK_SHAPES } from "@terno/ui/brand/mark";
import Svg, { Path, Rect } from "react-native-svg";
import { usePalette } from "../theme";

/** the app icon's envelope is lighter than the page mark's (brand/terno-icon.svg: 0.45, terno-mark-blue.svg: 0.35) */
const ICON_ENVELOPE = 0.45;

/**
 * Terno's app icon as the home screen shows it (brand/terno-icon.svg): the T over an envelope from the generated mark
 * (`pnpm brand`), in white on the icon's blue tile. By size: 56 pt under page 1's preview, 84 pt on Add your mail.
 * Decoration: the title beside it names it.
 */
export function BrandMark({ size }: { size: number }) {
  const p = usePalette();
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" color="#ffffff" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Rect width={100} height={100} rx={24} fill={p.brand} />
      {MARK_SHAPES.map((s, i) => {
        const { strokeOpacity, ...props } = s.props as typeof s.props & { strokeOpacity?: number };
        const opacity = strokeOpacity === undefined ? undefined : ICON_ENVELOPE;
        return s.tag === "rect" ? <Rect key={i} {...props} strokeOpacity={opacity} /> : <Path key={i} {...props} strokeOpacity={opacity} />;
      })}
    </Svg>
  );
}
