import { PRO_MONTHLY, PRO_YEARLY } from "@terno/core";
import { t } from "@terno/i18n";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { proPrice, type ProInterval } from "~/lib/pro-offer";
import { useApp } from "~/state/app";

/**
 * Plan 307: Pro billed monthly or yearly, one choice wherever Pro is bought (setup's last step, My Account). Monthly by
 * default, the price every surface has said; Yearly says what it saves. Where the server sells no yearly price, only
 * monthly is offered and the choice isn't drawn.
 */
export function useProPrices() {
  // a preview where the build sells nothing still shows Pro's prices (plan 85 decision 12)
  const offer = useApp((s) => s.plan.offer);
  const monthly = offer.monthly ?? (offer.available ? null : PRO_MONTHLY);
  const yearly = offer.yearly ?? (offer.available ? null : PRO_YEARLY);
  /** what a year saves against twelve months, in whole percent (20 at $15 and $144) */
  const save = monthly && yearly ? Math.round((1 - yearly.amount / (monthly.amount * 12)) * 100) : 0;
  return { monthly, yearly, save };
}

/** the Get Pro button's words for the interval chosen */
export function getProLabel(interval: ProInterval, prices: ReturnType<typeof useProPrices>): string {
  return interval === "year" && prices.yearly ? t("pro.getYearly", { price: proPrice(prices.yearly) }) : t("pro.get", { price: proPrice(prices.monthly) });
}

/** under the button, for yearly: what a month of it is */
export function YearlyPerMonth({ prices }: { prices: ReturnType<typeof useProPrices> }) {
  if (!prices.yearly) return null;
  return t("pro.yearlyPerMonth", { price: proPrice({ amount: Math.round((prices.yearly.amount / 12) * 100) / 100, currency: prices.yearly.currency }) });
}

export function ProPlanChoice({ value, onValueChange, disabled, className }: { value: ProInterval; onValueChange: (v: ProInterval) => void; disabled?: boolean; className?: string }) {
  const prices = useProPrices();
  if (!prices.yearly) return null;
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
        {prices.save > 0 && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{t("pro.interval.save", { percent: prices.save })}</span>}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
