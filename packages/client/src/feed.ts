import { dayKeyOf, DIGEST_FEED_ROW, DIGEST_ROW_ID, type DigestRow, type FeedRowId, type ThreadSummary, type TodayCounts, type TodayGroupKind, type TodayHistoryItem, type TodayItem, type TodayList, type TodayWhy } from "@terno/core";
import { t } from "@terno/i18n";
import { alsoLine, taskOf, type TodayTask } from "./dated";

/**
 * What matters as one feed (plans 210 and 324), the same on the desktop and the phone (plan 375): its groups' order, its rows
 * (a row per item, held rows where they were, the digest's, the history), what's drawn between them (the pills) and its
 * lead. Pure: the desktop's store and the phone's screen hold the state and call these.
 */

/**
 * Plan 210: the feed's headings: Missed, Today, a day ahead (`day:YYYY-MM-DD`; the owner, by day, not by kind), and the
 * history below them. Iteration 3: Today's "Waiting on you" (`waiting`), a quiet sub-heading inside Today. Iteration 4
 * (the Codex review's revision 9): Coming up is the feed's last part, behind its own disclosure, its rows under buckets of
 * their own (`coming:YYYY-MM-DD`, `coming:week:YYYY-MM-DD`), never joining the days above. Iteration 5 (revision 5):
 * Ahead (`ahead`), what shows past the seven days, one heading after them with no date in it, before Coming up.
 */
export type FeedGroupKind = "missed" | "today" | "waiting" | `day:${string}` | `week:${string}` | "ahead" | `coming:${string}` | "history";

/** Plan 210 (iteration 4): a Coming up bucket's own key (`displayBucket`'s: a day, or `week:` and its Monday), or null. */
export const comingBucket = (kind: FeedGroupKind | undefined): string | null => (kind?.startsWith("coming:") ? kind.slice(7) : null);

/** A feed heading's day ("YYYY-MM-DD"), or null for Missed, Today, a week and the history (iteration 4: Coming up's too). */
export const groupDay = (kind: FeedGroupKind): string | null => {
  const k = comingBucket(kind) ?? kind;
  return k.startsWith("day:") ? k.slice(4) : comingBucket(kind) !== null && !k.startsWith("week:") ? k : null;
};

/** Plan 210 (iteration 3, revision 9): a week's heading's Monday ("YYYY-MM-DD"), past the first two weeks' days; else null. */
export const groupWeek = (kind: FeedGroupKind): string | null => {
  const k = comingBucket(kind) ?? kind;
  return k.startsWith("week:") ? k.slice(5) : null;
};

/**
 * The headings' order: Missed, Today, its Waiting on you, the days in theirs, Ahead (iteration 5), Coming up's buckets in
 * theirs, the history (as text: a day's key sorts as its day).
 */
// (a week's buckets come after every day's: the days end on a Sunday, its Monday is past them)
const rankOf = (kind: FeedGroupKind): string => (kind === "missed" ? "0" : kind === "today" ? "1" : kind === "waiting" ? "1w" : kind === "ahead" ? "3" : kind === "history" ? "5" : `${comingBucket(kind) !== null ? "4" : "2"}${groupDay(kind) ?? groupWeek(kind)}`);

/**
 * Plan 210 (iteration 2, the owner: "a row per item"): one of the feed's rows, by its own identity (`FeedRowId`: an item's,
 * a waiting conversation's, a reminder's, the digest's), never its conversation's: two items of one conversation are two
 * rows, each opened, walked by j/k, held and acted on apart. Its conversation is what opening it shows.
 */
export interface FeedRow {
  id: FeedRowId;
  /** the conversation it opens (the digest's row: `DIGEST_ROW_ID`) */
  threadId: number;
  /** its heading; none for the digest's */
  group?: FeedGroupKind;
  /** an open-part row: what the backend said of it */
  entry?: TodayItem;
  /** a history line */
  line?: TodayHistoryItem;
  /** what its Done, Remove, Later and D act on; none for a waiting row, a reminder, a history line or a held row */
  task?: TodayTask;
  /** one of Coming up's, under its bucket while Coming up is open: drawn quietly */
  ahead?: boolean;
  /** no longer the backend's (done, settled, moved) but kept where it was while it's open or checked: words only */
  held?: boolean;
}

/** A promise in Coming up or Missed names a day (only dated ones are placed there), whatever an older backend said of it. */
const dayKnown = (why: TodayWhy, kind: TodayGroupKind): TodayWhy => (why.promise && why.promise.dated === undefined && (kind === "comingUp" || kind === "ahead" || why.missed) ? { ...why, promise: { ...why.promise, dated: true } } : why);

/**
 * Plan 210: the sections as the feed's groups, in order: Missed, Today, then a group per day ahead. Iteration 3 (revision
 * 9): a heading ahead is the section's bucket, the backend's (`displayBucket`): its day for the first two weeks, then its
 * week, whose rows go by their own days. Iteration 4 (revision 9): while it's open, Coming up's rows are its own buckets
 * after them all, in the backend's order, never joining a day above. Iteration 5 (revision 5): what shows past the seven
 * days is one group, Ahead, by the backend's order (its rows' own days), between the days and Coming up.
 */
function feedGroups(list: TodayList, open: boolean): { kind: FeedGroupKind; items: { item: TodayItem; section: TodayGroupKind }[] }[] {
  const today = dayKeyOf(list.now || Date.now());
  const groups = new Map<FeedGroupKind, { item: TodayItem; section: TodayGroupKind }[]>();
  for (const section of list.sections) {
    if (section.kind === "comingUp" && !open) continue;
    const day = section.day ?? null;
    const bucket = section.bucket ?? day;
    // (Today's "Waiting on you" is its own heading, under Today's: plan 210, iteration 3)
    const kind: FeedGroupKind =
      section.kind === "comingUp" ? `coming:${bucket ?? today}` : section.kind === "ahead" ? "ahead" : section.kind === "missed" ? "missed" : section.part === "waiting" ? "waiting" : day === null || day <= today ? "today" : bucket!.startsWith("week:") ? (bucket as `week:${string}`) : `day:${day}`;
    const rows = groups.get(kind) ?? [];
    for (const item of section.items) rows.push({ item, section: section.kind });
    groups.set(kind, rows);
  }
  return [...groups.entries()].sort(([a], [b]) => (rankOf(a) < rankOf(b) ? -1 : rankOf(a) > rankOf(b) ? 1 : 0)).map(([kind, items]) => ({ kind, items }));
}

/** Plan 204: what Coming up holds, shown or not (never counted). */
export const comingUpCount = (list: TodayList): number => list.sections.reduce((n, x) => n + (x.kind === "comingUp" ? x.items.length : 0), 0);

export interface FeedRowsOptions {
  /** Coming up's disclosure is open: its rows join the feed, after the open part and the digest */
  comingUpOpen: boolean;
  now?: number;
  /** the rows drawn before this answer, where held rows are put back */
  prior?: readonly FeedRow[];
  /** the rows kept where they were while they leave the answer (revision 9): the open one, the checked ones */
  held?: ReadonlySet<FeedRowId>;
  /** plan 249: the row open in the reader, kept even when the user's words now hide it */
  reading?: FeedRowId;
}

/**
 * Plan 210 (iteration 2): an answer as the feed's rows, in order: the open part by group (Coming up's only while it's open),
 * held rows where they were, the digest's after the open part, then the history's lines, each id once.
 */
export function feedRows(list: TodayList, o: FeedRowsOptions): FeedRow[] {
  const now = o.now ?? Date.now();
  const rows: FeedRow[] = [];
  for (const group of feedGroups(list, o.comingUpOpen)) {
    for (const { item, section } of group.items) {
      const why = dayKnown(item.why, section);
      const task = taskOf(why, now, item.thread);
      const entry = why === item.why ? item : { ...item, why };
      rows.push({ id: item.id, threadId: item.thread.id, group: group.kind, entry, ...(task ? { task: item.also?.length ? { ...task, also: item.also.map((a) => alsoLine(a, now)).join(" · ") } : task } : {}), ...(section === "comingUp" ? { ahead: true } : {}) });
    }
  }
  // held rows where they were: after the nearest row before them that's still here, in their own group (a row the
  // selection keeps, words only: what it was is no longer the backend's to act on)
  const prior = o.prior ?? [];
  const keep = o.held ?? new Set<FeedRowId>();
  const here = new Set(rows.map((r) => r.id));
  // plan 249: a held row the user's words now hide lets go, but for the one open in the reader (its place is kept while read)
  const hidden = new Set(list.hidden ?? []);
  prior.forEach((was, i) => {
    if (!keep.has(was.id) || here.has(was.id) || (hidden.has(was.id) && was.id !== o.reading)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k--) {
      const idx = rows.findIndex((r) => r.id === prior[k]!.id);
      if (idx >= 0) {
        at = idx + 1;
        break;
      }
    }
    const { task: _task, ...words } = was;
    rows.splice(at, 0, { ...words, held: true });
    here.add(was.id);
  });
  // plan 324 (Codex code review, 8): a held row put back by its old neighbour stays in its own part: the open part above
  // Coming up, whatever arrived meanwhile, so no live row lands under the pills (a stable sort keeps each part's order)
  rows.sort((a, b) => (comingBucket(a.group) !== null ? 1 : 0) - (comingBucket(b.group) !== null ? 1 : 0));
  // plan 204 (after the panel, revision 10): the digest is the open part's last row, under no heading of its own; plan 210
  // (iteration 4): Coming up's buckets come after it, the feed's last part before the history
  if (list.digest && digestHasRow(list.digest)) {
    const coming = rows.findIndex((r) => comingBucket(r.group) !== null);
    rows.splice(coming < 0 ? rows.length : coming, 0, { id: DIGEST_FEED_ROW, threadId: DIGEST_ROW_ID });
  }
  // plan 210: the history after the automated section, its first page (or as deep as the list had it): a line per item
  for (const line of list.history?.items ?? []) {
    if (here.has(line.id)) continue;
    here.add(line.id);
    rows.push({ id: line.id, threadId: line.thread.id, group: "history", line });
  }
  return rows;
}

export type Drawn =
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

/** Plan 162 (after ai162-r02): what's still in the Inbox, read or not: the page lists them all (the row counted the unread, "1" beside 4) */
const inInbox = (digest: DigestRow): number => digest.liveIds.length + (digest.readIds?.length ?? 0);

/**
 * Whether the digest has a row in the feed: while it's being made or has failed (each says so), else while it lists
 * something. A ready digest that lists nothing (the model filed every issue under "other", every sender was left out, a
 * space holds none of them) said "0 archived" and opened an empty page. Automated mail's, while some is still in the
 * Inbox, as the backend draws it (plan 312: "0 automated messages" stayed after the last one was archived from the reader).
 */
export const digestHasRow = (digest: DigestRow): boolean => digest.state !== "ready" || (digest.automated ? inInbox(digest) > 0 : digest.items.length > 0);

/**
 * What the digest's row says, and the header's way to it (plan 161). With nothing left in the Inbox (read ones are still
 * there, counted), every item it lists has left it: "N archived", as the page marks them.
 */
export const digestLabel = (digest: DigestRow): string =>
  digest.state === "pending" ? t("today.digest.preparing") : digest.state === "failed" ? t("today.digest.failedShort") : digest.automated ? t("today.digest.automatedRow", { count: inInbox(digest) }) : inInbox(digest) ? t("today.digest.row", { count: inInbox(digest) }) : t("today.digest.archivedRow", { count: digest.items.length });

/**
 * Plan 324: What matters' numbers said as its lead, two sentences at most, run on as one line (the owner: "lets make it one
 * line"). What's due ("1 missed and 3 to do today."), in the rows' calmer ink (`feed-ink`, the owner); who is waiting
 * ("5 waiting on you, 1 overdue."), quieter after it, or in that ink on its own; both in medium weight, as the rows' sentences. The same disjoint parts as plan 210's line (iteration 3: missed, to do today, waiting; iteration 5:
 * the broken promises needed ahead beside waiting, never added again), so the sidebar's badge still reads as their sum; a
 * part that's nothing isn't said.
 */
export function todayLead(c: TodayCounts): { due: string | null; waiting: string | null } {
  const missed = c.missed > 0 ? t("today.line.missed", { count: c.missed }) : null;
  const today = c.today > 0 ? t("today.line.today", { count: c.today }) : null;
  const due = missed && today ? t("today.lead.and", { a: missed, b: today }) : (missed ?? today);
  const waiting = c.waiting > 0 ? t("today.lead.waiting", { count: c.waiting }) : null;
  const said = waiting !== null && c.overdue > 0 ? t("today.line.overdue", { count: c.overdue, waiting }) : waiting;
  return { due: due && t("today.lead.sentence", { text: due }), waiting: said && t("today.lead.sentence", { text: said }) };
}

/** An item's avatar: who, their icon allowed (plan 22), and whether they write as a person (plan 158). */
export interface Face {
  name: string;
  email: string;
  icon: boolean;
  person: boolean;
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
