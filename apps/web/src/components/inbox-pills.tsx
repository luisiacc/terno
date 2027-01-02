import type { InboxPill } from "@terno/client/inbox-pills";
import { formatNumber, t } from "@terno/i18n";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ChevronDown } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useMemo, useRef, useState } from "react";
import { fitStrip } from "~/lib/fit-strip";
import { goes, type Way } from "~/lib/going";
import { useHoldsKeys } from "~/lib/holds-keys";
import { goToPill, pillWay } from "~/lib/pill-way";
import { useStripRoom } from "~/lib/strip-room";
import { shownSurface, useApp } from "~/state/app";
import { listPill, pillLabel, shownPills, useScopeParts, watchInboxParts } from "~/state/inbox-pills";

const GAP = 2;

const countText = (n: number): string => (n > 999 ? "999+" : formatNumber(n));

/** The Inbox's pills (plans 576 §4, 578), from the store: where they show, the chosen one, their unread. */
export function InboxPills({ className }: { className?: string }) {
  const chosen = useApp(listPill);
  // the pills shown, as a string so a write that changes nothing re-renders nothing
  const shownKey = useApp((s) => shownPills(s).join());
  const pills = useMemo(() => shownKey.split(",") as InboxPill[], [shownKey]);
  const parts = useScopeParts();
  // the counts only while the pills are seen (plan 576 §5; the list stays mounted under Calendar: Codex's
  // review, 12): asked when they show, then on the backend's counts event
  const calendar = useApp((s) => shownSurface(s) === "calendar");
  // (nor before the app knows its mailbox: Codex's critique of plan 578, 10)
  const booting = useApp((s) => !s.ready);
  const hidden = booting || calendar;
  useEffect(() => (hidden ? undefined : watchInboxParts()), [hidden]);
  // an open More holds the list's keys, as every menu does (Codex's review, 4)
  const [moreOpen, setMoreOpen] = useState(false);
  useHoldsKeys(moreOpen);
  if (chosen === null) return null;
  return <PillStrip pills={pills} chosen={chosen} counts={parts} onChoose={(p) => goToPill(p)} wayOf={(p) => pillWay(p)} onMoreOpenChange={setMoreOpen} className={className} />;
}

/**
 * The strip itself, from what it's given (setup's picture of the app draws it too), on List's title line, or on a line of
 * its own by the rows (Split, a narrow List). Quiet: no accent and no edge; the chosen one on the muted fill in the text's
 * ink, the others secondary until hover. Each but All says its unread (none at 0). What doesn't fit goes behind More, the chosen
 * pill always shown. No motion: a pill is a peer list. Its fill starts where a row's selection does (8 px) and its text on
 * the title's line (20 px).
 */
export function PillStrip({ pills, chosen, counts, onChoose, wayOf, onMoreOpenChange, className }: { pills: readonly InboxPill[]; chosen: InboxPill; counts: Partial<Record<InboxPill, number>> | null; onChoose: (pill: InboxPill) => void; /** where each leads (a picture of the pills leads nowhere) */ wayOf?: (pill: InboxPill) => Way; onMoreOpenChange?: (open: boolean) => void; className?: string }) {
  const stripRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const room = useStripRoom(stripRef, mirrorRef, [pills, counts]);
  const widths = room.widths.slice(0, -1);
  const more = room.widths.at(-1) ?? 0;
  const measured = widths.length === pills.length;
  const fit = measured ? fitStrip({ widths, available: room.available, pinned: 0, more, gap: GAP, selected: pills.indexOf(chosen) }) : { visible: pills.map((_, i) => i), overflow: [] };
  // too narrow even for the chosen pill and More (a long title, Spanish, macOS's search and New message beside it): one
  // menu named by the chosen pill, never pills over the controls beside them (Codex's review, 11)
  const used = fit.visible.reduce((sum, i) => sum + widths[i]! + GAP, 0) + (fit.overflow.length ? more : 0);
  const cramped = measured && room.available > 0 && used > room.available;
  const visible = cramped ? [] : fit.visible.map((i) => pills[i]!);
  const overflow = cramped ? pills : fit.overflow.map((i) => pills[i]!);
  // widened until all fit, an open More goes without saying it closed: its hold on the keys goes with it (Codex's re-check)
  const hasMore = overflow.length > 0;
  useEffect(() => (hasMore ? () => onMoreOpenChange?.(false) : undefined), [hasMore, onMoreOpenChange]);
  // (All says none: beside its name its unread reads as all there is, and the sidebar's Inbox has it; the owner)
  const count = (p: InboxPill) => (p === "all" || p === "people" ? 0 : (counts?.[p] ?? 0));
  // (the first pill's text on the title's line; the rest a little closer, so all four fit Split's column at its usual width)
  const pill = "h-7 shrink-0 gap-1 rounded-full px-2.5 first:pl-3 text-xs font-medium whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground data-pressed:bg-muted data-pressed:text-foreground";
  // the name is what shows, then "unread" for a screen reader: never a label that differs from the visible text
  const unread = <span className="sr-only"> {t("list.pills.unread")}</span>;
  const face = (p: InboxPill) => (
    <>
      {pillLabel(p)}
      {count(p) > 0 && <span className="font-normal text-muted-foreground tabular">{countText(count(p))}</span>}
      {count(p) > 0 && unread}
    </>
  );
  return (
    <div ref={stripRef} data-testid="inbox-pills" className={cn("no-drag relative flex min-w-0 items-center", className)}>
      <ToggleGroup aria-label={t("list.pills.label")} value={[chosen]} onValueChange={(v: string[]) => onChoose((v[0] as InboxPill | undefined) ?? chosen)} spacing={0.5} className="flex w-auto">
        {visible.map((p) => {
          const item = (
            <ToggleGroupItem key={p} value={p} data-testid={`inbox-pill-${p}`} className={pill} {...(wayOf && goes(wayOf(p)))}>
              {face(p)}
            </ToggleGroupItem>
          );
          // plan 591: whose mail counts as a person's isn't in the name
          if (p !== "people") return item;
          return (
            <Tooltip key={p}>
              <TooltipTrigger render={item} />
              <TooltipContent data-testid="inbox-pill-people-tip" className="max-w-72">{t("list.filter.peopleHelp")}</TooltipContent>
            </Tooltip>
          );
        })}
      </ToggleGroup>
      {overflow.length > 0 && (
        <DropdownMenu onOpenChange={onMoreOpenChange}>
          <DropdownMenuTrigger
            render={
              cramped ? (
                <button type="button" data-testid="inbox-pill-more" aria-label={t("list.pills.label")} className={cn(pill, "flex min-w-0 shrink items-center gap-1 bg-muted px-3 text-foreground")}>
                  <span className="truncate">{pillLabel(chosen)}</span>
                  <ChevronDown aria-hidden className="size-3 shrink-0" />
                </button>
              ) : (
                <button type="button" data-testid="inbox-pill-more" aria-label={t("list.pills.more")} className={cn(pill, "ml-0.5 flex items-center gap-0.5")}>
                  {t("list.filter.overflow")}
                  <ChevronDown aria-hidden className="size-3" />
                </button>
              )
            }
          />
          <DropdownMenuContent align="start" className="min-w-44">
            {/* the chosen pill shows above, so nothing here is chosen, unless it's all here */}
            <DropdownMenuRadioGroup value={cramped ? chosen : ""} onValueChange={(v) => onChoose(v as InboxPill)}>
              {overflow.map((p) => (
                <DropdownMenuRadioItem key={p} value={p} closeOnClick data-testid={`inbox-pill-${p}`}>
                  <span className="min-w-0 flex-1 truncate">{pillLabel(p)}</span>
                  {count(p) > 0 && <span className="text-muted-foreground tabular">{countText(count(p))}</span>}
                  {count(p) > 0 && unread}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {/* the strip's hidden copy, measured for what fits */}
      <div aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden">
        <div ref={mirrorRef} className="flex w-max">
          {pills.map((p) => (
            <span key={p} className={cn(pill, "flex items-center")}>{face(p)}</span>
          ))}
          <span className={cn(pill, "flex items-center gap-0.5")}>
            {t("list.filter.overflow")}
            <ChevronDown className="size-3" />
          </span>
        </div>
      </div>
    </div>
  );
}
