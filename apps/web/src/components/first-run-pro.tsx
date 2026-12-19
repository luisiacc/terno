import type { Price } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@terno/ui/components/popover";
import { RadioGroup, RadioRow } from "@terno/ui/components/radio-group";
import { ListChecks, MessageSquareReply, AiMark, SummaryDoc, Sun, Users, type Icon } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { richT } from "~/lib/i18n";
import { readPlans } from "~/lib/pro-account";
import { useApp } from "~/state/app";
import type { ProInterval } from "~/lib/pro-offer";
import { getProLabel, ProPlanChoice, ProTierChoice, useProChoice, YearlyPerMonth } from "./pro-plan-choice";
import { ProRouting } from "./pro-routing";

/**
 * Plan 297: the setup's last step, Pro's offer. Six things Pro does, each its name and what it does for you; picking one
 * shows it in the preview, drawn by the component that draws it in the app, under the pain it ends.
 */
export const PRO_FEATURES = ["whatMatters", "people", "summary", "reply", "followups", "ask"] as const;
export type ProFeature = (typeof PRO_FEATURES)[number];

/** the catalog's number for each (firstRun.pro.<n>.*) */
export const PRO_FEATURE_N = { whatMatters: 1, people: 2, summary: 3, reply: 4, followups: 5, ask: 6 } as const satisfies Record<ProFeature, number>;

/** each one's mark, the app's own where it has one (the sidebar's What matters, People and Follow-ups) */
const FEATURE_ICON = { whatMatters: Sun, people: Users, summary: SummaryDoc, reply: MessageSquareReply, followups: ListChecks, ask: AiMark } as const satisfies Record<ProFeature, Icon>;

/**
 * The six, and the tab behind the chosen one: the preview's tint, sliding from row to row on setup's curve as the example
 * cross-fades (plan 306's 240 ms). `joined` (the preview beside the column): the tab runs to the column's edge and flows
 * into the preview through two concave corners, a speech bubble's tail; under the six (a narrow window), or with a
 * scrollbar between it and the preview, it is a plain rounded fill. The tint is all but the dialog's own colour in dark
 * palettes, so the chosen row also says so in its ink and its mark: the others' names are softer and their marks muted
 * until hovered. `compact` (plan 348's dialog, a smaller window on it): each row its mark and name only, the preview's
 * headline saying the rest; `"short"` (plan 498, the setup's): only in a window too short for the offer under whole rows,
 * so the refund, the privacy line and what Free is stay in view. `motion`: the setup's 240 ms (the owner's setup exception, plan 306), or the app's own
 * (plan 348's dialog, within the 100 ms cap).
 */
export function ProChoices({ value, onValueChange, joined, compact = false, motion = "setup" }: { value: ProFeature; onValueChange: (f: ProFeature) => void; joined: boolean; compact?: boolean | "short"; motion?: "setup" | "base" }) {
  const group = useRef<HTMLDivElement>(null);
  const tab = useRef<HTMLSpanElement>(null);
  /** the row the tab is behind: only a choice slides it; the first placement, a resize or a join puts it there at once */
  const shown = useRef<ProFeature | null>(null);
  useLayoutEffect(() => {
    if (placeTab(group.current, tab.current, shown.current !== null && shown.current !== value)) shown.current = value;
  }, [value, joined]);
  // a row's height follows the column's width and the fonts, and a scrollbar can come between (resize observers, no
  // polling): the group's box for the scrollbar, each row's for a rewrap that leaves the group's height as it was
  useEffect(() => {
    const box = group.current;
    if (!box) return;
    const observer = new ResizeObserver(() => placeTab(box, tab.current, false));
    observer.observe(box);
    for (const row of box.querySelectorAll("[data-feature]")) observer.observe(row);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      {/* -mx-3: the rows' words on the column's line, their shapes wider */}
      <RadioGroup
        ref={group}
        aria-label={t("firstRun.pro.features")}
        value={value}
        onValueChange={(v) => onValueChange(v as ProFeature)}
        className="relative -mx-3 gap-1"
        data-value={value}
        data-join={joined || undefined}
        data-testid="first-run-pro-features"
      >
        <span
          ref={tab}
          aria-hidden
          // joined, -right-3: the step's px-6 less the group's -mx-3, the column's edge
          className={cn("group/tab pointer-events-none absolute top-0 right-0 left-0 h-0 rounded-xl bg-tint transition-[transform,height] data-joined:-right-3 data-joined:rounded-r-none", motion === "setup" ? "duration-(--motion-setup) ease-drawer" : "duration-base ease-motion")}
          data-testid="first-run-pro-tab"
        >
          <span className="absolute right-0 bottom-full hidden size-(--radius-xl) group-data-joined/tab:block" style={CORNER_ABOVE} />
          <span className="absolute top-full right-0 hidden size-(--radius-xl) group-data-joined/tab:block" style={CORNER_BELOW} />
        </span>
        {PRO_FEATURES.map((f) => {
          const n = PRO_FEATURE_N[f];
          const Mark = FEATURE_ICON[f];
          return (
            // the name, then what it does under it; the mark on the column's line beside the name. Named by the name alone,
            // the benefit its description (the Codex code review #6)
            <RadioRow
              key={f}
              value={f}
              aria-labelledby={`first-run-pro-${f}-name`}
              aria-describedby={`first-run-pro-${f}-benefit`}
              data-feature={f}
              data-testid={`first-run-pro-${f}`}
              className={cn("grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-0.5 px-3 py-1.5 text-foreground-soft hover:text-foreground data-checked:text-foreground", compact === "short" && "[@media(max-height:889px)]:py-1")}
            >
              <Mark aria-hidden className="size-[1.15em] text-sm text-muted-foreground transition-colors group-hover/radio:text-current group-data-checked/radio:text-current" />
              <span id={`first-run-pro-${f}-name`} className="text-sm font-medium" data-name>
                {t(`firstRun.pro.${n}.label`)}
              </span>
              {/* compact, still its description: the preview that says it is hidden from assistive tech (Codex #4) */}
              <span id={`first-run-pro-${f}-benefit`} className={cn("col-start-2 text-xs text-muted-foreground", compact === true && "sr-only", compact === "short" && "[@media(max-height:889px)]:sr-only")}>
                {t(`firstRun.pro.${n}.benefit`)}
              </span>
            </RadioRow>
          );
        })}
      </RadioGroup>
    </>
  );
}

/** the concave corners where the tab meets the preview: the tint outside a circle of the tab's own radius */
const corner = (at: string): React.CSSProperties => ({ background: `radial-gradient(circle at ${at}, transparent calc(var(--radius-xl) - 0.5px), var(--color-tint) calc(var(--radius-xl) + 0.5px))` });
const CORNER_ABOVE = corner("0 0");
const CORNER_BELOW = corner("0 100%");

/** Puts the tab behind the chosen row, sliding there or at once; false when there's nothing to place yet. */
function placeTab(group: HTMLElement | null, tab: HTMLElement | null, slide: boolean): boolean {
  const row = group?.querySelector<HTMLElement>(`[data-feature="${group.dataset.value}"]`);
  if (!group || !tab || !row) return false;
  // a scrollbar that takes room (macOS's "always show") sits between the column and the preview: nothing to join
  let scroller = group.parentElement;
  while (scroller && getComputedStyle(scroller).overflowY !== "auto") scroller = scroller.parentElement;
  const join = group.dataset.join !== undefined && (!scroller || scroller.offsetWidth === scroller.clientWidth);
  if (!slide) tab.style.transition = "none";
  tab.toggleAttribute("data-joined", join);
  tab.style.transform = `translateY(${row.offsetTop}px)`;
  tab.style.height = `${row.offsetHeight}px`;
  if (!slide) {
    // the jump lands before the transition comes back
    void tab.offsetHeight;
    tab.style.transition = "";
  }
  return true;
}

/** The price, the one button, and what keeps it honest: the refund, what the AI gets, and where the mail goes. */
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
      <YearlyPerMonth prices={prices} interval={interval} className="mt-1.5" testId="first-run-pro-per-month" />
      {error && (
        <p role="alert" className="mt-2 text-center text-xs text-destructive-ink" data-testid="first-run-pro-error">
          {error}
        </p>
      )}
      {/* whole lines (plan 307: the guarantee leads): the refund in plain terms, what happens to your mail in plain sight
          (not only behind the link), then where you pay (Gemini's and Claude's review, 2026-12-07) */}
      <div className="mt-2 grid justify-items-center gap-0.5 text-center text-xs text-muted-foreground">
        <p data-testid="first-run-pro-terms">
          <Phrases text={t("firstRun.pro.terms")} />
        </p>
        <p data-testid="first-run-pro-privacy">
          <Phrases text={t("firstRun.pro.privacy")} />
        </p>
        <p data-testid="first-run-pro-checkout">{richT("firstRun.pro.checkout", { data: (label) => <ProData>{label}</ProData> })}</p>
      </div>
    </div>
  );
}

/**
 * A line of " · "-joined phrases, each kept whole: where the column (or a design's larger type) is too narrow, the line
 * breaks between two phrases, the "·" ending the first, never a "·" starting a line. Each is an inline block no wider
 * than the line, so a phrase longer than the whole column still wraps inside itself rather than overflow (Codex #6).
 */
function Phrases({ text }: { text: string }) {
  const parts = text.split(" · ");
  return parts.map((phrase, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="inline-block max-w-full" data-phrase>
        {i < parts.length - 1 ? `${phrase} ·` : phrase}
      </span>
    </Fragment>
  ));
}

/**
 * What Free is, under the setup's offer (plan 348's dialog leaves it out: that's opened from Free). The owner
 * (2026-11-28): Free is never belittled. Own keys are named where the AI is explained (`ProData`, plan 501), never priced
 * against Pro: here, the people who tried setup took them for something they were missing.
 */
export function ProFreeNote() {
  return (
    <p className="hairline-t mt-3 pt-2.5 text-xs text-muted-foreground" data-testid="first-run-pro-free">
      {t("firstRun.pro.free")}
    </p>
  );
}

/**
 * Where a Pro user's mail goes, on request rather than as fine print: who reads it for which feature (plan 168's routing,
 * `routeFor`), what's sent and kept, and what never leaves the Mac.
 */
function ProData({ children }: { children: React.ReactNode }) {
  return (
    <Popover>
      {/* underlined at rest: inside a line of grey words, its colour alone may not say it's a control (Codex code review #5) */}
      <PopoverTrigger render={<Button variant="link" className="text-xs underline" data-testid="first-run-pro-data" />}>{children}</PopoverTrigger>
      <PopoverContent side="top" align="center" className="gap-2 text-xs text-muted-foreground" data-testid="first-run-pro-data-popover">
        <PopoverTitle className="text-sm text-foreground">{t("firstRun.pro.data")}</PopoverTitle>
        <p>{t("firstRun.pro.data.sorts")}</p>
        {/* plan 298: worked out from Pro's routing, so it can't drift from where each job goes */}
        <ProRouting className="grid gap-1" />
        <p>{t("firstRun.pro.data.relay")}</p>
        {/* plan 501: what the people who tried setup asked: which accounts, whether it sends, and a key of one's own */}
        <p>{t("firstRun.pro.data.accounts")}</p>
        <p>{t("firstRun.pro.data.send")}</p>
        <p>{t("firstRun.pro.data.local")}</p>
        <p className="hairline-t pt-2" data-testid="first-run-pro-own-key">{t("firstRun.pro.data.ownKey")}</p>
      </PopoverContent>
    </Popover>
  );
}
