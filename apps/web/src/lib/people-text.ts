import { isPersonRequest, personItemSince, personItemThread, type PersonItem } from "@terno/core";
import { getLocale, t, type LocaleId } from "@terno/i18n";
import { firstName } from "~/lib/thread-overview";

/**
 * Plan 388: People's words about a person, from what the page and the list already hold (no AI request): an item's task
 * without the person's name (it's under their name already), and the brief that opens their page.
 */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** a name's patterns, compiled once per name and locale's words (a list's rows ask for the same few names over and over) */
const compiled = new Map<string, readonly { re: RegExp; to: string }[]>();

/**
 * How a language takes a name out (grammar, so code; the words shown are the catalog's): English has a pronoun for anyone
 * ("Answer them", "their draft"); Spanish has none that's safe (gender, clitics), so the name goes, with a preposition
 * before it ("Responder a Priya sobre…" → "Responder sobre…"). A new locale says which it is here (the type asks).
 */
const NAME_RULES: Record<LocaleId, { replace: boolean; prepositions: readonly string[] }> = {
  en: { replace: true, prepositions: [] },
  es: { replace: false, prepositions: ["a", "con", "para", "de"] },
};

function patterns(name: string): readonly { re: RegExp; to: string }[] {
  const locale = getLocale();
  const rule = NAME_RULES[locale];
  const object = rule.replace ? t("people.nameObject") : "";
  const possessive = rule.replace ? t("people.namePossessive") : "";
  const preps = rule.prepositions.map(escape).join("|");
  const id = `${name}\n${locale}\n${object}\n${possessive}`;
  let list = compiled.get(id);
  if (list) return list;
  const full = name.trim().replace(/\s+/gu, " ");
  // "García, Ana" is written "Ana García" in the words, and her first name is the one after the comma (`firstName`'s rule)
  const comma = full.indexOf(",");
  const turned = comma > 0 ? `${full.slice(comma + 1).trim()} ${full.slice(0, comma).trim()}` : full;
  // the full name first (so "Priya Natarajan" goes whole), then the first name alone; a one-letter name is too likely a word
  const names = [...new Set([full, turned, firstName(full, "")])].filter((n) => [...n].length > 1).map((n) => escape(n).replace(/ /gu, "\\s+"));
  // whole words only, any case, letters of any script (\p{L}): "Ana" never inside "Banana", nor in an address
  // ("ana@example.com", "luis.ana@…") or another hyphenated name ("Mary-Ana")
  const before = "(?<![\\p{L}\\p{N}@._%+\\-])";
  const after = "(?![\\p{L}\\p{N}]|[@._\\-][\\p{L}\\p{N}])";
  const lead = preps ? `(?:(?:${preps})\\s+)?` : "";
  list = names.flatMap((n) => [
    // a possessive ("Priya’s draft" → "their draft"); where the locale has no word for it, the name and the mark go
    { re: new RegExp(`${before}${lead}${n}['’]s${after}`, "giu"), to: possessive },
    { re: new RegExp(`${before}${lead}${n}${after}`, "giu"), to: object },
  ]);
  compiled.set(id, list);
  if (compiled.size > 500) compiled.delete(compiled.keys().next().value!);
  return list;
}

/**
 * An item's task without the person it's about: "Answer Priya about trying C" under Priya is "Answer them about trying C"
 * (English's word; a locale without a safe one drops the name and a preposition before it, `NAME_RULES`). Nothing
 * found, or nothing left, the text as it was.
 */
export function withoutName(text: string, name: string): string {
  if (!name.trim() || name.includes("@")) return text;
  let out = text;
  // the name leading the words is their subject ("Daniel will send it"): no word stands in for that, so it stays
  for (const { re, to } of patterns(name)) out = out.replace(re, (m: string, at: number) => (at === 0 && !/['’]s$/u.test(m) ? m : to));
  if (out === text) return text;
  // tidy what a dropped word leaves: doubled spaces, a space before punctuation, a capital lost at the start
  out = out.replace(/\s{2,}/gu, " ").replace(/\s+([,.;:!?])/gu, "$1").trim();
  if (!/\p{L}/u.test(out)) return text;
  return /^\p{Ll}/u.test(text) ? out : out.charAt(0).toLocaleUpperCase() + out.slice(1);
}

/** What an open item is, for the brief: the order its sentences come in. */
type BriefKind = "asked" | "waiting" | "promise" | "awaiting" | "todo";
const ORDER: readonly BriefKind[] = ["asked", "waiting", "promise", "awaiting", "todo"];

export function briefKind(item: PersonItem): BriefKind {
  if (item.kind === "awaiting") return "awaiting";
  const why = item.item.why;
  if (why.kind === "promise") return "promise";
  if (why.kind === "waiting") return "waiting";
  return isPersonRequest(why.item?.kind) ? "asked" : "todo";
}

/**
 * The brief that opens a person's page (plan 388): a sentence for each kind of thing open now between you ("Priya asked you
 * 2 things in Homepage concepts, round two."), "in {subject}" when all of that kind are in one conversation. `open`, only
 * what's open now (what's put off waits under Later and says nothing here). Null with nothing open.
 */
export function personBrief(open: readonly PersonItem[], person: { name: string; email: string }): string | null {
  if (!open.length) return null;
  const given = firstName(person.name, person.email);
  const name = given.includes("@") ? given.split("@")[0]! : given;
  const sentences = ORDER.flatMap((kind) => {
    const of = open.filter((i) => briefKind(i) === kind);
    if (!of.length) return [];
    const said = t(`people.brief.${kind}`, { name, count: of.length });
    const threads = new Set(of.map((i) => personItemThread(i).id));
    const subject = threads.size === 1 ? personItemThread(of[0]!).subject?.trim() : "";
    return [`${subject ? t("people.brief.in", { sentence: said, subject }) : said}.`];
  });
  return sentences.join(" ");
}

/** The oldest open item's start: how long the brief's tail says it has waited. */
export const oldestSince = (open: readonly PersonItem[]): number | null => (open.length ? Math.min(...open.map(personItemSince)) : null);
