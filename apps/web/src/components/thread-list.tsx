import { folderName } from "~/lib/account-folders";
import { anchorAt, anchoredOffset, INBOX_LABEL, rowStart, topSections, type RowSpacing, type TopSectionKind } from "~/lib/row-offsets";
import { SearchField } from "@terno/ui/components/search-field";
import { Skeleton } from "@terno/ui/components/skeleton";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlarmClock, Archive, ChevronDown, FolderInput, Inbox, Info, ListFilter, Search, SquarePen, ListChecks } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { LIST_BAR_ROOM } from "~/lib/pane-lines";
import { activeFilter, archivable, inCategoryArchive, offeredFilters } from "~/lib/unread-filter";
import { chooseQuick, setCategoryArchive, setListFilter, type QuickChoice } from "~/lib/unread";
import { ASK_QUESTION_MAX, matchesFilter, rowMatchOf, savesRuleOnly, separatesTabs, tabRef, type ListFilter as QuickFilter } from "@terno/core";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Toggle } from "@terno/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { Button } from "@terno/ui/components/button";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { openCompose, successorOf } from "~/lib/actions";
import { installScrollHairline } from "~/lib/scroll-hairline";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { formatNumber, t } from "@terno/i18n";
import { viewLabel } from "~/lib/format";
import { InboxPills } from "~/components/inbox-pills";
import { useStripRoom } from "~/lib/strip-room";
import { listPill, pillScopeName } from "~/state/inbox-pills";
import { useActionPreview } from "~/state/action-preview";
import { getApp, inboxShape, navigate, setApp, useApp, ownList, type AppState } from "~/state/app";
import { activeSpace, searchEveryAccount, windowCounts } from "~/lib/spaces";
import { openSettings } from "~/lib/settings-place";
import { mailAwaited } from "~/lib/first-mail";
import { installDragController } from "~/lib/drag-install";
import { currentScope, followupsOfKey, inboxTop, listKey, loadMore, searchOfKey, useList } from "~/state/list";
import { wantExcerpts } from "~/state/excerpts";
import { clearSelection, endSelection, selectScope } from "~/lib/select";
import { categoryScopeName, scopeLabel } from "~/lib/selection";
import { SearchHelp } from "./search-help";
import { askOffered } from "~/lib/ai";
import { openAsk } from "~/lib/palette-open";
import { client } from "~/rpc/connection";
import { openedByKey } from "~/lib/input-way";
import { toastFoot, useSelectionDock } from "~/lib/selection-dock";
import { useSnack } from "~/lib/snack";
import { bottomInset, pinnedInsetNow, usePinnedInset } from "~/lib/pinned-draft-state";
import { usePinnedAsk } from "~/lib/pinned-ask-state";
import { ThreadMenu } from "./thread-menu";
import { DraftsStrip } from "./drafts-strip";
import { ReviewAlwaysMenu, ReviewButtons } from "./review-actions";
import { ReviewSwitcher } from "./review-switcher";
import { ReviewEmpty } from "./review-empty";
import { focusQuietly } from "~/lib/quiet-focus";
import { ThreadRow } from "./thread-row";
import { registerDesignAnchor, useDesign } from "~/lib/design";
import { LearnedBanner, LearnedSource, useLearnedProposal } from "./learned-banner";
import { putAwaySections } from "~/lib/put-away";
import { PutAwayNotice, PutAwaySource, usePutAwayNotice } from "./put-away-notice";
import { usePutAway } from "~/state/put-away";
import { ForwardQuestion } from "./forward-question";
import { ForwardSyncNotices } from "./forward-sync-notices";
import { MainDevicesNotices } from "./devices-notices";
import { ReportRow } from "./diag/report-row";
import { DesktopBanner } from "~/lib/web-parts";
import { iconsAllowed, iconsAllowedForList } from "~/lib/sender-icons";
import { useAppearance } from "~/lib/appearance";
import { previewLinesFor, rowHeight } from "@terno/ui/designs/rows";
import { fitStrip } from "~/lib/fit-strip";
import { listAnchor, listArrival, retryList } from "~/state/list";
import { armReflow, arrive, arriveRows, holdRows, motionNow, slideIn, stopReflow } from "~/lib/flash";
import { takeReviewArrival } from "~/lib/review";
import { EmptyState } from "./empty-state";
import { SelectionDock } from "./selection-dock";
import ActionPreviewHeader from "./action-preview-header";
import { renderProbe } from "~/lib/render-probe";
import { LIST_TITLE } from "~/lib/list-title";
import { currentPage, listLayout, readerShown, showList, usePage } from "~/lib/page";
import { focusFeed } from "~/lib/feed-focus";

/**
 * What covers the list's last rows now: with List's list alone, the pinned draft (beside a reader it's over that, plan 158),
 * and a reader's pinned answer where it reaches over the list (plan 165). Plan 160: List's toast covers none, the list's viewport ends above it;
 * the draft covers only what reaches past the toast's room. Plan 573: List's selection bar covers them as a pinned draft does.
 */
const pinnedOver = (snack: number, pinned: number): number => Math.max(0, bottomInset(snack, pinned) - snack);
const askOverList = (): number => (usePinnedAsk.getState().overList ? usePinnedAsk.getState().inset : 0);
const listAlone = (): boolean => listLayout() && currentPage() === "list";
const listInset = (): number => {
  const alone = listAlone(), bar = useSelectionDock.getState().inset;
  return pinnedOver(toastFoot(alone ? useSnack.getState().inset : 0, bar), Math.max(alone ? pinnedInsetNow() : askOverList(), bar));
};

/** plan 282: the room Put away's footer line takes under the rows (one or two lines) */
const PUT_AWAY_FOOTER = 56;
const TOP_HEADING_ID = { pinned: "inbox-pinned-label", reminders: "inbox-reminders-label", inbox: "inbox-rest-label", needsLook: "put-away-look-label", day: "put-away-day-label" } as const satisfies Record<TopSectionKind, string>;

/**
 * Plans 87, 179: what the Inbox's rows under it are: Pinned, Reminders and, once either leads, the rest of the Inbox
 * under its pill's name (plan 578). Words only, at the rows' size in the softer ink (the owner), and how many in
 * the quiet ink (the owner). Each row says what it is to a screen reader itself.
 */
function TopHeading({ kind, top, name, hint, count }: { kind: TopSectionKind; top: number; name: string; hint?: string; count: string | null }) {
  return (
    <div aria-hidden data-testid={TOP_HEADING_ID[kind]} className="absolute inset-x-0 flex items-end gap-1 px-5 pb-1 text-sm font-medium text-foreground-soft" style={{ top, height: INBOX_LABEL }}>
      {/* plan 282: Needs a look says who it's about, so it doesn't read as one more day */}
      <span className={cn("shrink-0", hint && "text-foreground")}>{name}</span>
      {hint && <span className="min-w-0 truncate font-normal text-muted-foreground">{hint}</span>}
      {count !== null && <span data-testid="inbox-section-count" className="shrink-0 font-normal text-muted-foreground tabular-nums">({count})</span>}
    </div>
  );
}

export const searchInputRef: { current: HTMLInputElement | null } = { current: null };
export { listScroller } from "~/lib/list-scroller";
import { listScroller } from "~/lib/list-scroller";
import { warmAfter, warmNext, warmNothing, warmOnScreen, warmPointer } from "~/lib/warm";

/** A virtualized-out option cannot be the listbox's active descendant. */
function pointListCursor(el: HTMLElement | null, id: number | null) {
  if (!el) return;
  const option = id === null ? null : el.ownerDocument.getElementById(`thread-${Math.trunc(id)}`);
  if (option && el.contains(option)) el.setAttribute("aria-activedescendant", option.id);
  else el.removeAttribute("aria-activedescendant");
}

/**
 * Plan 590: the cursor's row, if it's in view, for a change of the rows' shape: run after it, puts the row back where it was
 * on screen (the header above changes height too), whole. Null when it isn't in view.
 */
function holdCursorRow(el: HTMLElement, rows: () => { height: number; spacing: RowSpacing }): (() => void) | null {
  const id = getApp().selectedId;
  const i = id === null ? undefined : useList.getState().index.get(id);
  if (i === undefined) return null;
  const was = rows(), at = rowStart(i, was.height, was.spacing) - el.scrollTop;
  if (at + was.height <= 0 || at >= el.clientHeight) return null;
  const y = el.getBoundingClientRect().top + at, first = i === 0 && el.scrollTop === 0;
  return () => {
    const { height, spacing } = rows();
    const room = el.clientHeight - listInset() - height, start = rowStart(i, height, spacing);
    const back = y - el.getBoundingClientRect().top;
    // (the list's first row stays whole at its top, under a header that may be taller now)
    el.scrollTop = first && start <= room ? 0 : start - Math.max(0, Math.min(room, back));
  };
}

/**
 * List's header by the list's width (its rows are one line at every width, the owner's: plan 590): 2, everything on the
 * title's line; 1, the same line with the search behind its button, so nothing below moves as something opens beside it;
 * 0, too narrow for one line: Split's header. 16 px of hysteresis, so a width near a line doesn't flip back and forth.
 */
export type HeaderRoom = 0 | 1 | 2;
export const HEADER_ROOM = [376, 720] as const;
export function nextRoom(room: HeaderRoom, width: number): HeaderRoom {
  const [one, all] = HEADER_ROOM;
  return width >= all - (room === 2 ? 16 : 0) ? 2 : width >= one - (room >= 1 ? 16 : 0) ? 1 : 0;
}

/** the header's filter control, where focus goes when the empty state's "Clear filter" disappears */
export const unreadFilterButton: { current: HTMLButtonElement | null } = { current: null };

const FILTER_NAME = {
  unread: "list.filter.unread",
  people: "list.filter.people",
  waiting: "list.filter.waiting",
  attachments: "list.filter.attachments",
  starred: "list.filter.starred",
} as const satisfies Record<QuickFilter, string>;

/** What a filter keeps, for those whose name doesn't say it all: the chip's tooltip. */
const FILTER_HELP: Partial<Record<QuickFilter, "list.filter.peopleHelp">> = { people: "list.filter.peopleHelp" };

/** A filter's name, at render time (the active language). */
function filterName(f: QuickFilter): string {
  return t(FILTER_NAME[f]);
}

/** The filters this list offers (not Unread in Sent, nor Starred in Starred): one set, in the menu and the chips alike. */
function useOfferedFilters(): readonly QuickFilter[] {
  const view = useApp((s) => s.view);
  const folder = useApp((s) => s.folder);
  const supported = useApp((s) => s.supportedFilters);
  return useMemo(() => offeredFilters({ view, folder }, supported), [supported, view, folder]);
}

/**
 * Plan 483: a category's list is its Inbox, and Archived (in the filters' menu) shows its archived conversations instead,
 * with any filter (not while searching: a search looks everywhere in the category). `on`: the list is its Archived.
 */
function useArchivedChoice(search: boolean): { offered: boolean; on: boolean } {
  const offered = useApp((s) => archivable(s)) && !search;
  const on = useApp((s) => inCategoryArchive(s)) && !search;
  return { offered, on };
}

/**
 * Plan 483: Lumen's Archived chip, on: its name, or in a narrow list (its header under 21rem) its icon, the name kept for
 * screen readers, so All, the filter that's on and More keep their room (Codex review: More was pushed off at 300 px).
 */
function ArchivedChipFace() {
  return (
    <>
      <span className="@max-[21rem]:sr-only">{t("list.filter.archived")}</span>
      <Archive aria-hidden className="hidden size-4 @max-[21rem]:block" />
    </>
  );
}

/** The filters behind More filters: what isn't All or Unread. */
const MORE_FILTERS = (f: QuickFilter) => f !== "unread";

/** Plan 483: a category's Archived, last in the filters' menu: ticked beside whichever filter is on. */
function ArchivedItem({ archived, separate, testId }: { archived: { offered: boolean; on: boolean }; separate: boolean; testId: string }) {
  if (!archived.offered) return null;
  return (
    <>
      {separate && <DropdownMenuSeparator />}
      <DropdownMenuCheckboxItem checked={archived.on} onCheckedChange={(on) => setCategoryArchive(on)} closeOnClick data-testid={testId}>
        <span className="min-w-0 flex-1 truncate">{t("list.filter.archived")}</span>
      </DropdownMenuCheckboxItem>
    </>
  );
}

/**
 * Where a design keeps its filters in a menu (plan 158): the one that's used most is one click, on a segmented All |
 * Unread, and the rest are in a small More filters menu beside it, which is filled while one of them is on (its name on
 * hover and in its own). Nothing changes shape with a filter; ⇧U and ⇧A still work from anywhere, and All clears any.
 * Plan 578 (the owner: one All): by the Inbox's pills, whose last is All, Unread is a switch of its own.
 */
/** Its look, setup's picture of it too */
export const UNREAD_SWITCH = "text-xs text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground";
function FilterControl({ filter, search, pills }: { filter: QuickFilter | undefined; search: boolean; pills: boolean }) {
  const offered = useOfferedFilters();
  const archived = useArchivedChoice(search);
  // on, Unread says how many it shows (the mailbox's unread threads; a search counts its own)
  const total = useList((s) => (s.unreadTotal && s.unreadTotal.key === s.key ? s.unreadTotal : null));
  const n = filter === "unread" && !search && total && total.n > 0 ? `${formatNumber(total.n)}${total.capped ? "+" : ""}` : null;
  const more = useMemo(() => offered.filter(MORE_FILTERS), [offered]);
  const other = filter && filter !== "unread" ? filter : undefined;
  // plan 395: where Unread means nothing (Sent) there's no All | Unread: the menu is the filters, All first in it
  const unread = offered.includes("unread");
  const segments = unread && !pills;
  // what the menu holds that's on: its filter, and a category's Archived (plan 483)
  const onNames = [...(other ? [filterName(other)] : []), ...(archived.on ? [t("list.filter.archived")] : [])].join(", ");
  const moreName = unread ? (onNames ? t("list.filter.moreOn", { name: onNames }) : t("list.filter.more")) : onNames ? t("list.filter.menuOn", { name: onNames }) : t("list.filter.menu");
  return (
    <div data-testid="filter-control" className="no-drag flex shrink-0 items-center gap-1">
      {unread && pills && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                ref={(el: HTMLButtonElement | null) => {
                  unreadFilterButton.current = el;
                }}
                size="sm"
                pressed={filter === "unread"}
                onPressedChange={(on) => chooseQuick(on ? "unread" : "all")}
                data-testid="filter-segment-unread"
                className={UNREAD_SWITCH}
              >
                {filterName("unread")}
              </Toggle>
            }
          />
          <TooltipContent>
            {n ? t("list.filter.onCount", { name: filterName("unread"), n }) : t("list.filter.unreadHelp")} <Shortcut keys="shift+u" />
          </TooltipContent>
        </Tooltip>
      )}
      {segments && <ToggleGroup
        data-testid="filter-segments"
        aria-label={t("list.filter.label")}
        variant="segmented"
        // with another filter on, neither: All clears it, Unread takes its place
        value={filter === "unread" ? ["unread"] : other ? [] : ["all"]}
        onValueChange={(v: string[]) => v[0] && chooseQuick(v[0] as QuickChoice)}
      >
        {(["all", "unread"] as const).map((f) => (
          <Tooltip key={f}>
            <TooltipTrigger
              render={
                <ToggleGroupItem
                  value={f}
                  data-testid={`filter-segment-${f}`}
                  className="h-6 px-2.5 text-xs"
                  ref={
                    f === "all"
                      ? (el: HTMLButtonElement | null) => {
                          unreadFilterButton.current = el;
                        }
                      : undefined
                  }
                />
              }
            >
              {f === "all" ? t("list.filter.all") : filterName("unread")}
            </TooltipTrigger>
            <TooltipContent>
              {f === "unread" && n ? t("list.filter.onCount", { name: filterName("unread"), n }) : f === "all" ? t(archived.on ? "list.filter.allArchivedHelp" : archived.offered ? "list.filter.allCategoryHelp" : "list.filter.allHelp") : t("list.filter.unreadHelp")} <Shortcut keys={f === "all" ? "shift+a" : "shift+u"} />
            </TooltipContent>
          </Tooltip>
        ))}
      </ToggleGroup>}
      {(more.length > 0 || archived.offered) && (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={
                    <Button
                      data-testid="filter-menu"
                      data-active={onNames ? true : undefined}
                      variant="ghost"
                      size="icon-sm"
                      aria-label={moreName}
                      className={cn("text-muted-foreground hover:text-foreground aria-expanded:text-foreground", onNames && "bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground aria-expanded:bg-accent aria-expanded:text-accent-foreground")}
                    />
                  }
                />
              }
            >
              <ListFilter />
            </TooltipTrigger>
            <TooltipContent>{moreName}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuRadioGroup value={other ?? (unread ? "" : "all")} onValueChange={(v) => chooseQuick(v === other || v === "all" ? "all" : (v as QuickFilter))}>
              {!unread && (
                <DropdownMenuRadioItem value="all" closeOnClick data-testid="filter-option-all">
                  <span className="min-w-0 flex-1 truncate">{t("list.filter.all")}</span>
                </DropdownMenuRadioItem>
              )}
              {more.map((f) => (
                <DropdownMenuRadioItem key={f} value={f} closeOnClick data-testid={`filter-option-${f}`}>
                  <span className="min-w-0 flex-1 truncate">{filterName(f)}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <ArchivedItem archived={archived} separate={more.length > 0 || !unread} testId="filter-option-archived" />
            {pills && other && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem data-testid="filter-option-clear" onClick={() => chooseQuick("all")}>{t("list.unreadEmpty.clear")}</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

const CHIP_GAP = 6;

/**
 * Lumen: the filters as chips under the header, in Split and List alike (one choice is on; arrow keys move between
 * them). All is quiet; a filter that hides mail is on the accent. What doesn't fit goes behind More, never a clipped
 * label; the chip that's on always shows. Waiting has a chip only while it is on (it is reached from the palette). Plan
 * 578: by the Inbox's pills, whose last is All, there's no All chip (the one that's on is pressed again to turn it off),
 * and Waiting is a chip as the rest, with its count. Widths come from a hidden copy, each observed (no polling).
 */
function QuickChips({ filter, search, pills }: { filter: QuickFilter | undefined; search: boolean; pills: boolean }) {
  // the count is Important's (no tab kept apart): by another pill it would be another list's
  const waiting = useWaitingCount(), important = useApp((s) => listPill(s) === "main");
  return (
    <>
      {pills && <CountsClock />}
      <ChipStrip pills={pills} waiting={important ? (waiting ?? 0) : 0} filter={filter} offered={useOfferedFilters()} archived={useArchivedChoice(search)} />
    </>
  );
}

/** The strip itself, from what it's given (plan 500: setup's picture of the app draws it too) */
export function ChipStrip({ filter, offered, archived, pills = false, waiting = 0 }: { /** the Inbox's pills are above: All is theirs */ pills?: boolean; /** what waits for a reply, said on its chip */ waiting?: number; filter: QuickFilter | undefined; offered: readonly QuickFilter[]; /** plan 483: a category's Archived is in More (always there in a category), with a chip of its own while it's on */ archived: { offered: boolean; on: boolean } }) {
  const rest = useMemo(() => offered.filter((f) => f !== "waiting" || pills || filter === "waiting"), [offered, filter, pills]);
  const all: readonly QuickChoice[] = pills ? [] : ["all"];
  const chosen = filter ?? all[0];
  const stripRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const archivedChipRef = useRef<HTMLButtonElement>(null);
  // the copy holds All (not by the pills), the filters, Archived's chip and More, in that order
  const room = useStripRoom(stripRef, mirrorRef, [rest, pills, waiting]);
  const w = room.widths;
  const m = { available: room.available, all: pills ? 0 : (w[0] ?? 0), widths: w.slice(all.length, -2), archived: w.at(-2) ?? 0, more: w.at(-1) ?? 0 };
  // in a category More always shows (Archived is in it): its room is taken first, and Archived's chip's while it's on
  const pinned = m.all + (archived.on ? m.archived + CHIP_GAP : 0) + (archived.offered ? m.more + CHIP_GAP : 0);
  const fit = m.widths.length === rest.length ? fitStrip({ widths: m.widths, available: m.available, pinned, more: archived.offered ? 0 : m.more, gap: CHIP_GAP, selected: filter ? rest.indexOf(filter) : -1 }) : { visible: rest.map((_, i) => i), overflow: [] };
  const visible: QuickChoice[] = [...all, ...fit.visible.map((i) => rest[i]!)];
  const overflow = fit.overflow.map((i) => rest[i]!);
  const chip = "h-7 shrink-0 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground data-pressed:bg-muted data-pressed:text-foreground";
  // what counts, in words: on hover, and to a screen reader wherever the count is
  const counts = (f: QuickChoice) => (f === "waiting" && waiting > 0 ? t("list.waitingCount.tip") : undefined);
  const label = (f: QuickChoice) =>
    f === "all" ? t("list.filter.all") : f === "waiting" && waiting > 0 ? <>{filterName(f)} <span className="font-normal tabular">{formatNumber(waiting)}</span></> : filterName(f);
  return (
    <div ref={stripRef} className="no-drag relative flex min-w-0 flex-1 items-center gap-1.5 py-0.5">
      <ToggleGroup
        data-testid="quick-filters"
        aria-label={t("list.filter.label")}
        value={chosen ? [chosen] : []}
        onValueChange={(v: string[]) => {
          if (v[0]) return chooseQuick(v[0] as QuickChoice);
          if (!pills) return;
          // turned off, a chip may go back behind More: focus it held goes there with it (Codex code review)
          const held = document.activeElement;
          chooseQuick("all");
          requestAnimationFrame(() => {
            if (held && !held.isConnected && document.activeElement === document.body) moreRef.current?.focus();
          });
        }}
        spacing={1.5}
        className="flex w-auto"
      >
        {visible.map((f) => {
          const item = (
            <ToggleGroupItem key={f} value={f} aria-description={counts(f)} data-testid={`quick-filter-${f}`} className={cn(chip, f !== "all" && "data-pressed:bg-accent data-pressed:text-accent-foreground")}>
              {label(f)}
            </ToggleGroupItem>
          );
          // plan 159: what waits, in words (it can be more than what's unread)
          const help = f === "all" ? undefined : (counts(f) ?? (FILTER_HELP[f] && t(FILTER_HELP[f])));
          if (!help) return item;
          return (
            <Tooltip key={f}>
              <TooltipTrigger render={item} />
              <TooltipContent data-testid={`quick-filter-${f}-tip`} className="max-w-72">{help}</TooltipContent>
            </Tooltip>
          );
        })}
      </ToggleGroup>
      {archived.on && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                ref={archivedChipRef}
                pressed
                onPressedChange={(on) => {
                  // the chip goes with it: focus it held moves to More, where Archived is (Codex review)
                  const held = archivedChipRef.current?.contains(document.activeElement);
                  setCategoryArchive(on);
                  if (held) moreRef.current?.focus();
                }}
                data-testid="quick-filter-archived-on"
                className={cn(chip, "data-pressed:bg-accent data-pressed:text-accent-foreground")}
              >
                <ArchivedChipFace />
              </Toggle>
            }
          />
          <TooltipContent>{t("list.filter.archivedOff")}</TooltipContent>
        </Tooltip>
      )}
      {(overflow.length > 0 || archived.offered) && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button ref={moreRef} type="button" data-testid="quick-filter-more" aria-label={t("list.filter.moreLabel", { count: overflow.length + (archived.offered ? 1 : 0) })} className={cn(chip, "flex items-center gap-0.5")}>
                {t("list.filter.overflow")}
                <ChevronDown aria-hidden className="size-3" />
              </button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-44">
            {/* the one that's on always shows above, so nothing here is on */}
            <DropdownMenuRadioGroup value="" onValueChange={(v) => chooseQuick(v as QuickChoice)}>
              {overflow.map((f) => (
                <DropdownMenuRadioItem key={f} value={f} closeOnClick aria-description={counts(f)} data-testid={`quick-filter-${f}`}>
                  {label(f)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <ArchivedItem archived={archived} separate={overflow.length > 0} testId="quick-filter-archived" />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <div aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden">
        <div ref={mirrorRef} className="flex w-max">
          {[...all, ...rest].map((f) => (
            <span key={f} className={cn(chip, "flex items-center")}>{label(f)}</span>
          ))}
          <span className={cn(chip, "flex items-center")}><ArchivedChipFace /></span>
          <span className={cn(chip, "flex items-center gap-0.5")}>
            {t("list.filter.overflow")}
            <ChevronDown className="size-3" />
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Search behind a button (Lumen): open while asked for or while there's a
 * query. It closes on leaving search (Esc), on its button (which clears the
 * query too), or when another mailbox opens with nothing typed; never on blur, so focus that leaves for a moment (F6 to
 * the snack, a menu) comes back to it.
 */
const useSearchOpen = create<{ open: boolean }>(() => ({ open: false }));
useApp.subscribe((s, prev) => {
  if (useSearchOpen.getState().open && !s.query && (s.view !== prev.view || s.categoryId !== prev.categoryId || s.accountId !== prev.accountId || s.folder !== prev.folder || s.gmailTab !== prev.gmailTab || s.reviewCategoryId !== prev.reviewCategoryId || s.reminders !== prev.reminders || s.followups !== prev.followups || s.putAway !== prev.putAway || s.today !== prev.today || s.people !== prev.people)) useSearchOpen.setState({ open: false });
});

/**
 * Plan 158: a search typed in a category's Review is a search, of everything (as the palette's and the row menu's are);
 * Esc out of it comes back to the Review it was typed in. Forgotten once the search ends or goes elsewhere.
 */
const searchFrom: { review: number | null; putAway: boolean } = { review: null, putAway: false };
useApp.subscribe((s, prev) => {
  if (searchFrom.review !== null && (!s.query.trim() || s.view !== prev.view || s.categoryId !== prev.categoryId || s.accountId !== prev.accountId || s.folder !== prev.folder || ownList(s))) searchFrom.review = null;
  // plan 282: likewise Put away: a search typed there is everything's, and Esc out of it comes back to Put away
  if (searchFrom.putAway && (!s.query.trim() || s.view !== prev.view || s.categoryId !== prev.categoryId || s.accountId !== prev.accountId || s.folder !== prev.folder || ownList(s))) searchFrom.putAway = false;
});

/** What the field types into the app: from a Review or Put away, a search of everything. */
function typeQuery(q: string): void {
  // plan 573 (Codex critique): a selection is of the list it was made in, never carried into another search's rows
  if (q !== getApp().query) endSelection();
  const { reviewCategoryId: review, putAway } = getApp();
  const back = searchFrom.review;
  const backToPutAway = searchFrom.putAway;
  if (review !== null && q.trim()) {
    setApp({ query: q, reviewCategoryId: null });
    searchFrom.review = review;
  } else if (putAway && q.trim()) {
    setApp({ query: q, putAway: false });
    searchFrom.putAway = true;
  } else if (back !== null && !q.trim() && getApp().categories.some((c) => c.id === back)) setApp({ query: q, reviewCategoryId: back });
  else if (backToPutAway && !q.trim()) setApp({ query: q, putAway: true });
  else setApp({ query: q });
}

/** "/" and ⌘F: the search field, opened first where the design keeps it behind a button. */
export function focusSearch(): void {
  showList();
  // plan 210 (Codex code review): What matters' feed has no field: a search is the Inbox's list's, looking everywhere
  if (getApp().today) flushSync(() => navigate({ view: "inbox" }));
  if (!searchInputRef.current) flushSync(() => useSearchOpen.setState({ open: true }));
  searchInputRef.current?.focus();
}

/** The search button: opens the field, or, while it shows, clears the query and closes it. */
function toggleSearch(): void {
  if (!searchInputRef.current) return focusSearch();
  if (getApp().query) typeQuery("");
  useSearchOpen.setState({ open: false });
}

/** A field behind a button with nothing in it: Esc from the rows closes it too. */
export function closeEmptySearch(): void {
  if (useSearchOpen.getState().open) useSearchOpen.setState({ open: false });
}

/** how long what stands on the selection bar takes to settle once it comes up (a few updates of its own, plan 573) */
const BAR_SETTLES_MS = 500;

const listRows = () => document.querySelector<HTMLElement>("[data-testid=thread-list] [data-keep-scroll=list]");

/**
 * Focus on the rows (where j/k and Esc are the list's), as soon as there are some: an empty list hands focus away. Plan
 * 210: What matters is a feed, not this list: its item has the keys.
 */
export function focusRows(): void {
  if (getApp().today) return void focusFeed();
  if (useList.getState().items.length) return void listRows()?.focus({ preventScroll: true });
  const off = useList.subscribe((l) => {
    // (every loaded row gone and a page to come: that page's)
    if (l.loading || (!l.items.length && l.nextCursor)) return;
    off();
    // (looked at once they're drawn, not before: the search field taken again meanwhile keeps the keys)
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      if (l.items.length) listRows()?.focus({ preventScroll: true });
      else leaveEmptyList();
    });
  });
}

/** Plan 573: focus that was on what acted on the rows (the selection bar), back to them; to the empty list's own control when none are left. */
export function returnToRows(): void {
  const { items, loading, nextCursor } = useList.getState();
  if (items.length || loading || nextCursor) focusRows();
  else leaveEmptyList();
}

/** Plan 158, the skip link: the rows, or with none the list's own first control (its header, or a preview's), never a wait. */
export function skipToList(): void {
  showList();
  if (getApp().today && focusFeed()) return;
  // plan 281: People's selected row, else its first, else its search field
  // (List: a person's page is over the list, its way back first on it)
  if (getApp().people && getApp().person !== null && listLayout()) return void document.querySelector<HTMLElement>("[data-testid=person-back]")?.focus();
  if (getApp().people) return void document.querySelector<HTMLElement>("[data-testid=person-row][aria-current=true], [data-testid=person-row], [data-testid=people-search]")?.focus();
  if (useList.getState().items.length) return focusRows();
  document.querySelector<HTMLElement>("[data-testid=thread-list] :is(button, input):not([disabled])")?.focus();
}

/**
 * Plan 158, Esc's last step in every design: the query goes, a field behind a button closes, the mailbox comes back
 * where it was left (state/list) and the keys are the rows' again. The step before it: focusSearch, from the results.
 */
function leaveSearch(field: HTMLInputElement): void {
  field.blur();
  if (getApp().query) typeQuery("");
  closeEmptySearch();
  focusRows();
}

/** plan 108: whose mail a search looks in (the focused account's), or plan 326 the space's; null: every account's */
function searchScopeName(s: Pick<AppState, "settings" | "spaces" | "spaceId" | "soloAccountId" | "accounts">): string | null {
  if (s.soloAccountId !== null) return s.accounts.find((a) => a.id === s.soloAccountId)?.displayName ?? null;
  return activeSpace(s)?.name ?? null;
}

/**
 * Plan 333: search's last help row hands the question to Ask, only where Ask reads the same mail (a search through
 * everything: Ask reads every account) and only where Ask can answer (plan 147).
 */
function useAskRow(question: string): { label: string; open: () => void } | undefined {
  // (Codex code review #3: an account whose AI is off isn't read by Ask, so with none left there's nothing to ask)
  const offered = useApp((s) => askOffered(s) && searchScopeName(s) === null && s.accounts.some((a) => a.ai !== false));
  const words = question.trim();
  // (#12) words Ask couldn't take as a question aren't offered to it
  if (!offered || words.length > ASK_QUESTION_MAX) return undefined;
  // (#4) its keys come back to the search field: the row is gone once Ask opens
  const back = () => searchInputRef.current;
  return words
    ? { label: t("search.help.askThis", { query: words }), open: () => openAsk(words, back()) }
    : { label: t("search.help.askAll"), open: () => openAsk(undefined, back()) };
}

/** A word being composed in the field (Japanese, an accent held): the field stays the one it's composed in, so the header waits to change shape. */
const searchIme: { composing: boolean; ended?: () => void } = { composing: false };

function ListSearch() {
  const query = useApp((s) => s.query);
  // plan 108: focused on an account, the field says whose mail it looks in
  // (plan 326: in a space, the space's name)
  const soloName = useApp(searchScopeName);
  const ask = useAskRow("");
  const placeholder = soloName === null ? t("list.search.placeholder") : t("list.search.placeholderIn", { account: soloName });
  const coverage = useCoverageNote();
  // plan 158: arriving at an empty field, what it can do: quiet, over the rows, gone at the first letter and not back when
  // it's emptied again (that's the mailbox coming back, its rows wanted)
  const [help, setHelp] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={wrapper}
      className="relative"
      onFocus={(e) => {
        if (!wrapper.current?.contains(e.relatedTarget as Node | null)) setHelp(true);
      }}
      onBlur={(e) => {
        if (!wrapper.current?.contains(e.relatedTarget as Node | null)) setHelp(false);
      }}
    >
    <SearchField
        className="no-drag"
        ref={(el) => {
          searchInputRef.current = el;
        }}
        data-testid="search-input"
        onCompositionStart={() => void (searchIme.composing = true)}
        onCompositionEnd={() => {
          searchIme.composing = false;
          searchIme.ended?.();
        }}
        value={query}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-describedby={coverage ? "search-coverage" : undefined}
        clearLabel={t("list.search.clear")}
        hint={<Shortcut keys="/" />}
        // the list's compact field, on the tint
        fieldClassName="h-[30px] bg-tint text-sm dark:bg-tint"
        onValueChange={(q) => {
          setHelp(false);
          typeQuery(q);
        }}
        clearOnEscape={false}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            leaveSearch(e.currentTarget);
          } else if (e.key === "Enter" || e.key === "ArrowDown") {
            // nothing to move to: the field keeps the keys
            if (!useList.getState().items.length) return e.preventDefault();
            // Enter goes on to open the cursor's row (the document's handler); ↓ only arrives on it
            if (e.key === "ArrowDown") e.preventDefault();
            listRows()?.focus({ preventScroll: true });
          }
        }}
      />
      {help && query === "" && (
        <div
          role="group"
          aria-label={t("search.help.title")}
          data-testid="search-help-panel"
          className="no-drag absolute inset-x-0 top-full z-30 mt-1.5 rounded-menu bg-popover p-1.5 text-popover-foreground shadow-menu"
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            // Esc from a row here is Esc from the field
            if (e.key !== "Escape" || !searchInputRef.current) return;
            e.preventDefault();
            leaveSearch(searchInputRef.current);
          }}
        >
          <SearchHelp onPick={(text) => { setHelp(false); typeQuery(text); searchInputRef.current?.focus(); }} scope={soloName === null ? t("search.help.scope") : t("search.help.scopeIn", { account: soloName })} ask={ask && { ...ask, open: () => { setHelp(false); ask.open(); } }} />
        </div>
      )}
    </div>
  );
}

/** Plan 158: few results or none are when it matters that only saved mail is searched; a filtered empty list says what to do itself. */
const FEW_RESULTS = 3;
function useCoverageNote(): boolean {
  const searching = useApp((s) => s.query.trim() !== "" && s.reviewCategoryId === null);
  const filtered = useApp((s) => activeFilter(s) !== undefined);
  return useList((l) => searching && l.itemsKey === l.key && !l.loading && !l.nextCursor && l.items.length <= FEW_RESULTS && (l.items.length > 0 || !filtered));
}

function CoverageNote({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <p id="search-coverage" data-testid="search-coverage" className={cn("text-xs text-muted-foreground", className)} style={style}>{t("list.search.coverage")}</p>;
}

/**
 * The waiting count's window moves with the clock (plan 17): it is asked for
 * again at the greeting's day-part boundaries and when the window comes
 * back, besides every change. No timer of its own.
 */
function refreshCounts(): void {
  void windowCounts();
}

/** The part of the day a greeting names, re-read at its next boundary and when the window comes back (no polling). */
type DayPart = "morning" | "afternoon" | "evening";
function useDayPart(): DayPart {
  const part = (): DayPart => {
    const h = new Date().getHours();
    return h >= 5 && h < 12 ? "morning" : h >= 12 && h < 19 ? "afternoon" : "evening";
  };
  const [now, setNow] = useState(part);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      const d = new Date();
      const next = [5, 12, 19, 29].map((h) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime() + h * 3_600_000).find((t) => t > d.getTime())!;
      timer = setTimeout(() => {
        setNow(part());
        refreshCounts();
        schedule();
      }, next - d.getTime() + 1000);
    };
    const onVisible = () => {
      setNow(part());
      if (document.visibilityState === "visible") refreshCounts();
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return now;
}

/** The waiting count's window follows the clock (its day-part boundaries, the window coming back); nothing drawn. */
function CountsClock() {
  useDayPart();
  return null;
}

/**
 * What waits for your reply (plan 17), on Lumen's chip for it by the Inbox's pills (plan 578). Absent while the store
 * doesn't know yet (its backfill), or an older backend doesn't say.
 */
function useWaitingCount(): number | null {
  return useApp((s) => {
    if (!s.supportedFilters.includes("waiting") || s.counts.inboxWaiting == null) return null;
    return s.accountId !== null ? (s.counts.inboxWaitingByAccount?.[s.accountId] ?? 0) : s.counts.inboxWaiting;
  });
}

/** A count under the title that is also its filter: BoardUI's secondary link button, at the line's own size. */
const COUNT_LINK = "no-drag align-baseline text-[length:inherit] leading-[inherit] font-normal text-muted-foreground hover:text-foreground aria-pressed:text-foreground aria-pressed:underline";

/** Under a display title: what's unread here (the Inbox's pills say it there, plan 578). */
function Subtitle({ filter }: { filter: QuickFilter | undefined }) {
  const unread = useApp((s) =>
    s.reviewCategoryId !== null
      ? null
      : s.categoryId !== null
        ? // plan 483: its Inbox's count; its Archived says none, as Archive doesn't
          s.view === "archive"
          ? null
          : (s.counts.categoryUnread[s.categoryId] ?? 0)
        : // plan 86 (Codex code review #7): a Gmail tab's own count, not its account's Inbox's
          s.gmailTab !== null && s.accountId !== null
          ? (s.counts.tabUnread?.[tabRef(s.accountId, s.gmailTab)] ?? 0)
          : s.view === "inbox"
            ? s.accountId !== null
              ? (s.counts.inboxUnreadByAccount[s.accountId] ?? 0)
              : s.counts.inboxUnread
            : null,
  );
  const pending = useApp(mailAwaited);
  const putAway = useApp((s) => s.putAway && !s.query.trim());
  // plan 282 (the UI rating): how far back Put away looks, said where it shows rather than only in its help
  if (putAway) return <p data-testid="list-subtitle" className="type-list-subtitle text-muted-foreground">{t("putAway.subtitle")}</p>;
  if (unread === null) return null;
  return (
    <p data-testid="list-subtitle" className="type-list-subtitle flex min-w-0 items-center gap-1 text-muted-foreground tabular">
      <span className="min-w-0 truncate">
      {/* plan 158: the line says only what can be acted on, and the count does it: what's unread shows it (Unread). The same
          quiet ink as the rest; on, underlined in the ink */}
      {unread > 0 && (
        <Button
          variant="link-secondary"
          data-testid="unread-count"
          aria-pressed={filter === "unread"}
          className={COUNT_LINK}
          onClick={() => setListFilter(filter === "unread" ? undefined : "unread")}
        >
          {t("list.unreadCount", { count: unread })}
        </Button>
      )}
      {/* plan 498: not before there's been mail to catch up on (the list's empty state says what's coming) */}
      {unread === 0 && pending === null && t("list.caughtUp")}
      </span>
    </p>
  );
}

/** Plan 282: what Put away is for, beside its title: an info glyph, named for screen readers, its words on hover and focus. */
function PutAwayHelp() {
  // a click (or Enter) shows it too: it's a help button, and people click those; a click always shows it (a toggle hid
  // what hover had just opened). Leaving, Escape or a click elsewhere closes it
  const [open, setOpen] = useState(false);
  return (
    // Base UI closes a tooltip on its trigger's press: here the press is what shows it
    <Tooltip open={open} onOpenChange={(next, details) => (next || details.reason !== "trigger-press") && setOpen(next)}>
      <TooltipTrigger
        render={
          <Button data-testid="put-away-help" variant="ghost" size="icon-sm" aria-label={t("putAway.help.label")} aria-describedby="put-away-help-text" className="no-drag -ml-1 shrink-0 rounded-full text-muted-foreground hover:text-foreground" onClick={() => setOpen(true)}>
            <Info />
          </Button>
        }
      />
      <TooltipContent className="max-w-60">{t("putAway.help")}</TooltipContent>
      <span id="put-away-help-text" hidden>{t("putAway.help")}</span>
    </Tooltip>
  );
}

function Header({ hairlineRef, room }: { hairlineRef: React.Ref<HTMLDivElement>; /** List: what fits on the title's line (Split: 0) */ room: HeaderRoom }) {
  const oneRow = room > 0;
  const tight = room === 1;
  const view = useApp((s) => s.view);
  const category = useApp((s) => s.categories.find((c) => c.id === s.categoryId));
  const folder = useApp(folderName);
  const review = useApp((s) => s.categories.find((c) => c.id === s.reviewCategoryId));
  // plan 87: Reminders is a list of its own, unfiltered (no quick filters); so are Follow-ups and Put away (plan 282)
  const reminders = useApp((s) => s.reminders || s.followups || s.putAway);
  const followups = useApp((s) => s.followups);
  const putAway = useApp((s) => s.putAway);
  const account = useApp((s) => s.accounts.find((a) => a.id === s.accountId));
  const query = useApp((s) => s.query);
  const soloName = useApp(searchScopeName);
  const searchMs = useList((s) => s.searchMs);
  const more = useList((s) => s.nextCursor !== null);
  const complete = useList((s) => s.complete);
  const filter = useApp(activeFilter);
  const design = useDesign();
  const searchOpen = useSearchOpen((s) => s.open);
  // a filtered search counts what matched, not the rows it kept in place
  const count = useList((s) => (filter ? s.items.reduce((n, t) => n + (matchesFilter(filter, t) ? 1 : 0), 0) : s.items.length));
  // plan 64: a search looks everywhere, so the list is the search's, not the sidebar mailbox's
  const searching = query.trim() !== "" && !review;
  // plan 576: the Inbox's pills take the subtitle's place (their counts are its, per pill), wherever the header has one
  const pills = useApp((s) => listPill(s) !== null);
  // plan 159: Review says what it's for; the category in view is its switcher's, under the title
  const title = searching ? t("list.search.title") : review ? t("sidebar.sort") : followups ? t("followups.title") : putAway ? t("putAway.title") : reminders ? t("view.reminders") : (folder ?? category?.name ?? viewLabel(view));
  // plan 282: Put away says what it is for, by its title (the title then takes its own width, the controls keep the right edge)
  const help = putAway && !searching && <PutAwayHelp />;
  const grow = help ? "" : "flex-1";
  // the title names the mailbox; the greeting is the words under the inbox's (any account; not a Gmail tab of it, plan 86)
  const kind = design.variants.listHeader === "greeting" && view === "inbox" && !folder && !category && !review && !searching ? "greeting" : design.variants.listHeader === "title" ? "title" : "display";
  const behindButton = design.variants.search === "button" || tight;
  const quick = design.variants.quickFilters;
  const showField = !behindButton || searchOpen || query !== "";
  // in the field's own words (plan 158: "in saved mail" was a term nobody knew); the few-results note says what's looked through
  const counted = more ? t("list.search.resultsMore", { count }) : t("list.search.results", { count });
  const results = soloName === null ? t("list.search.inAll", { results: counted }) : t("list.search.inAccount", { results: counted, account: soloName });
  // none found: the list says so under the field, with what to try; the count is still said, not shown (plan 158)
  const found = count > 0 || more || !complete;
  const stats = query && searchMs !== null && (
    <span data-testid="search-stats" data-found={found || undefined} role="status" className={found ? "shrink-0 text-xs text-muted-foreground tabular" : "sr-only"}>
      {complete ? results : t("list.search.statsIndexing", { results })}
    </span>
  );
  // the one filter control sits with the header's actions, in every width and whatever the list holds
  const filterControl = !review && !reminders && quick === "menu" && <FilterControl filter={filter} search={query.trim() !== ""} pills={pills} />;
  const actions = (
    <>
      {behindButton && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button data-testid="search-button" variant="ghost" size="icon-sm" aria-label={showField ? t("list.search.close") : t("common.search")} aria-expanded={showField} className="no-drag shrink-0 rounded-full text-muted-foreground hover:text-foreground" onClick={toggleSearch}>
                <Search />
              </Button>
            }
          />
          <TooltipContent>
            {showField ? t("list.search.close") : <>{t("common.search")} <Shortcut keys="/" /></>}
          </TooltipContent>
        </Tooltip>
      )}
      {design.variants.compose === "list-header" && (
        <Tooltip>
          <TooltipTrigger
            render={
              // the mail's own action in words, where the row has them: a raised button, not a loud one
              // plan 158: under 25rem (a 1100 px window) its words go first, so the title is never what's cut ("In…")
              <Button data-testid="compose-button" variant="outline" size="sm" aria-label={t("compose.newMessage")} className={cn("no-drag shrink-0 @max-[25rem]:aspect-square @max-[25rem]:px-0", tight && "@max-[34rem]:aspect-square @max-[34rem]:px-0", tight && showField && "@max-[28rem]:hidden")} onClick={() => openCompose("new")}>
                <SquarePen />
                {/* plan 158: the same in a search: the header keeps its shape, only the title changes */}
                <span className={cn("@max-[25rem]:hidden", tight && "@max-[34rem]:hidden")}>{t("compose.newMessage")}</span>
              </Button>
            }
          />
          <TooltipContent>
            {t("compose.newMessage")} <Shortcut keys="c" />
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
  // plan 108: focused on an account, a search looks only in it: it says whose, and offers every account
  const soloSearch = useApp((s) => s.soloAccountId !== null) && searching;
  // plan 326: in a space, a search looks in its accounts: the same way out, leaving the space and keeping the query
  const spaceSearch = useApp((s) => s.soloAccountId === null && activeSpace(s) !== null) && searching;
  const searchAll = (soloSearch || spaceSearch) && (
    <Button variant="link" data-testid="solo-search-all" className="no-drag text-2xs" onClick={() => {
        // (a selection is of the search it was made in, as when the query changes: leaving a space ends it too)
        endSelection();
        if (spaceSearch) searchEveryAccount();
        else setApp({ soloAccountId: null });
        // the button goes with the narrowed search: the keyboard stays in the search (Codex code review #5)
        searchInputRef.current?.focus();
      }}>
      {t("list.search.allAccounts")}
    </Button>
  );
  // the compact title row's count, under the field (plan 158)
  const underField = !oneRow && kind === "title" && !!query && ((searchMs !== null && found) || !!searchAll);
  // (the compact title row leaves it to "Search all accounts": beside the stats it would only truncate)
  const accountSuffix = account && (!searching || (soloSearch && kind !== "title")) && <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground not-italic">· {account.displayName}</span>;
  // plan 158: a filter behind More filters is named where the place is, as an account is (Unread says so on its segment,
  // and in a display title's count): the title keeps its own words, the name is what truncates
  const filterSuffix = filter && filter !== "unread" && quick === "menu" && !review && !reminders && (
    <span data-testid="list-title-filter" className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground not-italic">· {filterName(filter)}</span>
  );

  return (
    // every fill starts at 8 px, as a row's selection does; every line of text at 20 px, as a row's does
    <div ref={hairlineRef} data-testid="list-header" data-kind={kind} className="drag-region scroll-hairline @container shrink-0 pr-4 pb-1.5 pl-2">
      {oneRow ? (
        <div data-tight={tight || undefined} className={cn("group/bar flex h-(--pane-bar) min-w-0 items-center pr-1.5 pl-3", tight ? "gap-2" : "gap-3", LIST_BAR_ROOM)}>
          {/* (an open field says where you are in a list too narrow for both; New message is its key's then, or the field's Esc away) */}
          <h1 className={cn("min-w-0 max-w-[40cqw] truncate", LIST_TITLE[kind], tight && (showField ? "@max-[34rem]:sr-only" : review && "@max-[34rem]:max-w-[30cqw]"))} data-testid="list-title">
            {title}
            {accountSuffix}
            {filterSuffix}
          </h1>
          {help}
          {query && (searchMs !== null || searchAll) ? (
            <p className={cn("flex items-center gap-2", tight ? "min-w-0 [&>*]:min-w-0 [&>*]:shrink [&>*]:truncate @max-[46rem]:[&>[data-testid=search-stats]]:sr-only" : "shrink-0")}>
              {stats}
              {searchAll}
            </p>
          ) : review ? (
            <ReviewSwitcher />
          ) : pills && tight && showField ? null : pills ? (
            // what the row leaves is the pills': the controls keep the right edge
            <InboxPills className="flex-1" />
          ) : (
            kind !== "title" && <Subtitle filter={filter} />
          )}
          {/* what the row leaves stays empty: the controls keep the right edge */}
          {!pills && !(tight && showField) && <div className="min-w-0 flex-1" />}
          {filterControl}
          {showField && (
            <div className={tight ? "min-w-28 flex-1" : "w-[clamp(14.5rem,24cqw,20rem)] shrink-0"}>
              <ListSearch />
            </div>
          )}
          <div className="flex shrink-0 items-center gap-2 empty:hidden">{actions}</div>
        </div>
      ) : kind === "title" ? (
        <div className={cn("flex h-(--pane-bar) items-center gap-2 pr-1.5 pl-3", LIST_BAR_ROOM)}>
          <h1 className={cn("min-w-0 truncate", grow, LIST_TITLE.title)} data-testid="list-title">
            {title}
            {accountSuffix}
            {filterSuffix}
          </h1>
          {help}
          {help && <div className="min-w-0 flex-1" />}
          {/* none found: said here, shown by the list */}
          {!underField && stats}
          {filterControl}
          {actions}
        </div>
      ) : (
        <>
          {/* on the reader toolbar's line */}
          <div className={cn("flex h-(--pane-bar) items-center gap-2 pr-1.5 pl-3", LIST_BAR_ROOM)}>
            <h1 className={cn("min-w-0 truncate", grow, LIST_TITLE[kind])} data-testid="list-title">
              {title}
              {accountSuffix}
              {filterSuffix}
            </h1>
            {help}
            {help && <div className="min-w-0 flex-1" />}
            {filterControl}
            <div className="flex shrink-0 items-center gap-0.5 empty:hidden">{actions}</div>
          </div>
          {/* gives way as the list scrolls (at once: moving through a list never animates), unless it says what a search found */}
          {!review && !pills && <div
            // plan 282: Put away's window stays said (the UI rating: it hid on a short window and on scroll)
            data-keep={query || putAway ? true : undefined}
            // on a short window it gives its room to the rows (the counts are the sidebar's too), unless it says what a search found
            className="-mt-1.5 pb-2 pl-3 group-data-scrolled/list:not-data-keep:hidden [@media(max-height:760px)]:not-data-keep:hidden"
          >
            {query && (searchMs !== null || searchAll) ? (
              <p className="flex items-center gap-2">
                {stats}
                {searchAll}
              </p>
            ) : (
              <Subtitle filter={filter} />
            )}
          </div>}
        </>
      )}
      {/* plan 159: Review's switcher on a line of its own under the title, in every header (it never gives way: it's where you are) */}
      {!oneRow && review && !searching && (
        <div className="-mt-1.5 pb-2 pl-3">
          <ReviewSwitcher />
        </div>
      )}
      {!oneRow && showField && <ListSearch />}
      {/* plan 158: the compact title row keeps its title and controls in a search: what it found goes under the field, on its text's line;
          plan 209: 8 px clear of the first result (the header's own 6 and 2 more) */}
      {underField && (
        <p className="flex items-center gap-2 px-3 pt-1.5 pb-0.5">
          {stats}
          {searchAll}
        </p>
      )}
      {/* plans 576, 578: in Split and under a narrow title, the pills on a line of their own, by the list (they never give way: they're where you are) */}
      {!oneRow && pills && <InboxPills className={cn("pb-0.5", showField ? "pt-1.5" : "pt-0.5")} />}
      {!review && !reminders && quick === "chips" && (
        // (by the pills, on their text's line, the title's)
        <div className={cn("mt-1 flex min-w-0 items-center", pills ? "pl-0.5" : "pl-3")}>
          <QuickChips filter={filter} search={query.trim() !== ""} pills={pills} />
        </div>
      )}
    </div>
  );
}

/**
 * Gmail's "select all": ⌘A checks the loaded rows; when the view has more,
 * this offers every thread of it, which the backend then acts on (a scope).
 */
function SelectAllBanner() {
  const loaded = useList((s) => s.items.length);
  const more = useList((s) => s.nextCursor !== null);
  const all = useApp((s) => s.checked.size > 0 && s.checked.size >= loaded);
  const scope = useApp((s) => s.scope);
  const view = useApp((s) => s.view);
  const category = useApp((s) => {
    const name = s.categories.find((c) => c.id === s.categoryId)?.name;
    return folderName(s) ?? (name === undefined ? undefined : categoryScopeName(name, inCategoryArchive(s))) ?? pillScopeName(s);
  });
  const query = useApp((s) => s.query.trim());
  const filter = useApp(activeFilter);
  const show = scope !== null || (all && more && loaded > 0);
  const [count, setCount] = useState<{ key: string; n: number; capped: boolean } | null>(null);
  // plan 238 (Codex code review #1): what the Inbox holds can change under the same list (an account taken out of it):
  // the count is asked again
  const shape = useApp(() => inboxShape.rev);
  const key = show ? `${listKey()}#${shape}` : "";
  useEffect(() => {
    if (!show || count?.key === key) return;
    const scopeNow = currentScope();
    if (!scopeNow) return;
    let alive = true;
    void client.call("threads.scopeCount", { scope: scopeNow }).then((r) => alive && setCount({ key, n: r.count, capped: r.capped }), () => {});
    return () => {
      alive = false;
    };
  }, [show, key]);
  if (!show || (!scope && !currentScope())) return null;
  const label = t("list.scope.quoted", { label: scopeLabel(query || (category ?? viewLabel(view)), filter) });
  const n = count?.key === key ? count : null;
  // its links in the ink: the accent fails AA on the tint in three palettes (contrast.ts)
  return (
    <div data-testid="select-all-banner" className="hairline-b flex shrink-0 flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 bg-tint px-3 py-1.5 text-center text-xs text-muted-foreground">
      {scope ? (
        <>
          <span data-testid="select-all-scope">
            {t("list.selectAll.scopeSelected", { count: scope.count, label: scope.label })}
          </span>
          <Button variant="link-secondary" data-testid="select-all-clear" className="text-xs" onClick={clearSelection}>
            {t("list.selectAll.clear")}
          </Button>
        </>
      ) : (
        <>
          <span>{t("list.selectAll.loadedSelected", { count: loaded })}</span>
          <Button variant="link-secondary" data-testid="select-all-scope-button" disabled={!n || n.capped} className="text-xs" onClick={() => n && selectScope(n.n)}>
            {n ? (n.capped ? t("list.selectAll.capped", { count: n.n, label }) : t("list.selectAll.select", { count: n.n, label })) : t("list.selectAll.pending", { label })}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * A filtered mailbox with nothing unread. Drawn over the empty listbox, not
 * inside it (a button isn't an option); after "Clear filter" focus goes to
 * the header's filter button, which stays.
 */
/** An empty filtered list's title and line, per criterion; a search says what didn't match. */
function emptyCopy(filter: QuickFilter, search: boolean): [string, string] {
  switch (filter) {
    case "unread":
      return search ? [t("list.unreadEmpty.searchTitle"), t("list.unreadEmpty.searchBody")] : [t("list.unreadEmpty.title"), t("list.unreadEmpty.body")];
    case "people":
      return search ? [t("list.filterEmpty.searchTitle"), t("list.filterEmpty.peopleSearchBody")] : [t("list.filterEmpty.peopleTitle"), t("list.filterEmpty.peopleBody")];
    case "waiting":
      return search ? [t("list.filterEmpty.searchTitle"), t("list.filterEmpty.waitingSearchBody")] : [t("list.filterEmpty.waitingTitle"), t("list.filterEmpty.waitingBody")];
    case "attachments":
      return search ? [t("list.filterEmpty.searchTitle"), t("list.filterEmpty.attachmentsSearchBody")] : [t("list.filterEmpty.attachmentsTitle"), t("list.filterEmpty.attachmentsBody")];
    case "starred":
      return search ? [t("list.filterEmpty.searchTitle"), t("list.filterEmpty.starredSearchBody")] : [t("list.filterEmpty.starredTitle"), t("list.filterEmpty.starredBody")];
  }
}

function UnreadEmptyState({ filter }: { filter: QuickFilter }) {
  const query = useApp((s) => s.query.trim());
  const search = query !== "";
  const [title, body] = emptyCopy(filter, search);
  // a search answers under its field, as one with no filter does (plan 158): what to clear, then what a search understands
  return (
    <div className={cn("absolute inset-0 flex flex-col gap-1", search ? "px-5 pt-3" : "items-center justify-center px-8 text-center")} data-testid="unread-empty" data-filter={filter}>
      {!search && <ListFilter className="mb-2 size-7 text-muted-foreground" aria-hidden />}
      <p className={search ? "text-md font-semibold tracking-tight" : "text-lg font-semibold tracking-tight"}>{title}</p>
      <p className="text-xs text-muted-foreground">{body}</p>
      <Button
        data-testid="unread-empty-clear"
        data-empty-action
        variant="secondary"
        size="sm"
        className={cn("mt-3", search && "self-start")}
        onClick={() => {
          setListFilter(undefined);
          // the filter's control stays: the header button, Lumen's first chip, or (plan 395: Sent) the filters' menu
          (unreadFilterButton.current ?? document.querySelector<HTMLElement>("[data-testid=quick-filters] button, [data-testid=filter-menu]"))?.focus();
        }}
      >
        {t("list.unreadEmpty.clear")}
      </Button>
      {search && (
        <div className="-mx-2 mt-4">
          <SearchHelp around={query} onPick={(text) => { typeQuery(text); searchInputRef.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}

/**
 * An empty list has no row to carry its focus (and draws no ring, plan 52): keyboard focus moves to a visible
 * control instead, the empty state's own action first, else the view it is in.
 */
function leaveEmptyList() {
  const visible = (el: HTMLElement | null) => (el && el.checkVisibility?.() !== false && !el.closest("[inert]") ? el : null);
  // (scrolling allowed: a sidebar scrolled past its current view brings it back into sight with the focus). No sidebar row
  // is current during a search (plan 158), so an empty search hands it to the Inbox's
  // (the app's own move, not the user's: an emptied Review's countdown keeps running, plan 192)
  focusQuietly(
    visible(document.querySelector<HTMLElement>("[data-empty-action]")) ??
      visible(document.querySelector<HTMLElement>("#app-sidebar button[data-active]")) ??
      visible(document.querySelector<HTMLElement>("#app-sidebar [data-testid=nav-inbox]")),
    {},
  );
}

const FIRST_MAIL = {
  noAccount: ["list.empty.noAccountTitle", "list.empty.noAccountBody"],
  arriving: ["list.empty.arrivingTitle", "list.empty.arrivingBody"],
  stuck: ["list.empty.stuckTitle", "list.empty.stuckBody"],
} as const;

/** Which empty state the list shows (search answers under its field; the rest are centered: EmptyState, plan 198) */
function ListEmptyState() {
  const query = useApp((s) => s.query);
  const view = useApp((s) => s.view);
  const reminders = useApp((s) => s.reminders);
  const followups = useApp((s) => s.followups);
  const putAway = useApp((s) => s.putAway);
  const review = useApp((s) => s.categories.find((c) => c.id === s.reviewCategoryId));
  const category = useApp((s) => (s.reviewCategoryId === null ? s.categories.find((c) => c.id === s.categoryId) : undefined));
  const previewing = useApp((s) => s.actionPreview !== null);
  const ruleOnly = useActionPreview((s) => s.preview !== null && savesRuleOnly(s.preview));
  const coverage = useCoverageNote();
  const ask = useAskRow(query);
  const pending = useApp(mailAwaited);
  const accountId = useApp((s) => s.accountId);
  const pill = useApp(listPill);
  if (previewing && ruleOnly)
    return <EmptyState title={t("action.rule.emptyTitle")} hint={t("action.rule.emptyBody")} />;
  // plans 159, 192: Review's last one answered: it stays (Undo brings the rows back here), and goes on
  if (review) return <ReviewEmpty key={review.id} category={review} />;
  if (followups)
    return <EmptyState icon={<ListChecks className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t("followups.empty")} hint={t("followups.emptyHint")} />;
  if (putAway)
    return <EmptyState icon={<FolderInput className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t("putAway.empty")} hint={t("putAway.emptyHint")} />;
  if (reminders)
    return <EmptyState icon={<AlarmClock className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t("remind.empty")} hint={t("remind.emptyHint")} />;
  // plan 158: a search that found nothing answers under its field, on the rows' line: what it understands (a row puts the
  // words to use), and what it looks through. Nothing floats in the reader
  if (query)
    return (
      <div className="flex flex-col px-3 pt-3" data-testid="list-empty">
        <p className="px-2 text-md font-semibold tracking-tight [overflow-wrap:anywhere]">{t("list.empty.searchTitle", { query: query.trim() })}</p>
        <div className="mt-3">
          <SearchHelp around={query} onPick={(text) => { typeQuery(text); searchInputRef.current?.focus(); }} ask={ask} />
        </div>
        {coverage && <CoverageNote className="hairline-t mx-2 mt-2 pt-2" />}
      </div>
    );
  // plan 483: a category's Inbox points to its Archived, which says what lands there
  if (category && view === "archive")
    return <EmptyState icon={<Archive className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t("list.empty.categoryArchivedTitle", { category: category.name })} hint={t("list.empty.categoryArchivedBody")} />;
  if (category) return <EmptyState icon={<Inbox className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t("list.empty.categoryTitle", { category: category.name })} hint={t("list.empty.categoryBody")} />;
  if (pending !== null)
    return (
      <EmptyState icon={<Inbox className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t(FIRST_MAIL[pending][0])} hint={t(FIRST_MAIL[pending][1])}>
        {pending === "noAccount" && (
          <Button data-testid="list-add-account" data-empty-action size="sm" className="mt-3" onClick={() => setApp({ dialog: "addAccount" })}>
            {t("account.addTitle")}
          </Button>
        )}
        {/* a plain failure has no pill in the sidebar: what's wrong, per account, is there (Codex's critique #4) */}
        {pending === "stuck" && (
          <Button data-testid="list-account-settings" data-empty-action variant="secondary" size="sm" className="mt-3" onClick={() => openSettings("accounts", accountId)}>
            {t("account.menu.settings")}
          </Button>
        )}
      </EmptyState>
    );
  // plan 576: an empty Newsletters or Promotions pill says what gathers there, never Inbox zero's words
  if (pill === "newsletters" || pill === "promotions")
    return <EmptyState icon={<Inbox className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t(pill === "newsletters" ? "list.empty.newslettersTitle" : "list.empty.promotionsTitle")} hint={t(pill === "newsletters" ? "list.empty.newslettersBody" : "list.empty.promotionsBody")} />;
  return <EmptyState icon={<Inbox className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={view === "inbox" ? t("list.empty.inboxTitle") : t("list.empty.title")} hint={view === "inbox" ? t("list.empty.inboxBody") : t("list.empty.body")} />;
}

/** The list's first page failed: what happened, and a way to ask again (never an empty mailbox's words). */
function ListErrorState() {
  return (
    <EmptyState icon={<Inbox className="mb-2 size-7 text-muted-foreground" aria-hidden />} title={t("list.loadFailed.title")} hint={t("list.loadFailed.body")}>
      <Button data-testid="list-retry" data-empty-action variant="secondary" size="sm" className="mt-3" onClick={retryList}>
        {t("common.retry")}
      </Button>
    </EmptyState>
  );
}

/** a wait shorter than this shows an empty pane, not the skeleton: another mailbox's rows answer in a frame or two */
const SKELETON_AFTER_MS = 150;

/** The rows' placeholder while a list's first page is on its way, only once the wait is long enough to notice. */
function ListSkeleton({ lead }: { lead: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), SKELETON_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <div data-testid="list-skeleton" className="space-y-3 p-4" style={lead ? { marginTop: lead } : undefined}>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="space-y-1.5">
          <Skeleton shape="text" className="w-1/3" />
          <Skeleton shape="text" className="w-5/6" />
        </div>
      ))}
    </div>
  );
}

/** plan 472: what inside a row isn't aiming at it */
const NOT_AIM = "[data-row-control], [data-testid=row-include-avatar], button, a, input";

/**
 * Plan 472: in Split, what an action on the open conversation would open (`stepPast`'s successor), warmed even past the
 * screen's edge. Its travel is noted after the move, so it's read once the move is done; What matters has its own way on.
 */
function warmSuccessor(): void {
  queueMicrotask(() => {
    const { selectedId, today } = getApp();
    warmAfter(readerShown() && !today && selectedId !== null && selectedId !== 0 ? (successorOf(selectedId)?.id ?? null) : null);
  });
}

export function ThreadList() {
  renderProbe("ThreadList");
  const items = useList((s) => s.items);
  // plan 161: a preview still finding, with no row yet, is loading: its skeleton, never an empty state, and its focus stays
  const inPreview = useApp((s) => s.actionPreview !== null);
  const scanning = useActionPreview((s) => s.preview?.scanning === true);
  const loading = useList((s) => s.loading) || (inPreview && scanning && items.length === 0);
  const itemsKey = useList((s) => s.itemsKey);
  // a first page that failed: no rows to show, and not an empty mailbox either
  const failed = useList((s) => s.error !== null && s.itemsKey !== s.key);
  // plan 197: Review went on to another category: once its rows are in, they settle into place (in place of the last
  // category's: no fade, which would flash)
  const reviewing = useApp((s) => s.reviewCategoryId);
  useLayoutEffect(() => {
    if (reviewing === null || loading || itemsKey !== listKey()) return;
    if (takeReviewArrival(reviewing, items.length)) arrive(document.querySelector('[data-keep-scroll="list"]'), { inPlace: true });
  }, [itemsKey, reviewing, loading, items.length]);
  // plan 187: the rows' shape is the painted appearance's (a change keeps the first row on screen: applyAppearance)
  const compact = useAppearance((s) => s.density === "compact");
  const previewSetting = useAppearance((s) => s.previewLines);
  const composing = useApp((s) => s.compose !== null);
  // results can span accounts: any search (it looks everywhere), or a mailbox of every account
  // (never in List: plan 590, the owner)
  const list = useAppearance((s) => s.layout === "list");
  const showAccount = useApp((s) => !list && (s.accountId === null || (s.query.trim() !== "" && s.reviewCategoryId === null)) && s.accounts.length > 1);
  // plan 22: no sender icons in spam (no request to a spammer's site, no borrowed logo on a phish), the view or a search in it
  const iconsHere = useApp((s) => iconsAllowed(s.view, s.query));
  // and the rows on screen allow them too (leaving Spam, its rows stay until the new ones arrive)
  const icons = iconsHere && iconsAllowedForList(itemsKey);
  const filter = useApp(activeFilter);
  const searching = useApp((s) => s.query.trim() !== "" && s.reviewCategoryId === null);
  const coverage = useCoverageNote();
  const design = useDesign();
  // plan 24: List's rows are one line, at every width (plan 590, the owner: opening one beside them changes none)
  const wide = list;
  const [room, setRoom] = useState<HeaderRoom>(0);
  // plan 158: the search these rows answer, not what's being typed by now (the row height and marks change with the rows they're for)
  const resultsOf = searchOfKey(itemsKey);
  // plan 285: in Follow-ups a row the sidebar counts says Late; read from the rows on screen (leaving or arriving, the old
  // list's rows keep theirs until the new ones come)
  const lateTags = followupsOfKey(itemsKey);
  const layout = design.variants.row;
  // List has no pane to say a row is checked: its bar comes with the first (one conversation, as with x)
  const many = useApp((s) => s.scope !== null || s.checked.size >= (list ? 1 : 2));
  const previewing = useApp((s) => s.actionPreview !== null);
  // plan 80: a category's Review list, whose rows answer its suggestions
  const review = useApp((s) => s.reviewCategoryId);
  // plan 187: where the preview's line says why a row is there, it stays
  // plan 282: Put away's rows say why they're there in the preview's place, whatever the preview setting
  const putAway = useApp((s) => s.putAway);
  const lines = previewLinesFor(previewSetting, { review: review !== null, results: !!resultsOf, previewing, explained: putAway });
  const height = rowHeight(design, { compact, wide, results: !!resultsOf, lines });
  const parentRef = useRef<HTMLDivElement>(null);
  // a Tab stop only with rows to carry the focus (a loading skeleton has none); handed on only once truly empty
  const empty = !loading && items.length === 0;
  // (every loaded row gone and a page to come: the rows keep it for that page's)
  const paging = useList((s) => s.nextCursor !== null);
  const emptied = empty && !paging;
  useEffect(() => {
    if (emptied && document.activeElement === parentRef.current) leaveEmptyList();
  }, [emptied]);
  const anchorRef = useRef<(() => (() => void) | void) | null>(null);
  const roomRef = useRef<HeaderRoom>(0);
  const headerRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);

  // With List's list alone, the docked snackbar sits over the last rows: the list keeps room below them (scroll room, no row
  // moves), and j/k stop above it; so does the pinned draft (plan 115). Beside a reader they're over that, never the rows
  // (plans 158, 590)
  const page = usePage();
  const over = list && page === "list";
  // plan 573: List's selection bar floats at the same foot, the toast on it
  const barInset = useSelectionDock((s) => s.inset);
  const toastRoom = toastFoot(useSnack((s) => (over ? s.inset : 0)), barInset);
  const askOver = usePinnedAsk((s) => (!over && s.overList ? s.inset : 0));
  const dock = pinnedOver(toastRoom, Math.max(usePinnedInset(over), askOver, barInset));
  const getItemKey = useCallback((i: number) => items[i]!.id, [items]);
  // plans 87, 179: the Inbox's top, Pinned then Reminders, then the rest of the Inbox, each under its heading
  // (the top and its count are published with the rows they came with: read beside them)
  // plan 282: Put away's sections, Needs a look and each day, from the placements the rows came with
  const placed = usePutAway((s) => s.byThread);
  const returned = usePutAway((s) => s.returned);
  // plan 282: under Put away's last row, that Gmail and Outlook keep their own sorting out of the Inbox too (an account
  // that keeps it apart), once every row is in
  const hasMore = useList((s) => s.nextCursor !== null);
  const footer = useApp((s) => s.putAway && s.accounts.some(separatesTabs)) && !hasMore ? PUT_AWAY_FOOTER : 0;
  const sections = useMemo(() => (putAway ? { ...putAwaySections(items, placed), total: null } : { ...topSections(items, inboxTop), total: inboxTop.total }), [items, putAway, placed]);
  const { top, pinned: pinnedTop } = sections;
  // (what the pins and reminders lead, plan 578: Important, whose count it says; never another pill)
  const restName = useApp(pillScopeName);
  // plan 158: the rule offer is the list's first item: room above the first row, and it goes up with them
  const learned = useLearnedProposal();
  // plan 159: as tall as it's laid out (it wraps rather than cutting the rule)
  // plan 282: the Inbox's line about Put away goes first: one line above the rows at a time
  const notice = usePutAwayNotice();
  const lead = notice.shown ? notice.height : learned.proposal && !previewing ? learned.height : 0;
  const leadRef = useRef(lead);
  leadRef.current = lead;
  // every heading the rows have, by the row each stands above (the top's sections)
  const headingsKey = sections.headings.map((h) => h.at).join();
  const headingAt = useMemo(() => new Set(headingsKey ? headingsKey.split(",").map(Number) : []), [headingsKey]);
  const label = INBOX_LABEL;
  // (read by the design switch's anchor, before and after the new heights)
  const spacingRef = useRef<Omit<RowSpacing, "lead">>({ label, groups: [] });
  spacingRef.current = { label, groups: [...headingAt] };
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    // plan 145: a section's heading is space under the row before it, or above the first
    estimateSize: (i) => height + (headingAt.has(i + 1) ? label : 0),
    paddingStart: lead + (headingAt.has(0) ? label : 0),
    overscan: 10,
    getItemKey,
    paddingEnd: dock + footer,
    scrollPaddingEnd: dock,
  });

  // the top came or went (or grew), or the offer above it: positions recomputed before paint
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [headingAt, label, lead]);
  // the offer came or went while the list was scrolled: what's on screen stays where it is (at the top, it's the first item arriving)
  const shownLead = useRef(lead);
  // the offset as last scrolled: by the time the change is laid out, a shorter list has already clamped the element's own (at its end)
  const lastTop = useRef(0);
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const read = () => (lastTop.current = el.scrollTop);
    el.addEventListener("scroll", read, { passive: true });
    return () => el.removeEventListener("scroll", read);
  }, []);
  useLayoutEffect(() => {
    const d = lead - shownLead.current;
    shownLead.current = lead;
    const el = parentRef.current;
    if (d && el && lastTop.current > 0) el.scrollTop = lastTop.current + d;
  }, [lead]);

  // a new row height (design or density): every position is recomputed before paint
  const measuredHeight = useRef(height);
  useLayoutEffect(() => {
    if (measuredHeight.current === height) return;
    measuredHeight.current = height;
    virtualizer.measure();
  }, [height]);

  // a design switch keeps the first visible row where it was on screen, and the open thread in view if it was (plan 15, R3)
  useEffect(() => {
    const capture = () => {
        const el = parentRef.current;
        const rows = useList.getState().items;
        if (!el || rows.length === 0) return;
        const oldH = measuredHeight.current;
        // the offer above the rows, the Reminders label and gap and the Inbox's headings keep their heights whatever the rows'
        // (plan 174): only the rows themselves scale
        const spacing = (): RowSpacing => ({ lead: leadRef.current, ...spacingRef.current });
        const was = spacing();
        const y = el.scrollTop;
        // the first row on screen (above the first row, that one: what arrives above it stays out of view)
        const anchor = anchorAt(y, rows.length, oldH, was);
        const id = getApp().selectedId;
        const sel = id === null ? undefined : useList.getState().index.get(id);
        const selVisible = sel !== undefined && rowStart(sel, oldH, was) < el.scrollTop + el.clientHeight && rowStart(sel, oldH, was) + oldH > el.scrollTop;
        const anchorId = rows[anchor.index]!.id;
        // (whether it scrolled: plan 271's slide stops then, the rows on screen not having moved)
        return () => {
          const i = useList.getState().index.get(anchorId);
          if (i === undefined) return false;
          const at = el.scrollTop;
          const h = measuredHeight.current;
          const now = spacing();
          el.scrollTop = anchoredOffset({ index: i, into: anchor.into }, oldH, h, now);
          // where the open thread is now (rows may have arrived above it since the capture)
          const sel = id === null ? undefined : useList.getState().index.get(id);
          // the open thread was on screen: if the new heights carried it out of view, it comes back (set directly: the
          // virtualizer's own scroll would land on positions measured before this switch)
          if (selVisible && sel !== undefined) {
            const top = rowStart(sel, h, now);
            const bottom = el.scrollTop + el.clientHeight - listInset();
            if (top + h <= el.scrollTop) el.scrollTop = top;
            else if (top >= bottom) el.scrollTop = top + h - (el.clientHeight - listInset());
          }
          return el.scrollTop !== at;
        };
    };
    // the same capture keeps the first row through a switch to or from one-line rows (plan 24)
    anchorRef.current = capture;
    listAnchor.capture = capture;
    listAnchor.scrolled = () => (parentRef.current?.scrollTop ?? 0) > 0;
    listAnchor.firstVisible = () => {
      const el = parentRef.current;
      const rows = useList.getState().items;
      return el && rows.length ? (rows[Math.min(rows.length - 1, Math.floor(Math.max(0, el.scrollTop - leadRef.current) / measuredHeight.current))]?.id ?? null) : null;
    };
    // plan 158: where a mailbox was left, and back there (or to the top) when it shows again
    listAnchor.scrollAt = () => {
      const el = parentRef.current;
      const rows = useList.getState().items;
      // (scrolled only into the offer above the rows is the top)
      if (!el || rows.length === 0 || el.scrollTop <= leadRef.current) return null;
      const h = measuredHeight.current;
      const y = el.scrollTop - leadRef.current;
      const first = Math.min(rows.length - 1, Math.floor(y / h));
      return { id: rows[first]!.id, into: y / h - first };
    };
    listAnchor.scrollTo = (at) => {
      const i = at ? useList.getState().index.get(at.id) : undefined;
      // through the virtualizer: a scrollToIndex of the last list's (j, then Esc) may still be settling, and this replaces it
      virtualizer.scrollToOffset(at && i !== undefined ? leadRef.current + (i + at.into) * measuredHeight.current : 0);
    };
    // plan 195: new mail at the top arrives here (the store asks; this list draws the rows); plan 352: it slides in
    const arrival = { on: () => motionNow() > 0, arm: () => armReflow(), play: arriveRows, stop: () => stopReflow(), hold: holdRows, slide: slideIn };
    Object.assign(listArrival, arrival);
    const off = registerDesignAnchor(capture);
    return () => {
      off();
      if (listAnchor.capture === capture) listAnchor.capture = listAnchor.firstVisible = listAnchor.scrolled = listAnchor.scrollAt = listAnchor.scrollTo = undefined;
      if (listArrival.on === arrival.on) listArrival.on = listArrival.arm = listArrival.play = listArrival.stop = listArrival.hold = listArrival.slide = undefined;
    };
  }, [virtualizer]);

  // the header's shape by its room: the switch keeps the cursor's row where it is on screen, when it's in view (plan 590: what
  // was clicked stays under the pointer as the list makes room, and Close puts the list back), else the first visible row
  useLayoutEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const read = () => {
      const next = nextRoom(roomRef.current, el.clientWidth);
      if (next === roomRef.current) return;
      if (searchIme.composing && searchInputRef.current === document.activeElement) return;
      const restore = holdCursorRow(el, () => ({ height: measuredHeight.current, spacing: { lead: leadRef.current, ...spacingRef.current } })) ?? anchorRef.current?.();
      const typing = searchInputRef.current === document.activeElement ? searchInputRef.current : null;
      // (one being typed in keeps the keys and the caret, whichever header it's in)
      const caret = typing && ([typing.selectionStart, typing.selectionEnd] as const);
      roomRef.current = next;
      flushSync(() => {
        setRoom(next);
        // behind its button from here, unless it's in use (being typed in, or what the list shows: emptied, it stays)
        if (next === 1) useSearchOpen.setState({ open: typing !== null || getApp().query !== "" });
      });
      restore?.();
      // (the scroll's own event comes a frame later: the rows where it landed are drawn now, before the paint, never a blank one)
      el.dispatchEvent(new Event("scroll"));
      if (caret && searchInputRef.current !== typing) {
        searchInputRef.current?.focus({ preventScroll: true });
        searchInputRef.current?.setSelectionRange(...caret);
      }
    };
    read();
    searchIme.ended = read;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => {
      searchIme.ended = undefined;
      ro.disconnect();
    };
  }, []);

  // the dock came up over the open thread's row, or the toast's room grew over it: it moves up into view, once (after the
  // padded spacer is in). Only a row that was in view: one the user had scrolled away stays where they left it (Codex review)
  const lastToastRoom = useRef(0);
  const lastBar = useRef({ inset: 0, cameAt: Number.NEGATIVE_INFINITY });
  useEffect(() => {
    // plan 573: a click that checks a row moves none, wherever the cursor was; a key's (x on the last row) shows its row
    const now = performance.now();
    const cameAt = barInset > lastBar.current.inset ? now : lastBar.current.cameAt;
    lastBar.current = { inset: barInset, cameAt };
    const grew = Math.max(0, toastRoom - lastToastRoom.current);
    lastToastRoom.current = toastRoom;
    // (nor when a pinned draft or answer then rises onto the bar, its own updates just after the bar's)
    if (barInset > 0 && now - cameAt < BAR_SETTLES_MS && !openedByKey()) return;
    const el = parentRef.current;
    const id = getApp().selectedId;
    const i = id === null ? undefined : useList.getState().index.get(id);
    if ((!dock && !toastRoom) || !el || i === undefined) return;
    const row = virtualizer.measurementsCache[i];
    const bottom = el.scrollTop + el.clientHeight;
    // where the viewport ended before the toast's room grew
    const before = bottom + grew;
    if (row && row.start < before && row.end > el.scrollTop && row.end > bottom - dock) virtualizer.scrollToIndex(i, { align: "auto" });
  }, [dock, toastRoom, barInset]);

  useEffect(() => {
    const [root, sentinel, header, section] = [parentRef.current, sentinelRef.current, headerRef.current, sectionRef.current];
    if (!root || !sentinel) return;
    // the header's hairline, and (on the section, for the header and the banner under it) what gives way to the list
    const offs = [header && installScrollHairline(root, sentinel, header), section && installScrollHairline(root, sentinel, section)];
    return () => offs.forEach((off) => off?.());
  }, []);

  // drag rows onto sidebar categories: one delegated listener on the listbox
  useEffect(() => (parentRef.current ? installDragController(parentRef.current) : undefined), []);

  // plan 158: the cursor moved by keys keeps a row of look-ahead each way, so the next row always shows (never the
  // cursor pinned against the edge or the draft dock)
  useEffect(() => {
    listScroller.scrollToIndex = (i) => {
      const el = parentRef.current;
      const rows = virtualizer.measurementsCache;
      if (!el || !rows[i]) return virtualizer.scrollToIndex(i, { align: "auto" });
      const at = rows[i]!, after = rows[Math.min(i + 1, rows.length - 1)]!, before = rows[Math.max(i - 1, 0)]!;
      const room = el.clientHeight - (virtualizer.options.scrollPaddingEnd ?? 0);
      const bottom = el.scrollTop + room;
      // the cursor's own row first: where a row of look-ahead doesn't fit with it (a tall pinned card), only it shows whole
      if (after.end > bottom) virtualizer.scrollToIndex(after.end - at.start <= room ? after.index : i, { align: "end" });
      else if (before.start < el.scrollTop) virtualizer.scrollToIndex(at.end - before.start <= room ? before.index : i, { align: "start" });
    };
  }, [virtualizer]);

  // Selection changes update the attribute directly without rendering the list.
  useEffect(() => useApp.subscribe((s, prev) => {
    // plan 158: among several selected, j/k's cursor needs a mark of its own (the rows all look alike); a click needs none
    const several = s.scope !== null || s.checked.size >= 2;
    if (!several) delete sectionRef.current?.dataset.keyed;
    if (s.selectedId === prev.selectedId) return;
    pointListCursor(parentRef.current, s.selectedId);
    warmSuccessor();
    if (several && !pressing.current && sectionRef.current) sectionRef.current.dataset.keyed = "";
  }), []);

  // the filter toggled (the same mailbox and query otherwise): the open thread, kept, comes into view
  const shownKey = useRef(itemsKey);
  useEffect(() => {
    const was = shownKey.current;
    shownKey.current = itemsKey;
    if (!was || !itemsKey || was === itemsKey) return;
    const [a, b] = [JSON.parse(was) as unknown[], JSON.parse(itemsKey) as unknown[]];
    // [view, account, category, review, filter, query]: only the filter differs
    if (a[4] === b[4] || JSON.stringify([...a.slice(0, 4), a[5]]) !== JSON.stringify([...b.slice(0, 4), b[5]])) return;
    const i = useList.getState().index.get(getApp().selectedId ?? -1);
    if (i !== undefined) virtualizer.scrollToIndex(i, { align: "auto" });
  }, [itemsKey]);

  const virtualItems = virtualizer.getVirtualItems();
  // plan 221: the rows on screen (not the overscan) are warmed once the list rests, so a click opens from the cache
  const onScreen = virtualizer.range, scrolling = virtualizer.isScrolling;
  const screenFrom = onScreen?.startIndex ?? 0, screenTo = onScreen?.endIndex ?? -1;
  // (again when the layout changes, or List's reader opens: a list alone warmed nothing, on the same rows)
  useEffect(() => {
    warmOnScreen(items.slice(screenFrom, screenTo + 1).map((t) => t.id), scrolling);
  }, [items, screenFrom, screenTo, scrolling, over]);
  // another list: the keyboard's next were the last one's (Codex review)
  useEffect(() => warmNext([]), [itemsKey]);
  useEffect(warmSuccessor, [items, over]);
  // plan 472: something opening beside the list ends any aim at its rows, queued or waiting (Codex review #2): they move
  useEffect(() => {
    if (page !== "list") warmPointer(null);
  }, [page]);
  useEffect(() => warmNothing, []);
  // plan 472: the row the mouse rests on, or presses in List (where the click opens), is warmed ahead of the click
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const rowOf = (e: PointerEvent): number | null => {
      const target = e.target instanceof Element ? e.target : null;
      // a row's own controls (its check, a code's copy) open nothing
      if (!target || target.closest(NOT_AIM)) return null;
      const id = Number(target.closest<HTMLElement>("[data-thread-id]")?.dataset.threadId);
      return Number.isSafeInteger(id) && id > 0 ? id : null;
    };
    // a mouse or a pen (touch has no hover; a made-up event has no type). Nothing else in this document dispatches
    // pointer events: mail renders in its own sandboxed frames
    const aiming = (e: PointerEvent) => e.pointerType === "mouse" || e.pointerType === "pen";
    const onMove = (e: PointerEvent) => {
      // a held button is a press or a drag on its way; a row moving under a still pointer isn't aim
      if (!aiming(e) || e.buttons !== 0 || (e.movementX === 0 && e.movementY === 0)) return;
      warmPointer(rowOf(e));
    };
    const onDown = (e: PointerEvent) => {
      if (!aiming(e)) return;
      // List's plain press: the click that ends it opens. Any other press (a range, a toggle, a menu, Split's own) ends the aim
      const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && listLayout();
      warmPointer(plain ? rowOf(e) : null, true);
    };
    const off = () => warmPointer(null);
    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerdown", onDown, { passive: true });
    el.addEventListener("pointerleave", off, { passive: true });
    window.addEventListener("blur", off);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerleave", off);
      window.removeEventListener("blur", off);
      off();
    };
  }, []);
  // plan 188: how many rows the list has, on each mounted option (-1: more pages to come): written, not rendered, so a page
  // that arrives re-renders no row for it (a row's own position is its prop: it changes with its offset anyway)
  const setSize = useList((s) => (s.nextCursor !== null ? -1 : s.items.length));
  const firstShown = virtualItems[0]?.index, shownCount = virtualItems.length;
  useLayoutEffect(() => {
    parentRef.current?.querySelectorAll("[role=option]").forEach((o) => o.setAttribute("aria-setsize", String(setSize)));
  }, [setSize, items, firstShown, shownCount]);
  const showRow = useCallback((id: number) => {
    const i = useList.getState().index.get(id);
    if (i !== undefined) listScroller.scrollToIndex?.(i);
  }, []);
  useLayoutEffect(() => {
    pointListCursor(parentRef.current, getApp().selectedId);
  }, [virtualItems]);
  // for rows that don't show why they matched, the sentence that does
  const match = useMemo(() => (resultsOf ? rowMatchOf(resultsOf) : null), [resultsOf]);
  useEffect(() => {
    wantExcerpts(resultsOf, match, virtualItems.flatMap((v) => items[v.index] ?? []));
  }, [match, virtualItems, items]);
  const last = virtualItems[virtualItems.length - 1];
  // a new list (itemsKey) asks too: one that arrives while the old one sat at its end has the same length and last row
  useEffect(() => {
    if (last && last.index >= items.length - 40) void loadMore();
  }, [last?.index, items.length, itemsKey]);

  return (
    <section ref={sectionRef} className="group/list relative flex h-full min-h-0 flex-col bg-(--pane-list-fill)" data-testid="thread-list" data-results-for={itemsKey || undefined} data-composing={composing || undefined} data-many={many || undefined}
      onPointerDownCapture={() => {
        pressing.current = true;
        delete sectionRef.current?.dataset.keyed;
      }}
      onPointerUpCapture={() => (pressing.current = false)}
    >
      {previewing ? (
        <ActionPreviewHeader />
      ) : (
        <>
          <Header hairlineRef={headerRef} room={list ? room : 0} />
          <ReportRow />
          <ForwardQuestion />
          <ForwardSyncNotices />
          <MainDevicesNotices />
          {DesktopBanner && <DesktopBanner />}
        </>
      )}
      {!previewing && <SelectAllBanner />}
      {/* plan 175: whatever's written and not sent, one row over the rows; nothing with the results that isn't one (plan 158) */}
      {!previewing && !searching && <DraftsStrip />}
      {/* the listbox is one Tab stop and restores focus when a page closes */}
      {/* the list's scroll timeline reaches what lies over it from outside (globals.css, data-scroll-follow) */}
      <div className="relative flex min-h-0 flex-1 flex-col [timeline-scope:--list-scroll]">
      <LearnedSource />
      <PutAwaySource />
      {notice.shown ? <PutAwayNotice scroller={parentRef} /> : learned.proposal && lead > 0 && <LearnedBanner proposal={learned.proposal} scroller={parentRef} />}
      <ThreadMenu>
      <div ref={parentRef} data-keep-scroll="list" role={items.length > 0 ? "listbox" : "group"} aria-busy={loading || undefined} tabIndex={items.length > 0 ? 0 : -1} onFocus={(e) => emptied && e.target === e.currentTarget && leaveEmptyList()} aria-label={t("list.label")} aria-multiselectable={items.length > 0 ? true : undefined} className="@container/rows relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none [contain:strict] [scroll-timeline:--list-scroll_y]" style={toastRoom ? { marginBottom: toastRoom } : undefined}>
        <div ref={sentinelRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px" />
        {loading && items.length === 0 ? (
          <ListSkeleton lead={lead} />
        ) : items.length === 0 ? (
          failed ? <ListErrorState /> : !filter && <ListEmptyState />
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {/* plans 87, 179: each of the Inbox's headings above its first row */}
            {sections.headings.map((h) => (
              <TopHeading
                key={`${h.kind}-${h.at}`}
                kind={h.kind}
                top={(virtualizer.measurementsCache[h.at]?.start ?? lead + INBOX_LABEL) - INBOX_LABEL}
                hint={h.hint}
                name={h.label ?? (h.kind === "pinned" ? t("list.pinned") : h.kind === "reminders" ? t("view.reminders") : (restName ?? t("view.inbox")))}
                count={h.count !== undefined ? (h.count === null ? null : formatNumber(h.count)) : h.kind === "pinned" ? formatNumber(pinnedTop) : h.kind === "reminders" ? formatNumber(top - pinnedTop) : sections.total ? `${formatNumber(sections.total.n)}${sections.total.capped ? "+" : ""}` : null}
              />
            ))}
            {footer > 0 && (
              <p data-testid="put-away-footer" className="absolute inset-x-0 px-5 pt-4 text-xs text-muted-foreground" style={{ top: virtualizer.getTotalSize() - dock - footer, height: footer }}>
                {t("putAway.footer")}
              </p>
            )}
            {virtualItems.map((v) => (
              <ThreadRow key={v.key} thread={items[v.index]!} top={v.start} height={height} compact={compact} wide={wide} showAccount={showAccount} icons={icons} layout={layout} review={review} pinnedTop={v.index < pinnedTop} reminderTop={v.index >= pinnedTop && v.index < top} match={match} lines={lines} inList={list} position={v.index + 1} lateTags={lateTags} placed={putAway ? placed.get(items[v.index]!.id) : undefined} returned={putAway ? returned.get(items[v.index]!.id) : undefined} />
            ))}
          </div>
        )}
      </div>
      </ThreadMenu>
      {/* plan 158: the Review rows' answers as buttons, outside the listbox (a row is an option, which holds none) */}
      {review !== null && items.length > 0 && <ReviewButtons scroller={parentRef} show={showRow} tick={`${itemsKey}|${virtualItems.map((v) => v.key).join()}|${virtualizer.scrollOffset}|${virtualItems.length}|${virtualItems[0]?.index}|${items.length}|${virtualizer.getTotalSize()}|${height}|${wide}|${virtualizer.scrollRect?.width}|${virtualizer.scrollRect?.height}`} />}
      {review !== null && <ReviewAlwaysMenu />}
      {filter && !loading && !failed && items.length === 0 && itemsKey === listKey() && <UnreadEmptyState filter={filter} />}
      {coverage && items.length > 0 && <CoverageNote className="pointer-events-none absolute inset-x-0 px-5 pt-3" style={{ top: virtualizer.getTotalSize() }} />}
      </div>
      {/* List's selection keeps its actions at the foot of the list, by the rows (plan 573), one open beside it or not; no row
          moves for them (plan 158) */}
      {list && many && !previewing && <SelectionDock />}
    </section>
  );
}
