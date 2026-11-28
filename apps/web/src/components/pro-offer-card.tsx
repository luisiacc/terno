import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ArrowRight } from "@terno/ui/icons";
import { useRef } from "react";
import { dismissProBox, getPro, proPrice, useProBox, useProOffered } from "~/lib/pro-offer";
import { useSetup } from "~/lib/first-run";
import { useApp } from "~/state/app";

/**
 * Plan 297: the sidebar's offer, last in the pill stack so it sits right above Rules. The owner's pick (box B): the
 * question the user already has, one line on what Pro keeps track of, and Get Pro with its price. The × hides it for
 * good; Settings → My Account stays the way in.
 */
export function ProOfferCard() {
  const offered = useProOffered();
  const dismissed = useProBox((s) => s.dismissed);
  const monthly = useApp((s) => s.plan.offer.monthly);
  // the setup makes the same offer as its last step: one at a time
  const setup = useSetup((s) => s.open);
  const card = useRef<HTMLDivElement>(null);
  if (!offered || dismissed || setup) return null;
  const dismiss = () => {
    // focus that was in the card goes to Rules, the next thing down; anywhere else it stays
    const had = card.current?.contains(document.activeElement);
    dismissProBox();
    if (had) document.querySelector<HTMLElement>("[data-testid=open-filters]")?.focus();
  };
  return (
    <div ref={card} data-testid="pro-offer" className="relative flex shrink-0 flex-col rounded-2xl border border-sidebar-border px-3 py-2.5 text-xs">
      {/* only the title shares its line with the × */}
      <p className="pr-6 font-medium text-balance text-sidebar-foreground">{t("pro.box.title")}</p>
      <p className="mt-0.5 text-balance text-muted-foreground">{t("pro.box.body")}</p>
      <Button variant="link" size="sm" className="mt-1.5 self-start text-xs" data-testid="pro-offer-get" onClick={() => void getPro()}>
        {t("pro.get", { price: proPrice(monthly) })}
        <ArrowRight data-icon="inline-end" aria-hidden />
      </Button>
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={t("pro.box.dismiss")} data-testid="pro-offer-dismiss" onClick={dismiss} className="absolute top-2 right-2 focus-visible:ring-sidebar-ring" />} />
        <TooltipContent>{t("pro.box.dismiss")}</TooltipContent>
      </Tooltip>
    </div>
  );
}
