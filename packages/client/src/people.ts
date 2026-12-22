import { inAllInbox, isPersonRequest, orderPeopleOpen, personItemAhead, personItemBack, personItemSince, personKey, type PersonPin, type PinnedPerson, type PeopleIndexState, type PeopleList, type PeopleOpenOrder, type PeopleSearch, type PersonEntry, type PersonItem, type PersonOpen, type PeopleFilter } from "@terno/core";
import { t } from "@terno/i18n";
import { alsoLine, laterChoices, laterPresets, taskOf } from "./dated";
import { listDate } from "./format";
import { todaySentence, todayWhen } from "./today-sentence";

/**
 * Plan 281's words for People (moved for the phone, plan 397 §5): what an open item is, how long it's waited, and when
 * it's due or back. The desktop's glyphs and tints stay in its components.
 */

const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/**
 * An item in a few words, under its person's name (never naming them again): what kind of thing it is ("You promised",
 * "Waiting on you", "Owes you a reply", "Asked you") and what: the promise's words, the conversation's subject, the reply
 * you're owed, a request as What matters says it. Every kind in words (the owner, after rating round 4: a glyph alone
 * didn't say it). `task`: the words are the AI's for the item (plan 388: only those lose the person's name; a subject is
 * the conversation's own and stays as it is). What else its Done takes (`TodayWhy.with`) is said too, as What matters' row
 * says it (plan 537, the Codex code review).
 */
export function itemParts(item: PersonItem): { label: string; text: string; task: boolean } {
  if (item.kind === "awaiting") {
    const said = item.row.text.trim();
    return { label: t("people.kind.awaiting"), text: capital(said || item.thread.subject || t("common.noSubject")), task: said !== "" };
  }
  const { why, thread } = item.item;
  const subject = thread.subject?.trim() || t("common.noSubject");
  const also = why.with ? (item.item.also ?? []).map((a) => alsoLine(a)).join(" · ") : "";
  const all = (text: string) => (also ? `${text}${/[.!?…]$/u.test(text) ? " " : " · "}${also}` : text);
  if (why.kind === "promise") return { label: t("people.kind.promise"), text: all(capital(why.text?.trim() || subject)), task: Boolean(why.text?.trim()) };
  if (why.kind === "waiting") return { label: t("people.kind.waiting"), text: subject, task: false };
  return { label: t(isPersonRequest(why.item?.kind) ? "people.kind.asked" : "people.kind.todo"), text: all(todaySentence(item.item)), task: why.kind === "dated" && Boolean(why.text?.trim()) };
}

const DAY = 86_400_000;

/**
 * How long it's been open (Open's order, longest waiting first: the row says it): today, then days, weeks, months. `said`,
 * the same for a screen reader ("Open for 3 days").
 */
export function waited(since: number, now = Date.now()): { text: string; said: string } {
  // by the calendar: yesterday at 4 PM is a day ago at noon (Codex review)
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(since)) / DAY);
  if (days < 1) return { text: t("people.age.today"), said: t("people.ageSaidToday") };
  const text = days < 14 ? t("people.age.days", { count: days }) : days < 60 ? t("people.age.weeks", { count: Math.floor(days / 7) }) : t("people.age.months", { count: Math.floor(days / 30) });
  return { text, said: t("people.ageSaid", { age: text }) };
}

/**
 * When, in the list's words: What matters' own column for its items (its tone, Missed's red); a reply owed, when you'll
 * follow up (its Later moves that, as in Follow-ups), else when you asked; one put off with Later, when it's back. `later`:
 * not open yet (put off, or behind What matters' Coming up: owner, 2026-11-26), drawn quieter, under the page's Later.
 */
export function itemWhen(item: PersonItem, now = Date.now()): { text: string | null; late: boolean; later: boolean } {
  const back = personItemBack(item, now);
  if (back !== null) return { text: t("people.backOn", { when: listDate(back, now) }), late: false, later: true };
  if (item.kind === "awaiting")
    return { text: item.row.dueAt > now ? t("people.followUpOn", { when: listDate(item.row.dueAt, now) }) : t("people.askedOn", { when: listDate(item.row.sentAt, now) }), late: false, later: false };
  const when = todayWhen(item.item, now);
  return { text: when.text, late: when.tone === "missed", later: personItemAhead(item, now) !== null };
}

/**
 * A person's row in Open (plan 281, the desktop's row): the first thing open now (one put off only when that's all there
 * is) in words, how long it's waited or when it's back, and how many more are open now.
 */
export function personRow(open: Pick<PersonOpen, "items">, now = Date.now()): { item: PersonItem; label: string; text: string; when: { text: string; said: string; late: boolean } | null; more: number } | null {
  const item = open.items.find((i) => !itemWhen(i, now).later) ?? open.items[0];
  if (!item) return null;
  const parts = itemParts(item);
  const when = itemWhen(item, now);
  const age = when.later ? null : waited(personItemSince(item), now);
  const shown = age ? { ...age, late: when.late } : when.text ? { text: when.text, said: when.text, late: false } : null;
  return { item, ...parts, when: shown, more: Math.max(0, open.items.filter((i) => !itemWhen(i, now).later).length - 1) };
}

/**
 * The person being worked on, kept where their row was in Open while they're open: an act that changes what's open with
 * them (their last item done) never moves the row from under the user. `index` is in Open as drawn.
 */
export interface PeopleHeld {
  key: string;
  index: number;
}

/** One row of People's list: a heading, or a person (with what's open, or what the index knows of them). */
export type PeopleRow =
  | { kind: "heading"; id: "pinned" | "open" | "everyone" | "hits"; count: number }
  | {
      kind: "person";
      id: string;
      key: string;
      email: string;
      name: string;
      last: number;
      open: PersonOpen | null;
      openCount: number;
      /** their domain's website icon may be asked for: Open and Everyone always, a hit or a pin as the backend says */
      site: boolean;
    };

/**
 * The list's rows: the hits while something is typed (one section, no heading), else Pinned (plan 456), Open, then
 * Everyone, each under its heading, a heading only over rows, Open in the order chosen. A pinned person shows once, in
 * Pinned. An Everyone entry's row is made once (the same object while the entry is), and so is a pinned person's, so a
 * reload that kept them draws none of their rows again. `pins`: the pins as the user has them now (a change shows at once,
 * before the list read with it answers).
 */
export function peopleRows(list: PeopleList | null, query: string, hits: PeopleSearch | null, held: PeopleHeld | null, order: PeopleOpenOrder, pins: readonly PersonPin[] = NO_PINS): PeopleRow[] {
  const rows: PeopleRow[] = [];
  if (query.trim()) {
    if (!hits) return rows;
    // a hit reads as its row does in the list: what's open with them, else the address it matched on
    const open = new Map((list?.open ?? []).map((p) => [p.key, p]));
    for (const h of hits.hits) {
      const o = open.get(h.key) ?? null;
      rows.push({ kind: "person", id: h.key, key: h.key, email: h.email, name: h.name || h.email, last: h.last, open: o, openCount: o?.items.length ?? h.open, site: h.site === true });
    }
    return rows;
  }
  if (!list) return rows;
  const pinnedRows = pinRows(list, pins);
  const pinned = new Set(pinKeys(pins));
  const openRows: PeopleRow[] = openShown(list, order, pinned).map((p) => ({ kind: "person", id: p.key, key: p.key, email: p.email, name: p.name, last: 0, open: p, openCount: p.items.length, site: true }));
  const open = new Set(list.open.map((p) => p.key));
  for (const key of pinned) open.add(key);
  if (pinnedRows.length) {
    rows.push({ kind: "heading", id: "pinned", count: pinnedRows.length });
    rows.push(...pinnedRows);
  }
  // the person being worked on stays where their row was (with nothing open now, it says so); a pinned one has no place
  // in Open to keep
  if (held && !pinned.has(held.key)) {
    const at = openRows.findIndex((r) => r.id === held.key);
    const entry = list.everyone?.find((p) => p.key === held.key);
    const row = at >= 0 ? openRows.splice(at, 1)[0] : entry ? ({ kind: "person", id: entry.key, key: entry.key, email: entry.email, name: entry.name || entry.email, last: entry.last, open: { key: entry.key, email: entry.email, name: entry.name || entry.email, items: [], since: null }, openCount: 0, site: true } as PeopleRow) : null;
    if (row) {
      openRows.splice(Math.min(held.index, openRows.length), 0, row);
      open.add(held.key);
    }
  }
  if (openRows.length) {
    // (who has only what's put off sits at Open's end, not counted with it)
    rows.push({ kind: "heading", id: "open", count: openRows.filter((r) => r.kind === "person" && r.open?.since != null).length });
    rows.push(...openRows);
  }
  // Everyone holds the open people too, at their places (so one whose last item goes falls in there): left out here
  const everyone: PeopleRow[] = [];
  for (const p of list.everyone ?? []) if (!open.has(p.key)) everyone.push(entryRow(p));
  if (everyone.length) {
    rows.push({ kind: "heading", id: "everyone", count: everyone.length });
    rows.push(...everyone);
  }
  return rows;
}

const NO_PINS: readonly PersonPin[] = [];
const pinKeysOf = new WeakMap<readonly PersonPin[], readonly string[]>();
/** The pins' keys, in their order (once per pins list). */
export function pinKeys(pins: readonly PersonPin[]): readonly string[] {
  let keys = pinKeysOf.get(pins);
  if (!keys) pinKeysOf.set(pins, (keys = pins.map((p) => personKey(p.email))));
  return keys;
}

/**
 * Open as the list draws it (plan 456): in the order chosen, the pinned left out (they're in Pinned). Where a held row's
 * index is counted.
 */
export function openShown(list: PeopleList, order: PeopleOpenOrder, pinned: ReadonlySet<string>): readonly PersonOpen[] {
  const open = orderedOpen(list.open, order);
  return pinned.size && open.some((p) => pinned.has(p.key)) ? open.filter((p) => !pinned.has(p.key)) : open;
}

const pinnedRowOf = new WeakMap<object, PeopleRow>();
/**
 * Pinned's rows, in the pins' order: each as the list read them (what's open with them in this filter, whatever its date);
 * one pinned since that read, from their row in Open or Everyone (someone the list already shows) until the next read
 * says who they are. Nobody the list hasn't vouched for is drawn from a pin alone: your own address, a filter of no
 * account, a pin from another device wait for the backend's word (Codex code review).
 */
function pinRows(list: PeopleList, pins: readonly PersonPin[]): PeopleRow[] {
  if (!pins.length) return [];
  const read = new Map((list.pinned ?? []).map((p) => [p.key, p]));
  const keys = pinKeys(pins);
  // (Open and Everyone looked up once, only when a pin isn't in the read)
  let shown: Map<string, PersonOpen | (PersonEntry & { key: string })> | null = null;
  const rows: PeopleRow[] = [];
  pins.forEach((pin, i) => {
    const key = keys[i]!;
    const p = read.get(key);
    if (p) return void rows.push(pinnedRow(p));
    shown ??= new Map<string, PersonOpen | (PersonEntry & { key: string })>([...(list.everyone ?? []).map((e) => [e.key, e] as const), ...list.open.map((o) => [o.key, o] as const)]);
    const o = shown.get(key);
    if (!o) return;
    if ("items" in o) return void rows.push({ kind: "person", id: key, key, email: pin.email, name: o.name, last: 0, open: o, openCount: o.items.length, site: true });
    rows.push(o.email === pin.email ? entryRow(o) : { kind: "person", id: key, key, email: pin.email, name: o.name || pin.email, last: o.last, open: null, openCount: 0, site: true });
  });
  return rows;
}

function pinnedRow(p: PinnedPerson): PeopleRow {
  let row = pinnedRowOf.get(p);
  if (!row) pinnedRowOf.set(p, (row = { kind: "person", id: p.key, key: p.key, email: p.email, name: p.name || p.email, last: 0, open: p.open, openCount: p.open?.items.length ?? 0, site: p.site === true }));
  return row;
}

/** Open in the order chosen, sorted once per list and order (a hold taken or let go doesn't sort again). */
const recentOpen = new WeakMap<readonly PersonOpen[], readonly PersonOpen[]>();
export function orderedOpen(open: readonly PersonOpen[], order: PeopleOpenOrder): readonly PersonOpen[] {
  if (order === "longest") return open;
  let sorted = recentOpen.get(open);
  if (!sorted) recentOpen.set(open, (sorted = orderPeopleOpen(open, order)));
  return sorted;
}

const entryRows = new WeakMap<PersonEntry, PeopleRow>();
function entryRow(p: PersonEntry & { key: string }): PeopleRow {
  let row = entryRows.get(p);
  if (!row) entryRows.set(p, (row = { kind: "person", id: p.key, key: p.key, email: p.email, name: p.name || p.email, last: p.last, open: null, openCount: 0, site: true }));
  return row;
}

/** How many have something open now (Open's count: those with only what's put off with Later aren't in it). */
export const openNow = (list: PeopleList | null): number => list?.open.filter((p) => p.since !== null).length ?? 0;

/** The index's state as the list shows it: Everyone's line while it isn't there. */
export const indexOf = (list: PeopleList | null): PeopleIndexState => list?.index ?? "warming";

/** folded for matching: lower case, accents off (one character for one, so places stay the text's) */
const fold = (s: string): string => s.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/**
 * What a search's words matched in a name or an address, as the search matches them: each word at the start of a word of
 * it (a name's, the address's local part or domain). For `Marked`: the text in parts, the matched ones marked.
 */
export function matchedParts(text: string, query: string): { text: string; hit: boolean }[] | null {
  const words = query.split(/[\s,;<>"()'.+_@-]+/).map(fold).filter(Boolean);
  if (!words.length) return null;
  const chars = [...text];
  const folded = chars.map((c) => fold(c).charAt(0) || c);
  const hit = Array.from({ length: chars.length }, () => false);
  for (let i = 0; i < chars.length; i++) {
    if (i > 0 && !/[\s@._+\-(),]/.test(chars[i - 1]!)) continue;
    for (const w of words) {
      const wc = [...w];
      if (wc.every((c, k) => folded[i + k] === c)) for (let k = 0; k < wc.length; k++) hit[i + k] = true;
    }
  }
  if (!hit.some(Boolean)) return null;
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < chars.length; i++) {
    const last = parts.at(-1);
    if (last && last.hit === hit[i]) last.text += chars[i];
    else parts.push({ text: chars[i]!, hit: hit[i]! });
  }
  return parts;
}

/** An item's Later moments now: a reply owed to you, anywhere ahead; one of What matters', in its window. */
export function personLaterPresets(item: PersonItem, now: number) {
  if (item.kind === "awaiting") return laterPresets({ before: null, limit: null }, now);
  const task = taskOf(item.item.why, now, item.item.thread);
  return task ? laterChoices(task, now) : [];
}

/**
 * Plan 356: People of every account holds those in the all-accounts Inbox: one kept out of it is out of People too (its
 * contacts and conversations), none in: none. Every account in: no bound.
 */
export function allAccountsFilter(accounts: readonly { id: number; unified?: boolean }[]): PeopleFilter {
  const kept = accounts.filter(inAllInbox);
  return kept.length < accounts.length ? { accounts: kept.map((a) => a.id) } : {};
}
