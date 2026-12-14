import { BUILT_IN_PRO, type OfferTier } from "@terno/core";
import { t } from "@terno/i18n";
import { useState } from "react";
import { cn } from "@terno/ui/lib/utils";
import { RadioCard, RadioGroup } from "@terno/ui/components/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { proPrice, type ProInterval } from "~/lib/pro-offer";
import { useApp } from "~/state/app";

/**
 * Plan 307: Pro billed monthly or yearly, one choice wherever Pro is bought (setup's last step, My Account). Monthly by
 * default, the price every surface has said; Yearly says what it saves. Where the server sells no yearly price, only
 * monthly is offered and the choice isn't drawn. Plan 308: the plans come from Terno's catalog; with more than one sold,
 * a choice of plan sits above it, and every price and word is the chosen plan's.
 */

const NO_TIERS: OfferTier[] = [];

/** the plans sold, lowest first (a preview where the build sells nothing still shows Pro, plan 85 decision 12) */
export function useProTiers(): OfferTier[] {
  const offer = useApp((s) => s.plan.offer);
  if (!offer.available) return [BUILT_IN_PRO];
  return offer.tiers.length ? offer.tiers : NO_TIERS;
}

/** the plan chosen, while it's still sold; else the first */
export function chosenTier(tiers: OfferTier[], id: string | null): OfferTier | null {
  return tiers.find((x) => x.id === id) ?? tiers[0] ?? null;
}

/** a plan's name: the catalog's, or the app's own for Pro */
export const tierName = (tier: Pick<OfferTier, "name"> | null): string => tier?.name ?? t("pro.plan.pro");

export interface ProPrices {
  monthly: OfferTier["monthly"];
  yearly: OfferTier["yearly"];
  /** what a year saves against twelve months, in money ($48.89 at $11.99 and $94.99): said in dollars, not percent, as it lands
   * harder (Gemini's and Claude's review, 2026-12-07); 0 when nothing is saved or the two are in different currencies */
  save: number;
  /** the plan's name for the button, null for Pro (its own words) */
  name: string | null;
}

export function pricesOf(tier: OfferTier | null): ProPrices {
  const monthly = tier?.monthly ?? null;
  const yearly = tier?.yearly ?? null;
  const save = monthly && yearly && monthly.currency === yearly.currency ? Math.max(0, Math.round((monthly.amount * 12 - yearly.amount) * 100) / 100) : 0;
  return { monthly, yearly, save, name: tier?.name ?? null };
}

/** the Get Pro button's words for the plan and interval chosen */
export function getProLabel(interval: ProInterval, prices: ProPrices): string {
  const yearly = interval === "year" && prices.yearly;
  if (prices.name) return yearly ? t("pro.getTierYearly", { name: prices.name, price: proPrice(prices.yearly) }) : t("pro.getTier", { name: prices.name, price: proPrice(prices.monthly) });
  return yearly ? t("pro.getYearly", { price: proPrice(prices.yearly) }) : t("pro.get", { price: proPrice(prices.monthly) });
}

/**
 * Under the button, for yearly: what a month of it is. Its line is kept for monthly too, unseen, so choosing either
 * moves nothing (the owner: the button jumped as the line came and went).
 */
export function YearlyPerMonth({ prices, interval, className, testId }: { prices: ProPrices; interval: ProInterval; className?: string; testId: string }) {
  if (!prices.yearly) return null;
  return (
    <p className={cn("text-center text-xs text-muted-foreground", interval !== "year" && "invisible", className)} data-testid={testId}>
      {t("pro.yearlyPerMonth", { price: proPrice({ amount: Math.round((prices.yearly.amount / 12) * 100) / 100, currency: prices.yearly.currency }) })}
    </p>
  );
}

export function ProPlanChoice({ prices, value, onValueChange, disabled, className }: { prices: ProPrices; value: ProInterval; onValueChange: (v: ProInterval) => void; disabled?: boolean; className?: string }) {
  // a plan sold only one way has no choice to make
  if (!prices.yearly || !prices.monthly) return null;
  return (
    <ToggleGroup
      aria-label={t("pro.interval.label")}
      variant="segmented"
      disabled={disabled}
      value={[value]}
      // a press on the one chosen leaves it chosen
      onValueChange={(v: string[]) => v[0] && onValueChange(v[0] as ProInterval)}
      className={className}
      data-testid="pro-interval"
    >
      <ToggleGroupItem value="month" data-testid="pro-interval-month">
        {t("pro.interval.month")}
      </ToggleGroupItem>
      <ToggleGroupItem value="year" data-testid="pro-interval-year">
        {t("pro.interval.year")}
        {prices.save > 0 && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{t("pro.interval.save", { amount: proPrice({ amount: prices.save, currency: prices.yearly.currency }) })}</span>}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** Plan 308: which plan, where more than one is sold: each card its name and line; one sold draws nothing. */
export function ProTierChoice({ tiers, value, onValueChange, disabled, className }: { tiers: OfferTier[]; value: string; onValueChange: (id: string) => void; disabled?: boolean; className?: string }) {
  if (tiers.length < 2) return null;
  return (
    <RadioGroup aria-label={t("pro.tier.label")} value={value} onValueChange={(v) => onValueChange(v as string)} disabled={disabled} className={className} data-testid="pro-tier">
      {tiers.map((tier) => (
        <RadioCard key={tier.id} value={tier.id} data-testid={`pro-tier-${tier.id}`} className="w-full flex-col items-start gap-0.5 px-3 py-1.5">
          <span className="text-sm font-medium">{tierName(tier)}</span>
          {/* Pro in the app's own words has its own line, so the cards read alike */}
          <span className="text-xs text-muted-foreground">{tier.tagline ?? (tier.name === null ? t("pro.tier.proLine") : "")}</span>
        </RadioCard>
      ))}
    </RadioGroup>
  );
}

/** Plan 308: the plan's own interval when the one chosen isn't sold for it */
export function intervalFor(prices: ProPrices, interval: ProInterval): ProInterval {
  if (interval === "year" && !prices.yearly) return "month";
  if (interval === "month" && !prices.monthly && prices.yearly) return "year";
  return interval;
}

/** Plan 308: the plan and the interval chosen where Pro is bought, each kept valid as the catalog changes under them. */
export function useProChoice() {
  const tiers = useProTiers();
  const [tierId, setTier] = useState<string | null>(null);
  const [asked, setInterval] = useState<ProInterval>("month");
  const tier = chosenTier(tiers, tierId);
  const prices = pricesOf(tier);
  return { tiers, tier, setTier, interval: intervalFor(prices, asked), setInterval, prices };
}
