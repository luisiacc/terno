import type { Plan } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Check } from "@terno/ui/icons";
import { getPro, offerEligible, proPrice } from "~/lib/pro-offer";
import { useApp } from "~/state/app";
import { OwnerCard } from "./owner-card";
import { SettingsGroup, SettingsNote } from "./parts";

const longDate = (ms: number) => new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(ms);

/** Pro's line: when it renews, or until when it lasts (rev. 11: a date the token doesn't give reads as plain Pro). */
function proLine(plan: Extract<Plan, { tier: "pro" }>): string {
  if (plan.periodEnd === null) return t("pro.plan.pro");
  return plan.renews ? t("pro.plan.renews", { date: longDate(plan.periodEnd) }) : t("pro.plan.until", { date: longDate(plan.periodEnd) });
}

/** Plan 297: who you are to Terno and what plan you're on. The Terno account card moved here from Accounts. */
export function MyAccountTab() {
  const owner = useApp((s) => s.owner);
  const demo = useApp((s) => s.demo);
  const accounts = useApp((s) => s.accounts);
  return (
    <div className="grid gap-6">
      <PlanGroup />
      <OwnerCard owner={owner} demo={demo} accounts={accounts} />
    </div>
  );
}

function PlanGroup() {
  const state = useApp((s) => s.plan);
  const simulated = useApp((s) => Boolean(s.devAi && s.settings?.devAi));
  const offered = useApp(offerEligible);
  const needsOwner = useApp((s) => s.plan.offer.available && !s.demo && s.owner === null);
  const price = proPrice(state.offer.monthly);
  const plan = state.plan;

  const [title, hint] =
    plan.tier === "pro" ? [proLine(plan), t("pro.plan.pro.hint")] : simulated ? [t("pro.plan.simulated"), t("pro.plan.simulated.hint")] : [t("pro.plan.free"), t("pro.plan.free.hint")];

  return (
    <SettingsGroup find="myAccount.plan" title={t("pro.plan.title")} testId="plan-group" footer={offered ? t("pro.terms") : undefined}>
      <div className="py-2.5" data-testid="plan-current" data-tier={plan.tier}>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </div>
      {offered && (
        <div className="flex items-start gap-4 py-3" data-testid="plan-offer">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t("pro.plan.adds")}</p>
            <ul className="mt-2 grid gap-1.5 text-sm">
              {(["pro.plan.adds.features", "pro.plan.adds.setup", "pro.plan.adds.work"] as const).map((key) => (
                <li key={key} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span>{t(key)}</span>
                </li>
              ))}
            </ul>
          </div>
          <Button data-testid="plan-get-pro" onClick={() => void getPro()}>
            {t("pro.get", { price })}
          </Button>
        </div>
      )}
      {needsOwner && <SettingsNote testId="plan-needs-owner">{t("pro.plan.needsOwner")}</SettingsNote>}
    </SettingsGroup>
  );
}
