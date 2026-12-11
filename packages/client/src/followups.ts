import { addressKey, dayKeyOf, dueCutoff, followupDaysSince, localDay, type FollowupRow, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { promiseWhen } from "./dated";
import { dayDate, reminderDated } from "./when";

/**
 * Plan 142's words for a follow-up (moved from the web for every host, plan 380): its line, when it comes back, whether
 * it's late, and whether a promise of theirs may have been kept. The acts are `today-actions`' (`followupAct`).
 */

/**
 * Plan 280 (the second QA round): a promise of theirs that's late for certain, what's red and counted: past the day they
 * named, firm, and nothing saying it may have come. One with no day, or one a notice may have brought, stays quiet.
 */
export const owedLate = (r: FollowupRow): boolean => r.kind === "theirs" && r.state === "due" && r.firm !== false && r.dated && r.arrivedHint == null;

/**
 * What the sidebar's Follow-ups number counts, and what the list marks with the dot (plan 285): one that's due. Plan 280: a
 * tentative promise of theirs is kept quietly, in the list, never in the count that calls for attention (the second QA
 * round: nor one with no day, or one a notice may have brought: the count is the red rows, "late").
 */
export const countsLate = (r: FollowupRow): boolean => r.state === "due" && (r.kind !== "theirs" || owedLate(r));

const personOf = (row: FollowupRow): string | null => row.personName || row.personEmail?.split("@")[0] || null;

/**
 * "You told Tom you'd send the contract", "Ana hasn't replied in 5 days", and "yet" until a whole day has passed (plan 161).
 * Plan 210 (iteration 3): a promise never names its person twice ("You told Jess Okafor you'd send Jess the script" is
 * "You told Jess you'd send the script"); where the words can't lose the name ("email Jess"), they keep it and the line
 * doesn't add it ("You said you'd email Jess"). `short`: the person by their first name, as the reader's line says them.
 */
export function followupLine(row: FollowupRow, now = Date.now(), { short = false, bare = false }: { short?: boolean; bare?: boolean } = {}): string {
  const name = personOf(row);
  // the second QA round: where the row's sender already is the debtor, the line is the thing alone ("Promised to send you…")
  if (row.kind === "theirs" && bare) return t(row.firm === false ? "followup.theirsHopedBare" : "followup.theirsBare", { text: row.text });
  // plan 280: "Alex promised to send you the contract"; a tentative one, "Alex hopes to…" (no pronoun guessed; the QA
  // panel: "hoped to" read as given up)
  if (row.kind === "theirs") {
    const who = name ? (short ? name.split(/\s+/)[0] || name : name) : t("followup.someone");
    return t(row.firm === false ? "followup.theirsHoped" : "followup.theirs", { name: who, text: row.text });
  }
  if (row.kind === "awaiting") {
    const who = name ?? t("followup.someone");
    const days = followupDaysSince(row.sentAt, now);
    return days === 0 ? t("followup.awaitingYet", { name: who }) : t("followup.awaiting", { name: who, count: days });
  }
  if (!name) return t("followup.promiseNoName", { text: row.text });
  const first = name.split(/\s+/)[0] || name;
  const text = withoutPerson(row.text, [name, first]);
  return text === null ? t("followup.promiseNoName", { text: row.text }) : t("followup.promise", { name: short ? first : name, text });
}

/** After a preposition, to the person ("send the script to Jess", "enviar a Valeria el guion"): it goes with them. */
const TO_PERSON = "(?:to|with|for|a|con|para)";
/** A thing given ("send Jess the script", "mandarle a Jess los papeles"): the name before it can go. */
const THING = "(?:the|a|an|your|my|his|her|their|our|its|this|that|these|those|both|all|some|every|el|la|los|las|un|una|unos|unas|tu|tus|su|sus|mi|mis|este|esta|estos|estas|ese|esa)";

/**
 * A promise's words without its person, when the sentence stands without them; the words as they are when they don't name
 * them; null when they name them and can't lose it ("email Jess", "review Jess's deck").
 */
export function withoutPerson(text: string, names: readonly string[]): string | null {
  const shown = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const mention = (n: string) => `(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`;
  // the person themselves, never their possession ("Jess's deck" keeps her)
  const word = (n: string) => `${mention(n)}(?!['’])`;
  const named = (s: string) => shown.some((n) => new RegExp(mention(n), "iu").test(s));
  if (!named(text)) return text;
  let out = text;
  for (const n of shown) {
    out = out.replace(new RegExp(`\\s+${TO_PERSON}\\s+${word(n)}`, "giu"), "");
    out = out.replace(new RegExp(`(^|\\s)${word(n)}\\s+(?=${THING}(?![\\p{L}]))`, "giu"), "$1");
  }
  out = out.replace(/\s{2,}/g, " ").trim();
  return named(out) || out.split(" ").length < 2 ? null : out;
}

/**
 * Plan 161: when the line comes back, never a bare weekday. Pass 3: under the fact (the title), so it says what happens and
 * on what: "Due Wed, Oct 28, 9:00 AM if there's no reply", or that it's due. The fourth panel round
 * (revision 10): a promise of yours says its day as Today does ("Due Tuesday", "Was due yesterday"), never the moment it's
 * placed at (a "9:00 AM" no one said); one that named no day says none (null).
 */
export function followupWhen(row: FollowupRow, now = Date.now()): string | null {
  // (plan 210, iteration 5: a part of its day is over at that part's end)
  if (row.kind === "promise") return row.dated ? promiseWhen(row, now >= dueCutoff(dayKeyOf(row.dueAt), row.partOfDay), now) : null;
  // plan 280: the day they promised ("Due Thursday", "Was due Thursday"), never the moment it's late; undated, none
  if (row.kind === "theirs") {
    // the second QA round: a hedged one says no day (a soft "early next week" read as a weekday no one said)
    if (row.firm === false) return null;
    const day = row.dueDay ? localDay(row.dueDay) : null;
    // one with no day says when it was promised, so a late one says why
    if (!day) return t("followup.theirsNoDay", { date: dayDate(row.sentAt, now) });
    day.setHours(9, 0, 0, 0);
    return promiseWhen({ dueAt: day.getTime(), dated: true, partOfDay: row.partOfDay ?? null }, now >= dueCutoff(row.dueDay!, row.partOfDay), now);
  }
  const date = reminderDated(row.dueAt, now);
  if (row.state === "due") return t("followup.dueNow", { date });
  return t("followup.dueOnAwaiting", { date });
}

/**
 * Plan 280 (§6): a promise of theirs that may have been kept already, so no reminder is offered: the debtor wrote in this
 * conversation since they promised it ("wrote"), or a service's notice named them ("notice"). Null: neither.
 */
export function mayHaveArrived(row: FollowupRow, messages: readonly Pick<MessageDetail, "id" | "date" | "from">[]): "wrote" | "notice" | null {
  if (row.kind !== "theirs") return null;
  const debtor = row.personKey ?? (row.personEmail ? addressKey(row.personEmail) : null);
  // (the Fable review: since the promise, or since the mail that last moved it, which isn't news about it; the second QA
  // round: and for one with a day, from that day: a note before it was about something else, or the model read it)
  const day = row.dated && row.dueDay ? localDay(row.dueDay)?.getTime() ?? 0 : 0;
  const since = Math.max(row.sentAt, row.movedAt ?? 0, day);
  if (debtor && messages.some((m) => m.id !== row.messageId && m.date > since && addressKey(m.from.email) === debtor)) return "wrote";
  return row.arrivedHint != null ? "notice" : null;
}
