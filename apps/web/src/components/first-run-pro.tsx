import { PRO_MONTHLY } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { RadioCard, RadioGroup } from "@terno/ui/components/radio-group";
import { useState } from "react";
import { richT } from "~/lib/i18n";
import { proPrice } from "~/lib/pro-offer";
import { useApp } from "~/state/app";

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

/** The price, the one button, and the two lines that keep it honest (Free with your own key; where the mail goes). */
export function ProBuy({ onBuy }: { onBuy: () => Promise<string | null> }) {
  // a preview where the build sells nothing still shows Pro's price (plan 85 decision 12)
  const monthly = useApp((s) => s.plan.offer.monthly) ?? PRO_MONTHLY;
  /** one checkout at a time (the Codex code review #6: a double click opened two) */
  const [pending, setPending] = useState(false);
  /** said here: the mailbox's snacks are behind the setup */
  const [error, setError] = useState<string | null>(null);
  const buy = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    const why = await onBuy();
    setPending(false);
    setError(why);
  };
  return (
    <div className="mt-auto pt-4" data-testid="first-run-pro-buy">
      <Button size="lg" className="w-full" loading={pending} onClick={() => void buy()} data-testid="first-run-get-pro">
        {t("pro.get", { price: proPrice(monthly) })}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-center text-xs text-destructive-ink" data-testid="first-run-pro-error">
          {error}
        </p>
      )}
      <p className="mt-2 text-center text-xs text-muted-foreground">{t("firstRun.pro.terms")}</p>
      <div className="hairline-t mt-3 grid gap-1.5 pt-2.5 text-xs text-muted-foreground">
        <p>{t("firstRun.pro.free")}</p>
        <p>{t("firstRun.pro.privacy")}</p>
      </div>
    </div>
  );
}
