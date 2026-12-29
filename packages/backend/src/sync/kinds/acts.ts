import { formatHlc, parseHlc } from "@terno/cloud-protocol";
import { ANSWERED_WITH_PROMISE, datedScheduleSnapshot, handoffOfTarget, promiseScheduleSnapshot, type DecidedItem, type HandedSync, type ItemChanges, type ItemIdentity, type MailStore, type SyncChange } from "@terno/store";
import { dayKeyOf, HANDED, refKey, type DatedRow, type FollowupRow, type HandedTo, type ItemRef, type PreparedReply, type ReplyState, withoutQuotes } from "@terno/core";
import { DATED_TEXT_CHARS } from "@terno/ai";
import { RpcError } from "@terno/core/rpc";
import { joinChanges } from "../changes";
import type { RecordsEngine } from "../engine";
import { accountKey, accountOfKey, InvalidRecord, type ApplyResult, type KindAdapter, type PastRecords, type PastValue, type RemoteChange } from "../kinds";
import { recordKey, splitKey, type SyncThreads } from "../threads";
import { patchesFor, rowItems } from "../../today-rows";
import { scheduleChanges } from "../../today-schedule";
import { saysQuote, toldApart } from "./same-words";

/**
 * Plan 320 §6: the person's acts on AI rows follow them to their other devices. Done, Remove, Later, Change…, an Undo that
 * reopens and Hand to… on a dated item, a follow-up (a promise of yours, a wait, a promise owed to you) or an item the
 * person's words brought; and Reply ready used or dismissed (and their Undo).
 *
 * **One record an item** (`act`, ungated, the person's mark, expiring 120 days after its last write). Its value is the
 * item's state as the person left it (open, with its Later and its own day; done; removed; handed to someone), whole, so
 * the newest act wins and an offline device that only sees the last still ends where the person did. Only the person's
 * commands write one (`items`, `reply`, `handedMaker`), in the same unit as the change; a closing by mail, a reader's move or
 * settle, and presentation (the Inbox's top, a summary's line) never do.
 *
 * **Identity, frozen at extraction.** The stable key is the message's (sync/threads.ts: Gmail's or Outlook's id, IMAP's
 * Message-ID only when it's the account's one message with it) and the item's own: its source, its place in the message and
 * a hash of its words as the reader first wrote them (`today.identities`, SQL v92). The value carries a fallback: the item's
 * kind and due day as read. An act lands on the item its key names, else on the message's one item of that kind and day
 * (two devices that worded it differently) when the act's own device read only one of that kind and day there too
 * (`oneKind`), else, when both read as many of that kind and day, on the one of them whose words are its own's and no other's
 * of the act's device (`words`, `others`: two promises of one message, due alike, worded otherwise on each device), else
 * (plan 420) on the message's one item
 * from that source whatever its day (or kind, but a follow-up's role), when the act's own device read the message so too
 * (`one`), else it waits.
 *
 * **Waiting** (plan 420). An act whose message or item isn't here waits in the mirror (anchored by its message key) and lands
 * when the reader writes the item (`extracted`, after the reader's commit), for as long as it lives (120 days from its
 * clock): never dropped at a week, nor by a reader's run that found no match. Its own bound, by clock (`pruneWaitingActs`),
 * keeps it apart from the other waiting records'. A reader that committed while a pull looked for its row is caught after
 * the pull's write (`waited`), and a delayed landing binds only the clock it applied.
 *
 * **Newest wins across keys.** Two devices that read an item differently write under two keys; a device folds every act
 * record bound to the item's thread that lands on the item, newest clock first, whatever order they came in, inside What
 * matters' matcher; and an act older than the row's own last decision by the person (the act that put it so, else when they
 * closed it or changed its day) leaves the row as it is, and the rows it would close or reopen with it (plan 420): an act
 * explains the row only when it was made at the moment the row keeps (Astra's review, 1), and a linked row keeps a newer
 * act of its own (6). A row another device's act changed along with its own (a link only here) keeps a local note of that
 * act (`ACT_LINK_KIND`): its moment is weighed by that act's clock, never as this device's own decision, and its closing
 * never goes up as this device's past (Astra's re-check, 1, 2). Only a decision nothing recorded is weighed by its moment on
 * the server's time.
 *
 * **Another email of the conversation** (plan 583). Two devices can read one repeated alert from two emails of a conversation.
 * An act that closes a dated item and finds none like it on its own email lands on the conversation's one open item that
 * the act's own email says word for word (`elsewhere`), and nothing else. Where it went is kept (`ACT_LANDED_KIND`), so every
 * question of which item an act is on (the fold, a linked row's guard, the past upload, its Undo) has one answer (`landings`).
 *
 * **Past acts** (plan 420). What the person finished before this device synced (or while no engine ran) goes up once a run,
 * from the rows: Done, Remove and Hand to…, each at its closing time (a historical clock, its expiry from then), so a newer
 * act on any device wins it whichever is pushed first. A Later, a plain Reopen and Reply ready's keep no reliable time: left.
 */

export const ACT_KIND = "act";
/**
 * Plan 420 (Astra's re-check, 1, 2): a local note, never pushed (no kind of the registry's, so no pull, upload or epoch's
 * requeue reads it): another device's act changed this row along with its own (a member, a request a promise answers), at
 * this clock and moment. Keyed by the row (`refKey`), bound to its thread, anchored to its message so the shared prune takes
 * it once its thread goes.
 */
export const ACT_LINK_KIND = "act.link";
/**
 * Plan 583: a local note, never pushed (as `ACT_LINK_KIND`): the act of this key is on this item (`refKey`), read from another
 * email of its conversation, and closed it at this moment. Bound to the thread, anchored to the act's email, written before
 * the act changes the row. The act is on it as well as on its own email's item, should that one be read later.
 */
export const ACT_LANDED_KIND = "act.landed";
const DAY = 86_400_000;
/** plan 320 §6: an act goes 120 days after its last write */
export const ACT_TTL_MS = 120 * DAY;
/** the sources a page of past acts walks, in order (plan 420) */
const PAST_SOURCES: readonly ItemSource[] = ["dated", "promise", "wanted"];
/** acts applied in the current page, remembered at most (and for a minute: the mirror has them after the page's slice) */
const RECENT_MAX = 10_000;
const RECENT_MS = 60_000;
/** acts that found no item on their email here, remembered at most (plan 583: the engine's start sweep fills them again) */
const UNMATCHED_MAX = 200;
const PART = "\u0002";

export type ItemSource = ItemIdentity["source"];

/**
 * The person's own day for an item (Change…): a timed one is its instant (`at`, each device its own day and clock of it), an
 * untimed one its calendar day (`day`, the same day everywhere); `changedAt`, when the person changed it (A12, G6).
 */
export type ItemSched = { day: string; at: number; timed: boolean; changedAt?: number };

/** The person's state of an item after their act: what another device puts its row in. */
export type ItemState = { state: "open"; until: number | null; sched: ItemSched | null } | { state: "done" | "dismissed" } | { state: "handed"; to: HandedTo };

/**
 * `one`: the item was its message's only one from its source where the act was made (plan 420, Astra's review, 2): only then
 * may another device's lone item of the source take it whatever its day. `oneKind`: its only one from its source of its kind
 * and day (Astra's re-check, 3): only then may another device's one item of that kind and day take it.
 */
export type ItemActValue = { src: ItemSource; kind: string; day: string; at: number; one?: true; oneKind?: true } & Partial<ItemWords> & ItemState;

/**
 * The item's words as its device first read them, and those of its message's other items from the source of its kind and day
 * (2026-12-15): another device that read as many of them, worded otherwise, finds it by them.
 */
export type ItemWords = { words: string; others: string[] };
/** an item's words in an act, at most */
const WORDS_MAX = 400;
/** the other items' words an act carries, at most (a message's items of one kind and day are a handful) */
const OTHERS_MAX = 12;
export type ReplyActValue = { src: "reply"; state: Extract<ReplyState, "used" | "dismissed" | "ready">; at: number };
export type ActValue = ItemActValue | ReplyActValue;

/** A row as an act leaves it: what `stateOf` reads (a dated item's, a follow-up's or a wanted item's). */
export interface ItemNow {
  id: number;
  kind: string;
  state: string;
  closedReason: string | null;
  deferredUntil: number | null;
  dueAt: number;
  dueDay?: string | null;
  timed?: boolean;
  changedAt?: number | null;
  closedAt?: number | null;
  handedTo?: HandedTo | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown, max = 400): v is string => typeof v === "string" && v.length <= max;
const parse = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** cyrb53: a short, synchronous hash of an item's words, for its key (a collision only makes the fallback decide) */
export function textHash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const SOURCE_TAG: Record<ItemSource, string> = { dated: "d", promise: "p", wanted: "w" };
const TAG_SOURCE: Record<string, ItemSource | "reply"> = { d: "dated", p: "promise", w: "wanted", r: "reply" };

/** a quote as a wanted item's discriminator: case and spacing aside */
const normalQuote = (q: string): string => q.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * An item's words, hashed for its key. A wanted item has no place in its message, so its kind, frozen day and quote are in
 * it too (A6: two "Spin class" rows of one message, on the 9th and the 16th, are two keys).
 */
export const itemHash = (i: Pick<ItemIdentity, "source" | "text" | "kind" | "day" | "quote">): string => textHash(i.source === "wanted" ? [i.text, i.kind, i.day, normalQuote(i.quote ?? "")].join(PART) : i.text);

/** an item's part of its key, after its message's: source, place and words' hash */
const itemPart = (i: Pick<ItemIdentity, "source" | "item" | "text" | "kind" | "day" | "quote">): string => `${SOURCE_TAG[i.source]}:${i.item}:${itemHash(i)}`;

/** A key's parts: its mail account (`accountKey`), message key, and what of the message it names. */
export function parseActKey(key: string): { account: string; msgKey: string; src: ItemSource | "reply"; item: number; hash: string } | null {
  const split = splitKey(key);
  const at = split ? split.part.lastIndexOf(PART) : -1;
  if (!split || at <= 0) return null;
  const msgKey = split.part.slice(0, at);
  const [tag, item, hash] = split.part.slice(at + 1).split(":");
  const src = TAG_SOURCE[tag ?? ""];
  if (!src) return null;
  if (src === "reply") return { account: split.account, msgKey, src, item: -1, hash: "" };
  const n = Number(item);
  return Number.isSafeInteger(n) && hash ? { account: split.account, msgKey, src, item: n, hash } : null;
}

export function readAct(raw: unknown): ActValue | null {
  if (!isObject(raw) || !time(raw.at)) return null;
  if (raw.src === "reply") return raw.state === "used" || raw.state === "dismissed" || raw.state === "ready" ? { src: "reply", state: raw.state, at: raw.at } : null;
  if ((raw.src !== "dated" && raw.src !== "promise" && raw.src !== "wanted") || !text(raw.kind, 40) || !text(raw.day, 10)) return null;
  const others = Array.isArray(raw.others) && raw.others.length <= OTHERS_MAX && raw.others.every((o) => text(o, WORDS_MAX)) ? (raw.others as string[]) : null;
  const words = text(raw.words, WORDS_MAX) && raw.words && others ? { words: raw.words, others } : null;
  const base: Pick<ItemActValue, "src" | "kind" | "day" | "at" | "one" | "oneKind" | "words" | "others"> = { src: raw.src, kind: raw.kind, day: raw.day, at: raw.at, ...(raw.one === true && { one: true as const }), ...(raw.oneKind === true && { oneKind: true as const }), ...words };
  if (raw.state === "done" || raw.state === "dismissed") return { ...base, state: raw.state };
  if (raw.state === "handed") {
    const to = raw.to;
    return isObject(to) && text(to.name, 200) && text(to.email, 320) && to.email ? { ...base, state: "handed", to: { name: to.name, email: to.email } } : null;
  }
  if (raw.state !== "open") return null;
  const until = raw.until == null ? null : time(raw.until) ? raw.until : undefined;
  const s = raw.sched;
  const sched = s == null ? null : isObject(s) && text(s.day, 10) && time(s.at) && typeof s.timed === "boolean" && (s.changedAt == null || time(s.changedAt)) ? { day: s.day, at: s.at, timed: s.timed, ...(s.changedAt != null && { changedAt: s.changedAt as number }) } : undefined;
  return until === undefined || sched === undefined ? null : { ...base, state: "open", until, sched };
}

/**
 * The person's state of a row (a follow-up's wait puts off its own day, so its Later is that day); null: closed by mail, the
 * reader or anything but the person (never written, never undone from another device).
 */
export function stateOf(source: ItemSource, r: ItemNow): ItemState | null {
  const open = r.state === "open" || (source === "promise" && r.state === "due");
  if (open) {
    const until = source === "promise" && r.kind === "awaiting" ? r.dueAt : r.deferredUntil;
    const sched = source !== "wanted" && r.changedAt != null ? { day: r.dueDay || dayKeyOf(r.dueAt), at: r.dueAt, timed: r.timed === true, changedAt: r.changedAt } : null;
    return { state: "open", until: until ?? null, sched };
  }
  if (r.closedReason === "user" && (r.state === "done" || r.state === "dismissed")) return { state: r.state };
  if (r.closedReason === HANDED && r.state === "done" && r.handedTo) return { state: "handed", to: r.handedTo };
  return null;
}

/** a day as the person set it: a timed one by its instant (its day differs by zone), an untimed one by its calendar day */
const schedKey = (s: ItemSched | null): string => (!s ? "" : s.timed ? `t|${s.at}` : `d|${s.day}`);

const stateKey = (s: ItemState): string => (s.state === "open" ? `open|${s.until ?? ""}|${schedKey(s.sched)}` : s.state === "handed" ? `handed|${s.to.email.toLowerCase()}` : s.state);

/**
 * The local item an act names: its own (place and words), else the message's one item of its kind and day when the act's
 * device read only one of them there too, else its one item from the source when the act's device read only one there too.
 * A key two items here share names neither (it waits).
 */
export function matchItem(items: readonly ItemIdentity[], key: { src: ItemSource; item: number; hash: string }, value: Pick<ItemActValue, "kind" | "day" | "one" | "oneKind" | "words" | "others">): ItemIdentity | null {
  const mine = items.filter((i) => i.source === key.src);
  const exact = mine.filter((i) => i.item === key.item && itemHash(i) === key.hash);
  if (exact.length) return exact.length === 1 ? exact[0]! : null;
  const loose = mine.filter((i) => i.kind === value.kind && i.day === value.day);
  // Astra's re-check, 3: one of its kind and day on both devices (water and electricity due the same day on the act's, only
  // electricity here: never the electricity). An act recorded before `oneKind` waits: a missed match leaves an item open
  if (loose.length === 1 && (value.oneKind || value.one)) return loose[0]!;
  // 2026-12-15: two or more of its kind and day (two promises of one message, due alike) on both devices, worded otherwise
  // here: its words tell which, only among as many as the act's device read (one fewer here: which is missing can't be told)
  const said = value.words !== undefined && value.others && loose.length === value.others.length + 1 ? byWords(loose, value.words, value.others) : null;
  if (said) return said;
  if (loose.length) return null;
  // plan 420 (revision 9): the message's one item from the source, whatever its day or kind (read before v92, another
  // prompt). Astra's review, 2: only when both readings were unambiguous (the act's device read one item there too), and a
  // follow-up only in its own role (a wait never takes a promise of yours): a missed match leaves an item open, a wrong one
  // closes another task
  if (!value.one || mine.length !== 1) return null;
  return sameRole(key.src, mine[0]!.kind, value.kind) ? mine[0]! : null;
}

/** a follow-up keeps its role (a wait never takes a promise of yours); a dated or wanted item's kind may be read otherwise */
const sameRole = (src: ItemSource, a: string, b: string): boolean => src !== "promise" || a === b;

/** words, as their overlap compares them: lower case, letters and digits */
const tokens = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** how alike two items' words are: the share of their words they have in common (Dice), 0 to 1 */
function alike(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const t of a) if (b.has(t)) common++;
  return (2 * common) / (a.size + b.size);
}

/** an item's words find another reading of it at least this alike… */
const WORDS_ALIKE = 0.6;
/** …and this much more alike than any other pairing could be (else it waits) */
const WORDS_MARGIN = 0.15;

/**
 * Of as many candidates here as the act's device read, the one that reads as the act's item: the most alike its words, clearly,
 * and more alike them than any of the act's device's others (`others`), clearly (else it may be another's reading: it waits).
 */
function byWords(candidates: readonly ItemIdentity[], words: string, others: readonly string[]): ItemIdentity | null {
  const own = tokens(words);
  const scored = candidates.map((i) => ({ i, t: tokens(i.text), score: alike(own, tokens(i.text)) })).sort((x, y) => y.score - x.score);
  const [best, next] = scored;
  if (!best || best.score < WORDS_ALIKE || (next && best.score - next.score < WORDS_MARGIN)) return null;
  for (const o of others) if (best.score - alike(best.t, tokens(o)) < WORDS_MARGIN) return null;
  return best.i;
}

type Read = Pick<ItemIdentity, "id" | "messageId" | "source" | "kind" | "day" | "text">;

/**
 * Of these items, what an act on one says of its reading: whether it's its message's only one from its source (`one`), its
 * only one from its source of its kind and day (`oneKind`), and its words and those of the others of its kind and day there
 * (`words`, `others`), as fields of the act's value.
 */
async function readingOf(store: Pick<MailStore, "today">, ids: readonly Pick<ItemIdentity, "messageId">[]): Promise<(i: Read) => Pick<ItemActValue, "one" | "oneKind"> & ItemWords> {
  const count = new Map<string, number>();
  const add = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
  const messageIds = [...new Set(ids.map((i) => i.messageId))];
  const all = messageIds.length ? await store.today.identities({ messageIds }) : [];
  for (const i of all) {
    add(`${i.messageId}:${i.source}`);
    add(`${i.messageId}:${i.source}${PART}${i.kind}${PART}${i.day}`);
  }
  const clip = (s: string) => s.slice(0, WORDS_MAX);
  return (i) => ({
    ...(count.get(`${i.messageId}:${i.source}`) === 1 && { one: true as const }),
    ...(count.get(`${i.messageId}:${i.source}${PART}${i.kind}${PART}${i.day}`) === 1 && { oneKind: true as const }),
    words: clip(i.text),
    others: all.filter((o) => o.messageId === i.messageId && o.source === i.source && o.id !== i.id && o.kind === i.kind && o.day === i.day).slice(0, OTHERS_MAX).map((o) => clip(o.text)),
  });
}

/** an act past its lifetime (120 days from its clock), at `now` */
export const actExpired = (hlc: string, now: number): boolean => (parseHlc(hlc)?.wall ?? 0) + ACT_TTL_MS <= now;

/** a moment as a clock (no device's: an equal wall time loses to any act's) */
const clockAt = (at: number): string => formatHlc({ wall: Math.max(0, Math.floor(at)), counter: 0, installId: "" });

/** A moment a row keeps of the person's last decision on it: its closing, or (open) when its own day was changed. */
export type Moment = { at: number; on: "closed" | "changed" };

/** an act that left a row at this moment (a closing's own, a Change…'s) */
const leftAt = (v: ItemActValue, m: Moment): boolean => (m.on === "closed" ? v.state !== "open" && v.at === m.at : v.state === "open" && v.sched?.changedAt === m.at);

/** A row an act would change with its own, as the guard asks about it: its moment, if it keeps one. */
export type LinkedRef = ItemRef & { moment: Moment | null };

/**
 * Plan 420 (revision 4): what another device's act is checked against inside What matters' matcher: its clock, and every act
 * on the item (the fold's, its own included). Astra's review: `offset`, this device's to the server's time (a moment this
 * device kept, as a clock: 7). Astra's re-check: `notes`, the acts that changed the item along with their own here (1);
 * `linked`, of the rows the act would change with its own, the clock of the act that put each as it is and whether one of
 * its own decided after this one (2, and the review's 6); `note`, those rows noted with this act before it changes them (1).
 */
export interface ActGuard {
  hlc: string;
  records: readonly { hlc: string; value: ItemActValue }[];
  notes?: readonly ({ hlc: string } & Moment)[];
  offset?: number;
  linked?(rows: readonly LinkedRef[]): Promise<Map<string, { put: string | null; newer: boolean }>>;
  note?(rows: readonly { source: "dated" | "promise"; row: Linked; moment: Moment }[]): Promise<void>;
}

/** a moment this device kept (a closing, a Change…), as a clock on the server's time: only for a decision nothing recorded */
const keptAt = (at: number, guard: ActGuard): string => clockAt(at + (guard.offset ?? 0));

/** when the person left the row so, as this device keeps it (a closing; an open row's Change…), else null */
const decidedAt = (row: ItemNow, here: ItemState | null): number | null => (here?.state === "open" ? (here.sched?.changedAt ?? null) : (row.closedAt ?? null));

/**
 * An act that put the row so: it says what the row says, made at the moment the row keeps (Astra's review, 1: a Done at T1
 * never stands for the row's own closing at T3; an applied act's moment is the row's, `closedAt: v.at`). A row keeping no
 * moment (a Later, a Reopen) is matched by its state alone.
 */
const putSo = (r: { value: ItemActValue }, here: ItemState, at: number | null): boolean => stateKey(r.value) === stateKey(here) && (at === null || (here.state === "open" ? r.value.state === "open" && r.value.sched?.changedAt === at : r.value.at === at));

/**
 * The row's own last decision by the person is newer than the act, so the act leaves it: the clock of the newest act that put
 * it so (on the item, or one that changed it with its own row: Astra's re-check, 1), else (made here while nothing recorded
 * it) when they closed it, or changed its day, on the server's time. A row with neither (a Later, a Reopen made before
 * syncing) proves nothing: the act lands.
 */
function decidedSince(row: ItemNow, here: ItemState | null, guard: ActGuard): boolean {
  const at = decidedAt(row, here);
  let recorded: string | null = null;
  if (here) for (const r of guard.records) if (putSo(r, here, at) && (recorded === null || r.hlc > recorded)) recorded = r.hlc;
  const on = here?.state === "open" ? "changed" : "closed";
  if (at !== null) for (const n of guard.notes ?? []) if (n.at === at && n.on === on && (recorded === null || n.hlc > recorded)) recorded = n.hlc;
  if (recorded !== null) return recorded > guard.hlc;
  return at !== null && keptAt(at, guard) > guard.hlc;
}

type Linked = { id: number; state: string; closedReason?: string | null; closedAt?: number | null; changedAt?: number | null; threadId?: number; messageId?: number };

/** the moment a linked row (a member, a request a promise answers) keeps of the person's last decision on it, if any */
const linkMoment = (r: Linked): Moment | null => {
  if (r.state === "open" || r.state === "due") return r.changedAt != null ? { at: r.changedAt, on: "changed" } : null;
  return (r.closedReason === "user" || r.closedReason === HANDED || r.closedReason === ANSWERED_WITH_PROMISE) && r.closedAt != null ? { at: r.closedAt, on: "closed" } : null;
};

/**
 * Of the linked rows an act would change with its own, a predicate for those it may: all without a guard; else neither one
 * decided after it (by the clock of the act that put it so, else, made here while nothing recorded it, by its moment on the
 * server's time: Astra's re-check, 2), nor one an act of its own decided after it (a newer Later or Reopen keeps no moment
 * on the row: Astra's review, 6). Read once for every list the act touches.
 */
async function linkedKept(guard: ActGuard | undefined, item: ItemIdentity, rows: readonly { source: "dated" | "promise"; row: Linked }[]): Promise<(source: "dated" | "promise", r: Linked) => boolean> {
  if (!guard) return () => true;
  const own = (source: "dated" | "promise", id: number) => source === item.source && id === item.id;
  const others = rows.filter((x) => !own(x.source, x.row.id));
  const found = others.length && guard.linked ? await guard.linked(others.map((x) => ({ source: x.source, id: x.row.id, moment: linkMoment(x.row) }))) : new Map<string, { put: string | null; newer: boolean }>();
  const after = (source: "dated" | "promise", r: Linked): boolean => {
    const f = found.get(refKey({ source, id: r.id }));
    if (f?.newer) return true;
    if (f?.put != null) return f.put > guard.hlc;
    const m = linkMoment(r);
    return m !== null && keptAt(m.at, guard) > guard.hlc;
  };
  return (source, r) => own(source, r.id) || !after(source, r);
}

/** the linked rows an act changes with its own, noted with it first (Astra's re-check, 1): their moment as it leaves them */
async function noteLinked(guard: ActGuard | undefined, item: ItemIdentity, rows: readonly { source: "dated" | "promise"; row: Linked }[], moment: Moment): Promise<void> {
  const others = rows.filter((x) => !(x.source === item.source && x.row.id === item.id));
  if (guard?.note && others.length) await guard.note(others.map((x) => ({ ...x, moment })));
}

// ───────────────────────────── applying (the UI's commands, remote mode) ─────────────────────────────

type Row = DatedRow | FollowupRow | (ItemNow & { revision: number; sameAs?: string | null });

const rowOf = async (store: Pick<MailStore, "dated" | "followups" | "whatMatters">, i: Pick<ItemIdentity, "source" | "id">): Promise<Row | null> => {
  if (i.source === "dated") return store.dated.get(i.id);
  if (i.source === "promise") return store.followups.get(i.id);
  const w = await store.whatMatters.wanted.get(i.id);
  return w ? { ...w, changedAt: null, handedTo: null } : null;
};

/** a row What matters acts on as a row (its members, what its promises answer): a dated item, a promise of yours */
const actsAsRow = (i: ItemIdentity) => i.source === "dated" || (i.source === "promise" && i.kind === "promise");

type ApplyStore = Pick<MailStore, "dated" | "followups" | "today" | "whatMatters" | "replies">;

/**
 * Another device's act on a local item, through the commands the UI uses (What matters' act on its row and members, Change…,
 * a follow-up's own act, the wanted store's), never recording anything. A row closed by mail or the reader stays as it is.
 * True when something changed. The caller runs it alone with What matters' matcher; `now` is this Mac's.
 */
export async function applyItemAct(store: ApplyStore, item: ItemIdentity, v: ItemActValue, now: number, guard?: ActGuard): Promise<boolean> {
  const row = await rowOf(store, item);
  if (!row) return false;
  const here = stateOf(item.source, row);
  // a request a promise's Done settled with it is the person's too: its Reopen puts it back
  const answered = here === null && row.closedReason === ANSWERED_WITH_PROMISE && v.state === "open";
  if (here === null && !answered) return false;
  if (here && stateKey(here) === stateKey(v)) return false;
  // plan 420 (revision 4): an older act never undoes a newer decision
  if (guard && decidedSince(row, here, guard)) return false;
  // the other rows it would change, but those the person decided after it
  const seen = { source: item.source === "wanted" ? ("dated" as const) : item.source, id: item.id, revision: row.revision };
  if (v.state !== "open") {
    if (actsAsRow(item)) {
      const all = await rowItems(store, [seen as { source: "dated" | "promise"; id: number; revision: number }], v.state !== "dismissed");
      if (!all) return false;
      const keeps = await linkedKept(guard, item, [...[...all.datedNow, ...all.answered].map((row) => ({ source: "dated" as const, row })), ...all.promisesNow.map((row) => ({ source: "promise" as const, row }))]);
      const items = { ...all, datedNow: all.datedNow.filter((r) => keeps("dated", r)), promisesNow: all.promisesNow.filter((r) => keeps("promise", r)), answered: all.answered.filter((r) => keeps("dated", r)) };
      await noteLinked(guard, item, [...[...items.datedNow, ...items.answered].map((row) => ({ source: "dated" as const, row })), ...items.promisesNow.map((row) => ({ source: "promise" as const, row }))], { at: v.at, on: "closed" });
      const p = v.state === "handed" ? { dated: { state: "done" as const, closedReason: HANDED, closedAt: v.at, handedTo: v.to }, promise: { state: "done" as const, inboxState: "none" as const, closedReason: HANDED, closedAt: v.at, handedTo: v.to } } : patchesFor(v.state === "done" ? "done" : "dismiss", v.at, undefined);
      return (
        (await store.today.act({
          dated: [...items.datedNow.map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "dated", id: r.id })) ?? r.revision, patch: p.dated })), ...items.answered.map((r) => ({ id: r.id, revision: r.revision, patch: { state: "settled" as const, closedReason: ANSWERED_WITH_PROMISE, closedAt: v.at } }))],
          promises: items.promisesNow.map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "promise", id: r.id })) ?? r.revision, patch: p.promise })),
        })) !== null
      );
    }
    const state = v.state === "dismissed" ? "dismissed" : "done";
    if (item.source === "promise") return (await store.followups.update(item.id, row.revision, { state, inboxState: "none", closedReason: "user", closedAt: v.at })) !== null;
    return (await store.whatMatters.wanted.act([{ id: item.id, revision: row.revision, patch: { state, closedReason: "user", closedAt: v.at } }])) !== null;
  }
  let changed = false;
  let current: Row | null = row;
  // reopened (an Undo there), with its Later as it was
  if (here?.state !== "open") {
    if (item.source === "wanted") changed = (await store.whatMatters.wanted.act([{ id: item.id, revision: row.revision, patch: { state: "open", closedReason: null, closedAt: null, deferredUntil: v.until } }])) !== null;
    else if (item.source === "dated") changed = (await store.today.act({ dated: [{ id: item.id, revision: row.revision, patch: { state: "open", closedReason: null, closedAt: null, deferredUntil: v.until, handedTo: null } }], promises: [] })) !== null;
    else if (item.kind === "awaiting") changed = (await store.followups.update(item.id, row.revision, { state: "open", inboxState: "none", closedReason: null, closedAt: null, ...(v.until !== null && { dueAt: v.until }) })) !== null;
    else {
      // G7: a promise's Done settled the requests it answers; its Reopen puts them back (as its Undo does there), unless an
      // act of their own closed them since (then they're no longer settled as answered)
      const asked = actsAsRow(item) ? await answeredBy(store, row as FollowupRow) : [];
      const keeps = await linkedKept(guard, item, asked.map((row) => ({ source: "dated" as const, row })));
      const answered = asked.filter((r) => keeps("dated", r));
      changed = (await store.today.act({ dated: answered.map((r) => ({ id: r.id, revision: r.revision, patch: { state: "open" as const, closedReason: null, closedAt: null } })), promises: [{ id: item.id, revision: row.revision, patch: { state: "open", inboxState: "none", closedReason: null, closedAt: null, deferredUntil: v.until, handedTo: null } }] })) !== null;
    }
    if (!changed) return false;
    current = await rowOf(store, item);
  }
  // its own day (Change…), or the mail's again (its Undo)
  if (current && actsAsRow(item)) {
    const had = stateOf(item.source, current);
    const sched = had?.state === "open" ? had.sched : null;
    if (v.sched && schedKey(sched) !== schedKey(v.sched)) {
      changed = (await changeDay(store, item, current, v.sched, v.sched.changedAt ?? v.at, now, guard)) || changed;
      current = await rowOf(store, item);
    } else if (!v.sched && sched) {
      changed = (await mailDay(store, item, current)) || changed;
      current = await rowOf(store, item);
    }
  }
  // its Later (a Change… clears it, so after)
  if (current) {
    const had = stateOf(item.source, current);
    if (had?.state === "open" && had.until !== v.until) changed = (await later(store, item, current, v.until, guard)) || changed;
  }
  return changed;
}

/** "HH:MM", local */
const clockOf = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * Another device's Change…: a timed day is its instant, as this Mac's day and clock read it; an untimed one its calendar day
 * (A12). Placed as the person's was when they made it (`changedAt`), never checked against now again (it was ahead then:
 * G6); a promise is due by this Mac's `now`.
 */
async function changeDay(store: ApplyStore, item: ItemIdentity, row: Row, sched: ItemSched, changedAt: number, now: number, guard?: ActGuard): Promise<boolean> {
  const seen = { source: item.source as "dated" | "promise", id: item.id, revision: row.revision };
  const all = await store.today.members([row.sameAs ?? refKey(seen)]);
  // plan 420 (Astra's review, 6): a member the person decided after the act keeps its own day and Later
  const open = (r: Linked) => r.state === "open" || r.state === "due";
  const keeps = await linkedKept(guard, item, [...all.dated.filter(open).map((row) => ({ source: "dated" as const, row })), ...all.promises.filter(open).map((row) => ({ source: "promise" as const, row }))]);
  const members = { dated: all.dated.filter((r) => !open(r) || keeps("dated", r)), promises: all.promises.filter((r) => !open(r) || keeps("promise", r)) };
  await noteLinked(guard, item, [...members.dated.filter(open).map((row) => ({ source: "dated" as const, row })), ...members.promises.filter(open).map((row) => ({ source: "promise" as const, row }))], { at: changedAt, on: "changed" });
  const ask = sched.timed ? { day: dayKeyOf(sched.at), time: clockOf(sched.at) } : { day: sched.day, time: null };
  try {
    return (await store.today.schedule(scheduleChanges(seen, row as DatedRow | FollowupRow, members, ask, changedAt, { synced: { now } }))) !== null;
  } catch (error) {
    if (error instanceof RpcError) return false;
    throw error;
  }
}

/** the mail's own schedule back (another device's Undo of a Change…), as that Undo would leave it here */
async function mailDay(store: ApplyStore, item: ItemIdentity, row: Row): Promise<boolean> {
  if (item.source === "dated") {
    const r = row as DatedRow;
    const from = r.changedFrom;
    if (!from) return false;
    return store.today.unschedule({ dated: [{ ...datedScheduleSnapshot(r), revision: r.revision - 1, dueDay: from.dueDay, dueAt: from.dueAt, timed: from.timed, dated: from.dated, changedAt: null, changedFrom: null, proposal: null }], promises: [] });
  }
  const r = row as FollowupRow;
  const from = r.changedFrom;
  if (!from) return false;
  return store.today.unschedule({ dated: [], promises: [{ ...promiseScheduleSnapshot(r), revision: r.revision - 1, dueAt: from.dueAt, timed: from.timed, dated: from.dated, changedAt: null, changedFrom: null, proposal: null }] });
}

async function later(store: ApplyStore, item: ItemIdentity, row: Row, until: number | null, guard: ActGuard | undefined): Promise<boolean> {
  if (item.source === "wanted") return (await store.whatMatters.wanted.act([{ id: item.id, revision: row.revision, patch: { deferredUntil: until } }])) !== null;
  if (item.source === "promise" && item.kind === "awaiting") return until !== null && (await store.followups.update(item.id, row.revision, { state: "open", inboxState: "none", dueAt: until })) !== null;
  if (item.source === "promise" && item.kind !== "promise") return (await store.followups.update(item.id, row.revision, { state: "open", inboxState: "none", deferredUntil: until })) !== null;
  // a row's Later is its members' too, as What matters' Later
  const items = await rowItems(store, [{ source: item.source as "dated" | "promise", id: item.id, revision: row.revision }], false);
  if (!items) return false;
  // plan 420 (revision 4): a member the person decided after the act keeps its own
  const keeps = await linkedKept(guard, item, [...items.datedNow.map((row) => ({ source: "dated" as const, row })), ...items.promisesNow.map((row) => ({ source: "promise" as const, row }))]);
  const changes: ItemChanges = {
    dated: items.datedNow.filter((r) => keeps("dated", r)).map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "dated", id: r.id })) ?? r.revision, patch: { deferredUntil: until } })),
    promises: items.promisesNow.filter((r) => keeps("promise", r)).map((r) => ({ id: r.id, revision: items.at.get(refKey({ source: "promise", id: r.id })) ?? r.revision, patch: { state: "open" as const, inboxState: "none" as const, deferredUntil: until } })),
  };
  return (await store.today.act(changes)) !== null;
}

/** the requests (every reading) a promise of yours answers that its Done settled with it: still settled as answered */
async function answeredBy(store: ApplyStore, p: FollowupRow): Promise<DatedRow[]> {
  if (p.answers == null) return [];
  const asked = await store.dated.get(p.answers);
  if (!asked) return [];
  const { dated } = await store.today.members([asked.sameAs ?? refKey({ source: "dated", id: asked.id })]);
  return dated.filter((r) => r.state === "settled" && r.closedReason === ANSWERED_WITH_PROMISE);
}

/**
 * Another device's Reply ready used or dismissed (or its Undo) on the card verified here (`seen`: its row, state and
 * revision, A10), as the UI's transition: "changed" when the card moved since (a replacement: the act waits). The person's
 * Use and Dismiss reconcile both ways, the records' newest deciding (A9); back to ready only from one of them.
 */
export async function applyReplyAct(store: Pick<MailStore, "replies">, seen: PreparedReply, v: ReplyActValue): Promise<"applied" | "ignored" | "changed"> {
  const theirs = (s: ReplyState) => s === "used" || s === "dismissed";
  if (seen.state === v.state || (v.state === "ready" ? !theirs(seen.state) : seen.state !== "ready" && !theirs(seen.state))) return "ignored";
  return (await store.replies.transition(seen.threadId, { rowId: seen.rowId, state: seen.state, revision: seen.revision }, v.state)) ? "applied" : "changed";
}

// ───────────────────────────── the records ─────────────────────────────

/** Plan 420: another device's act as it's found inside What matters' matcher: the item here, the act that wins on it, its guard. */
export interface SyncedAct {
  item: ItemIdentity;
  value: ItemActValue;
  guard?: ActGuard;
}

export interface AiActsDeps {
  store: Pick<MailStore, "today" | "replies" | "syncRecords" | "dated" | "followups" | "whatMatters" | "aiSummaries" | "syncIdentity">;
  engine(): RecordsEngine | null;
  /**
   * Another device's act on a local item, alone with What matters' matcher: `find` names the item and the act that wins on
   * it there (null: none here, it waits), then `applyItemAct` (its lists read again). Whether it found one.
   */
  applyItem(find: () => Promise<SyncedAct | null>): Promise<boolean>;
  /** another device's on the card verified here (`applyReplyAct`; the windows told); false: the card changed since (it waits) */
  applyReply(seen: PreparedReply, value: ReplyActValue): Promise<boolean>;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

export class AiActsSync {
  private readonly recent = new Map<string, { hlc: string; value: ItemActValue; at: number }>();
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;
  /** plan 420 (revision 6): the readers' landings asked so far, and how many had been when each waiting act looked for its row */
  private extractions = 0;
  private readonly lookedAt = new Map<string, number>();
  /** plan 583: the Dones and Removes whose email is here without their item, by their key: a reading in its conversation makes them look again */
  private readonly unmatched = new Map<string, { msgKey: string; messageId: number }>();
  /** conversations where an act of the page being pulled reopened a row: a newer Done waiting there looks again once it's written */
  private readonly reopened = new Set<number>();

  constructor(
    private readonly threads: SyncThreads,
    private readonly deps: AiActsDeps,
  ) {
    // plan 420 (revision 8): acts waiting for their row keep their own bound, by clock
    threads.pruneAlso((acct, limit) => deps.store.syncRecords.pruneWaitingActs(acct, { before: clockAt(this.now() - ACT_TTL_MS), limit }));
  }

  /** the server's time when this Mac syncs (an act's clock and expiry are on it), else this Mac's */
  private now(): number {
    return this.deps.engine()?.serverNow() ?? this.deps.now();
  }

  stop(): void {
    this.stopped = true;
  }

  /** this Mac records acts now (else a command reads nothing extra for them) */
  get syncing(): boolean {
    return this.deps.engine() !== null;
  }

  /**
   * The person's act left these rows so: their records, for the command's own unit (null when this Mac doesn't sync, or none
   * has a stable key). A row the act left closed by anything but the person writes none.
   */
  async items(after: readonly { source: ItemSource; row: ItemNow }[]): Promise<SyncChange | null> {
    const engine = this.deps.engine();
    if (!engine || !after.length) return null;
    const found = await this.deps.store.today.identities({ refs: after.map((a) => ({ source: a.source, id: a.row.id })) });
    const ids = new Map(found.map((i) => [`${i.source}:${i.id}`, i]));
    const reading = await readingOf(this.deps.store, found);
    const now = this.deps.now();
    const parts: (SyncChange | null)[] = [];
    for (const { source, row } of after) {
      const state = stateOf(source, row);
      const id = ids.get(`${source}:${row.id}`);
      if (!state || !id) continue;
      const ref = await this.threads.messageRef(id.messageId);
      if (!ref) continue;
      // a closing's own moment (Astra's review, 1: the act that put the row so is the one made when the row says)
      const at = state.state !== "open" && row.closedAt != null ? row.closedAt : now;
      const value: ItemActValue = { src: source, kind: id.kind, day: id.day, at, ...reading(id), ...state };
      const change = await engine.change(ACT_KIND, recordKey(ref.account, `${ref.msgKey}${PART}${itemPart(id)}`), { value: whole(value) }, { holds: ref.account, anchors: [ref.msgKey] });
      parts.push(change ? { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId: id.threadId })) } : null);
    }
    return joinChanges(parts);
  }

  /** Reply ready used, dismissed or back (`ready`): the card's record, keyed by the message it answers */
  async reply(answeringMessageId: number, state: ReplyActValue["state"]): Promise<SyncChange | null> {
    const engine = this.deps.engine();
    if (!engine) return null;
    const ref = await this.threads.messageRef(answeringMessageId);
    if (!ref) return null;
    const value: ReplyActValue = { src: "reply", state, at: this.deps.now() };
    const change = await engine.change(ACT_KIND, recordKey(ref.account, `${ref.msgKey}${PART}r`), { value }, { holds: ref.account, anchors: [ref.msgKey] });
    return change ? { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId: ref.threadId })) } : null;
  }

  /**
   * Hand to…: what a send's confirmation records of what its hand-off closes, made before the commit (`ops.complete`'s
   * `handed`): each item's key prepared now, its value (handed, to whom) when the commit knows. Null: no hand-off, or no sync.
   */
  async handedMaker(targetJson: string): Promise<HandedSync | null> {
    const engine = this.deps.engine();
    const h = engine ? handoffOfTarget(targetJson) : null;
    if (!engine || !h) return null;
    const items = await this.deps.store.today.identities({ refs: h.items.map((i) => ({ source: i.source, id: i.id })) });
    const reading = await readingOf(this.deps.store, items);
    const prepared = new Map<string, { key: string; holds: string; anchors: string[]; threadId: number; id: ItemIdentity }>();
    for (const id of items) {
      const ref = await this.threads.messageRef(id.messageId);
      if (ref) prepared.set(`${id.source}:${id.id}`, { key: recordKey(ref.account, `${ref.msgKey}${PART}${itemPart(id)}`), holds: accountKey(ref.account), anchors: [ref.msgKey], threadId: id.threadId, id });
    }
    const make = await engine.recordMaker(ACT_KIND);
    if (!make || !prepared.size) return null;
    const at = this.deps.now();
    return (closed, to) =>
      make(
        closed.flatMap((i) => {
          const p = prepared.get(`${i.source}:${i.id}`);
          return p ? [{ key: p.key, holds: p.holds, anchors: p.anchors, threadId: p.threadId, value: whole({ src: p.id.source, kind: p.id.kind, day: p.id.day, at, ...reading(p.id), state: "handed", to }) }] : [];
        }),
      );
  }

  /** a command committed a change: it's pushed shortly */
  written(change: SyncChange | null): void {
    if (change) this.deps.engine()?.changed(change);
  }

  adapter(): KindAdapter {
    return {
      kind: ACT_KIND,
      family: null,
      thread: 2,
      ttlMs: ACT_TTL_MS,
      // the item's state, whole: nothing of an older act stays in a newer one
      whole: true,
      applyRemote: (change, ctx) => this.apply(change, ctx.acct),
      past: this.past(),
      waited: (records) => this.waited(records),
      land: (records) => this.land(records),
    };
  }

  // ───────────────────────────── past acts (plan 420) ─────────────────────────────

  private past(): PastRecords {
    return {
      page: (after, limit, since) => this.pastPage(after, limit, since),
      // the state and the moment it was decided (Astra's review, 1: a record of an older Done never stands for a newer one)
      state: (raw) => {
        const v = readAct(raw);
        return v && v.src !== "reply" ? pastState(v) : null;
      },
      unchanged: (values) => this.unchanged(values),
    };
  }

  /**
   * A page of the rows the person closed (Done, Remove, Hand to…) within an act's lifetime and at or after `since`, one source
   * at a time (dated, promise, wanted), each newest closing first: its cursor is the source and the last row's closing.
   * Rows without a stable key here (an IMAP Message-ID two messages share) are read and left, and so are those an act bound
   * here already explains (Astra's review, 3: another device's Done applied here under its own key never goes up again
   * under this device's).
   */
  private async pastPage(after: string | null, limit: number, since: number): Promise<{ values: PastValue[]; next: string | null }> {
    const cursor = readCursor(after);
    const source = PAST_SOURCES[cursor.s];
    if (!source) return { values: [], next: null };
    const rows = await this.deps.store.today.decided({ source, since: Math.max(since, this.now() - ACT_TTL_MS), after: cursor.at === null ? null : { at: cursor.at, id: cursor.id }, limit });
    const refs = await this.threads.messageRefs(rows.map((r) => r.messageId));
    const reading = await readingOf(this.deps.store, rows);
    const explained = await this.explained(rows, refs);
    const values: PastValue[] = [];
    for (const r of rows) {
      const state = stateOf(r.source, { id: r.id, kind: r.kind, state: r.state, closedReason: r.closedReason, deferredUntil: null, dueAt: 0, handedTo: r.handedTo });
      const ref = refs.get(r.messageId);
      if (!state || state.state === "open" || !ref || explained.has(rowRef(r))) continue;
      const value: ItemActValue = { src: r.source, kind: r.kind, day: r.day, at: r.closedAt, ...reading(r), ...state };
      values.push({ key: recordKey(ref.account, `${ref.msgKey}${PART}${itemPart(r)}`), value: JSON.stringify(whole(value)), holds: ref.account, anchors: [ref.msgKey], threadId: r.threadId, at: r.closedAt, state: pastState(value), ref: rowRef(r) });
    }
    const last = rows.at(-1);
    const next = last && rows.length >= limit ? writeCursor({ s: cursor.s, at: last.closedAt, id: last.id }) : cursor.s + 1 < PAST_SOURCES.length ? writeCursor({ s: cursor.s + 1, at: null, id: 0 }) : null;
    return { values, next };
  }

  /**
   * Of a page's rows, those an act bound to their thread put so (`rowRef`): one on their message saying the same, made at the
   * row's closing (an applied act's moment is the row's), under any key; or one that closed them with its own row, by its note
   * (Astra's re-check, 1). One read of the mirror per thread.
   */
  private async explained(rows: readonly DecidedItem[], refs: ReadonlyMap<number, { msgKey: string }>): Promise<Set<string>> {
    const out = new Set<string>();
    const acct = this.deps.engine()?.acct;
    if (!acct || !rows.length) return out;
    const byThread = new Map<number, DecidedItem[]>();
    for (const r of rows) byThread.set(r.threadId, [...(byThread.get(r.threadId) ?? []), r]);
    for (const [threadId, here] of byThread) {
      const recs = await this.deps.store.syncRecords.byThread(acct, threadId);
      const landed = landings(recs);
      for (const rec of recs) {
        // Astra's re-check, 1: closed here with another row by another device's act (a link here only): never this device's
        if (rec.kind === ACT_LINK_KIND) {
          const n = readNote(rec.value);
          for (const r of here) if (n && n.on === "closed" && n.at === r.closedAt && rec.key === `${r.source}:${r.id}`) out.add(rowRef(r));
          continue;
        }
        // plan 583: closed by an act read from another email, whatever that act says since
        const on = rec.kind === ACT_LANDED_KIND ? readLanding(rec.value) : null;
        if (on) for (const r of here) if (on.on === `${r.source}:${r.id}` && on.at === r.closedAt) out.add(rowRef(r));
        if (rec.kind !== ACT_KIND || rec.deleted) continue;
        const k = parseActKey(rec.key);
        const v = k && k.src !== "reply" ? readAct(parse(rec.value)) : null;
        if (!k || !v || v.src === "reply" || v.state === "open") continue;
        for (const r of here) {
          const state = stateOf(r.source, { id: r.id, kind: r.kind, state: r.state, closedReason: r.closedReason, deferredUntil: null, dueAt: 0, handedTo: r.handedTo });
          if (state && v.src === r.source && v.at === r.closedAt && (landed.get(rec.key) === `${r.source}:${r.id}` || refs.get(r.messageId)?.msgKey === k.msgKey) && stateKey(v) === stateKey(state)) out.add(rowRef(r));
        }
      }
    }
    return out;
  }

  /** of these, those whose rows are still at the revision their page read (and still the person's) */
  private async unchanged(values: readonly PastValue[]): Promise<PastValue[]> {
    const out: PastValue[] = [];
    for (const v of values) {
      const [source, id, revision] = v.ref.split(":");
      const row = PAST_SOURCES.includes(source as ItemSource) ? await rowOf(this.deps.store, { source: source as ItemSource, id: Number(id) }) : null;
      if (row && String(row.revision) === revision) out.push(v);
    }
    return out;
  }

  /**
   * After the reader wrote these messages' items (never inside its commit): the acts waiting for them land now, while they
   * live. Queued one at a time; nothing while this Mac doesn't sync (the engine's next start sweeps them: `land`).
   */
  extracted(messageIds: readonly number[]): Promise<void> {
    // counted first: a pull that looked for these rows before the reader's commit looks again after its write (`waited`)
    this.extractions++;
    if (this.stopped || !this.deps.engine() || !messageIds.length) return this.chain;
    return this.queue(() => this.read(messageIds));
  }

  /**
   * The acts these messages' reading may have given a row: those waiting on them, and (plan 583) on their conversations' other
   * emails; and those already on another email's item, when their own email now has one too (the repeated alert, read again).
   */
  private async read(messageIds: readonly number[]): Promise<void> {
    const acct = this.deps.engine()?.acct;
    if (!acct) return;
    const { syncIdentity, syncRecords } = this.deps.store;
    const threads = new Set((await syncIdentity.messages(messageIds)).map((m) => m.threadId));
    const own = new Set([...(await this.threads.messageRefs(messageIds)).values()].map((r) => r.msgKey));
    await this.landKeys([...own, ...(await this.unmatchedIn(threads))]);
    for (const threadId of threads) {
      const recs = await syncRecords.byThread(acct, threadId);
      const landed = landings(recs);
      if (landed.size) for (const r of recs) if (r.kind === ACT_KIND && !r.deleted && landed.has(r.key) && own.has(parseActKey(r.key)?.msgKey ?? "")) await this.apply(r, acct);
    }
  }

  /** of the acts that found no item, the emails of those in these conversations now (a merge moves them) */
  private async unmatchedIn(threads: ReadonlySet<number>): Promise<string[]> {
    if (!this.unmatched.size) return [];
    const inThem = new Set((await this.deps.store.syncIdentity.messages([...new Set([...this.unmatched.values()].map((u) => u.messageId))])).filter((m) => threads.has(m.threadId)).map((m) => m.id));
    return [...new Set([...this.unmatched.values()].filter((u) => inThem.has(u.messageId)).map((u) => u.msgKey))];
  }

  /**
   * Plan 420 (revision 6): records a pulled slice left waiting. One that looked for its row before a reader's landing was
   * asked (the reader may have committed between that look and the slice's write, and its landing found nothing in the
   * mirror yet) is looked at again now.
   */
  private waited(records: readonly { key: string; hlc: string }[]): void {
    const keys = new Set<string>();
    for (const r of records) {
      const at = this.lookedAt.get(r.key);
      this.lookedAt.delete(r.key);
      const k = at !== undefined && at < this.extractions ? parseActKey(r.key) : null;
      if (k) keys.add(k.msgKey);
    }
    const reopened = new Set(this.reopened);
    this.reopened.clear();
    if ((keys.size || reopened.size) && !this.stopped) void this.queue(async () => this.landKeys([...keys, ...(await this.unmatchedIn(reopened))]));
  }

  /**
   * Plan 420 (Astra's review, 5): acts still waiting when an engine starts, a slice of them: a reader that wrote their row
   * while this Mac didn't sync (or before the engine started) landed nothing, and the mirror never sends them again. Landed
   * as a reader's landing is, one queue with it.
   */
  private land(records: readonly { key: string; anchors: string[] | null }[]): Promise<void> {
    const keys = new Set<string>();
    for (const r of records) for (const a of r.anchors ?? []) keys.add(a);
    if (!keys.size || this.stopped) return Promise.resolve();
    return this.queue(() => this.landKeys([...keys]));
  }

  private queue(run: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(run).catch((error: unknown) => this.deps.log("warn", "records sync: acts waiting for their rows couldn't be applied", error instanceof Error ? error.name : error));
    return this.chain;
  }

  private async landKeys(keys: readonly string[]): Promise<void> {
    const engine = this.deps.engine();
    if (!engine || this.stopped || !keys.length) return;
    // newest first (G7): an item's newest act lands, and its older ones then fold into it rather than over it
    const waiting = (await this.deps.store.syncRecords.waiting(engine.acct, keys)).sort((a, b) => (a.hlc < b.hlc ? 1 : a.hlc > b.hlc ? -1 : 0));
    const superseded = new Set<string>();
    for (const r of waiting) {
      if (r.kind !== ACT_KIND || r.deleted || this.stopped || this.deps.engine() !== engine) continue;
      // plan 420 (revision 7): it waits while it lives (120 days from its clock), never dropped at a week; then its prune takes it
      if (actExpired(r.hlc, this.now())) continue;
      try {
        const result = await this.apply({ key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors }, engine.acct);
        // the clock it applied, only: a newer one that came meanwhile waits for its own landing
        if (result.threadId != null && !(await this.deps.store.syncRecords.bindThread(engine.acct, r.kind, r.key, result.threadId, { hlc: r.hlc }))) {
          // plan 583: a newer one (its Undo) came while this one landed, and may have looked before there was a landing to follow
          const k = parseActKey(r.key);
          if (k && (await this.deps.store.syncRecords.get(engine.acct, r.kind, r.key))) superseded.add(k.msgKey);
        }
      } catch (error) {
        if (!(error instanceof InvalidRecord)) throw error;
      }
    }
    if (superseded.size) void this.queue(() => this.landKeys([...superseded]));
  }

  /** a pulled act (or one waiting): its message and item here, folded with every act on the item, newest first; else it waits */
  private async apply(change: Pick<RemoteChange, "key" | "value" | "deleted" | "hlc" | "holds" | "anchors">, acct: string): Promise<ApplyResult> {
    const key = parseActKey(change.key);
    const value = change.deleted ? null : readAct(parse(change.value));
    const account = key ? accountOfKey(key.account) : null;
    if (!key || !value || !account || (change.holds && change.holds !== key.account) || (value.src === "reply") !== (key.src === "reply") || (value.src !== "reply" && value.src !== key.src)) throw new InvalidRecord();
    // plan 420 (revision 8): past its lifetime it changes nothing (its prune takes it)
    if (actExpired(change.hlc, this.now())) return this.waits(change.key);
    const looked = this.extractions;
    const hit = await this.threads.resolveMessage({ key: recordKey(account, key.msgKey), holds: change.holds });
    if (value.src === "reply") {
      if (!hit) return this.waits(change.key, looked);
      const row = await this.deps.store.replies.get(hit.threadId);
      if (!row || row.answeringMessageId !== hit.messageId) return this.waits(change.key, looked);
      // on the card just verified, never one that replaced it meanwhile (A10)
      if (!(await this.deps.applyReply(row, value))) return this.waits(change.key, looked);
      return { threadId: hit.threadId };
    }
    const { today, syncRecords } = this.deps.store;
    // plan 583: the item of another email it went to before, if it's still here
    const note = readLanding((await syncRecords.get(acct, ACT_LANDED_KIND, change.key))?.value ?? "");
    const landedOn = async () => (note ? ((await today.identities({ refs: [refOf(note.on)] }))[0] ?? null) : null);
    let threadId: number | null = null;
    // found and folded inside What matters' matcher (plan 420, revision 4): a command committed meanwhile is in the fold
    if (hit) {
      const found = await this.deps.applyItem(async () => {
        const items = await today.identities({ messageIds: [hit.messageId] });
        const own = onOwn(items, { src: value.src, item: key.item, hash: key.hash }, value, note !== null);
        if (own) return this.folded(own, change, value, acct);
        const other = (await landedOn()) ? null : await this.elsewhere(hit, items, change, value);
        if (!other) return null;
        await this.noteLanded(acct, change, key.msgKey, other, value.at);
        return this.folded(other, change, value, acct);
      });
      if (found) threadId = hit.threadId;
    }
    if (note) {
      const found = await this.deps.applyItem(async () => {
        const item = await landedOn();
        if (!item) return null;
        // merged with another since: closing it, or putting it off, would do that one too
        if ((value.state !== "open" || value.until !== null || value.sched) && !(await this.byItself(item))) return null;
        if (value.state !== "open") {
          await this.noteLanded(acct, change, key.msgKey, item, value.at);
        }
        threadId ??= item.threadId;
        return this.folded(item, change, value, acct);
      });
      // reopened: a newer Done that found it closed looks again
      if (found && value.state === "open" && threadId !== null) this.lookAgain(threadId);
    } else if (threadId !== null && value.state === "open") this.lookAgain(threadId);
    if (threadId !== null) {
      this.unmatched.delete(change.key);
      return { threadId };
    }
    // plan 583: its email is here, its item isn't: it looks again when its conversation's next email is read
    if (hit && lands(value)) {
      if (!this.unmatched.has(change.key) && this.unmatched.size >= UNMATCHED_MAX) this.unmatched.delete(this.unmatched.keys().next().value!);
      this.unmatched.set(change.key, { msgKey: key.msgKey, messageId: hit.messageId });
      this.deps.log("info", "records sync: an act's email has no item like its own; it waits", { kind: value.kind, state: value.state });
    }
    return this.waits(change.key, looked);
  }

  private lookAgain(threadId: number): void {
    if (!this.unmatched.size) return;
    this.reopened.add(threadId);
    void this.queue(async () => this.landKeys(await this.unmatchedIn(new Set([threadId]))));
  }

  /** an act and the item it's on, with every act on that item: the mirror's bound to its thread, and those applied this page */
  private async folded(item: ItemIdentity, change: Pick<RemoteChange, "key" | "hlc">, value: ItemActValue, acct: string): Promise<SyncedAct> {
    const items = await this.deps.store.today.identities({ messageIds: [item.messageId] });
    const msgKey = (await this.threads.messageRefs([item.messageId])).get(item.messageId)?.msgKey;
    const inThread = await this.deps.store.syncRecords.byThread(acct, item.threadId);
    const landed = landings(inThread);
    const now = this.now();
    const records: { hlc: string; value: ItemActValue }[] = [{ hlc: change.hlc, value }];
    const notes: ({ hlc: string } & Moment)[] = [];
    const slot = `${item.source}:${item.id}`;
    for (const r of inThread) {
      const n = r.kind === ACT_LINK_KIND && r.key === slot ? readNote(r.value) : null;
      if (n) notes.push({ hlc: r.hlc, ...n });
      if (r.kind !== ACT_KIND || r.deleted || (r.key === change.key && r.hlc === change.hlc) || actExpired(r.hlc, now)) continue;
      const k = parseActKey(r.key);
      const v = k && k.src !== "reply" ? readAct(parse(r.value)) : null;
      if (!v || v.src === "reply" || v.src !== item.source) continue;
      if (landed.get(r.key) === slot || (k!.msgKey === msgKey && onOwn(items, { src: v.src, item: k!.item, hash: k!.hash }, v, landed.has(r.key))?.id === item.id)) records.push({ hlc: r.hlc, value: v });
    }
    const recent = this.fresh(slot);
    if (recent) records.push(recent);
    // newest first
    const best = records.reduce((a, b) => (b.hlc > a.hlc ? b : a));
    this.remember(slot, best);
    const guard: ActGuard = {
      hlc: best.hlc,
      records,
      notes,
      offset: this.deps.engine()?.offset ?? 0,
      linked: (rows) => this.linked(acct, { hlc: best.hlc, at: best.value.at }, rows),
      note: (rows) => this.noteLinked(acct, best.hlc, rows),
    };
    return { item, value: best.value, guard };
  }

  /**
   * Plan 583: the act's item, read here from another email of the conversation; null unless the emails prove it. Only for an
   * act that closes a dated item its device read alone of its kind and day, whose email has none of that kind and day here
   * (absent, never ambiguous); and only the one open item of that kind and day, by itself in its row, whose email is the
   * same sender's and came before the act, whose quote the act's email says word for word, and no word tells apart.
   */
  private async elsewhere(hit: { messageId: number; threadId: number }, items: readonly ItemIdentity[], change: Pick<RemoteChange, "hlc">, v: ItemActValue): Promise<ItemIdentity | null> {
    if (!lands(v) || items.some((i) => i.source === "dated" && i.kind === v.kind && i.day === v.day)) return null;
    const { store } = this.deps;
    const rows = new Map((await store.dated.ofThread(hit.threadId)).filter((r) => r.state === "open" && r.messageId !== hit.messageId).map((r) => [r.id, r]));
    if (!rows.size) return null;
    const ids = (await store.today.identities({ refs: [...rows.keys()].map((id) => ({ source: "dated" as const, id })) })).filter((i) => i.kind === v.kind && i.day === v.day);
    const acted = ids.length ? await store.dated.source(hit.messageId) : null;
    if (!acted) return null;
    // on the server's time (Codex's review, 3: a fast clock never reaches an alert that came after), else as the device had it
    const before = Math.min(v.at, parseHlc(change.hlc)?.wall ?? 0);
    const from = new Map<number, string>();
    for (const messageId of new Set(ids.map((i) => i.messageId))) {
      const src = await store.dated.source(messageId);
      if (src && src.senderKey === acted.senderKey && src.date < before) from.set(messageId, src.subject);
    }
    if (!from.size) return null;
    // as the reader saw it: what it quotes from earlier is another email's
    const mailOf = async (messageId: number, subject: string) => `${subject}\n${withoutQuotes((await store.aiSummaries.text([{ messageId, limit: DATED_TEXT_CHARS * 2 }])).get(messageId) ?? "")}`;
    const mail = await mailOf(hit.messageId, acted.subject);
    let found: ItemIdentity | null = null;
    for (const i of ids) {
      const { quote } = rows.get(i.id)!;
      const subject = from.get(i.messageId);
      if (subject === undefined || !saysQuote(mail, quote)) continue;
      if (toldApart({ words: v.words!, mail }, { words: i.text, mail: await mailOf(i.messageId, subject) }, quote)) continue;
      if (found) return null;
      found = i;
    }
    return found && (await this.byItself(found)) ? found : null;
  }

  /** a dated item no other is merged with */
  private async byItself(item: ItemIdentity): Promise<boolean> {
    const row = await this.deps.store.dated.get(item.id);
    if (!row) return false;
    const { dated, promises } = await this.deps.store.today.members([row.sameAs ?? refKey({ source: "dated", id: item.id })]);
    return dated.length + promises.length === 1;
  }

  private async noteLanded(acct: string, act: Pick<RemoteChange, "key" | "hlc">, msgKey: string, item: ItemIdentity, at: number): Promise<void> {
    // an Undo that looked just before this sees there's a landing to follow (`waited`)
    this.extractions++;
    const landing: Landing = { on: `${item.source}:${item.id}`, at };
    await this.deps.store.syncRecords.put(acct, [{ kind: ACT_LANDED_KIND, key: act.key, hlc: act.hlc, deleted: false, value: JSON.stringify(landing), holds: "", threadId: item.threadId, anchors: [msgKey], replace: true }], this.deps.now());
  }

  /**
   * Of these linked rows (Astra's re-check, 2; the review's 6), each one's clock of the act that put it as it is (an act of its
   * own bound to its thread and landing on it, made at the moment it keeps; or a note of one that changed it with its own row:
   * the re-check's 1; or one applied in this page), and whether an act of its own decided after `act`: a newer clock, made at
   * another moment (an act's own rows share its moment, one command).
   */
  private async linked(acct: string, act: { hlc: string; at: number }, rows: readonly LinkedRef[]): Promise<Map<string, { put: string | null; newer: boolean }>> {
    const out = new Map<string, { put: string | null; newer: boolean }>();
    const moments = new Map(rows.map((r) => [refKey(r), r.moment]));
    const ids = await this.deps.store.today.identities({ refs: rows.map((r) => ({ source: r.source, id: r.id })) });
    if (!ids.length) return out;
    const entry = (ref: string) => out.get(ref) ?? out.set(ref, { put: null, newer: false }).get(ref)!;
    const put = (ref: string, hlc: string) => {
      const e = entry(ref);
      if (e.put === null || hlc > e.put) e.put = hlc;
    };
    const messageIds = [...new Set(ids.map((i) => i.messageId))];
    const keys = await this.threads.messageRefs(messageIds);
    const ofMessage = new Map<number, ItemIdentity[]>();
    for (const i of await this.deps.store.today.identities({ messageIds })) ofMessage.set(i.messageId, [...(ofMessage.get(i.messageId) ?? []), i]);
    const decided = (r: { hlc: string; value: ItemActValue }) => r.hlc > act.hlc && r.value.at !== act.at;
    const now = this.now();
    for (const threadId of new Set(ids.map((i) => i.threadId))) {
      const recs = await this.deps.store.syncRecords.byThread(acct, threadId);
      const landed = landings(recs);
      for (const rec of recs) {
        if (rec.kind === ACT_LINK_KIND) {
          const n = readNote(rec.value);
          const m = moments.get(rec.key);
          if (n && m && n.at === m.at && n.on === m.on) put(rec.key, rec.hlc);
          continue;
        }
        if (rec.kind !== ACT_KIND || rec.deleted || actExpired(rec.hlc, now)) continue;
        const k = parseActKey(rec.key);
        const v = k && k.src !== "reply" ? readAct(parse(rec.value)) : null;
        if (!k || !v || v.src === "reply") continue;
        for (const i of ids) {
          if (i.threadId !== threadId) continue;
          const there = landed.get(rec.key) === `${i.source}:${i.id}`;
          if (!there && keys.get(i.messageId)?.msgKey !== k.msgKey) continue;
          const hit = there ? i : onOwn(ofMessage.get(i.messageId) ?? [], { src: v.src, item: k.item, hash: k.hash }, v, landed.has(rec.key));
          if (!hit || hit.source !== i.source || hit.id !== i.id) continue;
          const ref = refKey({ source: i.source as ItemRef["source"], id: i.id });
          if (decided({ hlc: rec.hlc, value: v })) entry(ref).newer = true;
          const m = moments.get(ref);
          if (m && leftAt(v, m)) put(ref, rec.hlc);
        }
      }
    }
    for (const i of ids) {
      const ref = refKey({ source: i.source as ItemRef["source"], id: i.id });
      const recent = this.fresh(`${i.source}:${i.id}`);
      if (!recent) continue;
      if (decided(recent)) entry(ref).newer = true;
      const m = moments.get(ref);
      if (m && leftAt(recent.value, m)) put(ref, recent.hlc);
    }
    return out;
  }

  /**
   * Astra's re-check, 1: the rows another device's act is about to change with its own, noted with its clock and the moment it
   * leaves them (before the change: a note without it explains nothing, as its moment isn't the row's). Never pushed. A row
   * whose message has no stable key here gets none (its past isn't uploaded either).
   */
  private async noteLinked(acct: string, hlc: string, rows: readonly { source: "dated" | "promise"; row: Linked; moment: Moment }[]): Promise<void> {
    const refs = await this.threads.messageRefs([...new Set(rows.flatMap((r) => (r.row.messageId === undefined ? [] : [r.row.messageId])))]);
    const writes = rows.flatMap((r) => {
      const msgKey = r.row.messageId === undefined ? undefined : refs.get(r.row.messageId)?.msgKey;
      return msgKey && r.row.threadId !== undefined ? [{ kind: ACT_LINK_KIND, key: refKey({ source: r.source, id: r.row.id }), hlc, deleted: false, value: JSON.stringify(r.moment), holds: "", threadId: r.row.threadId, anchors: [msgKey], replace: true }] : [];
    });
    if (writes.length) await this.deps.store.syncRecords.put(acct, writes, this.deps.now());
  }

  /** it waits; `looked`: the readers' landings asked when it looked for its row (a later one makes it look again, `waited`) */
  private waits(key: string, looked?: number): ApplyResult {
    if (looked !== undefined) {
      if (this.lookedAt.size >= RECENT_MAX) this.lookedAt.clear();
      this.lookedAt.set(key, looked);
    }
    this.threads.pruneSoon();
    return { threadId: null };
  }

  private remember(slot: string, r: { hlc: string; value: ItemActValue }): void {
    if (this.recent.size >= RECENT_MAX) this.recent.clear();
    this.recent.set(slot, { ...r, at: performance.now() });
  }

  private fresh(slot: string): { hlc: string; value: ItemActValue } | null {
    const r = this.recent.get(slot);
    if (!r) return null;
    if (performance.now() - r.at <= RECENT_MS) return r;
    this.recent.delete(slot);
    return null;
  }
}

/** a link note's moment (`ACT_LINK_KIND`), or null */
function readNote(raw: string): Moment | null {
  const n = parse(raw);
  return isObject(n) && time(n.at) && (n.on === "closed" || n.on === "changed") ? { at: n.at, on: n.on } : null;
}

/** plan 583: an act that may land on another email's item: it closes a dated one its device read alone of its kind and day */
const lands = (v: ItemActValue): boolean => v.src === "dated" && v.state !== "open" && !!v.words && (v.oneKind === true || v.one === true);

/**
 * The item of its own email an act is on. Once it went to another email's (`landedAway`), one read here later is it only by its
 * key, or alike in kind and day: never the email's lone item, whatever it asks (Codex's second look, 1).
 */
function onOwn(items: readonly ItemIdentity[], key: { src: ItemSource; item: number; hash: string }, v: ItemActValue, landedAway: boolean): ItemIdentity | null {
  const own = matchItem(items, key, v);
  return own && landedAway && (own.kind !== v.kind || own.day !== v.day) ? null : own;
}

/** where an act went (`ACT_LANDED_KIND`): the item (`source:id`), and the moment it closed it */
type Landing = { on: string; at: number };
function readLanding(raw: string): Landing | null {
  const n = parse(raw);
  return isObject(n) && typeof n.on === "string" && time(n.at) ? { on: n.on, at: n.at } : null;
}

/** of a conversation's records, the item each act read from another of its emails is on, by the act's key */
function landings(records: readonly { kind: string; key: string; value: string }[]): Map<string, string> {
  return new Map(records.flatMap((r) => (r.kind === ACT_LANDED_KIND ? [[r.key, readLanding(r.value)?.on ?? ""] as const] : [])));
}

/** an item as `landings` names it, to read it by */
const refOf = (at: string): { source: ItemSource; id: number } => {
  const [source, id] = at.split(":");
  return { source: source as ItemSource, id: Number(id) };
};

/** a past act's page cursor: the source's place in `PAST_SOURCES`, and its last row's closing (none: the source's start) */
type PastCursor = { s: number; at: number | null; id: number };
const writeCursor = (c: PastCursor): string => JSON.stringify(c);
function readCursor(text: string | null): PastCursor {
  const c = text ? (parse(text) as Partial<PastCursor> | null) : null;
  return c && Number.isSafeInteger(c.s) && c.s! >= 0 && (c.at === null || time(c.at)) && Number.isSafeInteger(c.id) ? { s: c.s!, at: c.at ?? null, id: c.id! } : { s: 0, at: null, id: 0 };
}

/** a past act's state as the engine compares it with a record: what it says and when it was decided */
const pastState = (v: ItemActValue): string => `${stateKey(v)}@${v.at}`;

/** a decided row as `unchanged` reads it again: its source, id and revision */
const rowRef = (r: DecidedItem): string => `${r.source}:${r.id}:${r.revision}`;

/** every field present (a missing one would keep the mirror's older value when the engine writes onto it) */
function whole(v: ItemActValue): Record<string, unknown> {
  const all = { ...v, one: v.one === true, oneKind: v.oneKind === true, words: v.words ?? null, others: v.others ?? null };
  return v.state === "open" ? { ...all, to: null } : v.state === "handed" ? { ...all, until: null, sched: null } : { ...all, until: null, sched: null, to: null };
}
