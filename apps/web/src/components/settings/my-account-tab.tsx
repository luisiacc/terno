import type { Plan } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Check } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { richT } from "~/lib/i18n";
import { checkPurchase, openPortal } from "~/lib/pro-account";
import { getPro, offerEligible, type ProInterval } from "~/lib/pro-offer";
import { useApp } from "~/state/app";
import { ProConfirm, ProPending } from "../pro-confirm";
import { getProLabel, ProPlanChoice, useProPrices, YearlyPerMonth } from "../pro-plan-choice";
import { TernoAiReady } from "../terno-ai-ready";
import { OwnerCard } from "./owner-card";
import { SettingsGroup } from "./parts";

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
  const owner = useApp((s) => s.owner?.email ?? null);
  const demo = useApp((s) => s.demo);
  const plan = state.plan;
  const purchase = state.purchase;
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  /** plan 307: how Pro is billed, monthly first */
  const [interval, setInterval_] = useState<ProInterval>("month");
  const [buying, setBuying] = useState(false);
  const [switching, setSwitching] = useState(false);
  const prices = useProPrices();
  const buyPro = async () => {
    setBuying(true);
    await getPro(interval);
    setBuying(false);
  };

  // plan 298: a purchase waiting in the browser is asked about when this opens (the window's return asks too)
  const claim = purchase?.claim;
  useEffect(() => {
    if (claim === "pending") void checkPurchase();
  }, [claim]);

  const pro = plan.tier === "pro";
  const [title, hint] = pro
    ? [proLine(plan), purchase?.aiConsent ? t("pro.plan.pro.hint") : t("pro.plan.pro.waiting")]
    : simulated
      ? [t("pro.plan.simulated"), t("pro.plan.simulated.hint")]
      : [t("pro.plan.free"), t("pro.plan.free.hint")];

  const manage = async () => {
    setOpening(true);
    setError(null);
    setError(await openPortal());
    setOpening(false);
  };
  // the owner's address is who confirms: with none yet, connecting an account comes first
  const confirm = (reason: "paid" | "restore" | "again") => (owner ? <ProConfirm reason={reason} email={owner} /> : <p className="py-3 text-xs text-muted-foreground" data-testid="pro-confirm-no-owner">{t("pro.confirm.noOwner")}</p>);
  const canRestore = !!purchase && !pro && !simulated && !demo && claim !== "paid" && !purchase.signInAgain;

  return (
    <SettingsGroup find="myAccount.plan" title={t("pro.plan.title")} testId="plan-group" footer={offered ? t("pro.terms") : undefined}>
      <div className="flex items-start gap-4 py-2.5" data-testid="plan-current" data-tier={plan.tier}>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
          {pro && purchase?.account && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground" data-testid="plan-account">
              {t("pro.linked", { email: purchase.account })}
            </p>
          )}
        </div>
        {pro && purchase?.account && !purchase.signInAgain && (
          <Button variant="outline" size="sm" loading={opening} onClick={() => void manage()} data-testid="plan-manage">
            {t("pro.manage")}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="py-2 text-xs text-destructive-ink">
          {error}
        </p>
      )}
      {purchase?.signInAgain && confirm("again")}
      {pro && !purchase?.signInAgain && purchase && !purchase.aiConsent && <TernoAiReady />}
      {!pro && claim === "paid" && confirm("paid")}
      {!pro && claim === "pending" && <ProPending />}
      {/* plan 307 (Codex review #5): a checkout open for one plan, the other can still be chosen, on request */}
      {offered && claim === "pending" && !switching && (
        <Button variant="link" size="sm" className="-mt-2 mb-1 self-start text-xs" onClick={() => setSwitching(true)} data-testid="plan-switch">
          {t("pro.pending.switch")}
        </Button>
      )}
      {/* a checkout already open: its line above opens it again, rather than the offer twice */}
      {offered && (claim !== "pending" || switching) && (
        <div className="flex items-start gap-4 py-3" data-testid="plan-offer">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t("pro.plan.adds")}</p>
            <ul className="mt-2 grid gap-1.5 text-sm">
              {/* the owner (2026-11-28): what Pro does, feature by feature, as setup names them */}
              {(["pro.plan.benefit.1", "pro.plan.benefit.2", "pro.plan.benefit.3", "pro.plan.benefit.4", "pro.plan.benefit.5", "pro.plan.benefit.6"] as const).map((key) => (
                <li key={key} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="text-muted-foreground">{richT(key, { b: (chunk) => <span className="font-medium text-foreground">{chunk}</span> })}</span>
                </li>
              ))}
            </ul>
          </div>
          {/* plan 307: monthly or yearly, the choice over its button; locked while the checkout opens */}
          <div className="flex w-60 shrink-0 flex-col items-stretch gap-2">
            <ProPlanChoice value={interval} onValueChange={setInterval_} disabled={buying} className="w-full [&>*]:flex-auto" />
            <Button data-testid="plan-get-pro" loading={buying} onClick={() => void buyPro()}>
              {getProLabel(interval, prices)}
            </Button>
            {interval === "year" && (
              <p className="text-center text-xs text-muted-foreground" data-testid="plan-per-month">
                <YearlyPerMonth prices={prices} />
              </p>
            )}
          </div>
        </div>
      )}
      {canRestore &&
        (restoring ? (
          confirm("restore")
        ) : (
          <div className="flex items-center gap-4 py-2.5">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("pro.restore.hint")}</p>
            <Button variant="link" size="sm" className="text-xs" onClick={() => setRestoring(true)} data-testid="plan-restore">
              {t("pro.restore")}
            </Button>
          </div>
        ))}
    </SettingsGroup>
  );
}
