import { isPersonRequest, personItemAhead, personItemBack, personItemSince, type PersonItem, type PersonOpen } from "@terno/core";
import { t } from "@terno/i18n";
import { listDate } from "./format";
import { todaySentence, todayWhen } from "./today-sentence";

/**
 * Plan 281's words for People (moved for the phone, plan 377 §5): what an open item is, how long it's waited, and when
 * it's due or back. The desktop's glyphs and tints stay in its components.
 */

const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/**
 * An item in a few words, under its person's name (never naming them again): what kind of thing it is ("You promised",
 * "Waiting on you", "Owes you a reply", "Asked you") and what: the promise's words, the conversation's subject, the reply
 * you're owed, a request as What matters says it. Every kind in words (the owner, after rating round 4: a glyph alone
 * didn't say it). `task`: the words are the AI's for the item (plan 388: only those lose the person's name; a subject is
 * the conversation's own and stays as it is).
 */
export function itemParts(item: PersonItem): { label: string; text: string; task: boolean } {
  if (item.kind === "awaiting") {
    const said = item.row.text.trim();
    return { label: t("people.kind.awaiting"), text: capital(said || item.thread.subject || t("common.noSubject")), task: said !== "" };
  }
  const { why, thread } = item.item;
  const subject = thread.subject?.trim() || t("common.noSubject");
  if (why.kind === "promise") return { label: t("people.kind.promise"), text: capital(why.text?.trim() || subject), task: Boolean(why.text?.trim()) };
  if (why.kind === "waiting") return { label: t("people.kind.waiting"), text: subject, task: false };
  return { label: t(isPersonRequest(why.item?.kind) ? "people.kind.asked" : "people.kind.todo"), text: todaySentence(item.item), task: why.kind === "dated" && Boolean(why.text?.trim()) };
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
