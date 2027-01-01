import { CheckboxMark } from "@terno/ui/components/checkbox";
import { toggleRow, useActionPreview, useActionRows } from "~/state/action-preview";
import { listFilterOf, localDay, bodyFocus, matchesFilter, mostUrgent, rowExplains, senderParts, type CategoryColor, type FollowupRow, type Placement, type RowMatch, type ThreadSummary } from "@terno/core";
import { Badge } from "@terno/ui/components/badge";
import { CategoryDot, CategoryPill } from "@terno/ui/components/category-dot";
import type { RowLines } from "@terno/ui/designs/rows";
import { cn } from "@terno/ui/lib/utils";
import type { Returned } from "~/state/put-away";
import { AlarmClock, Check, ChevronDown, FolderInput, Inbox, Paperclip, Star } from "@terno/ui/icons";
import { memo } from "react";
import { formatList, formatNumber, t } from "@terno/i18n";
import { listDate } from "~/lib/format";
import { renderProbe } from "~/lib/render-probe";
import { useHasDraft } from "~/lib/drafts";
import { pickRow, pressRow, releaseRow } from "~/lib/select";
import { activeFilter } from "~/lib/unread-filter";
import { useApp, type AppState } from "~/state/app";
import { useReviewGroups } from "~/state/review-groups";
import { accountLabels, type AccountLabel } from "~/lib/account-labels";
import type { ReminderInfo } from "@terno/core/rpc";
import type { DesignVariants } from "@terno/ui/designs/index";
import { SenderAvatar } from "./sender-avatar";
import { CodeChip } from "./code-chip";
import { Marked } from "./match-mark";
import { ReviewControls } from "./review-actions";
import { useThreadCode } from "~/lib/codes";
import { reminderShort, useReminders } from "~/lib/reminders";
import { dayDate } from "~/lib/when";
import { followupWhen, owedLate, rowLine } from "~/lib/followups";
import { useFollowups } from "~/state/followups";
import { rowLine as placedLine, sectionOf } from "~/lib/put-away";
import { onlyOnTop } from "~/state/list";
import { useExcerpts } from "~/state/excerpts";
import { useFiledPills, type FiledPill } from "~/lib/filed-pill";

export interface ThreadRowProps {
  thread: ThreadSummary;
  top: number;
  height: number;
  compact: boolean;
  /** plan 24: List's full-width list, one line with the senders in a column (Gmail's); compact density is one line already */
  wide?: boolean;
  showAccount: boolean;
  /** plan 22: the sender's icon may be asked for (never in spam) */
  icons: boolean;
  /** the design's row layout (plan 15) */
  layout: DesignVariants["row"];
  /** plan 80: the category whose suggestions this list reviews (its rows answer them) */
  review?: number | null;
  /** plan 179: one of the Inbox top's Pinned rows (the list shows no mark for a pin: the heading says it, and a screen reader hears it) */
  pinnedTop?: boolean;
  /** plan 87: one of the Inbox top's Reminders rows (its reminder is due): its time slot says so */
  reminderTop?: boolean;
  /** plan 158: in a search's results, what to mark on the row (one object per search) */
  match?: RowMatch | null;
  /** plan 187: a three-line row's lines of preview under its subject (the list works them out: previewLinesFor) */
  lines?: RowLines;
  /**
   * A row of the List layout, at any width. It offers the pointer a checkbox, in the avatar's place or the marks' column
   * (plan 24), and has no attachment mark and no divider (plan 590, the owner; its account isn't asked for either)
   */
  inList?: boolean;
  /** plan 188: its place in the list, from 1 (aria-posinset; the list writes the size) */
  position?: number;
  /** plan 282: in Put away, what put it there (the list passes it; no other list's rows read Put away) */
  placed?: Placement;
  /** plan 282: a fix took it out of Put away while it's open: what the row says now, in its section */
  returned?: Returned;
  /** plan 285: the Follow-ups list's rows, which say Late where the sidebar's number counts them */
  lateTags?: boolean;
}

/** Plan 282: a Put away row's why, as its preview shows it: the line, the filing's dot, and its section for a screen reader */
interface PlacedView {
  line: string;
  section: string;
  /** what a fix did, in the row's ink rather than the preview's: back in the Inbox, or only out of one category */
  returned?: "inbox" | "out";
}
const NO_FOLDERS: AppState["folders"] = [];

/**
 * A list row. Cheap by design: no tooltips or Base UI primitives inside (the
 * context menu wraps the whole list); the selected/checked state is a
 * per-row selector so moving the selection re-renders exactly two rows and
 * checking one re-renders one. The design picks the layout inside it (classic,
 * avatar, large avatar); the shell, roles, ids and handlers are the same in all.
 */
export const ThreadRow = memo(function ThreadRow({ thread, top, height, compact, wide = false, showAccount, icons, layout, review = null, pinnedTop = false, reminderTop = false, match = null, lines = 1, inList = false, position, placed, returned, lateTags = false }: ThreadRowProps) {
  renderProbe("ThreadRow");
  /** the open thread (the cursor; the listbox's active descendant) */
  const selected = useApp((s) => s.selectedId === thread.id);
  // "select all N" checks every row, loaded later or not ("all N unread": not a read row the filter kept in place)
  // plan 87: nor a row the Inbox shows only for its reminder
  const inScope = (s: AppState) => s.scope !== null && matchesFilter(listFilterOf(s.scope.scope), thread) && !onlyOnTop(thread);
  const checked = useApp((s) => inScope(s) || s.checked.has(thread.id));
  // what assistive tech hears as selected: the checked rows, or the open thread when nothing is checked
  const inSelection = useApp((s) => inScope(s) || s.checked.has(thread.id) || (s.selectedId === thread.id && s.checked.size === 0));
  // one object per account, kept while it doesn't change (accountLabels): sync-state events re-render no row
  const account = useApp((s) => (showAccount ? accountLabels(s.accounts).get(thread.accountId) : undefined));
  const categories = useApp((s) => s.categories);
  // plan 282: a folder's name for a rule's move (read only where a row says it)
  const folders = useApp((s) => (placed ? s.folders : NO_FOLDERS));
  const placedView: PlacedView | undefined = placed && { line: returned?.line ?? placedLine(placed, { categories, folders }), section: sectionOf(placed), returned: returned && (returned.inbox ? "inbox" : "out") };
  /** kept in a filtered list only because it's open: it says so, or it reads as the filter's mistake (only the open row looks) */
  const kept = useApp((s) => {
    if (s.selectedId !== thread.id) return false;
    const filter = activeFilter(s);
    return filter !== undefined && !matchesFilter(filter, thread);
  });
  /** the category this list is: its rows needn't say so */
  const inCategory = useApp((s) => (s.query.trim() ? null : s.categoryId));
  /** a draft with something written in it (one boolean: only this row renders when it changes) */
  const hasDraft = useHasDraft(thread.id);
  /** plan 72: a verification code in fresh mail, one click from the clipboard */
  const code = useThreadCode(thread);
  /** plan 87: its reminder (one Map read; a row without one never re-renders for them) */
  const reminder = useReminders((s) => s.byThread.get(thread.id));
  /** the Reminders list's date is the reminder's */
  const remindersList = useApp((s) => s.reminders);
  /** plan 143: in a sentence's preview, whether this row is in it (only this row renders when it changes) */
  const previewing = useApp((s) => s.actionPreview !== null);
  const unticked = useActionRows((s) => previewing && s.unticked.has(thread.id));
  /** plan 162 (after ai162-r03): while the AI check waits, a row is a candidate, not yet what Apply takes */
  const pending = useActionPreview((s) => previewing && s.preview?.check === "needed");
  /** plan 158: the sentence it matched in, when its own words don't show it (one Map read: only this row renders when it comes) */
  const excerpt = useExcerpts((s) => (match && s.match === match ? s.byThread.get(thread.id) : undefined));
  /** plan 285: one Set lookup, only in Follow-ups (only this row renders when its answer changes) */
  const late = useFollowups((s) => lateTags && s.late.has(thread.id));
  /** plan 310: a filing's pill (one Map read: only the filed rows render); a wide row names its category already, and a
   * Review row's marks share the date's group with its answers */
  const filed = useFiledPills((s) => (wide || review !== null ? undefined : s.byThread.get(thread.id)));
  /** plan 323: how many threads a folded To sort row stands for (one Map read) */
  const group = useReviewGroups((s) => (review !== null ? (s.groups.get(thread.id)?.rows.length ?? 0) : 0));
  return (
    <LiveRowView
      thread={thread}
      top={top}
      height={height}
      compact={compact}
      wide={wide}
      icons={icons}
      layout={layout}
      pinnedTop={pinnedTop}
      reminderTop={reminderTop}
      selected={selected}
      checked={checked}
      included={previewing ? !unticked : undefined}
      pending={pending || undefined}
      inSelection={inSelection}
      account={account}
      categories={categories}
      inCategory={inCategory}
      kept={kept}
      hasDraft={hasDraft}
      code={code}
      reminder={reminder}
      remindersList={remindersList}
      review={review}
      match={match}
      excerpt={excerpt}
      lines={lines}
      inList={inList}
      position={position}
      placedView={placedView}
      late={late}
      filed={filed}
      group={group}
      interactive
    />
  );
});

type ViewProps = Omit<ThreadRowProps, "showAccount" | "wide" | "review" | "reminderTop" | "match" | "lateTags"> & {
  match?: RowMatch | null;
  excerpt?: string;
  wide: boolean;
  review: number | null;
  reminderTop: boolean;
  selected: boolean;
  checked: boolean;
  /** plan 143: the row of a preview, in or out; its check is its own */
  included?: boolean;
  /** plan 162 (after ai162-r03): a preview's row the AI check hasn't decided yet: quiet, as a left-out row */
  pending?: boolean;
  inSelection: boolean;
  account: AccountLabel | undefined;
  categories: AppState["categories"];
  /** plan 282 */
  placedView?: PlacedView;
  /** Plan 285: in Follow-ups, the sidebar's number counts it: a Late tag says so (never the dot: opening it doesn't end it) */
  late?: boolean;
  /** Plan 310: just filed, its category's dot says the name for a moment */
  filed?: FiledPill;
  /** Plan 323: a folded To sort row, the number of threads it stands for (more than one) */
  group?: number;
  inCategory?: number | null;
  kept?: boolean;
  hasDraft: boolean;
  code: string | null;
  reminder: ReminderInfo | undefined;
  remindersList: boolean;
  /** plan 142: what's owed on the Inbox's top and in Follow-ups; none by default (the live row's leaves read it: `live`) */
  owed?: RowOwed;
  /** plan 280: who owes a promise of theirs the row speaks for (`useDebtor`) */
  debtor?: Debtor | null;
  /** plan 162: in an action's preview, why the row is shown (the live row's leaves read it: `live`) */
  reason?: string;
  /**
   * the list's row: the date and the preview read what's owed and a preview's reason themselves, so a change renders that
   * leaf alone, never the row (plan 297's Codex review); a preview's are given (`owed`, `reason`)
   */
  live?: boolean;
  /** the list's rows press and release (selection); a preview's never do */
  interactive: boolean;
  /** plan 501: a picture's row that can be pressed (setup's): the press is the picture's, never the list's */
  onPress?: () => void;
};

/** What a row says is owed: its line in place of the preview, and the date it's owed by in place of the mail's. */
export interface RowOwed {
  line: string | null;
  dueAt: number | null;
  /** a promise of theirs: the day alone, never a time */
  dayOnly: boolean;
  /** a promise of theirs with no day: no date at all */
  noDay: boolean;
  /** not yet late for certain: the line in the preview's ink */
  quietLine: boolean;
  /** the date's title ("Was due Monday") */
  said: string | null;
}

export const NOTHING_OWED: RowOwed = { line: null, dueAt: null, dayOnly: false, noDay: false, quietLine: false, said: null };

type Debtor = { name: string; email: string };

/**
 * The row's second line. Plan 142: in the Follow-ups list, what's owed takes its place, in the attention ink (plan 350:
 * only there, never on the Inbox's top). One Map read: a row with nothing owed never re-renders for follow-ups.
 */
function useOwed(thread: Pick<ThreadSummary, "id">): RowOwed {
  const followupsList = useApp((s) => s.followups);
  const owed = useFollowups((s) => s.byThread.get(thread.id));
  return owedOf(owed, { list: followupsList });
}

/** The rows that speak for a row: all of them, in Follow-ups (`list`). */
function speakingRows(owed: readonly FollowupRow[] | undefined, list: boolean): readonly FollowupRow[] | undefined {
  return list ? owed : undefined;
}

/**
 * What a conversation's follow-ups make its row say (plan 297: the setup step's sample rows say it too). `offered`: the
 * follow-ups are on, which the live row asks the app.
 */
export function owedOf(owed: readonly FollowupRow[] | undefined, { list, offered }: { list: boolean; offered?: boolean }): RowOwed {
  const speaking = speakingRows(owed, list);
  const lead = speaking ? mostUrgent(speaking) : undefined;
  // plan 280 (the QA panel): a promise of theirs says the day it was promised for, never the moment it's late, as a date
  // ("Nov 16": the second round read "Mon" beside "Nov 9" as last Monday), what it is on hover ("Was due Monday"); one
  // with no day, or a hedged one, says none (as What matters' undated promise, never the mail's date beside it). Its line
  // takes the owed ink only once it's late for certain (`owedLate`)
  const theirs = lead?.kind === "theirs";
  const day = theirs && lead.dueDay && lead.firm !== false ? localDay(lead.dueDay) : null;
  return { line: speaking ? rowLine(speaking, Date.now(), offered) : null, dueAt: theirs ? (day ? day.getTime() : null) : (lead?.dueAt ?? null), dayOnly: theirs, noDay: theirs && !day, quietLine: theirs && !owedLate(lead), said: theirs && day ? followupWhen(lead) : null };
}

/**
 * Plan 280 (the QA panel): a row a promise of theirs speaks for shows who owes it, by name and picture: a conversation's
 * last sender is often you ("Margaret O'Neill · Maeve promised to send you…").
 */
export function debtorOf(owed: readonly FollowupRow[] | undefined, { list }: { list: boolean }): Debtor | null {
  const speaking = speakingRows(owed, list);
  const lead = speaking ? mostUrgent(speaking) : undefined;
  return lead?.kind === "theirs" && lead.personEmail ? { email: lead.personEmail, name: lead.personName || lead.personEmail.split("@")[0]! } : null;
}

/** `debtorOf`, read as one string, so nothing else re-renders a row. */
function useDebtor(thread: Pick<ThreadSummary, "id">): Debtor | null {
  const followupsList = useApp((s) => s.followups);
  const key = useFollowups((s) => {
    const debtor = debtorOf(s.byThread.get(thread.id), { list: followupsList });
    return debtor ? `${debtor.email}\n${debtor.name}` : null;
  });
  if (key === null) return null;
  const [email = "", name = ""] = key.split("\n");
  return { name, email };
}

/**
 * Plan 158, one selection language. Every chosen row has the same fill (`ROW_SHAPE`, from 6 px, plan 173: the owner's
 * extra 2 px off the pane's edge; the gutter it leaves before the 20 px text line is the marks' column). The marks share
 * that column, centred 13 px in: the unread dot or a checked row's check, never both. The open row is its fill alone (no rail: the owner's call). What keys or a menu act on is outlined in the focus ring.
 */
const ROW_SHAPE = "before:absolute before:inset-y-px before:right-2 before:left-1.5 before:rounded-(--row-radius)";
/** plan 24: the avatar (or the unread dot) and List's pointer checkbox trading places; the box keeps its colour change */
const SWAP = "transition-[opacity,scale,visibility,color,background-color,border-color] duration-slow";
/** what gives way to the box while a selection is being made (the list's data-many) */
const SWAP_AWAY = "group-data-many/list:invisible group-data-many/list:scale-50 group-data-many/list:opacity-0 group-data-many/list:ease-exit";
/** the box, out of sight until it's called for: it grows in with the spring */
const PICK_SWAP = cn(SWAP, "invisible scale-50 opacity-0 ease-exit group-data-many/list:visible group-data-many/list:scale-100 group-data-many/list:opacity-100 group-data-many/list:ease-spring");
/**
 * Plan 460: List's slot answers every row the pointer crosses, so its dot and box trade places by a quick fade alone (no
 * scale, no spring); a selection starting there fades too. Visibility rides it, so a fading mark is still drawn.
 */
const FADE = "transition-[opacity,visibility,color,background-color,border-color] duration-fast";
const PICK_FADE = cn(FADE, "invisible opacity-0 group-data-many/list:visible group-data-many/list:opacity-100");
/** j/k's place among several checked rows, and the row a menu is for: the focus ring, inside the shape */
export const ROW_OUTLINE = "inset 0 0 0 2px var(--ring)";

/** How far into its line a match may stand: near the start, so it shows whole on the narrowest row (a 1100 px window, an account
 * beside it; plan 193: a one-line row's preview starts after a subject of any length, so it can be short) */
const LEAD = { own: 12, wide: 20 };

/** The row's words after the subject in a search: from near the match, the match marked. */
function matchLine(match: RowMatch | null | undefined, thread: ThreadSummary, text: string, lead: number) {
  return match ? <Marked text={bodyFocus(text, match, [thread.fromName, thread.subject], lead)} needles={match.body} /> : text;
}

/**
 * Plan 162 (after ai162-r05): in an action's preview, why a shown row isn't plainly a match, a label of its own before
 * the row's words (the left-out and the starred or replied rows read as the matches: two reports), in the ink at the
 * row's own weight. Only inside a preview: a page that answers after Cancel can't put a tag on an ordinary mailbox's row
 * (Codex review). Plan 166: Today's reasons were here too, until its groups' headings said them. One Map read.
 */
function useReason(thread: Pick<ThreadSummary, "id">): string | undefined {
  const previewing = useApp((s) => s.actionPreview !== null);
  const tag = useActionRows((s) => (previewing ? s.tags.get(thread.id) : undefined));
  return tag ? t(`action.row.${tag}`) : undefined;
}

/**
 * Plan 282: in Put away, why the row is there takes the preview's place, in the preview's ink: the filing's category dot,
 * then who put it away and why. A screen reader hears its section first (the headings are drawn, not read).
 */
function PlacedLine({ placed }: { placed: PlacedView }) {
  // the category's dot is the row's marks' already; the whole line on hover where the row cuts it; in a firmer ink than a
  // preview's, since it's what the view is for (the UI rating)
  return (
    <span data-testid="row-put-away" data-returned={placed.returned || undefined} title={placed.line} className={cn(placed.returned ? "text-foreground" : "text-foreground-soft")}>
      {/* the view's own mark (the sidebar's), so the reason reads as why it's here and not as the mail's words (the UI
          rating); brought back, the Inbox's */}
      {placed.returned === "inbox" ? <Inbox aria-hidden className="mr-1 inline size-3 -translate-y-px align-middle" /> : <FolderInput aria-hidden className="mr-1 inline size-3 -translate-y-px align-middle" />}
      <span className="sr-only">{placed.section}: </span>
      {placed.line}
    </span>
  );
}

/** The row's words, with an action preview's reason ahead of them when there is one: the reason keeps its place, the words truncate. */
function withReason(reason: string | undefined, quiet: string, ink: string, words: React.ReactNode): React.ReactNode {
  if (!reason) return words;
  return (
    <>
      {/* plan 162 (after ai162-r02): the reason is words, never a box (the outlined tag was the loudest thing in every row),
          then a "·", then the mail's words. After ai162-r04: in the row's ink at medium weight, so it leads the line and
          never reads as the snippet's first words (eight reports: the same grey as the preview) */}
      <span data-testid="row-why" className={cn(reason === t("action.row.leftOut") ? quiet : ink, "font-medium")}>{reason}</span>
      <span aria-hidden className={quiet}> · </span>
      <span className={quiet}>{words}</span>
    </>
  );
}

function RowSnippet({ thread, owed: { line, quietLine }, reason, ink, quiet, match, excerpt, lead, two, placed }: { thread: ThreadSummary; owed: RowOwed; reason: string | undefined; ink: string; quiet: string; match?: RowMatch | null; excerpt?: string; lead: number; two: boolean; placed?: PlacedView }) {
  if (placed) return <span data-testid="row-snippet" className={cn("type-row-snippet min-w-[min(8rem,25%)]", two ? "line-clamp-2 wrap-anywhere" : "truncate", quiet)}><PlacedLine placed={placed} /></span>;
  return (
    // plan 173: the marks share its line, so it keeps its first words (a search's match stands near them, LEAD); plan 187:
    // two lines wrap and clamp, a long word broken rather than overflowing
    <span data-testid="row-snippet" data-followup={line ? true : undefined} data-excerpt={!line && excerpt ? true : undefined} className={cn("type-row-snippet min-w-[min(8rem,25%)]", two ? "line-clamp-2 wrap-anywhere" : "truncate", line ? (quietLine ? quiet : ink) : reason ? undefined : quiet)}>
      {line ?? withReason(reason, quiet, ink, matchLine(match, thread, excerpt ?? thread.snippet, lead))}
    </span>
  );
}

/**
 * A wide row's preview: right after the subject, a step smaller and in the preview's ink, and the first thing cut. In a list
 * too narrow for a few words of it (plan 590) it goes whole, and the subject has its room; what says why the row is here (what's owed, a preview's reason, the words a
 * search found) keeps its share until the list is at its narrowest.
 */
function WideSnippet({ thread, owed: { line, quietLine }, reason, ink, quiet, match, excerpt, placed }: { thread: ThreadSummary; owed: RowOwed; reason: string | undefined; ink: string; quiet: string; match?: RowMatch | null; excerpt?: string; placed?: PlacedView }) {
  if (placed) return <span data-testid="row-snippet" className={cn("ml-1.5 min-w-[45%] flex-1 truncate text-xs", quiet)}><PlacedLine placed={placed} /></span>;
  const why = line || reason || excerpt || (match && !rowExplains(match, [thread.fromName, thread.subject]));
  return (
    <span data-testid="row-snippet" data-followup={line ? true : undefined} data-excerpt={!line && excerpt ? true : undefined} className={cn("ml-1.5 min-w-0 flex-1 truncate text-xs", why ? "@max-[46rem]/rows:min-w-[45%] @max-[26rem]/rows:hidden" : "@max-[34rem]/rows:hidden", line ? (quietLine ? quiet : ink) : reason ? undefined : quiet)}>
      {line ?? withReason(reason, quiet, ink, matchLine(match, thread, excerpt ?? thread.snippet, LEAD.wide))}
    </span>
  );
}

/** A one-line row's words right after the subject: the same line, where it reads the same; apart from the subject by ink and space, no dash (subjects have their own). */
function RowTail({ thread, owed: { line, quietLine }, reason, ink, quiet, match, excerpt, placed }: { thread: ThreadSummary; owed: RowOwed; reason: string | undefined; ink: string; quiet: string; match?: RowMatch | null; excerpt?: string; placed?: PlacedView }) {
  // a one-line row's why keeps room beside the subject (it's what this list is for)
  if (placed) return <span data-testid="row-snippet" className={cn("type-row-snippet min-w-[45%] flex-1 truncate", quiet)}><PlacedLine placed={placed} /></span>;
  return <span data-testid="row-snippet" data-followup={line ? true : undefined} className={cn("type-row-snippet min-w-0 flex-1 truncate", line ? (quietLine ? quiet : ink) : reason ? undefined : quiet)}>{line ?? withReason(reason, quiet, ink, matchLine(match, thread, excerpt ?? thread.snippet, LEAD.wide))}</span>;
}

/**
 * Plan 193 (the owner, undoing plan 160's subject column): a one-line row's preview starts right after its subject,
 * whatever its length, as one line that reads on; the subject takes its own width up to 70% of what's left after the
 * sender, so a long one still leaves the preview its first words. Short of room the preview goes first (no basis), then the
 * subject shrinks beside its marks: nothing paints over the date.
 */
const FLOWING_SUBJECT = "max-w-[70%] min-w-0 truncate";
/** List's: beside what's open (plan 590) the subject takes all it needs, the preview what's left */
const WIDE_SUBJECT = cn(FLOWING_SUBJECT, "@max-[46rem]/rows:max-w-full");
/** A one-line row's preview ink: a step darker than the quiet ink, since it runs on from the subject (plan 193) */
const PREVIEW_INK = "text-row-preview";
/** A compact row's sender, a column of the list's width (cqw: the same on every row; a wide row's is the table's own) */
const SENDER_COLUMN = "flex w-[clamp(5rem,24cqw,11rem)] min-w-0 shrink items-center gap-1.5";

/** Plan 310: where a filing's pill has no room for its name, it shows as the plain dot (no edge, no name) */
const NO_NAME_NARROW_MARKS = "@max-[6rem]/marks:border-transparent @max-[6rem]/marks:[&>span:first-child]:hidden";
const NO_NAME_NARROW_LIST = "[&>span:first-child]:max-w-20 @max-[24rem]/rows:border-transparent @max-[24rem]/rows:[&>span:first-child]:hidden";

/** On the Inbox's top and in its own list, the date a row shows is when it's owed. */
function RowDate({ owed: { dueAt, dayOnly, noDay, said }, fallback, className, title }: { owed: RowOwed; fallback: string; className: string; title?: string }) {
  return <span data-testid="row-date" data-due-at={dueAt ?? undefined} title={said ?? title} className={className}>{dueAt !== null ? (dayOnly ? dayDate(dueAt) : reminderShort(dueAt)) : noDay ? "" : fallback}</span>;
}

/** The list's row: who owes what it says, read here, so a change renders the view and never ThreadRow. */
function LiveRowView(props: ViewProps) {
  return <ThreadRowView {...props} debtor={useDebtor(props.thread)} live />;
}

/** A live row's date and preview: what's owed (and a preview's reason) read by the leaf that shows it. */
function LiveOwed({ thread, draw }: { thread: ThreadSummary; draw: (owed: RowOwed, reason: string | undefined) => React.ReactNode }) {
  return draw(useOwed(thread), useReason(thread));
}

function LiveDate({ thread, draw }: { thread: ThreadSummary; draw: (owed: RowOwed) => React.ReactNode }) {
  return draw(useOwed(thread));
}

/**
 * A row's markup from explicit state, nothing read from the stores (`live` aside): the list renders it through ThreadRow (its selectors),
 * plan 98's first-run preview and plan 297's setup step with sample mail.
 */
export function ThreadRowView({ thread, top, height, compact, wide, icons, layout, review, pinnedTop = false, reminderTop, selected, checked, included, pending, inSelection, account, categories, inCategory = null, kept = false, hasDraft, code, reminder, remindersList, interactive, match, excerpt, lines: previewLines = 1, inList = false, position, placedView: placed, late, filed, group, owed = NOTHING_OWED, debtor = null, reason, live = false, onPress }: ViewProps) {
  // what's owed and a preview's reason: the live row's leaves read them, a preview's are given
  const owedLeaf = (draw: (owed: RowOwed, reason: string | undefined) => React.ReactNode) => (live ? <LiveOwed thread={thread} draw={draw} /> : draw(owed, reason));
  const dateLeaf = (draw: (owed: RowOwed) => React.ReactNode) => (live ? <LiveDate thread={thread} draw={draw} /> : draw(owed));
  const cats = thread.categoryIds.length ? categories.filter((c) => c.id !== inCategory && thread.categoryIds.includes(c.id)) : [];
  const classic = layout === "classic";
  const big = layout === "large-avatar";
  /** the open thread's fill, ink and rail: List's cursor too, the row Enter opens (plan 158: one look in both layouts) */
  const opened = selected;
  /** one line: compact density, or a wide list */
  const line = compact || wide;
  /** plan 187: a three-line row's preview: none (its marks go to the subject's line), one line, or two */
  const noPreview = previewLines === 0;
  /** what ends the marks' line sits on its first line: centred on one line, at the top of two, one line tall */
  const onMarksLine = previewLines === 2 ? "self-start h-(--type-row-snippet-leading)" : "self-center";
  /** where it lives when that isn't where mail usually is (Trash wins: trashed spam is in the trash) */
  const place = thread.inTrash ? "trash" : thread.inSpam ? "spam" : null;
  const rowId = `thread-${thread.id}`;

  // plan 158: who, then what, then how it starts: sender and subject in the row's ink (the sender a step heavier), the
  // preview and meta quiet. Unread reads first, by more than one cue: a stronger sender and subject, the dot (8 px), and
  // its date in the ink at medium where a read row's is quiet
  const quiet = "text-muted-foreground";
  // plan 208 (after relief-r03): a read row's sender and subject in the design's read ink (the row's own ink but in Relief);
  // the open and checked rows keep the selection's. An unread line's search marks take its weight (never lighter than it;
  // every design's unread weight is at least its semibold), a read line's stay semibold, a step above it
  const tone = thread.unread ? "[&_mark]:[font-weight:inherit]" : !opened && !checked && "text-(--row-read-ink)";
  const from = (
    <span data-testid="row-from" className={cn("min-w-0 truncate", thread.unread ? "type-row-from-strong" : "type-row-from", tone)}>
      <Marked text={debtor?.name ?? thread.fromName} needles={undefined} parts={debtor ? null : senderParts(match, thread.fromName, thread.fromEmail)} />
    </span>
  );
  // plan 188: after the sender, what the dot, the star and the pin show, said (never last, after the whole preview); the
  // count with its word ("3 messages", never a bare 3). The name stays the row's own words in their order, with these in
  // them, so it holds what's shown (WCAG 2.5.3) and a voice user can say it
  const state = [thread.unread && t("list.row.unread"), late && t("list.row.late"), thread.starred && t("list.row.starred"), pinnedTop && t("list.row.pinned")].filter(Boolean);
  const count = (
    <>
      {state.length > 0 && <span className="sr-only">, {state.join(", ")},</span>}
      {thread.messageCount > 1 && (
        // plan 194: a pill, so the count reads as one beside the name (bare digits were easy to miss)
        <Badge variant="neutral" className="font-medium tabular">
          {formatNumber(thread.messageCount)}
          <span className="sr-only"> {t("list.row.messagesWord", { count: thread.messageCount })}</span>
        </Badge>
      )}
    </>
  );
  const attached = thread.hasAttachments && !inList;
  const clip = attached && <Paperclip className="size-3 text-muted-foreground" />;
  const star = thread.starred && <Star className="size-3 fill-star text-star" />;
  const dots = cats.map((c, i) =>
    // plan 310: a filing's moment, said in the row's sentence and the snackbar already. Only as the first mark: its room is
    // taken on its left, where another dot would move (Codex review). Too little room for a name and it stays the dot: a
    // three-line row's marks narrower than 6rem, a compact row in a list narrower than 24rem (5rem of name at most)
    filed?.categoryId === c.id && i === 0 && !wide ? (
      <CategoryPill key={c.id} aria-hidden data-cat-dot={c.id} data-filed={filed.phase} color={c.color as CategoryColor} title={c.name} className={line ? NO_NAME_NARROW_LIST : NO_NAME_NARROW_MARKS}>
        {c.name}
      </CategoryPill>
    ) : (
      <CategoryDot key={c.id} data-cat-dot={c.id} color={c.color as CategoryColor} title={c.name} />
    ),
  );
  // plan 87: due, in the accent (the Inbox's top); set, quiet
  const bell = reminder && <AlarmClock aria-hidden data-testid="row-reminder" data-due={reminder.due || undefined} className={cn("size-3 shrink-0", opened || checked ? "" : reminder.due ? "text-primary" : "text-muted-foreground")} />;
  // plan 64: a search looks everywhere, so a row in Spam or Trash says so (quiet, before the date; said once at the end)
  const placeTag = place && (
    <span aria-hidden data-testid="row-place" data-place={place} className={"shrink-0 text-2xs text-muted-foreground"}>
      {t(place === "spam" ? "list.place.spam" : "list.place.trash")}
    </span>
  );
  const keptTag = kept && <span data-testid="row-kept" className="shrink-0 text-2xs text-muted-foreground">{t("list.kept")}</span>;
  // plan 285 (the owner's pick of six): in Follow-ups, what the sidebar's number counts, a soft pill on a wash of the late
  // line's ink, no edge (said once, with the row's states); a word, not the unread dot, since reading the mail doesn't end it
  const lateTag = late && (
    <Badge aria-hidden data-testid="row-late" variant="neutral" className="h-4 rounded-full bg-draft-foreground/10 px-1.5 text-late-ink">
      {t("list.late")}
    </Badge>
  );
  /**
   * Plan 194 (after plan 173 put them on the preview's line): a three-line row's marks end its first line, before the
   * date, so the preview has its line to itself. Two category dots at most (every name is said to a screen reader and in
   * the title), then the glyphs; the words (Spam, Trash, Opened) stay by the date
   */
  const lineDots = dots.slice(0, 2);
  const lineMarks = (
    <>
      {lineDots}
      {clip}
      {star}
      {!reminderTop && bell}
    </>
  );
  const markCount = lineDots.length + Number(!!clip) + Number(!!star) + Number(!!bell && !reminderTop);
  const marks = (
    <>
      {dots}
      {clip}
      {star}
      {!reminderTop && bell}
      {lateTag}
      {placeTag}
      {keptTag}
    </>
  );
  // a wide row names its category, never only colors it (plan 158): on the narrowest the
  // name is shorter, then only its dot. Beside what's open there's no such column (the owner, 2027-01-01): the subject has
  // its room, and the conversation says its categories
  const wideCategory = wide && (
    <span title={cats.map((c) => c.name).join(", ") || undefined} className="flex w-[5.5rem] items-center gap-1.5 in-data-beside:hidden @max-[46rem]/rows:w-16 @max-[34rem]/rows:w-auto @max-[34rem]/rows:min-w-2 @max-[26rem]/rows:empty:hidden">
      {/* two at most in this slot: every name is in the title and said to a screen reader */}
      {dots.slice(0, 2)}
      {cats[0] && <span aria-hidden data-testid="row-category" className={cn("min-w-0 truncate text-xs @max-[34rem]/rows:hidden", quiet)}>{cats[0].name}</span>}
    </span>
  );
  // Apple Mail's "to which account" (plan 23): quiet text, at the end of the preview's line (before the date in
  // compact; never in List, plan 590), within a share of the line so the preview keeps the rest; an address truncates its local part first (shrink 100 to 1: a factor under 1 leaves overflow unresolved), then its @domain. Screen readers get it once, at the end.
  const accountTag = account && (
    <span
      aria-hidden
      data-testid="account-label"
      title={account.email}
      className={cn(
        "flex min-w-0 shrink-0 items-center text-xs",
        line ? "self-center" : onMarksLine,
        quiet,
        // (three lines, plan 173: with marks beside it a smaller share, so the preview keeps its first words at the narrowest list)
        line ? "max-w-[min(7rem,32%)]" : "ml-auto max-w-[min(8rem,40%)] pl-2",
      )}
    >
      {account.local !== undefined ? (
        <>
          <span className="min-w-[1ch] shrink-[100] truncate">{account.local}</span>
          <span className="min-w-0 truncate">{account.domain}</span>
        </>
      ) : (
        <span className="min-w-0 truncate">{account.text}</span>
      )}
    </span>
  );
  const date =
    reminderTop && reminder?.due ? (
      // plan 87: on the Inbox's top, the time it came back, in the attention ink (the mail's own date would read as out of order)
      <span data-testid="row-date" data-reminder className={cn("flex items-center gap-1 text-xs font-medium tabular", opened || checked ? "" : "text-unread-ink")}>
        <AlarmClock aria-hidden data-testid="row-reminder" data-due className="size-3" />
        {listDate(reminder.dueAt)}
      </span>
    ) : (
      dateLeaf((o) => <RowDate owed={o} title={remindersList && reminder?.kind === "noReply" ? t("remind.noReplySuffix") : undefined} className={cn("text-xs tabular", thread.unread ? "font-medium text-foreground" : "text-muted-foreground")} fallback={remindersList && reminder ? reminderShort(reminder.dueAt) : listDate(thread.lastDate)} />)
    );
  // a small tag at the row's own scale: its line box is no taller than the subject's, so no line moves for it
  const draft = hasDraft && <span data-testid="row-draft" className="shrink-0 text-xs leading-none font-medium text-draft-foreground">{t("list.draft")}</span>;
  // the row's own ink (the open row's on its fill), so sender and subject never drift apart. Plan 187, the owner: with no
  // preview the subject reads as the preview did, its quiet ink and its weight (read or unread), at the subject's size;
  // unread still shows by the sender's weight, the dot and the date
  const subjectInk = noPreview && !line ? cn("type-row-subject [font-weight:var(--type-row-snippet-weight)]", quiet) : cn(thread.unread ? "type-row-subject-strong" : "type-row-subject", tone);
  // its own line: only a very long subject truncates
  const subjectWords = thread.subject ? <Marked text={thread.subject} needles={match?.subject} /> : t("common.noSubject");
  const subject = (
    <span data-testid="row-subject" className={cn("min-w-0 truncate", subjectInk)}>
      {subjectWords}
    </span>
  );
  // plan 142: gated on the row's every state, as Draft's ink is (contrast.ts)
  const owedInk = "text-draft-foreground";
  const snippet = owedLeaf((o, r) => <RowSnippet thread={thread} owed={o} reason={r} ink={owedInk} quiet={quiet} match={match} excerpt={excerpt} lead={LEAD.own} two={previewLines === 2} placed={placed} />);
  const chip = code && <CodeChip threadId={thread.id} code={code} />;
  const reviewed = review !== null ? categories.find((c) => c.id === review) : undefined;
  const folded = (group ?? 0) > 1 ? group! : 0;
  const answer = reviewed && <ReviewControls threadId={thread.id} category={reviewed.name} count={folded} inline={wide} />;
  // plan 323: what else a folded row stands for, after its subject; a button over it unfolds them (ReviewButtons), so the
  // row says it in its own sentence instead
  const more = answer && folded > 0 && (
    <Badge aria-hidden variant="neutral" data-review-more={thread.id} className="cursor-pointer gap-0.5 font-medium tabular transition-colors duration-fast data-hover:bg-foreground/12 data-hover:text-foreground [:root[data-focus-ring]_&[data-focus]]:ring-2 [:root[data-focus-ring]_&[data-focus]]:ring-ring">
      {t("review.group.more", { count: folded - 1 })}
      <ChevronDown className="size-3" />
    </Badge>
  );
  // plan 24: List gives the pointer a checkbox. It takes the avatar's place while the avatar is under the pointer, and on
  // every row once one is checked (the list's data-many: CSS, so starting a selection re-renders only the row checked);
  // with no avatar, a slot of the avatar's size under a hovered row. Nothing moves: the two trade places where they stand,
  // what leaves shrinking and fading as what arrives pops in on the spring, within --motion-slow (composite only; motion
  // off makes it instant). Visibility rides the transition, so the leaving one stays drawn until it has faded. The row is the
  // option and `x` its key: this is for the pointer, and says nothing the row doesn't (no control inside an option)
  const picking = inList && interactive && included === undefined;
  const pickBox = (className: string, swap: string = PICK_SWAP) => (
    <CheckboxMark
      data-testid="row-pick"
      data-row-control
      checked={checked}
      className={cn(swap, className)}
      // no row press (no cursor move, no drag), no text selected by ⇧; the keys go to the list, as a row's press sends
      // them (x and Esc act on what was checked, not on a search field), without scrolling it
      onMouseDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.closest<HTMLElement>("[role=listbox]")?.focus({ preventScroll: true });
      }}
      onClick={(e) => {
        e.stopPropagation();
        pickRow(thread.id, e.shiftKey);
      }}
    />
  );
  // plan 161: in a preview the avatar beside the check is the check column too
  const toggles = included !== undefined && interactive;
  const avatar = !classic && (
    <span
      className={cn("shrink-0", !line && !big && "self-start mt-0.5", picking && "group/pick relative")}
      data-testid={toggles ? "row-include-avatar" : undefined}
      // plan 306: setup's picture glides it where its row's shape moves it (a large one sits centred on a row that grows)
      data-row-avatar
      onMouseDown={toggles ? (e) => { e.stopPropagation(); e.preventDefault(); e.currentTarget.closest<HTMLElement>("[role=listbox]")?.focus({ preventScroll: true }); } : undefined}
      onClick={toggles ? (e) => { e.stopPropagation(); toggleRow(thread.id); } : undefined}
    >
      <SenderAvatar
        name={debtor?.name ?? thread.fromName}
        email={debtor?.email ?? thread.fromEmail}
        // plan 22: never an icon for spam, whatever the view or the search (nor until the backend says a row stopped being spam)
        icon={icons && !thread.inSpam && !thread.hasSpam && !thread.spamHeld}
        person={thread.person === true}
        className={cn(
          compact
            ? "size-(--avatar-row-compact) text-[length:calc(var(--avatar-row-compact)*0.42)]"
            : wide
              ? "size-(--avatar-row-wide) text-[length:calc(var(--avatar-row-wide)*0.38)]"
              : "size-(--avatar-row) text-[length:calc(var(--avatar-row)*0.34)]",
          picking && cn(SWAP, "ease-spring group-hover/pick:invisible group-hover/pick:scale-50 group-hover/pick:opacity-0 group-hover/pick:ease-exit", SWAP_AWAY),
        )}
      />
      {/* (the box's hit area runs past it, never as far as the sender) */}
      {picking && pickBox("absolute inset-0 m-auto group-hover/pick:visible group-hover/pick:scale-100 group-hover/pick:opacity-100 group-hover/pick:ease-spring")}
    </span>
  );
  // one mark in every design and layout: on the marks' column (13 px into the row, 7 before the text), on the sender's
  // line, never on an avatar. A check takes the dot's place, moving nothing (the row's weight still says unread)
  const onSenderLine = line ? "top-1/2" : "top-[calc(var(--type-row-from-leading)/2)]";
  // List's checkbox says checked, so it needs no check beside it
  const dot =
    checked && included === undefined && !picking ? (
      <Check aria-hidden data-testid="row-check" className={cn("absolute -left-[13px] size-3 -translate-y-1/2 text-row-selected-foreground [--icon-line:1.5px]", onSenderLine)} />
    ) : (
      thread.unread && included === undefined && <span data-testid="row-unread-dot" className={cn("absolute -left-[11px] size-2 -translate-y-1/2 rounded-full bg-unread", onSenderLine)} />
    );
  // With no avatar, List's rows keep a slot of Lumen's wide avatar's size where one would be, at rest too, so nothing
  // moves for the box: the unread dot sits in it, and over a hovered row or while a selection is made the full box
  // takes its place (one mark per slot)
  // (a picture's rows keep it too: plan 500)
  const slot = inList && included === undefined && classic && (
    <span data-testid="row-pick-slot" className={cn("relative flex w-6 shrink-0 items-center justify-center", line ? "self-stretch" : "h-(--type-row-from-leading) self-start")}>
      {thread.unread && <span data-testid="row-unread-dot" className={cn("size-2 rounded-full bg-unread", FADE, "group-hover/row:invisible group-hover/row:opacity-0 group-data-many/list:invisible group-data-many/list:opacity-0")} />}
      {picking && pickBox("absolute inset-0 m-auto group-hover/row:visible group-hover/row:opacity-100", PICK_FADE)}
    </span>
  );
  /** the marks' column, or the slot that holds them */
  const lead = slot || dot;
  /**
   * Plan 194: what gives way on a three-line row's first line, when it's short: the marks first, whole, from the end (the
   * bell, then the star, …: their box is one glyph tall and wraps, so what doesn't fit drops below it, out of sight), then
   * the sender truncates; the code, the words and the date never do. They take only what the sender (65% at most) leaves.
   * Plan 310: clipped with 4 px to spare, so a filing's pill (2 px taller each way, its dot's 4 px margin) shows whole and a
   * wrapped line (20 px down) still doesn't
   */
  const topMarks = markCount > 0 && (
    <span data-testid="row-marks" title={cats.length > 2 ? cats.map((c) => c.name).join(", ") : undefined} className="flex h-3 min-w-0 flex-1 basis-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-2 overflow-clip pl-1 @container/marks [overflow-clip-margin:4px]">
      {lineMarks}
    </span>
  );
  // who, how many, the marks, when (a code beside the time, the one mark acted on at a glance); in Review all the marks
  // stay by the date, its answers having the preview's line
  const firstLine = (
    <div className="flex min-w-0 items-center gap-1.5 [&>[data-testid=row-from]]:max-w-[65%]">
      {from}
      {count}
      {!answer && topMarks}
      <span className={cn("flex shrink-0 items-center gap-1.5 pl-1", (answer || !topMarks) && "ml-auto")}>
        {chip}
        {answer ? marks : <>{lateTag}{placeTag}{keptTag}</>}
        {date}
      </span>
    </div>
  );
  // Apple Mail's three lines: who, what about, how it starts (plan 80: in Review, the answers take the preview's place, so they have the width);
  // the account ends the preview's line, under the date, the names one column down the list
  const accountShown = !answer && accountTag;
  // plan 187: with no preview the account ends the subject's line instead (Review always has its line); two lines keep
  // their height when the words fit in one, so no row's text sits off its neighbours'
  const lines = (
    <>
      {firstLine}
      {/* (with no preview, NO_PREVIEW_GAP above it: two lines read as one block otherwise, the owner) */}
      <div className={cn("flex min-w-0 items-baseline gap-1.5", noPreview && !answer && "mt-1")}>
        {subject}
        {more}
        {draft}
        {noPreview && !answer && accountShown}
      </div>
      {(!noPreview || answer) && (
        <div className={cn("flex min-w-0", previewLines === 2 ? "min-h-[calc(var(--type-row-snippet-leading)*2)] items-start" : "items-baseline")}>
          {answer || snippet}
          {accountShown}
        </div>
      )}
    </>
  );

  // plan 188: the rest, said once at the end in one sentence (categories, Spam or Trash, attachments, account, code, reminder)
  const tail = [folded > 0 ? t("review.group.sr", { count: folded - 1 }) : null, cats.length ? formatList(cats.map((c) => c.name)) : null, place && t(place === "spam" ? "list.row.inSpam" : "list.row.inTrash"), attached ? t("list.row.attachments") : null, account ? t("list.row.account", { account: account.text }) : null, code ? t("codes.sr", { code }) : null, reminder ? (reminder.due ? t("remind.due") : t("remind.pending")) : null].filter(Boolean).join(", ");
  return (
    <div
      role="option"
      id={rowId}
      aria-posinset={position}
      aria-selected={inSelection}
      // plan 161, pass 2: in a preview, whether the row is in it: checked, as its check shows (the cursor is aria-selected)
      aria-checked={included}
      data-cursor={selected || undefined}
      data-opened={opened || undefined}
      data-testid="thread-row"
      data-thread-id={thread.id}
      data-unread={thread.unread || undefined}
      data-late={late || undefined}
      data-messages={thread.messageCount > 1 ? thread.messageCount : undefined}
      data-checked={checked || undefined}
      data-included={included}
      data-pending={pending || undefined}
      data-layout={layout}
      data-wide={(wide && !compact) || undefined}
      onMouseDown={interactive ? (e) => e.button === 0 && pressRow(thread.id, { meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey }) : undefined}
      onClick={interactive ? (e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && releaseRow(thread.id) : onPress}
      className={cn(
        "group/row absolute left-0 w-full cursor-default px-5 select-none",
        "flex flex-col justify-center",
        // the selection is an inset, rounded shape (the design's radius), wider at the start for the marks' column
        ROW_SHAPE,
        // classic rows, in Split (List has none: plan 590): one hairline separator, hidden under the selection and above it (rows render in list order, so the next sibling is the next row)
        classic && !inList && "after:absolute after:right-4 after:bottom-0 after:left-5 after:h-(--hairline-w) after:bg-hairline [&:has(+[data-checked])]:after:hidden [&:has(+[data-cursor])]:after:hidden",
        // plan 158: one family. Open (List's cursor too) and checked share the selection's fill; the open row's mark is its
        // rail (none while several are checked: the reader shows them, not it), a checked row's its check. Among several,
        // a cursor outside them is only a place: the hover's fill, outlined once j/k moved it
        opened || checked ? "text-row-selected-foreground before:bg-row-selected after:hidden" : "text-foreground hover:before:bg-row-hover",
        selected && !checked && "group-data-many/list:text-foreground group-data-many/list:before:bg-row-hover",
        // (ROW_OUTLINE, written out for the class scanner)
        selected && "group-data-keyed/list:before:shadow-[inset_0_0_0_2px_var(--ring)]",
        // the check takes the gutter, and the content line moves over as one
        included !== undefined && "pl-10",
        // left out: quiet, without going under the contrast a row's text must hold
        (included === false || pending) && "[&>*:not([data-slot=checkbox])_*]:text-muted-foreground",
      )}
      style={{ transform: `translateY(${top}px)`, height }}
    >
      {/* plan 158: the open row's mark, straight inside the selection's rounded edge; none while several are checked */}
      {/* (a checked row's mark is its check, on the same column) */}
      {included !== undefined && (
        // the row is the option and `x` its key: this is for the pointer, and says nothing the row doesn't. Plan 161: the
        // whole check column at the row's height is the target (the body opens the mail, to check it before Apply)
        // (a checkbox to assistive tech, for the pointer: not in the Tab order, the row and x are the keyboard's way)
        <span role="checkbox" aria-checked={included} aria-label={t("action.row.include", { subject: thread.subject || t("common.noSubject") })} data-testid="row-include" data-row-control data-checked={included || undefined} className="absolute inset-y-0 left-0 w-10" onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); e.currentTarget.closest<HTMLElement>("[role=listbox]")?.focus({ preventScroll: true }); }} onClick={(e) => { e.stopPropagation(); toggleRow(thread.id); }}>
          {/* plan 162 (after ai162-r01): the digest's quiet box, the one tick for picking mail for a batch (six solid squares were the loudest thing on screen) */}
          <CheckboxMark quiet checked={included} className="absolute top-1/2 left-5 -translate-y-1/2" />
        </span>
      )}
      {wide ? (
        // a table: sender, then subject and preview as one line, then fixed columns on the right edge (category, star,
        // date; plan 590: no account, no attachment), so the eye runs down each. What's narrow gives way from the left of them, the preview first;
        // in the narrowest (plan 590: beside what's open) no column is kept for a mark the row hasn't, so a subject still reads
        <div className="relative flex min-w-0 items-center gap-3 @max-[26rem]/rows:gap-2">
          {lead}
          {avatar}
          {/* the full-width list's code sits with the sender, out of the subject's way (plan 72) */}
          <span className="flex w-[clamp(8rem,15%,12rem)] shrink-0 items-center gap-1.5 @max-[26rem]/rows:w-24 @max-[22rem]/rows:w-20">
            {from}
            {count}
            {/* (in the narrowest its copy button alone, so the sender reads: the digits are on the conversation) */}
            {chip && <span className="contents @max-[26rem]/rows:[&_[data-code-digits]]:hidden @max-[26rem]/rows:[&_[data-testid=row-code]]:px-1">{chip}</span>}
          </span>
          {/* plan 193: subject then preview, one flowing line (plan 160's subject column left a gap before every short
              subject's preview); the preview is what gives way; the meta columns follow it on the right */}
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <span data-testid="row-subject" className={cn(WIDE_SUBJECT, subjectInk)}>{subjectWords}</span>
            {more}
            {/* what a row is, not a column: beside the subject, so the columns on the right never move */}
            {draft}
            {/* (at the list's least, its date says when it was owed) */}
            {lateTag && <span className="contents @max-[22rem]/rows:hidden">{lateTag}</span>}
            {keptTag}
            {placeTag}
            {reminder && !reminderTop && bell}
            {/* (Review's answers and the subject share what's short, so neither goes whole; beside what's open the answers are glyphs, whole) */}
            {answer ? <span className="ml-auto flex min-w-0 justify-end @max-[46rem]/rows:shrink-0">{answer}</span> : owedLeaf((o, r) => <WideSnippet thread={thread} owed={o} reason={r} ink={owedInk} quiet={PREVIEW_INK} match={match} excerpt={excerpt} placed={placed} />)}
          </span>
          <span data-testid="row-marks" className="flex shrink-0 items-center justify-end gap-1.5">
            {wideCategory}
            <span className="flex w-3 justify-center @max-[26rem]/rows:empty:hidden">{star}</span>
          </span>
          {/* (room for a date of another year, "Oct 22, 2026", on its one line; beside what's open, only when there is one) */}
          <span className={cn("flex w-20 shrink-0 justify-end whitespace-nowrap in-data-beside:w-auto in-data-beside:min-w-[3.75rem]", answer && "@max-[34rem]/rows:hidden")}>{date}</span>
        </div>
      ) : line ? (
        <div className={cn("relative flex min-w-0 items-center", classic ? "gap-2" : "gap-2.5")}>
          {lead}
          {avatar}
          {/* plan 160: the sender in a column; plan 193: the preview right after the subject */}
          <span className={SENDER_COLUMN}>
            {from}
            {count}
          </span>
          {/* (a few characters of subject stay whatever the width: the sender's column gives way first) */}
          <span className="flex min-w-16 flex-1 items-center gap-2">
            <span data-testid="row-subject" className={cn(FLOWING_SUBJECT, subjectInk)}>{subjectWords}</span>
            {draft}
            {owedLeaf((o, r) => <RowTail thread={thread} owed={o} reason={r} ink={owedInk} quiet={PREVIEW_INK} match={match} excerpt={excerpt} placed={placed} />)}
          </span>
          {answer}
          {accountTag}
          {chip}
          <span className={cn("flex shrink-0 items-center gap-1.5", !answer && "ml-auto")}>
            {marks}
            {date}
          </span>
        </div>
      ) : classic && !slot ? (
        <div className="relative flex min-w-0 flex-col">
          {dot}
          {lines}
        </div>
      ) : classic ? (
        <div className="relative flex min-w-0 gap-2">
          {slot}
          <div className="flex min-w-0 flex-1 flex-col">{lines}</div>
        </div>
      ) : (
        <div className={cn("relative flex min-w-0", big ? "items-center gap-3" : "gap-2.5")}>
          {dot}
          {avatar}
          <div className="flex min-w-0 flex-1 flex-col">{lines}</div>
        </div>
      )}
      {tail && <span className="sr-only">. {tail}</span>}
    </div>
  );
}
