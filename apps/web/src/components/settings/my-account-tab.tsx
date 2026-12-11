import type { OfferTier, Plan } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Check } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { richT } from "~/lib/i18n";
import { changePlan, checkPurchase, openPortal, readPlans, signOutOfTerno } from "~/lib/pro-account";
import { getPro, offerEligible, proPrice } from "~/lib/pro-offer";
import { snack } from "~/lib/snack";
import { useApp } from "~/state/app";
import { ProConfirm, ProPending, ProStarting } from "../pro-confirm";
import { getProLabel, ProPlanChoice, ProTierChoice, tierName, useProChoice, YearlyPerMonth } from "../pro-plan-choice";
import { TernoAiReady } from "../terno-ai-ready";
import { DevicesGroup } from "./devices-group";
import { OwnerCard } from "./owner-card";
import { ConfirmDialog, SettingsGroup } from "./parts";

const longDate = (ms: number) => new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(ms);

/**
 * Pro's line: when it renews, or until when it lasts (rev. 11: a date the token doesn't give reads as plain Pro). Plan
 * 308: named as the plan is (Pro+, or Pro in the app's own words).
 */
function proLine(plan: Extract<Plan, { tier: "pro" }>): string {
  const name = tierName(plan);
  if (plan.periodEnd === null) return name;
  return plan.renews ? t("pro.plan.renews", { name, date: longDate(plan.periodEnd) }) : t("pro.plan.until", { name, date: longDate(plan.periodEnd) });
}

const PRO_BENEFITS = ["pro.plan.benefit.1", "pro.plan.benefit.2", "pro.plan.benefit.3", "pro.plan.benefit.4", "pro.plan.benefit.5", "pro.plan.benefit.6"] as const;

/** What a plan does: the catalog's lines for it, or Pro's own six, feature by feature as setup names them (the owner, 2026-11-28). */
function Benefits({ tier }: { tier: OfferTier | null }) {
  return (
    <ul className="mt-2 grid gap-1.5 text-sm" data-testid="plan-benefits">
      {(tier?.benefits ?? PRO_BENEFITS).map((line) => (
        <li key={line} className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">{tier?.benefits ? line : richT(line as (typeof PRO_BENEFITS)[number], { b: (chunk) => <span className="font-medium text-foreground">{chunk}</span> })}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Plan 308: a subscriber's way up: the next plan's name, line and what it adds, what it costs in the way they're billed,
 * and, before the click, that the difference for the rest of the period is charged now (Creem's own proration).
 */
function PlanUpgrade({ upgrade, interval, revision }: { upgrade: OfferTier; interval: "month" | "year"; revision: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = tierName(upgrade);
  const price = interval === "year" ? upgrade.yearly : upgrade.monthly;
  const go = async () => {
    setBusy(true);
    setError(null);
    const why = await changePlan(upgrade.id, revision, interval, price);
    setBusy(false);
    if (why) setError(why);
    else snack(t("pro.upgrade.done", { name }));
  };
  return (
    <div className="flex items-start gap-4 py-3" data-testid="plan-upgrade">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{t("pro.upgrade.title", { name })}</p>
        {upgrade.tagline && <p className="mt-0.5 text-xs text-muted-foreground">{upgrade.tagline}</p>}
        {upgrade.benefits && <Benefits tier={upgrade} />}
        <p className="mt-2 text-xs text-muted-foreground" data-testid="plan-upgrade-charge">
          {t(interval === "year" ? "pro.upgrade.charge.year" : "pro.upgrade.charge.month", { price: proPrice(price) })}
        </p>
        {error && (
          <p role="alert" className="mt-2 text-xs text-destructive-ink" data-testid="plan-upgrade-error">
            {error}
          </p>
        )}
      </div>
      <div className="flex w-60 shrink-0 flex-col items-stretch gap-1.5">
        <Button data-testid="plan-upgrade-button" loading={busy} onClick={() => void go()}>
          {t("pro.upgrade.button", { name })}
        </Button>
        <p className="text-center text-xs text-muted-foreground">{t(interval === "year" ? "pro.upgrade.year" : "pro.upgrade.month", { price: proPrice(price) })}</p>
      </div>
    </div>
  );
}

/** Plan 297: who you are to Terno and what plan you're on. The Terno account card moved here from Accounts; plan 320: Devices under it. */
export function MyAccountTab() {
  const owner = useApp((s) => s.owner);
  const demo = useApp((s) => s.demo);
  const accounts = useApp((s) => s.accounts);
  const signedIn = useApp((s) => s.plan.purchase?.account ?? null);
  // signed in as the owner's own address: one card says it, with Sign out (the staging run: two cards named the account)
  const same = sameAddress(signedIn, owner?.email ?? null);
  return (
    <div className="grid gap-6">
      <PlanGroup />
      <OwnerCard owner={owner} demo={demo} accounts={accounts} action={same ? <SignOutOfTerno onError={(why) => why && snack.error(why)} /> : undefined} />
      {/* plan 320: this Mac and the Terno account's other devices, under Pro */}
      <DevicesGroup />
    </div>
  );
}

const sameAddress = (a: string | null, b: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Plan 320 §3.5: Sign out of the Terno account this Mac is signed in to: the Mac leaves it (and stops using Pro) until a
 * code signs in again; mail, purchases and settings stay. Asked first, Cancel the default.
 */
function SignOutOfTerno({ onError }: { onError: (why: string | null) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    onError(null);
    onError(await signOutOfTerno());
    setBusy(false);
  };
  return (
    <>
      {/* in the ink (BoardUI's secondary link): quiet, and the card isn't a surface the accent is checked on */}
      <Button variant="link-secondary" size="sm" className="text-xs" loading={busy} onClick={() => setConfirming(true)} data-testid="plan-sign-out">
        {t("pro.signOut")}
      </Button>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} testId="plan-sign-out-confirm" title={t("pro.signOut.title")} description={t("pro.signOut.body")} confirm={t("pro.signOut")} onConfirm={signOut} />
    </>
  );
}

/** the address signed in to Pro here, where it isn't the owner's own (a Mac without the buyer's mailbox, plan 320), with Sign out */
function TernoAccount({ email, onError }: { email: string; onError: (why: string | null) => void }) {
  return (
    <div className="flex items-center gap-4 py-2.5" data-testid="plan-terno-account">
      <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-testid="plan-account">
        {t("pro.linked", { email })}
      </p>
      <SignOutOfTerno onError={onError} />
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
  /** plan 307: how Pro is billed, monthly first; plan 308: and which plan, where Terno sells more than one */
  const { tiers, tier, setTier, interval, setInterval: setInterval_, prices } = useProChoice();
  const [buying, setBuying] = useState(false);
  const [switching, setSwitching] = useState(false);
  const buyPro = async () => {
    setBuying(true);
    await getPro(interval, tier?.id, state.offer.revision, interval === "year" ? prices.yearly : prices.monthly);
    setBuying(false);
  };
  // plan 308: Terno's plans read as this opens (at most hourly; never without a server)
  useEffect(() => readPlans(), []);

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
  // a code to the Terno account's address: the one signed in here (plan 320: its mailbox may be elsewhere), else the
  // owner's, or another the person gives on a restore. With no owner yet, connecting an account comes first
  const confirm = (reason: "restore" | "again") =>
    owner ? <ProConfirm reason={reason} email={(reason === "again" && purchase?.account) || owner} other={reason === "restore"} /> : <p className="py-3 text-xs text-muted-foreground" data-testid="pro-confirm-no-owner">{t("pro.confirm.noOwner")}</p>;
  const canRestore = !!purchase && !pro && !simulated && !demo && claim !== "paid" && !purchase.signInAgain;

  return (
    <SettingsGroup find="myAccount.plan" title={t("pro.plan.title")} testId="plan-group" footer={offered ? t("pro.terms") : undefined}>
      <div className="flex items-start gap-4 py-2.5" data-testid="plan-current" data-tier={plan.tier}>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
        </div>
        {/* plan 372: bought on the iPhone, it's managed in Apple's subscriptions, never Creem's page */}
        {pro && purchase?.account && !purchase.signInAgain && plan.store === "apple" && (
          <p className="shrink-0 pt-0.5 text-xs text-muted-foreground" data-testid="plan-managed-apple">
            {t("pro.manage.apple")}
          </p>
        )}
        {pro && purchase?.account && !purchase.signInAgain && plan.store !== "apple" && (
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
      {pro && !purchase?.signInAgain && purchase?.account && state.upgrade && plan.interval && state.offer.revision !== null && <PlanUpgrade upgrade={state.upgrade} interval={plan.interval} revision={state.offer.revision} />}
      {/* plan 344: paid: it starts by itself (no code) */}
      {!pro && claim === "paid" && <ProStarting needsAccount={!owner && !(state.offer.standIn && demo)} />}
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
            {/* plan 308: a plan the catalog words says what it includes (its line is on its card), else Pro's own */}
            <p className="text-sm font-medium">{tier?.name ? t("pro.plan.includes", { name: tier.name }) : t("pro.plan.adds")}</p>
            <Benefits tier={tier} />
            {/* plan 344 (Codex critique #10): Pro turns Terno AI on by itself, so buying it says what that sends */}
            <p className="mt-2 text-xs text-muted-foreground" data-testid="plan-buy-ai">
              {t("pro.buy.ai")}
            </p>
          </div>
          {/* plan 307: monthly or yearly, the choice over its button; locked while the checkout opens. Plan 308: the plan above it */}
          <div className="flex w-60 shrink-0 flex-col items-stretch gap-2">
            <ProTierChoice tiers={tiers} value={tier?.id ?? ""} onValueChange={setTier} disabled={buying} className="gap-1" />
            <ProPlanChoice prices={prices} value={interval} onValueChange={setInterval_} disabled={buying} className="w-full [&>*]:flex-auto" />
            <Button data-testid="plan-get-pro" loading={buying} disabled={!tier} onClick={() => void buyPro()}>
              {getProLabel(interval, prices)}
            </Button>
            <YearlyPerMonth prices={prices} interval={interval} testId="plan-per-month" />
          </div>
        </div>
      )}
      {purchase?.account && !sameAddress(purchase.account, owner) && <TernoAccount email={purchase.account} onError={setError} />}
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
