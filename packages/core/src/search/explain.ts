// Plan 299: notes for agents, read by a model and never shown in the UI: English, as the protocol's own errors are.
import { parseSearch, searchTerms } from "./parse";
import { accountMatches, categoryMatch, type ScopeLookup } from "./resolve";

const OPERATORS = "from:, to:, subject:, has:attachment, is:unread|read|starred|bulk, in:inbox|archive|sent|starred|spam|trash|all, account:, category:, before:, after:";

/**
 * Plan 299: how a search read what it was given, where that differs from what was likely meant, in plain words. The
 * search never guesses (an unknown name matches nothing, an unknown operator is words): these say so, and what to
 * write instead. Only unquoted words are looked at: a quoted "is:foo" asked for that text.
 */
export function explainSearch(input: string, lookup: Pick<ScopeLookup, "accounts" | "categories">, now: number = Date.now()): string[] {
  const q = parseSearch(input, now);
  const notes: string[] = [];
  const say = (note: string) => {
    if (!notes.includes(note)) notes.push(note);
  };
  for (const t of searchTerms(q)) {
    if (t.field !== "text" || t.phrase) continue;
    const v = t.value;
    if (v === "OR" || v === "AND") say(`${v} isn't an operator, so it was searched as a word: use a comma for "any of" (a,b or from:ana,bob), and spaces for "all of".`);
    else if (/^(before|after):/i.test(v)) say(`'${v}' isn't a date, so it was searched as words: use before:/after: with YYYY-MM-DD or a span back from now (7d, 2w, 3m, 1y).`);
    else if (/^(is|in|has):/i.test(v)) say(`'${v}' isn't an operator, so it was searched as words. Operators: ${OPERATORS}.`);
    else if (v.startsWith("{") || v.endsWith("}")) say(`Braces don't group, so the words in them were searched as words (all of them): use a comma for "any of".`);
  }
  const accounts = lookup.accounts.map((a) => `${a.email} (${a.display_name})`).join(", ");
  for (const token of [...q.accounts, ...q.excludeAccounts]) {
    if (accountMatches(lookup, token).length === 0) say(`No account matches '${token}', so ${q.accounts.includes(token) ? "nothing can match" : "it excluded nothing"}: the accounts are ${accounts}.`);
  }
  const categories = lookup.categories.map((c) => c.name).join(", ") || "none";
  for (const token of [...q.categories, ...q.excludeCategories]) {
    if (categoryMatch(lookup, token) === undefined) say(`No category matches '${token}', so ${q.categories.includes(token) ? "nothing can match" : "it excluded nothing"}: the categories are ${categories}.`);
  }
  return notes;
}
