import { cn } from "../lib/utils";
import { GOOGLE_MARK, MICROSOFT_MARK, type ProviderMarkShape } from "./provider-mark-shapes";

/**
 * Plan 276: the sign-in providers' own marks, as BoardUI's Social Button ships them (from SVG Logos, CC0) for its outlined
 * appearance, Microsoft's squares softened (the owner's pick). A company's mark isn't an icon: it keeps its colors in every
 * palette and both modes, and lives here, never in @terno/ui/icons. Decorative: the button beside it says the provider's name.
 */
type MarkProps = { className?: string };

function mark(name: string, { viewBox, shapes }: ProviderMarkShape) {
  const Mark = ({ className }: MarkProps) => (
    <svg viewBox={viewBox} className={cn("shrink-0", className)} aria-hidden focusable="false" data-provider-mark={name}>
      {shapes.map((s) => (
        <path key={s.fill} d={s.d} fill={s.fill} />
      ))}
    </svg>
  );
  // named, so Button's `loading` knows it for the leading icon and puts its spinner there (the label stays)
  Mark.displayName = `${name}Mark`;
  return Mark;
}

export const GoogleMark = mark("Google", GOOGLE_MARK);

export const MicrosoftMark = mark("Microsoft", MICROSOFT_MARK);

