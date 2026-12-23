import { nextColor, type Category, type CategoryColor, type TodayCounts, type TodayItem, type ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";
import type { FeedRow } from "./feed";
import { proSampleCast, sampleThread } from "./first-run-pro-sample";

/**
 * Plan 98: the mailbox the first-run preview shows, before there's any mail. Plan 501: an ordinary morning, forty-three
 * unread emails, three that need you (Maya's dinner, Lumio's bill, Daniel's launch date) and forty automated ones; "What
 * matters" shows the same three, as their own conversations. Written in the user's language (firstRun.sample.*,
 * firstRun.reel.*), dated relative to now. Ids are negative so nothing in the stores (selection, drafts, codes, reminders)
 * can ever match one; the preview reads none of them anyway.
 */
export interface SampleMailbox {
  threads: ThreadSummary[];
  categories: Category[];
  /** the one account a new person has (plan 500) */
  account: { displayName: string; email: string; color: CategoryColor };
  /** the open conversation: the first thread's newest message */
  open: { thread: ThreadSummary; to: string; body: string };
  /** what each email says, opened (an automated one's is its preview: that's all there is to say) */
  bodies: Map<number, string>;
  /** the one still unread where the picture shows a look, not a morning to get through (the owner: all of them unread overwhelms) */
  unread: number;
  /** plan 501: "What matters" on this morning: the three, and how many are left to one line */
  matters: { counts: TodayCounts; rows: FeedRow[]; threads: Map<number, ThreadSummary>; automated: ThreadSummary[] };
}

const MIN = 60_000;
/** the gap between one email and the next, so the forty-three span a night and a morning */
const APART = 19 * MIN;

/** The automated emails' senders, by subject (firstRun.reel.N): names, the same in every language. The phone's reel shows them too (plan 463). */
export const REEL_SENDERS: Record<number, string> = {
  1: "Northwind Air", 2: "The Weekly Edit", 4: "Parcelly", 5: "Linkwise", 7: "Fieldnote", 8: "Orbit Bank", 10: "Cartwheel",
  11: "Planbook", 12: "Pixelpost", 13: "Brightside Gym", 15: "Morning Brief", 16: "Tidy", 17: "Harbor & Co.", 18: "Streamly",
  20: "Grove Market", 21: "Kiteboard", 22: "Townhall", 23: "Dev Digest", 24: "Seatfinder", 26: "Coinjar", 27: "Notewise",
  28: "Rideshare", 29: "Bookshelf", 31: "Quill", 32: "Pantry", 33: "Pulse", 34: "Tablemate", 35: "Securo", 36: "Nomad Stays",
  37: "Audiobox", 38: "Ledgerly", 39: "Postcard", 40: "Wanderly", 41: "Screenwise", 42: "Keyring", 43: "Shopfront",
  44: "Cloudpin", 45: "Fernway Library", 46: "Cityline",
};
/** the order they came in, newest first: the three that need you among the rest, as a real Inbox has them */
const MORNING = ["maya", "trip", "lumio", 2, "daniel", 4, 5, "weekly", 12, 10, 8, 15, 21, "harbor", 20, 1, 7, 18, 23, 11, 13, 24, 17, 26, 27, 28, 29, 31, 22, 32, 33, 34, 35, 36, 37, 39, 40, 41, 42, 43, 44, 45, 46] as const;
type Named = Extract<(typeof MORNING)[number], string>;
type Reel = Extract<(typeof MORNING)[number], number>;

const CATEGORIES: { id: number; key: "firstRun.sample.category.travel" | "firstRun.sample.category.work"; color: CategoryColor }[] = [
  { id: -1, key: "firstRun.sample.category.travel", color: "cyan" },
  { id: -2, key: "firstRun.sample.category.work", color: "brown" },
];

/** "What matters", in its order: the bill, the dinner, the question */
const NEEDS = ["lumio", "maya", "daniel"] as const;

/** The morning's named emails: the three that need you are the Pro sample's own conversations (one id in every picture). */
export function morningEmails(now = Date.now(), cast = proSampleCast(now)): Record<Named, ThreadSummary> {
  const at = (n: Named) => now - 12 * MIN - MORNING.indexOf(n) * APART;
  const { dinner, lumioBill, roadmap } = cast.threads;
  return {
    maya: { ...dinner, snippet: t("firstRun.sample.1.snippet"), unread: true, lastDate: at("maya") },
    trip: sampleThread(-302, { name: t("firstRun.sample.2.from"), email: "trips@northwind.example" }, t("firstRun.sample.2.subject"), at("trip"), { snippet: t("firstRun.sample.2.snippet"), unread: true, hasAttachments: true, categoryIds: [-1] }),
    lumio: { ...lumioBill, subject: t("firstRun.sample.lumio.subject"), snippet: t("firstRun.sample.lumio.snippet"), unread: true, lastDate: at("lumio") },
    daniel: { ...roadmap, snippet: t("firstRun.sample.3.snippet"), unread: true, starred: true, categoryIds: [-2], lastDate: at("daniel") },
    weekly: sampleThread(-304, { name: t("firstRun.sample.4.from"), email: "hello@studio-weekly.example" }, t("firstRun.sample.4.subject"), at("weekly"), { snippet: t("firstRun.sample.4.snippet"), unread: true }),
    harbor: sampleThread(-306, { name: t("firstRun.sample.6.from"), email: "statements@harborbank.example" }, t("firstRun.sample.6.subject"), at("harbor"), { snippet: t("firstRun.sample.6.snippet"), unread: true }),
  };
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "");

/** Built once when the setup opens (no timer: its dates don't move while it shows). */
export function sampleMailbox(now = Date.now()): SampleMailbox {
  const cast = proSampleCast(now);
  const named = morningEmails(now, cast);
  const reel = (n: Reel, i: number): ThreadSummary =>
    sampleThread(-400 - n, { name: REEL_SENDERS[n]!, email: `news@${slug(REEL_SENDERS[n]!)}.example` }, t(`firstRun.reel.${n}`), now - 12 * MIN - i * APART, { snippet: t(`firstRun.reel.${n}.snippet`), unread: true });
  const threads = MORNING.map((n, i) => (typeof n === "number" ? reel(n, i) : named[n]));
  const bodies = new Map(threads.map((x) => [x.id, x.snippet]));
  bodies.set(named.maya.id, t("firstRun.sample.1.body"));
  bodies.set(named.lumio.id, t("firstRun.sample.lumio.body"));
  bodies.set(named.daniel.id, t("firstRun.sample.3.body"));

  // the Pro sample's items, on this morning's emails (they came today)
  const rows = NEEDS.map((n): FeedRow => {
    const item: TodayItem = cast.items[n];
    const thread = named[n];
    const why = { ...item.why, came: thread.lastDate };
    const row = cast.feed.rows.find((r) => r.id === item.id)!;
    return { ...row, entry: { ...item, thread, why } };
  });
  const needs = new Set(rows.map((r) => r.threadId));
  const count = (group: FeedRow["group"]) => rows.filter((r) => r.group === group).length;
  const matters = {
    counts: { missed: count("missed"), today: count("today"), waiting: count("waiting"), overdue: 0 },
    rows,
    threads: new Map(threads.filter((x) => needs.has(x.id)).map((x) => [x.id, x])),
    automated: threads.filter((x) => !needs.has(x.id)),
  };
  const categories: Category[] = CATEGORIES.map((c, i) => ({ id: c.id, name: t(c.key), color: c.color, position: i, autoApply: false, showInInbox: true }));
  return {
    threads,
    // under the one Split has open, so it's the same row in both layouts
    unread: named.trip.id,
    categories,
    account: { displayName: t("firstRun.sample.account"), email: "you@example.com", color: nextColor([]) },
    open: { thread: threads[0]!, to: t("firstRun.sample.to"), body: t("firstRun.sample.1.body") },
    bodies,
    matters,
  };
}
