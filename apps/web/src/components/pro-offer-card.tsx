import { localeTag, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ArrowRight } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useRef } from "react";
import { create } from "zustand";
import { dismissUpgradePrompt } from "~/lib/pro-account";
import { dismissProBox, openProOffer, purchaseUnderway, useProBox, useProOffered } from "~/lib/pro-offer";
import { focusFooter } from "~/lib/sidebar-footer";
import { PRO_BOX_MESSAGES, useProBoxMessage } from "~/lib/pro-box-rotation";

/** plan 334: from this many unread in the Inbox, the count is a pain worth naming (below it, "4 unread" isn't) */
export const UNREAD_ENOUGH = 20;
import { tierName } from "./pro-plan-choice";
import { aiHidden } from "~/lib/ai";
import { useSetup } from "~/lib/first-run";
import { openSettings } from "~/lib/settings-place";
import { useApp } from "~/state/app";

/**
 * Plan 297: the sidebar's offer, last in the pill stack so it sits right above the footer (Ask since plan 432). The owner's pick (box B): a title
 * and one line on what Pro does, and Get Pro, with no price (the owner, 2026-12-01: "only say 'Get Pro'"; the price is
 * on the next screen). The × hides it for good; Settings → My Account stays the way in. Plan 348: Get Pro opens Pro's
 * offer in its own dialog (the plans, monthly or yearly, and the checkout are chosen there). Plan 334: the title and
 * line rotate, one an hour of being seen (`lib/pro-box-rotation.ts`).
 */
export function ProOfferCard() {
  const offered = useProOffered();
  const dismissed = useProBox((s) => s.dismissed);
  // the setup makes the same offer as its last step: one at a time
  const setup = useSetup((s) => s.open);
  // plan 347: a dev demo's simulated Pro is bought from My Account only, so a demo's sidebar stays as recorded
  const demo = useApp((s) => s.demo);
  if (!offered || dismissed || setup || demo) return null;
  return <ProOfferBox />;
}

/** the card itself, mounted only when shown, so the rotation watches the real element from its first render */
function ProOfferBox() {
  const card = useRef<HTMLDivElement>(null);
  // plan 334: the user's own unread count leads when it's a pain (the owner: "See the 2 that need you instead of 47
  // unread"; the 2 would need Pro's AI, so only the 47 is said). Live, like the sidebar's.
  const unread = useApp((s) => s.counts.inboxUnread);
  const message = useProBoxMessage(card, (id) => id !== "unread" || unread >= UNREAD_ENOUGH);
  // plan 348 (the Codex critique #1–3): a purchase under way (a checkout open, paid and starting, or a sign-in asked
  // again) is My Account's, which carries it on; else Pro's offer in its own dialog
  const underway = useApp(purchaseUnderway);
  const dismiss = () => {
    // focus that was in the card goes to the footer, the next thing down; anywhere else it stays
    const had = card.current?.contains(document.activeElement);
    dismissProBox();
    if (had) focusFooter();
  };
  return (
    <div ref={card} data-testid="pro-offer" className="relative flex shrink-0 flex-col rounded-2xl border border-sidebar-border px-3 py-2.5 text-xs">
      {/* every message in one cell, the others invisible: the card is as tall as the longest, so Get Pro never moves */}
      <div className="grid" data-testid="pro-offer-message" data-message={message.id}>
        {PRO_BOX_MESSAGES.map((id) => (
          <div
            key={id}
            className={cn("col-start-1 row-start-1", id !== message.id ? "invisible" : message.animate && "animate-in fade-in-0 slide-in-from-bottom-1 duration-base ease-motion")}
          >
            {/* only the title shares its line with the × */}
            <p className="pr-6 font-medium text-balance text-sidebar-foreground">{id === "unread" ? t("pro.box.unread.title", { count: unread }) : t(`pro.box.${id}.title`)}</p>
            <p className="mt-0.5 text-balance text-sidebar-muted">{t(`pro.box.${id}.body`)}</p>
          </div>
        ))}
      </div>
      <Button variant="link" surface="sidebar" size="sm" className="mt-1.5 self-start text-xs" data-testid="pro-offer-get" onClick={(e) => (underway ? openSettings("account") : openProOffer(e.currentTarget))}>
        {t("pro.box.get")}
        <ArrowRight data-icon="inline-end" aria-hidden />
      </Button>
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={t("pro.box.dismiss")} data-testid="pro-offer-dismiss" onClick={dismiss} className="absolute top-2 right-2" surface="sidebar" />} />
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

/** What the subscriber's prompt says now, or null: AI paused until a date, or a bigger plan worth naming. */
export function useUpgradePrompt() {
  const upgrade = useApp((s) => s.plan.upgrade);
  const suggest = useApp((s) => s.plan.suggestUpgrade === true);
  const managed = useApp((s) => s.settings?.ai?.managed);
  const hiddenUntil = usePauseHidden((s) => s.until);
  const setup = useSetup((s) => s.open);
  // plan 505: nothing about AI or a bigger plan while AI is hidden
  const hidden = useApp(aiHidden);
  const until = managed?.state === "paused" && managed.pausedUntil !== null && managed.pausedUntil > Date.now() ? managed.pausedUntil : null;
  const pausedUntil = until === hiddenUntil ? null : until;
  return hidden || setup || (pausedUntil === null && !(suggest && upgrade)) ? null : { upgrade, pausedUntil };
}

/**
 * Plan 308 and the owner (2026-11-29): Terno AI's allowance, in the offer's place for a Pro subscriber, in two moments.
 * Past the amount Terno set (the relay's hint) while a bigger plan is sold: what stops when it runs out, and the date
 * it renews. At the allowance: paused until that date, said here whether or not a bigger plan is sold. Calm, like the
 * offer; "See {name}" opens My Account on the upgrade; the × hides the nudge until next month, the pause until it ends.
 */
export function ProUpgradePrompt() {
  const prompt = useUpgradePrompt();
  const renews = useApp((s) => s.plan.aiRenews ?? null);
  const card = useRef<HTMLDivElement>(null);
  if (!prompt) return null;
  const { upgrade, pausedUntil } = prompt;
  const paused = pausedUntil !== null;
  const name = upgrade ? tierName(upgrade) : null;
  const dismiss = () => {
    // focus that was in the card goes to the footer, the next thing down
    const had = card.current?.contains(document.activeElement);
    if (paused) hidePause(pausedUntil);
    else void dismissUpgradePrompt();
    if (had) focusFooter();
  };
  const [title, body] = paused
    ? [t("pro.paused.title", { date: dayMonth(pausedUntil) }), name ? t("pro.paused.bodyMore", { name }) : t("pro.paused.body")]
    : [t("pro.prompt.title"), renews ? t("pro.prompt.body", { date: dayMonth(renews), name: name! }) : t("pro.prompt.bodyNoDate", { name: name! })];
  const hide = paused ? t("pro.paused.dismiss") : t("pro.prompt.dismiss");
  return (
    <div ref={card} data-testid="pro-upgrade-prompt" data-state={paused ? "paused" : "nudge"} className="relative flex shrink-0 flex-col rounded-2xl border border-sidebar-border px-3 py-2.5 text-xs">
      <p className="pr-6 font-medium text-balance text-sidebar-foreground">{title}</p>
      <p className="mt-0.5 text-balance text-sidebar-muted">{body}</p>
      {name && (
        <Button variant="link" surface="sidebar" size="sm" className="mt-1.5 self-start text-xs" data-testid="pro-upgrade-prompt-see" onClick={() => openSettings("account")}>
          {t("pro.prompt.see", { name })}
          <ArrowRight data-icon="inline-end" aria-hidden />
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger render={<CloseButton label={hide} data-testid="pro-upgrade-prompt-dismiss" onClick={dismiss} className="absolute top-2 right-2" surface="sidebar" />} />
        <TooltipContent>{hide}</TooltipContent>
      </Tooltip>
    </div>
  );
}
