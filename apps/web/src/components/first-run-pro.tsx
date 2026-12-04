import type { Price } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@terno/ui/components/popover";
import { RadioCard, RadioGroup } from "@terno/ui/components/radio-group";
import { useEffect, useState } from "react";
import { richT } from "~/lib/i18n";
import { readPlans } from "~/lib/pro-account";
import { useApp } from "~/state/app";
import type { ProInterval } from "~/lib/pro-offer";
import { getProLabel, ProPlanChoice, ProTierChoice, useProChoice, YearlyPerMonth } from "./pro-plan-choice";
import { ProRouting } from "./pro-routing";

/**
 * Plan 297: the setup's last step, Pro's offer. Six things Pro takes off your hands, each said as the pain and then the
 * fix; picking one shows it in the preview, drawn by the component that draws it in the app.
 */
export const PRO_FEATURES = ["whatMatters", "people", "summary", "reply", "followups", "ask"] as const;
export type ProFeature = (typeof PRO_FEATURES)[number];

/** the catalog's number for each (firstRun.pro.<n>.*) */
export const PRO_FEATURE_N = { whatMatters: 1, people: 2, summary: 3, reply: 4, followups: 5, ask: 6 } as const satisfies Record<ProFeature, number>;

const strong = (chunk: React.ReactNode) => <strong className="font-medium text-foreground">{chunk}</strong>;

export function ProChoices({ value, onValueChange }: { value: ProFeature; onValueChange: (f: ProFeature) => void }) {
  return (
    <>
      {/* the owner: say the rows open an example, or they read as a list */}
      <p id="first-run-pro-hint" className="mb-2 text-xs text-muted-foreground" data-testid="first-run-pro-hint">
        {t("firstRun.pro.hint")}
      </p>
      <RadioGroup aria-label={t("firstRun.pro.features")} aria-describedby="first-run-pro-hint" value={value} onValueChange={(v) => onValueChange(v as ProFeature)} className="gap-1" data-testid="first-run-pro-features">
        {PRO_FEATURES.map((f) => {
          const n = PRO_FEATURE_N[f];
          return (
            <RadioCard key={f} value={f} data-testid={`first-run-pro-${f}`} className="w-full flex-col items-start gap-0.5 px-3 py-1.5">
              <span className="text-sm font-medium">{t(`firstRun.pro.${n}.pain`)}</span>
              <span className="text-xs text-muted-foreground">{richT(`firstRun.pro.${n}.fix`, { b: strong })}</span>
            </RadioCard>
          );
        })}
      </RadioGroup>
    </>
  );
}

/** The price, the one button, and what keeps it honest: Free on your own keys, and where the mail goes. */
export function ProBuy({ onBuy }: { onBuy: (interval: ProInterval, tier: string, revision: number | null, price: Price | null) => Promise<string | null> }) {
  // plan 307: monthly or yearly, monthly first (a preview where the build sells nothing still shows both prices); plan
  // 308: and which plan, where Terno sells more than one
  const { tiers, tier, setTier, interval, setInterval: choose, prices } = useProChoice();
  const revision = useApp((s) => s.plan.offer.revision);
  // plan 308: Terno's plans read as the step opens (at most hourly)
  useEffect(() => readPlans(), []);
  /** one checkout at a time (the Codex code review #6: a double click opened two) */
  const [pending, setPending] = useState(false);
  /** said here: the mailbox's snacks are behind the setup */
  const [error, setError] = useState<string | null>(null);
  const buy = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    const why = await onBuy(interval, tier?.id ?? "pro", revision, interval === "year" ? prices.yearly : prices.monthly);
    setPending(false);
    setError(why);
  };
  return (
    <div className="mt-auto pt-4" data-testid="first-run-pro-buy">
      <ProTierChoice tiers={tiers} value={tier?.id ?? ""} onValueChange={setTier} disabled={pending} className="mb-2.5 gap-1" />
      <ProPlanChoice prices={prices} value={interval} onValueChange={choose} disabled={pending} className="mb-2.5 w-full [&>*]:flex-auto" />
      <Button size="lg" className="w-full" loading={pending} disabled={!tier} onClick={() => void buy()} data-testid="first-run-get-pro">
        {getProLabel(interval, prices)}
      </Button>
      {interval === "year" && (
        <p className="mt-1.5 text-center text-xs text-muted-foreground" data-testid="first-run-pro-per-month">
          <YearlyPerMonth prices={prices} />
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-center text-xs text-destructive-ink" data-testid="first-run-pro-error">
          {error}
        </p>
      )}
      {/* each phrase whole on its line: the line breaks only between them (plan 307: the guarantee leads) */}
      <p className="mt-2 text-center text-xs text-muted-foreground" data-testid="first-run-pro-terms">
        {t("firstRun.pro.terms")
          .split(" · ")
          .flatMap((phrase, i) => [
            // the space before each "·" is where the line may break
            ...(i > 0 ? [" "] : []),
            <span key={phrase} className="whitespace-nowrap">
              {i > 0 ? `· ${phrase}` : phrase}
            </span>,
          ])}
      </p>
      <div className="hairline-t mt-3 grid justify-items-start gap-1.5 pt-2.5 text-xs text-muted-foreground">
        {/* the owner (2026-11-28): own keys are named, never priced against Pro */}
        <p data-testid="first-run-pro-free">{t("firstRun.pro.free")}</p>
        <ProData />
      </div>
    </div>
  );
}

/**
 * Where a Pro user's mail goes, on request rather than as fine print: who reads it for which feature (plan 168's routing,
 * `routeFor`), what's sent and kept, and what never leaves the Mac.
 */
function ProData() {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="link" className="text-xs" data-testid="first-run-pro-data" />}>{t("firstRun.pro.data")}</PopoverTrigger>
      <PopoverContent side="top" align="start" className="gap-2 text-xs text-muted-foreground" data-testid="first-run-pro-data-popover">
        <PopoverTitle className="text-sm text-foreground">{t("firstRun.pro.data")}</PopoverTitle>
        <p>{t("firstRun.pro.data.sorts")}</p>
        {/* plan 298: worked out from Pro's routing, so it can't drift from where each job goes */}
        <ProRouting className="grid gap-1" />
        <p>{t("firstRun.pro.data.relay")}</p>
        <p>{t("firstRun.pro.data.local")}</p>
      </PopoverContent>
    </Popover>
  );
}
