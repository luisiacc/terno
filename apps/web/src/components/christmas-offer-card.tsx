import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { builtinTheme, themeName } from "@terno/ui/themes/registry";
import { useRef } from "react";
import { CHRISTMAS_OFFER_THEME, closeChristmasOffer, tryChristmasTheme, useChristmasOfferShown } from "~/lib/christmas-offer";
import { focusFooter } from "~/lib/sidebar-footer";

/**
 * Plan 465: in December, the sidebar's card for the Christmas palette, in the Pro box's shape, above it in the stack: a
 * nicety apart from Pro's (both may show). Try plays the First snowfall into First Snow; the × hides it until next December.
 */
export function ChristmasOfferCard() {
  if (!useChristmasOfferShown()) return null;
  return <ChristmasOfferBox />;
}

function ChristmasOfferBox() {
  const card = useRef<HTMLDivElement>(null);
  const name = themeName(builtinTheme(CHRISTMAS_OFFER_THEME)!);
  const dismiss = () => {
    // focus that was in the card goes to the footer, the next thing down; anywhere else it stays
    const had = card.current?.contains(document.activeElement);
    closeChristmasOffer();
    if (had) focusFooter();
  };
  return (
    <div ref={card} data-testid="christmas-offer" className="relative flex shrink-0 gap-3 rounded-2xl border border-sidebar-border px-3 py-2.5 text-xs">
      <ChristmasPicture />
      <div className="flex min-w-0 flex-col">
        {/* only the title shares its line with the × */}
        <p className="pr-6 font-medium text-balance text-sidebar-foreground">{t("christmas.offer.title")}</p>
        <p className="mt-0.5 text-balance text-sidebar-muted">{t("christmas.offer.body", { name })}</p>
        {/* it wraps: "Probar tema de Navidad" is wider than the column at the sidebar's narrowest (Codex's code review) */}
        <Button variant="link" surface="sidebar" size="sm" className="mt-1.5 h-auto min-h-7 self-start text-left text-xs whitespace-normal" data-testid="christmas-offer-try" onClick={(e) => void tryChristmasTheme(e.currentTarget)}>
          {t("christmas.offer.try")}
        </Button>
      </div>
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={t("christmas.offer.dismiss")} data-testid="christmas-offer-dismiss" onClick={dismiss} className="absolute top-2 right-2" surface="sidebar" />} />
        <TooltipContent>{t("christmas.offer.dismiss")}</TooltipContent>
      </Tooltip>
    </div>
  );
}

/**
 * First Snow's fir on its own green: drawn inside the palette's scope, so its colours (the sidebar's and the scene's)
 * are there before the palette is (the window's own may be any other).
 */
function ChristmasPicture() {
  return (
    <div data-theme={CHRISTMAS_OFFER_THEME} aria-hidden className="flex h-10 w-8 shrink-0 items-end justify-center overflow-hidden rounded-lg bg-sidebar" data-testid="christmas-offer-picture">
      <svg viewBox="0 0 26 32" focusable="false" className="h-8 w-6.5">
        <path d="M13 3 5 14h4l-6 8h5l-5 7h20l-5-7h5l-6-8h4z" fill="var(--scene-pine)" />
        <path d="M11.5 29h3v3h-3z" fill="var(--scene-shade)" />
        <circle cx="10" cy="15" r="1.6" fill="var(--scene-berry)" />
        <circle cx="16" cy="20" r="1.6" fill="var(--scene-berry)" />
        <circle cx="9" cy="24" r="1.6" fill="var(--scene-gold)" />
        <circle cx="17" cy="26" r="1.6" fill="var(--scene-berry)" />
        <path d="m13 0 1.1 2.3 2.5.3-1.8 1.7.5 2.5L13 5.6l-2.3 1.2.5-2.5-1.8-1.7 2.5-.3z" fill="var(--scene-gold)" />
      </svg>
    </div>
  );
}
