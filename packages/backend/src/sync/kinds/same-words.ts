import { norm } from "../../dated-evidence";

/**
 * Plan 583: whether two readings, on two emails of one conversation, are of the same thing, by what the emails themselves
 * say. Pure, and never a score: it's proved or it isn't (a missed match leaves an item open, a wrong one closes another task).
 */

/** An item as read, and what its email says (its subject and its own text, quoted history left out). */
export interface Said {
  words: string;
  mail: string;
}

/** a quote shorter than this ("due Friday") is said by emails about anything */
const QUOTE_WORDS = 4;

/** the words that can tell two things apart: three letters or more, or any number */
const telling = (text: string): Set<string> => new Set(norm(text).split(" ").filter((w) => w.length >= 3 || /\d/u.test(w)));

/** the email says these very words, in order */
export function saysQuote(mail: string, quote: string): boolean {
  const q = norm(quote);
  return q.split(" ").length >= QUOTE_WORDS && ` ${norm(mail)} `.includes(` ${q} `);
}

/**
 * A word tells the act's item (`a`) and the item here (`b`, read from `quote`, which both emails say) apart: one item's that
 * its own email says and the other email doesn't ("water", an invoice's number); or, where both emails say both, one of the
 * act's from outside the quote beside one only the item here has (a digest of both bills, one read on each device). The
 * quote's own words, picked otherwise by each reader, never do.
 */
export function toldApart(a: Said, b: Said, quote: string): boolean {
  const [wordsA, wordsB, mailA, mailB, shared] = [telling(a.words), telling(b.words), telling(a.mail), telling(b.mail), telling(quote)];
  const onlyA = [...wordsA].filter((w) => !wordsB.has(w) && mailA.has(w));
  const onlyB = [...wordsB].filter((w) => !wordsA.has(w) && mailB.has(w));
  if (onlyA.some((w) => !mailB.has(w)) || onlyB.some((w) => !mailA.has(w))) return true;
  return onlyB.length > 0 && onlyA.some((w) => !shared.has(w));
}
