import { useId } from "react";
import { cn } from "../lib/utils";
import { MARK_SHAPES, MARK_VIEWBOX } from "./mark.generated";

export { MARK_SHAPES, MARK_VIEWBOX };

/**
 * Plan 541: Terno's dawn, the brand's blue with the morning coming in at a corner. Setup's opening fills the window with it,
 * its mark holds it, its pictures stand on it. Art, as the app icon's own blue is: the same in every palette, light or dark.
 */
export const DAWN = "radial-gradient(140% 150% at 94% -14% in oklab, #fff0c9 0%, #ffcf8f 13%, #ffaa9c 26%, #b9b4f7 39%, #6ea6ff 51%, #3a86ff 65%, #1f55df 85%, #1a3bb4 100%)";

/** the T of the mark as one outline (its bar and its stem, `mark.generated`), and the point where they cross, in the mark's units */
export const T_OUTLINE = { bar: { left: 18, right: 82, top: 28, bottom: 40 }, stem: { left: 44, right: 56, bottom: 74 }, radius: 6, cross: { x: 50, y: 34 }, centre: { x: 50, y: 50 }, side: 72 } as const;

/** Terno's mark in the dawn's colors, deeper at the light end so it stands on a white page. Decorative. */
export function DawnMark({ className, ...rest }: { className?: string; "data-testid"?: string; "data-setup-glide"?: string }) {
  const ink = `dawn-${useId()}`;
  const paint = (value: string) => (value === "currentColor" ? `url(#${ink})` : value);
  return (
    <svg viewBox={MARK_VIEWBOX} className={cn("shrink-0", className)} aria-hidden focusable="false" data-brand-mark="" {...rest}>
      <defs>
        <radialGradient id={ink} gradientUnits="userSpaceOnUse" cx="86" cy="22" r="78">
          <stop offset="0" stopColor="#ffb469" />
          <stop offset=".17" stopColor="#ff9a8b" />
          <stop offset=".36" stopColor="#9d9cf5" />
          <stop offset=".54" stopColor="#3a86ff" />
          <stop offset="1" stopColor="#2b64ee" />
        </radialGradient>
      </defs>
      {MARK_SHAPES.map((s, i) => (s.tag === "rect" ? <rect key={i} {...s.props} fill={paint(s.props.fill)} {...("stroke" in s.props && { stroke: paint(s.props.stroke), strokeOpacity: 0.5 })} /> : <path key={i} {...s.props} stroke={paint(s.props.stroke)} strokeOpacity={0.5} />))}
    </svg>
  );
}
