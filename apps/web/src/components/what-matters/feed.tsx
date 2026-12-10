import { useVirtualizer } from "@tanstack/react-virtual";
import { DIGEST_ROW_ID, showsFinished, todayBadge, type FeedRowId, type ThreadSummary, type TodayItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Skeleton } from "@terno/ui/components/skeleton";
import { CalendarClock, Check, ChevronDown, Newspaper, Sun } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { TodayTask } from "~/lib/dated";
import { useDesign } from "~/lib/design";
import { listDate } from "~/lib/format";
import { LIST_TITLE } from "~/lib/list-title";
import { installScrollHairline } from "~/lib/scroll-hairline";
import { pressRow, releaseRow } from "~/lib/select";
import { arrive, leaveCopy, reflowing } from "~/lib/flash";
import { installFeedMoves, slotComes, slotGoes } from "~/lib/feed-moves";
import { historySentence, historyWhen, todaySentence, todayWhen, type TodayTone } from "~/lib/today-sentence";
import { feedScroller, placeFeedKeys } from "~/lib/feed-focus";
import { closeFeedConversation } from "~/lib/feed-pane";
import { listLayout } from "~/lib/page";
import { renderProbe } from "~/lib/render-probe";
import { getApp, useApp } from "~/state/app";
import { listAnchor, loadMore, useList } from "~/state/list";
import { comingBucket, digestLabel, feedRow, openFeedRow, setComingUpOpen, useFeedRow, useToday, type FeedRow } from "~/state/today";
import { EmptyState } from "../empty-state";
import { listScroller } from "~/lib/list-scroller";
import { ThreadMenu } from "../thread-menu";
import { saveFinished, WhatMattersOptions } from "./options";
import { DoneButton, LaterButton } from "./task-menus";
import { SenderAvatar } from "../sender-avatar";
import { TodayLine } from "./today-line";
import { ClearSky } from "./clear-sky";

/** The feed's rows, what Coming up's disclosure shows more of (its rows join the feed there: no panel of its own) */
export const FEED_ROWS_ID = "wm-feed-rows";

/**
 * Plan 204's briefing, which the owner made What matters' only view (plan 210), as plan 324's calm list: a feed drawn from
 * Today's rows (plan 210, iteration 2: a row per item, each by its own id, held rows and the digest's in their places),
 * their conversations the list's (`useList`: once each, for what acts on conversations and pages the history), so j/k, D,
 * the right-click menu, Done's Undo and a reload work on rows. No headings: one list in the groups' order (Missed, Today,
 * Waiting on you, the days ahead), one plain sentence an item led by its tile, when at its end, the whole item opening its
 * conversation in the reader beside it (app.tsx). Under the open part and the automated row, the pills: Coming up and
 * Earlier (the history, newest first, paged in as the feed nears its end), each opening its rows below them.
 */

type Drawn =
  | { type: "item"; key: string; row: FeedRow }
  /** `centred`: the open part's only entry under the horizon (the owner: a short line alone on the left looked lost) */
  | { type: "digest"; key: string; row: FeedRow; centred: boolean }
  /** plan 324: Coming up's and Earlier's pills, after the open part and the digest, before what they open; centred with it */
  | { type: "pills"; key: string; centred: boolean }
  /** plan 222: nothing needs you, above what's ahead and Earlier; not an item (no keys land on it) */
  | { type: "clear"; key: string };

/** Plan 324: the pills' entry, one per feed, its key stable whatever's under it. */
const PILLS_KEY = "pills";

/**
 * Plan 324: a pill just pressed open (`which`): once its own rows are drawn under the pills, a few of them come into view
 * (Codex code review, 5: Earlier's, not Coming up's above them). The next answer settles it either way, rows or none.
 */
const opening: { which: "coming" | "earlier" | null } = { which: null };
/** Plan 324 (Codex code review, 6): the pill that had the focus when pressed, to have it again once the feed is redrawn. */
const pillFocus: { which: "coming" | "earlier" | null } = { which: null };
const opensHere = (which: "coming" | "earlier", d: Drawn) => d.type === "item" && (which === "earlier" ? d.row.group === "history" : comingBucket(d.row.group) !== null);

/**
 * The rows in order and the digest's, no headings (plan 324). The pills after the open part and the automated row, before
 * Coming up's rows (while it's open, plan 210, iteration 4) and the history: what they open draws below them, so opening
 * one never moves them. Always drawn (Earlier is always offered). Plan 222: a clear What matters (`clear`) heads it with
 * its horizon; when nothing else is open, the automated row and the pills are centred under it, as the empty feed's pills
 * are (what opens below them stays on the column's edge, so opening one still never moves them).
 */
export function drawn(rows: readonly FeedRow[], clear: boolean): Drawn[] {
  const out: Drawn[] = clear ? [{ type: "clear", key: "clear" }] : [];
  let prev: FeedRow["group"];
  let placed = false;
  // only the horizon (and the digest) above the pills so far
  let alone = clear;
  for (const row of rows) {
    if (row.threadId === DIGEST_ROW_ID) {
      out.push({ type: "digest", key: row.id, row, centred: alone && !placed });
      continue;
    }
    // (a held row keeps its group, else the one above it)
    const kind = row.group ?? prev;
    prev = kind;
    if (!placed && (comingBucket(kind) !== null || kind === "history")) {
      out.push({ type: "pills", key: PILLS_KEY, centred: alone });
      placed = true;
    }
    if (!placed) alone = false;
    out.push({ type: "item", key: row.id, row });
  }
  if (!placed) out.push({ type: "pills", key: PILLS_KEY, centred: alone });
  return out;
}

/**
 * Opens the row's conversation beside the feed (List: as its page), as a click on a list's row does; on the row already
 * open beside it, puts it away again, as Esc does (the owner: one toggle). Plan 210 (iteration 2): another row of the
 * conversation already open only moves the reader's line to its item, nothing reopened.
 */
function openItem(row: FeedRow): void {
  const open = useFeedRow.getState().opened === row.id && getApp().selectedId === row.threadId;
  if (open && closeFeedConversation()) return;
  openFeedRow(row.id);
  if (getApp().selectedId === row.threadId && !listLayout()) return;
  pressRow(row.threadId, { meta: false, ctrl: false, shift: false });
  releaseRow(row.threadId);
}

/**
 * Who an item is from, as the feed says it: a promise's person (you sent its last message); a dated item's own sender, from
 * its message (plan 210, iteration 3: not the conversation's latest, "Gary" on Lakeshore's premium); else the sender.
 */
const senderOf = (thread: ThreadSummary, task: TodayTask | undefined, entry: TodayItem | undefined): string =>
  task?.kind === "promise" && task.person ? task.person.name : entry?.from ? entry.from.name || entry.from.email : thread.fromName || thread.fromEmail;

/**
 * Who an item is about, said to a screen reader and in its title (the tile shows their face): whom a promise of yours was
 * made to, else `senderOf`'s.
 */
export const itemWho = (thread: ThreadSummary, task: TodayTask | undefined, entry: TodayItem | undefined): string =>
  task?.kind === "promise" && task.person ? t("whatMatters.to", { name: task.person.name }) : senderOf(thread, task, entry);

/**
 * Whose face leads an item's second line (the owner, 2026-11-18): the one it names, `senderOf`'s. Their icon as the list
 * shows it (plan 22: never on spam). Plan 158's `person` (their photo or initials, never their company's logo): the one you
 * promised something to is a person; another sender is one when the list knows it of the conversation's sender.
 */
export const faceOf = (thread: ThreadSummary, task: TodayTask | undefined, entry: TodayItem | undefined): Face => {
  const icon = !thread.inSpam && !thread.hasSpam && !thread.spamHeld;
  const own = (email: string) => email.toLowerCase() === thread.fromEmail.toLowerCase() && thread.person === true;
  if (task?.kind === "promise" && task.person) return { name: task.person.name, email: task.person.email, icon, person: true };
  if (entry?.from) return { name: entry.from.name, email: entry.from.email, icon, person: own(entry.from.email) };
  return { name: thread.fromName, email: thread.fromEmail, icon, person: thread.person === true };
};

/** The right-click menu is a conversation's: the digest's item has none (its row on the list has none either). */
const menuId = (id: number): number | undefined => (id === DIGEST_ROW_ID ? undefined : id);

/** The column every line of the feed sits on: the same at any width, centred where the feed is wide. */
export const COLUMN = "mx-auto w-full max-w-[44rem] px-5";

/**
 * Plan 324: where a row's tile starts in the column (the row's padding): the title, the lead and the pills start there too,
 * so the faces, the title and the counts stand on one edge (the owner, once every design had faces: "not aligned").
 */
export const LEFT_EDGE = "pl-8";

/** Plan 222: nothing missed, due today or waiting on you, by an answer (never the empty state before the first one). */
const clearOf = (s: Pick<ReturnType<typeof useToday.getState>, "answered" | "counts">): boolean => s.answered && todayBadge(s.counts) === 0;

export function WhatMattersFeed() {
  const items = useList((s) => s.items);
  const index = useList((s) => s.index);
  const loading = useList((s) => s.loading);
  const feed = useToday((s) => s.rows);
  // plan 222: nothing missed, due today or waiting on you, by an answer (never the empty state before the first one)
  const answered = useToday((s) => s.answered);
  const clear = useToday(clearOf);
  const rows = useMemo(() => drawn(feed, clear), [feed, clear]);
  /** each row's place among what's drawn, by its id */
  const placeOf = useMemo(() => new Map(rows.flatMap((r, i) => (r.type === "item" || r.type === "digest" ? [[r.key, i] as const] : []))), [rows]);
  const design = useDesign();
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [lead, setLead] = useState(0);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const r = rows[i]!;
      return r.type === "clear" ? 210 : r.type === "pills" ? 60 : 46;
    },
    getItemKey: (i) => rows[i]!.key,
    overscan: 6,
    paddingStart: lead,
    paddingEnd: 24,
  });

  // the owner (2026-12-10): a clear feed's horizon and its pills sit in the middle of the pane, whatever is drawn under
  // them (the digest's row, Earlier's or Coming up's): the room above them is half of what they leave, so opening a pill
  // still never moves them, and what it opens scrolls up from below
  const pillsAt = clear ? rows.findIndex((r) => r.type === "pills") : -1;
  const pane = usePaneHeight(scrollRef, pillsAt >= 0);
  const total = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    const m = virtualizer.measurementsCache;
    const group = pillsAt >= 0 && m[0] && m[pillsAt] ? m[pillsAt].end - m[0].start : 0;
    setLead(pillsAt >= 0 ? Math.max(0, Math.floor((pane - group) / 2)) : 0);
  }, [virtualizer, pillsAt, pane, total]);
  // a scrolled feed keeps what's on screen where it was as the room above changes (a taller window, Codex code review, 2);
  // at the top it's centred afresh
  const leadWas = useRef(lead);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollTop > 0) el.scrollTop += lead - leadWas.current;
    leadWas.current = lead;
  }, [lead]);

  // j/k move the feed's row: the row it lands on comes into view, a row of look-ahead kept. What scrolls the list by a
  // conversation (the reader's arrows, a menu) lands on that conversation's open row, else its first
  useEffect(() => {
    feedScroller.toRow = (id) => {
      const r = placeOf.get(id);
      if (r !== undefined) virtualizer.scrollToIndex(r, { align: "auto" });
    };
    listScroller.scrollToIndex = (i) => {
      const thread = useList.getState().items[i]?.id;
      const open = feedRow(useFeedRow.getState().opened);
      const id = open?.threadId === thread ? open?.id : useToday.getState().rows.find((r) => r.threadId === thread)?.id;
      if (id !== undefined) feedScroller.toRow?.(id);
    };
  }, [virtualizer, placeOf]);

  // the open row stays in view when the feed narrows beside the conversation (its notes rewrap to new heights)
  const opened = useFeedRow((s) => s.opened);
  useEffect(() => {
    if (opened === null) return;
    const frame = requestAnimationFrame(() => feedScroller.toRow?.(opened));
    return () => cancelAnimationFrame(frame);
    // only when the open row changes (the feed's width changes with it)
  }, [opened]);

  // plan 210 (Codex code review, round 2): where the feed was left, as the list's own terms say it (the first item's
  // conversation on screen and how far into it), so coming back from another mailbox pages down to it and shows it again;
  // iteration 2: the row itself is kept too (`shownRow`), so two rows of one conversation come back to the right one
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const shownRow = useRef<FeedRowId | null>(null);
  useEffect(() => {
    const firstShown = () => {
      const el = scrollRef.current;
      if (!el) return null;
      const v = virtualizer.getVirtualItems().find((x) => x.end > el.scrollTop && rowsRef.current[x.index]?.type === "item");
      if (!v) return null;
      const drawnRow = rowsRef.current[v.index] as Extract<Drawn, { type: "item" }>;
      shownRow.current = drawnRow.row.id;
      // (below 0 while what's above it is still on screen, the horizon: it comes back too, Codex code review, 1)
      return { id: drawnRow.row.threadId, into: (el.scrollTop - v.start) / Math.max(1, v.size) };
    };
    const anchor: typeof listAnchor = {
      scrolled: () => (scrollRef.current?.scrollTop ?? 0) > 0,
      firstVisible: () => firstShown()?.id ?? null,
      scrollAt: () => ((scrollRef.current?.scrollTop ?? 0) > 0 ? firstShown() : null),
      scrollTo: (at) => {
        if (!at) return virtualizer.scrollToOffset(0);
        const kept = rowsRef.current.findIndex((x) => x.type === "item" && x.row.id === shownRow.current && x.row.threadId === at.id);
        const r = kept >= 0 ? kept : rowsRef.current.findIndex((x) => x.type === "item" && x.row.threadId === at.id);
        if (r < 0) return;
        virtualizer.scrollToIndex(r, { align: "start" });
        // and how far into it, once it's measured
        requestAnimationFrame(() => {
          const m = virtualizer.measurementsCache[r];
          if (m) virtualizer.scrollToOffset(m.start + at.into * m.size);
        });
      },
    };
    Object.assign(listAnchor, anchor);
    return () => {
      if (listAnchor.scrollAt === anchor.scrollAt) listAnchor.scrolled = listAnchor.firstVisible = listAnchor.scrollAt = listAnchor.scrollTo = undefined;
    };
  }, [virtualizer]);

  // leaving What matters, the place it was left at goes with it
  useEffect(
    () => () => {
      useFeedRow.setState({ cursor: null });
      feedScroller.toRow = undefined;
    },
    [],
  );

  // plan 324: what a pill opened comes up into view (the least scroll that shows its third row), never moved past by more
  const firstRows = useRef(rows);
  useEffect(() => {
    const which = opening.which;
    if (!which || rows === firstRows.current) return;
    opening.which = null;
    const first = rows.findIndex((d) => opensHere(which, d));
    if (first >= 0) virtualizer.scrollToIndex(Math.min(first + 2, rows.length - 1), { align: "auto" });
  }, [rows, virtualizer]);
  useEffect(() => () => void (opening.which = null), []);

  // plan 271: a change that moves the feed arms its slots before it's drawn, by the keys of what it draws
  useEffect(() => installFeedMoves((s) => drawn(s.rows, clearOf(s)).map((d) => ({ key: d.key }))), []);

  // the header's hairline once the feed is scrolled, as the list's
  useEffect(() => {
    const [root, sentinel, header] = [scrollRef.current, sentinelRef.current, headerRef.current];
    return root && sentinel && header ? installScrollHairline(root, sentinel, header) : undefined;
  }, []);

  // plan 222 (plan 198's arrival): an answer that something needed you, then one that nothing does (the last item done) while
  // the feed is on screen: the horizon heading the rows settles in, once, before paint (never as its row is drawn again
  // by scrolling); navigated to, or the first answer, it's simply there. The empty feed's has plan 198's own.
  const busy = useToday((s) => s.answered && todayBadge(s.counts) > 0);
  const wasBusy = useRef(busy);
  useLayoutEffect(() => {
    if (clear && wasBusy.current) arrive(scrollRef.current?.querySelector("[data-index] [data-testid=wm-clear]") ?? null, { spring: true, inPlace: true });
    wasBusy.current = busy;
  }, [clear, busy]);

  const virtualItems = virtualizer.getVirtualItems();
  // plan 210: the history's next page as the feed nears its end, as the Inbox's (the list keeps its cursor). Iteration 4
  // (revision 9): Earlier's own boundary: only as the drawn window comes near its end, and again once each page lands;
  // never because rows above it came or went (Coming up opened or closed), which moves no history line
  const last = virtualItems.at(-1)?.index;
  const nearEnd = last !== undefined && last >= rows.length - 15;
  const historyLines = useMemo(() => feed.reduce((n, r) => n + (r.line ? 1 : 0), 0), [feed]);
  // plan 324 (Codex's critique, 5): and when Earlier opens or a reload brings a new continuation, the window unmoved
  const next = useList((s) => s.nextCursor);
  useEffect(() => {
    if (nearEnd) void loadMore();
  }, [nearEnd, historyLines, next]);
  return (
    <section className="relative flex h-full min-h-0 flex-col bg-pane" data-testid="wm-feed">
      {/* the header keeps the list's scrollbar gutter, so a wide feed's centered column is the same column above and below
          (plan 214: the list's alone was half a scrollbar to the left), as the reader's toolbar and body do */}
      <header ref={headerRef} className="drag-region scroll-hairline shrink-0 overflow-y-hidden pb-2 [scrollbar-gutter:stable]">
        {/* (the title and the lead on the rows' tiles' edge: plan 324) */}
        <div className={cn(COLUMN, LEFT_EDGE)}>
          {/* plan 366: room for Windows' window buttons, the column's margin and its px-5 already being its gap */}
          <div className="flex h-(--pane-bar) items-center bar-room [--bar-gap:calc(max(0px,(var(--pane-w)_-_44rem)_/_2)_+_var(--spacing)*5)]">
            <h1 className={cn("min-w-0 flex-1 truncate", LIST_TITLE[design.variants.listHeader === "title" ? "title" : "display"])} data-testid="list-title">
              {t("today.title")}
            </h1>
            {/* plan 210 (the owner): its options where it is, on the title's row */}
            <WhatMattersOptions />
          </div>
          {/* plan 324: the lead, the counts said in sentences, on the rows' text line */}
          <div className="pt-1 pb-3">
            <TodayLine />
          </div>
        </div>
      </header>
      <ThreadMenu>
        <div ref={scrollRef} id={FEED_ROWS_ID} data-keep-scroll="list" aria-busy={loading || undefined} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
          <div ref={sentinelRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px" />
          {loading && items.length === 0 ? (
            <div className={cn(COLUMN, "space-y-4 pt-4")}>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="space-y-1.5 ps-4 pe-3">
                  <Skeleton shape="text" className="w-5/6" />
                  <Skeleton shape="text" className="w-1/3" />
                </div>
              ))}
            </div>
          ) : feed.length === 0 && !clear ? (
            // (before an answer, or with none: its request failed, plan 222's Codex code review, 1. A clear feed, rows or
            // none, is always the horizon's rows below, centred in the pane: the owner, 2026-12-10)
            <EmptyState className={COLUMN} {...(answered ? {} : { icon: <Sun className="mb-2 size-7 text-muted-foreground" aria-hidden />, title: t("today.empty") })}>
              {answered && <FeedPills centred className="mt-5" />}
            </EmptyState>
          ) : (
            <div aria-label={t("whatMatters.feed.label")} role="group" data-feed-rows className="relative" style={{ height: virtualizer.getTotalSize() }}>
              {virtualItems.map((v) => {
                const row = rows[v.index]!;
                return (
                  <FeedSlot key={v.key} slot={String(v.key)} index={v.index} start={v.start} measure={virtualizer.measureElement}>
                    {/* (a query container: a row lays its when column out by the feed's own width, plan 210, iteration 4) */}
                    <div className={cn(COLUMN, "@container py-px")}>
                      {row.type === "clear" ? <div className="pt-6 pb-4"><ClearSky /></div> : row.type === "pills" ? <FeedPills centred={row.centred} /> : row.type === "item" ? <FeedItem row={row.row} thread={items[index.get(row.row.threadId) ?? -1]} /> : <DigestItem centred={row.centred} />}
                    </div>
                  </FeedSlot>
                );
              })}
            </div>
          )}
        </div>
      </ThreadMenu>
    </section>
  );
}

/** The scrolling pane's height while `on`, read again as it resizes (a ResizeObserver, never a timer); 0 while off. */
function usePaneHeight(ref: RefObject<HTMLElement | null>, on: boolean): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const read = () => setHeight(el.clientHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, on]);
  return height;
}

/**
 * Plan 271: one drawn row's place in the feed. Within a change that moves the feed (`lib/feed-moves`: Done, an Undo,
 * Coming up), the slots that stay slide to their new places (globals.css), the one whose row came arrives, and the one
 * whose row went leaves a fading copy where it was: its layout cleanup runs before React takes it off the page. Mounted
 * or unmounted by anything else (a scroll), it's simply there or gone.
 */
function FeedSlot({ slot, index, start, measure, children }: { slot: string; index: number; start: number; measure: (el: Element | null) => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // one ref for its life, as the virtualizer's own was: a new one each render would measure it again each render
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      measure(el);
    },
    [measure],
  );
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && reflowing(el.parentElement) && slotComes(slot)) arrive(el);
    return () => {
      if (el && reflowing(el.parentElement) && slotGoes(slot)) leaveCopy(el);
    };
  }, []);
  return (
    <div ref={attach} data-index={index} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${start}px)` }}>
      {children}
    </div>
  );
}

/**
 * Plan 324: the pills under the open part, the screenshot's "Show all" and "1 later" as ours. Earlier is the history, and
 * the same switch as the gear's and Settings' "Show finished items" (`saveFinished`), so they never disagree; N coming up is
 * plan 210's Coming up disclosure (`setComingUpOpen`), only while something is coming up. Each says whether it's open and
 * controls the rows; what it opens draws below them. On the rows' text line; centred under the horizon when nothing else is
 * open (`drawn`), and in the empty feed (its own spacing, `className`).
 */
function FeedPills({ centred = false, className }: { centred?: boolean; className?: string }) {
  const count = useToday((s) => s.comingUp);
  const comingOpen = useToday((s) => s.comingUpOpen);
  const earlierOpen = useApp((s) => showsFinished(s.settings?.today));
  const ref = useRef<HTMLDivElement>(null);
  // drawn anew (the empty feed's become the list's, or back) while its pill had the focus: it has it again
  useLayoutEffect(() => {
    const which = pillFocus.which;
    pillFocus.which = null;
    if (which && (document.activeElement === null || document.activeElement === document.body)) ref.current?.querySelector<HTMLElement>(`[data-testid=${which === "earlier" ? "wm-earlier" : "wm-coming-up"}]`)?.focus();
  }, []);
  const press = (which: "coming" | "earlier", opens: boolean, el: HTMLElement) => {
    opening.which = opens ? which : null;
    pillFocus.which = document.activeElement === el ? which : null;
  };
  return (
    <div ref={ref} data-testid="wm-pills" className={cn("flex flex-wrap items-center gap-2", centred ? "justify-center" : "ms-3", className ?? "pt-4 pb-3")}>
      <Button variant="outline" size="xs" data-testid="wm-earlier" aria-expanded={earlierOpen} aria-controls={FEED_ROWS_ID} className="rounded-full font-normal text-muted-foreground hover:text-foreground aria-expanded:text-foreground" onClick={(e) => (press("earlier", !earlierOpen, e.currentTarget), void saveFinished(!earlierOpen))}>
        <ChevronDown data-icon="inline-start" aria-hidden className="transition-transform duration-fast in-aria-expanded:rotate-180" />
        {t("today.history")}
      </Button>
      {count > 0 && (
        <Button variant="outline" size="xs" data-testid="wm-coming-up" aria-expanded={comingOpen} aria-controls={FEED_ROWS_ID} className="rounded-full font-normal text-muted-foreground hover:text-foreground aria-expanded:text-foreground" onClick={(e) => (press("coming", !comingOpen, e.currentTarget), setComingUpOpen(!comingOpen))}>
          <CalendarClock data-icon="inline-start" aria-hidden />
          {t("whatMatters.comingUpPill", { count })}
        </Button>
      )}
    </div>
  );
}

/** One row, its sentence made from what the backend said of it; a held row (no longer the backend's) says its own words. */
const FeedItem = memo(function FeedItem({ row, thread }: { row: FeedRow; thread: ThreadSummary | undefined }) {
  renderProbe("FeedItem");
  const mine = useFeedRow((s) => s.opened === row.id);
  const shown = useApp((s) => s.selectedId === row.threadId);
  const open = mine && shown;
  const cursor = useFeedRow((s) => s.cursor === row.id);
  if (!thread) return null;
  // plan 210: a history line: its words quiet, what happened and when at its end, nothing to act on; plan 324: a done one
  // checked and struck through
  if (row.line) {
    const from = thread.fromName || thread.fromEmail;
    return <Item row={row} sentence={historySentence(row.line)} meta={from} when={historyWhen(row.line)} tone="none" task={undefined} open={open} cursor={cursor} later past={row.line.outcome === "done" ? "done" : "closed"} face={faceOf(thread, undefined, undefined)} />;
  }
  return <OpenItem row={row} thread={thread} open={open} cursor={cursor} />;
});

/** An open line: its sentence made from what the backend said of it. */
function OpenItem({ row, thread, open, cursor }: { row: FeedRow; thread: ThreadSummary; open: boolean; cursor: boolean }) {
  const { entry, task, group } = row;
  // plan 210: one of Coming up's, while Coming up is open: quiet
  const ahead = row.ahead === true;
  const sentence = useMemo(() => (entry ? todaySentence(entry) : thread.subject || t("common.noSubject")), [entry, thread.subject]);
  // its weight by its group (plan 210: Missed and Today's dated items strong, a day ahead quiet), in the list's words
  const when = useMemo(() => (entry ? todayWhen(entry, Date.now(), group, ahead) : { text: listDate(thread.lastDate), tone: "none" as const }), [entry, group, ahead, thread.lastDate]);
  // who (whom a promise of yours was made to), said to a screen reader and in the title: the tile shows their face
  const who = itemWho(thread, task, entry);
  return <Item row={row} sentence={sentence} also={task?.also} meta={who} when={when.text} tone={when.tone} task={task} open={open} cursor={cursor} later={ahead} face={faceOf(thread, task, entry)} />;
}

export interface ItemProps {
  row: FeedRow;
  sentence: string;
  /** its related detail (a return leg, what you said you'd bring), after the sentence, quieter */
  also?: string;
  /** who: the face's name, or whom a promise was made to; read with the sentence, never drawn */
  meta: string;
  task: TodayTask | undefined;
  /** its conversation is the one open beside the feed */
  open: boolean;
  /** Coming up's: its when quieter (its words the row's ink: plan 210, iteration 3) */
  later: boolean;
  /** plan 210: a history line, done (plan 324: checked, struck through) or closed otherwise (removed, settled, over) */
  past?: "done" | "closed";
  /** the item a conversation was just put away from: marked quietly (the hover's fill), where j/k go on from */
  cursor?: boolean;
  /** its end: a short day, a time, "Was due Wed", or nothing */
  when: string | null;
  tone: TodayTone;
  /** the digest's way in (no conversation of its own) */
  digest?: boolean;
  /** whose avatar leads it (the digest's: its own mark) */
  face?: Face;
  /** as wide as its words, in the middle of the column (the digest alone under the horizon, `drawn`) */
  centred?: boolean;
}

/** An item's avatar: who, their icon allowed (plan 22), and whether they write as a person (plan 158). */
interface Face {
  name: string;
  email: string;
  icon: boolean;
  person: boolean;
}

/**
 * Plan 324: every sentence at one weight, medium, in What matters' own ink (`feed-sentence`, the owner, from a side-by-side:
 * "the heavier lighter design"; calmer still in a light theme); what's pressing is said at the end. The when in the same ink,
 * so the row is one grey as the reference (a darker date beside calmer words read loud): today's medium like the sentence, the
 * rest regular; Missed's in the destructive ink, medium (CONTRAST_PAIRS: on the pane and a row's hover). On the open item,
 * every word is the selection's (red on the selection fails AA in every palette).
 */
const WHEN_INK: Record<TodayTone, string> = { missed: "font-medium text-destructive-ink", today: "font-medium text-feed-sentence", later: "text-feed-sentence", none: "text-feed-sentence" };
const WHEN_OPEN = "group-data-open/item:text-row-selected-foreground";

/**
 * A task's controls show on the row's hover, while one is focused (Tab, plan 54) and while Later's menu is open, and only
 * then take the pointer (Codex code review, 2: a tap on the face never lands on an unseen Done).
 */
const SHOWN =
  "pointer-events-none group-hover/item:pointer-events-auto group-hover/item:opacity-100 group-has-focus-reveal/item:pointer-events-auto group-has-focus-reveal/item:opacity-100 group-has-[[data-testid=wm-later][aria-expanded=true]]/item:pointer-events-auto group-has-[[data-testid=wm-later][aria-expanded=true]]/item:opacity-100";
/** The controls' backdrop: the row's fill (the hover's, or the open row's selection), faded in over the words before them. */
const CONTROLS_FILL = "bg-linear-to-r from-transparent via-row-hover via-[1.5rem] to-row-hover group-data-open/item:via-row-selected group-data-open/item:to-row-selected";
/** ...and the when they stand in place of goes then (the row's title still says it) */
const HIDDEN = "group-hover/item:opacity-0 group-has-focus-reveal/item:opacity-0 group-has-[[data-testid=wm-later][aria-expanded=true]]/item:opacity-0";

/**
 * Plan 324: an item. A 24 px tile centred on its sentence (the face in every design, the classic ones too: the owner; a done
 * line's check),
 * one plain sentence (two lines at most, the open one whole, the rest in its title), when at its end. No hairline: the fill
 * is the shape (the hover's, the open item's, the cursor's), rounded and wider than the words, and the slots stand a pixel
 * apart so two fills never touch (the owner). The whole item opens its conversation. A task's Done is its tile on hover
 * or focus (a ring), Later an icon in the row's end padding, kept at rest too, so nothing moves under the pointer; D, B and
 * the right-click menu as on the list.
 */
export function Item({ row, sentence, also, meta, when, tone, task, open, cursor = false, later, past, digest = false, face, centred = false }: ItemProps) {
  const textId = useId();
  // plan 244 (the owner): a finished item is faded, plainly apart from what's still to do: its words and its face (grey too),
  // under the pointer as well, never the focus ring. Below AA on purpose, the owner's call: axe skips `data-faded`'s contrast,
  // nothing else. The open one, as every open row, in the selection's ink and in full
  const faded = past !== undefined && !open;
  const whenInk = past ? "text-muted-foreground group-data-open/item:text-row-selected-foreground" : cn(WHEN_INK[later ? "later" : tone], WHEN_OPEN);
  const tile = past === "done" ? (
    <span data-testid="wm-done-mark" className="flex size-5 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Check className="size-3" />
    </span>
  ) : digest ? (
    <span className="flex size-6 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Newspaper className="size-3.5" />
    </span>
  ) : face ? (
    <SenderAvatar name={face.name} email={face.email} icon={face.icon} person={face.person} drawn className={cn("size-6 text-[length:calc(var(--spacing)*6*0.42)]", faded && "grayscale")} />
  ) : null;
  return (
    // the right-click menu is the conversation's, its task this row's (plan 210, iteration 2: `menuRow`)
    <div data-thread-id={menuId(row.threadId)} data-row-id={row.id} data-held={row.held || undefined} data-testid="wm-item" onContextMenu={() => useToday.setState({ menuRow: row.id })} data-open={open || undefined} data-cursor={cursor || undefined} data-history={past ? true : undefined} data-digest={digest || undefined} data-ahead={(later && !past) || undefined} data-tone={tone} className={cn("group/item relative rounded-xl not-data-open:hover:bg-row-hover data-cursor:bg-row-hover data-open:bg-row-selected", centred && "mx-auto w-fit max-w-full")}>
      {/* tile, sentence, when; in a narrow feed (beside the reader) when goes under the sentence, so the words keep the room */}
      <button type="button" data-testid="wm-item-open" title={`${sentence}${also ? ` ${also}` : ""}\n${meta}${when ? ` · ${when}` : ""}`} aria-expanded={open} data-faded={faded || undefined} onFocus={() => placeFeedKeys(row.id)} onClick={() => openItem(row)} className={cn("relative grid w-full min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_auto] items-start gap-x-3 rounded-xl ps-3 pe-3 py-2.5 text-left text-base outline-none focus-visible:ring-2 focus-visible:ring-ring data-faded:*:opacity-45 @max-md:grid-cols-[1.5rem_minmax(0,1fr)]", centred && "grid-cols-[1.5rem_auto]")}>
        {/* the tile, centred on the words, however many lines they run to (the owner); in a narrow feed, on the sentence and
            the when under it */}
        <span aria-hidden data-testid="wm-tile" className="flex min-h-[1lh] w-6 items-center justify-center self-center @max-md:row-span-2">
          {tile}
        </span>
        <span id={textId} data-testid="wm-sentence" className={cn("min-w-0 line-clamp-2 text-pretty group-data-open/item:line-clamp-none group-data-open/item:text-row-selected-foreground", past ? "text-muted-foreground" : "font-medium text-feed-sentence", past === "done" && "line-through decoration-muted-foreground/60")}>
          {sentence}
          {/* the sentence's ink at regular weight: a quieter continuation (the preview ink is darker than the sentence in light) */}
          {also && <span data-testid="wm-also" className="font-normal"> {also}</span>}
        </span>
        {/* who, for a screen reader (after the sentence, before when); the tile shows them */}
        <span className="sr-only">
          {", "}
          <span data-testid="wm-meta">{meta}</span>
        </span>
        {when && (
          <span className={cn("flex h-[1lh] items-center transition-opacity duration-fast @max-md:col-start-2 @max-md:h-auto", task && HIDDEN)}>
            <span data-testid="wm-when" className={cn("text-sm tabular", whenInk)}>
              {when}
            </span>
          </span>
        )}
      </button>
      {task && (
        <>
          {/* plan 324 (the owner, after landing): Done and Later in words at the row's end, on the first line, in place of
              when, over the row's own fill (a long sentence tucks under them, never rewrapping under the pointer); siblings
              of the open button in the row, so D and B find their row from the focus (Codex's critique, 7) */}
          <span data-testid="wm-controls" className={cn("absolute end-0 top-2.5 flex h-[1lh] items-center gap-1 rounded-e-xl ps-8 pe-2 text-base opacity-0 transition-opacity duration-fast", CONTROLS_FILL, SHOWN)}>
            <DoneButton rowId={row.id} task={task} describedBy={textId} />
            <LaterButton rowId={row.id} task={task} describedBy={textId} />
          </span>
        </>
      )}
    </div>
  );
}

/**
 * The digest's way in, the feed's last item: its count, and the page beside the feed. Its second line says what it holds in
 * general words (plan 210, iteration 1; Codex's critique point 9): senders' names there read as people the feed already
 * shows (a calendar invitation's, a biller's line above), and guessing which are on screen is no rule.
 */
function DigestItem({ centred }: { centred: boolean }) {
  const digest = useToday((s) => s.digest);
  const row = useToday((s) => s.rows.find((r) => r.threadId === DIGEST_ROW_ID));
  const open = useApp((s) => s.selectedId === DIGEST_ROW_ID);
  if (!digest || !row) return null;
  const sentence = digestLabel(digest);
  return <Item row={row} sentence={sentence} meta={t("whatMatters.automatedLine")} when={null} tone="none" task={undefined} open={open} later={false} digest centred={centred} />;
}
