import { localeTag, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ArrowRight } from "@terno/ui/icons";
import { useRef } from "react";
import { create } from "zustand";
import { dismissUpgradePrompt } from "~/lib/pro-account";
import { dismissProBox, getPro, proPrice, useProBox, useProOffered } from "~/lib/pro-offer";
import { chosenTier, pricesOf, tierName, useProTiers } from "./pro-plan-choice";
import { useSetup } from "~/lib/first-run";
import { openSettings } from "~/lib/settings-place";
import { useApp } from "~/state/app";

/**
 * Plan 297: the sidebar's offer, last in the pill stack so it sits right above Rules. The owner's pick (box B): the
 * question the user already has, one line on what Pro keeps track of, and Get Pro with its price. The × hides it for
 * good; Settings → My Account stays the way in. Plan 307 (Codex #10): with a yearly price as well, it says the lowest
 * ("from $12 a month") and opens My Account, where monthly or yearly is chosen; monthly only, it opens the checkout.
 */
export function ProOfferCard() {
  const offered = useProOffered();
  const dismissed = useProBox((s) => s.dismissed);
  // plan 308: the first plan sold (Pro); the rest are chosen in My Account
  const tiers = useProTiers();
  const { monthly, yearly } = pricesOf(chosenTier(tiers, null));
  const more = tiers.length > 1;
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
      <Button variant="link" size="sm" className="mt-1.5 self-start text-xs" data-testid="pro-offer-get" onClick={() => (yearly || more ? openSettings("account") : void getPro())}>
        {yearly ? t("pro.box.getFrom", { price: proPrice({ amount: Math.round((yearly.amount / 12) * 100) / 100, currency: yearly.currency }) }) : t("pro.get", { price: proPrice(monthly) })}
        <ArrowRight data-icon="inline-end" aria-hidden />
      </Button>
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={t("pro.box.dismiss")} data-testid="pro-offer-dismiss" onClick={dismiss} className="absolute top-2 right-2 focus-visible:ring-sidebar-ring" />} />
        <TooltipContent>{t("pro.box.dismiss")}</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** the paused card, once hidden, stays hidden for that pause (a new pause shows again): a per-window convenience */
const PAUSE_HIDDEN_KEY = "terno:ai-paused-hidden";
function readPauseHidden(): number {
  try {
    return Number(localStorage.getItem(PAUSE_HIDDEN_KEY)) || 0;
  } catch {
    return 0;
  }
}
const usePauseHidden = create<{ until: number }>(() => ({ until: readPauseHidden() }));
function hidePause(until: number): void {
  usePauseHidden.setState({ until });
  try {
    localStorage.setItem(PAUSE_HIDDEN_KEY, String(until));
  } catch {
    // kept for this session only
  }
}

/** a date kept on one line ("December 1", "1 de diciembre") */
const dayMonth = (ms: number) => new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(ms).replace(/ /g, "\u00a0");

/**
 * Plan 308 and the owner (2026-11-29): Terno AI's allowance, in the offer's place for a Pro subscriber, in two moments.
 * Past the amount Terno set (the relay's hint) while a bigger plan is sold: what stops when it runs out, and the date
 * it renews. At the allowance: paused until that date, said here whether or not a bigger plan is sold. Calm, like the
 * offer; "See {name}" opens My Account on the upgrade; the × hides the nudge until next month, the pause until it ends.
 */
export function ProUpgradePrompt() {
  const upgrade = useApp((s) => s.plan.upgrade);
  const suggest = useApp((s) => s.plan.suggestUpgrade === true);
  const renews = useApp((s) => s.plan.aiRenews ?? null);
  const managed = useApp((s) => s.settings?.ai?.managed);
  const hiddenUntil = usePauseHidden((s) => s.until);
  const setup = useSetup((s) => s.open);
  const card = useRef<HTMLDivElement>(null);
  const pausedUntil = managed?.state === "paused" && managed.pausedUntil !== null && managed.pausedUntil > Date.now() ? managed.pausedUntil : null;
  const paused = pausedUntil !== null && hiddenUntil !== pausedUntil;
  if (setup || (!paused && !(suggest && upgrade))) return null;
  const name = upgrade ? tierName(upgrade) : null;
  const dismiss = () => {
    // focus that was in the card goes to Rules, the next thing down
    const had = card.current?.contains(document.activeElement);
    if (paused) hidePause(pausedUntil);
    else void dismissUpgradePrompt();
    if (had) document.querySelector<HTMLElement>("[data-testid=open-filters]")?.focus();
  };
  const [title, body] = paused
    ? [t("pro.paused.title", { date: dayMonth(pausedUntil) }), name ? t("pro.paused.bodyMore", { name }) : t("pro.paused.body")]
    : [t("pro.prompt.title"), renews ? t("pro.prompt.body", { date: dayMonth(renews), name: name! }) : t("pro.prompt.bodyNoDate", { name: name! })];
  const hide = paused ? t("pro.paused.dismiss") : t("pro.prompt.dismiss");
  return (
    <div ref={card} data-testid="pro-upgrade-prompt" data-state={paused ? "paused" : "nudge"} className="relative flex shrink-0 flex-col rounded-2xl border border-sidebar-border px-3 py-2.5 text-xs">
      <p className="pr-6 font-medium text-balance text-sidebar-foreground">{title}</p>
      <p className="mt-0.5 text-balance text-muted-foreground">{body}</p>
      {name && (
        <Button variant="link" size="sm" className="mt-1.5 self-start text-xs" data-testid="pro-upgrade-prompt-see" onClick={() => openSettings("account")}>
          {t("pro.prompt.see", { name })}
          <ArrowRight data-icon="inline-end" aria-hidden />
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={hide} data-testid="pro-upgrade-prompt-dismiss" onClick={dismiss} className="absolute top-2 right-2 focus-visible:ring-sidebar-ring" />} />
        <TooltipContent>{hide}</TooltipContent>
      </Tooltip>
    </div>
  );
}
