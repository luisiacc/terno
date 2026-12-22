import { useId } from "react";
import { cn } from "../lib/utils";
import { DAWN_INK } from "../themes/dawn";
import { MARK_SHAPES, MARK_VIEWBOX } from "./mark.generated";

export { MARK_SHAPES, MARK_VIEWBOX };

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
          {DAWN_INK.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </radialGradient>
      </defs>
      {MARK_SHAPES.map((s, i) => (s.tag === "rect" ? <rect key={i} {...s.props} fill={paint(s.props.fill)} {...("stroke" in s.props && { stroke: paint(s.props.stroke), strokeOpacity: 0.5 })} /> : <path key={i} {...s.props} stroke={paint(s.props.stroke)} strokeOpacity={0.5} />))}
    </svg>
  );
}
