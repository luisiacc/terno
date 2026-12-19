import { ASK_ANSWER_MAX, ASK_QUERIES_JSON_MAX, ASK_SOURCE_HEADER_MAX, ASK_SOURCES_MAX, ASK_TITLE_MAX, askQueryWords, askReachOf, withoutQuotes, type AskCheck, type AskConversationSummary, type AskFind, type AskPlanQuery, type AskReach, type AskSourceRef, type AskTurn, type AskTurnStatus, type ResolvedSearch } from "@terno/core";
import { selectPassages, type SelectItem } from "./ask-select";
import { bodyPartText, type BodyPartSource } from "./body-parts";

export { passageOf } from "./ask-select";

/**
 * Plan 141: what Ask reads and keeps. Passages hold what a question needs from long mail (a lease clause may be in the
 * fifth of forty messages, in a body's tail) with the work bounded; history is the last 100 conversations, on this
 * machine only: not exported, not synced, not in search, not on MCP.
 */

/** What the best few read of one email: its start and the stretch around a word, or plan 453's chosen lines. */
export const ASK_HEAD_CHARS = 400;
export const ASK_AROUND_CHARS = 2000;
export const ASK_MESSAGES_MAX = 30;
/** Plan 453: one email's passage at most, whatever the reach; the budget's share decides below it. */
export const ASK_PASSAGE_MAX = ASK_HEAD_CHARS + ASK_AROUND_CHARS;
/** Plan 453: below this a passage holds less than a line. */
export const ASK_PASSAGE_MIN = 240;
export const ASK_MAX_CHARS = 24_000 * 4;
/** Messages one thread may hold of the 30, until every thread has had its turn. */
const PER_THREAD = 6;
/** How much of one message is read, and of all of them together: past it the rest are their snippets, `incomplete`. */
const READ_MESSAGE_CHARS = 512 * 1024;
const READ_TOTAL_CHARS = 4 * 1024 * 1024;
/** How much mail one query checks for its whole predicate, past what its index can answer. */
export const ASK_MATCH_MESSAGES = 6000;
/** Captured bodies' prepared parts one query scans, newest first (32 KB each). */
export const ASK_MATCH_PARTS = 640;

export interface AskPassageRequest {
  /** in rank order */
  threadIds: readonly number[];
  /** each query's whole predicate decides which of a thread's messages count (revision 5) */
  queries: readonly ResolvedSearch[];
  /** what older mail just fetched, ahead of every local candidate (revision 7) */
  first?: readonly number[];
  maxMessages: number;
  maxChars: number;
  signal?: { readonly aborted: boolean };
  /** captured parts one query may scan; default ASK_MATCH_PARTS (tests) */
  workParts?: number;
  /** plan 369: `all` reads every match, newest first, shorter; default `best`, the best few a thread at a time */
  reach?: AskReach;
  /**
   * Plan 453 (Codex review): what a message costs in the prompt beside its text (its headers, its label). Given, `maxChars`
   * holds them too: each one's comes out before the passages share what's left, so no message is left out by the fit.
   */
  headerChars?: (m: Pick<AskHeader, "fromName" | "fromEmail" | "subject" | "own">) => number;
  /** plan 453: what fact the answer is, so the right part of each email is read */
  find?: AskFind | null;
  /** how many it's about to read, once that's known and before any body is */
  onReading?: (count: number) => void;
}

export interface AskSource extends AskSourceRef {
  text: string;
  /** what a follow-up cites when there's no text: its snippet */
  own: boolean;
  /** plan 453: only part of the email is here (chosen lines, its snippet, or a read cut short) */
  part?: boolean;
}

export interface AskPassages {
  messages: AskSource[];
  /** some mail has no text here yet, or the work's limit was reached */
  incomplete: boolean;
  /** matched, and not among these: an answer about "how many" has to know */
  omitted?: boolean;
}

export interface AskHeader {
  id: number;
  threadId: number;
  accountId: number;
  /** plan 369: one email in two accounts is one Message-ID (RFC 5322); none: never merged */
  rfcMessageId: string | null;
  fromName: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  date: number;
  own: boolean;
  spam: boolean;
  trash: boolean;
  draft: boolean;
  bodyState: "none" | "partial" | "full";
  bodyUnavailable: boolean;
}

/** What a store provides for `readPassages`. */
export interface AskPassageIo {
  /** the messages in these threads the query's whole predicate holds for, newest first, never in Spam or Trash, nor drafts */
  matching(query: ResolvedSearch, threadIds: readonly number[], signal?: { readonly aborted: boolean }, workParts?: number): Promise<{ ids: { id: number; threadId: number }[]; incomplete: boolean }>;
  /** each thread's newest message that isn't in Spam or Trash, nor a draft */
  newest(threadIds: readonly number[]): Promise<Map<number, number>>;
  headers(ids: readonly number[]): Promise<Map<number, AskHeader>>;
  /** the visible text; null: none here */
  text(messageId: number): Promise<string | BodyPartSource | null>;
  /** the store's own yield, so choosing among long bodies never holds the event loop */
  yieldTo?: () => Promise<void>;
}

/**
 * Plan 453: a body up to `limit` in whole parts, every part read kept, and what the store handed over counted in
 * `budget` (a stored string comes whole: all of it counts, as it always did; Codex review). `cut`: the body goes on.
 */
async function readText(source: string | BodyPartSource, limit: number, budget: { left: number }, signal?: { readonly aborted: boolean }): Promise<{ text: string; cut: boolean }> {
  if (typeof source === "string") {
    budget.left -= source.length;
    return source.length > limit ? { text: source.slice(0, limit), cut: true } : { text: source, cut: false };
  }
  let text = "";
  try {
    for await (const part of bodyPartText(source)) {
      if (signal?.aborted) return { text, cut: true };
      text += part;
      budget.left -= part.length;
      // what follows isn't read to find out whether there is any: stopping here says there may be
      if (text.length >= limit || budget.left <= 0) return { text, cut: true };
    }
  } finally {
    source.close?.();
  }
  return { text, cut: false };
}

const clipped = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

/** A message is one email whatever account holds it: its Message-ID, else itself. */
const emailOf = (m: AskHeader): string => (m.rfcMessageId?.trim() ? `rfc:${m.rfcMessageId.trim().replace(/^<|>$/g, "")}` : `id:${m.id}`);

/**
 * The messages for a question, in order: what older mail fetched; then, with `best`, thread by thread in rank order,
 * the messages each query's whole predicate holds for (else the thread's newest), then each thread's newest for context;
 * with `all` (plan 369), every message that matched, newest first by date. One email in two accounts is read once, the
 * copy with text if one has it, before any place is taken (revision 3). Only stored visible text, with quotes removed;
 * plan 453 chooses which of it each email shows, within its share of the budget (`selectPassages`).
 */
export async function readPassages(req: AskPassageRequest, io: AskPassageIo): Promise<AskPassages> {
  const all = req.reach === "all";
  let incomplete = false;
  // a search that stopped at its work's limit may have missed matches: only that says more match than were read
  let matchIncomplete = false;
  const threadIds = req.threadIds;
  const wordsOf = new Map<number, Set<string>>();
  const byThread = new Map<number, number[]>();
  if (threadIds.length) {
    for (const query of req.queries) {
      if (req.signal?.aborted) return { messages: [], incomplete: true };
      const found = await io.matching(query, threadIds, req.signal, req.workParts ?? ASK_MATCH_PARTS);
      incomplete ||= found.incomplete;
      matchIncomplete ||= found.incomplete;
      const words = askQueryWords(query);
      for (const { id, threadId } of found.ids) {
        const list = byThread.get(threadId) ?? [];
        if (!list.includes(id)) list.push(id);
        byThread.set(threadId, list);
        const held = wordsOf.get(id) ?? new Set<string>();
        for (const w of words) held.add(w);
        wordsOf.set(id, held);
      }
    }
    for (const list of byThread.values()) list.sort((a, b) => b - a);
  }
  // reading every match, only matches are read: a thread none of whose mail matches (it moved, say) gives nothing (Codex review)
  const newest = threadIds.length && !all ? await io.newest(threadIds) : new Map<number, number>();
  // what older mail fetched may lie outside every page of the search: its words are the whole plan's
  const allWords = req.queries.flatMap(askQueryWords);
  for (const id of req.first ?? []) wordsOf.set(id, new Set(allWords));
  // every candidate, in the order it would be taken
  const order: number[] = [];
  const listed = new Set<number>();
  const list = (id: number | undefined) => {
    if (id === undefined || listed.has(id)) return;
    listed.add(id);
    order.push(id);
  };
  for (const id of req.first ?? []) list(id);
  if (all) {
    for (const ids of byThread.values()) for (const id of ids) list(id);
  } else {
    for (let turn = 0; turn < PER_THREAD; turn++) {
      for (const threadId of threadIds) {
        const ids = byThread.get(threadId);
        if (ids) list(ids[turn]);
        else if (turn === 0) list(newest.get(threadId));
      }
    }
    // context: what the conversation stands at now, around what matched
    for (const threadId of threadIds) list(newest.get(threadId));
  }
  const headers = await io.headers(order);
  // a stored message can have moved since it was found: Spam and Trash are never read
  let usable = order.filter((id) => {
    const m = headers.get(id);
    return !!m && !m.spam && !m.trash && !m.draft;
  });
  if (all) {
    // newest first by date, never by id: backfilled mail has new ids and old dates (revision 2); what older mail fetched stays first
    const first = new Set(req.first ?? []);
    const at = (id: number) => headers.get(id)!;
    usable = [...usable.filter((id) => first.has(id)), ...usable.filter((id) => !first.has(id)).sort((a, b) => at(b).date - at(a).date || b - a)];
  }
  // one email, one place: the first copy holds it, or a later one with text when the first has only its snippet
  const readable = (m: AskHeader) => m.bodyState !== "none" && !m.bodyUnavailable;
  const copyOf = new Map<string, number>();
  const picked: number[] = [];
  for (const id of usable) {
    const m = headers.get(id)!;
    const email = emailOf(m);
    const held = copyOf.get(email);
    if (held === undefined) {
      copyOf.set(email, picked.length);
      picked.push(id);
      continue;
    }
    if (!readable(headers.get(picked[held]!)!) && readable(m)) picked[held] = id;
    // its words are the copy's too
    const words = wordsOf.get(id);
    if (words) wordsOf.set(picked[held]!, new Set([...(wordsOf.get(picked[held]!) ?? []), ...words]));
  }
  // plan 453: each takes its headers and at least a line; past what fits at that, the rest are left out and said to be
  const headerOf = (id: number) => req.headerChars?.(headers.get(id)!) ?? 0;
  let headerTotal = 0;
  let count = 0;
  for (const id of picked.slice(0, req.maxMessages)) {
    const cost = headerOf(id);
    if (count && headerTotal + cost + (count + 1) * ASK_PASSAGE_MIN > req.maxChars) break;
    headerTotal += cost;
    count++;
  }
  const chosen = picked.slice(0, count);
  req.onReading?.(chosen.length);
  // what's left after the headers, shared; never above what the best few read
  const cap = chosen.length ? Math.min(ASK_PASSAGE_MAX, Math.floor(Math.max(0, req.maxChars - headerTotal) / chosen.length)) : 0;
  // the bodies first, each up to its fair part of what's left to read, then what to show of each, chosen across them all
  const budget = { left: READ_TOTAL_CHARS };
  const read: ({ text: string; cut: boolean } | null)[] = [];
  for (const [k, id] of chosen.entries()) {
    if (req.signal?.aborted) return { messages: [], incomplete: true };
    const m = headers.get(id)!;
    let got: { text: string; cut: boolean } | null = null;
    if (m.bodyState === "none" && !m.bodyUnavailable) incomplete = true;
    else if (budget.left <= 0) incomplete = true;
    else {
      const source = await io.text(id);
      if (source !== null) {
        const limit = Math.min(READ_MESSAGE_CHARS, Math.max(cap, Math.floor(budget.left / (chosen.length - k))));
        const r = await readText(source, limit, budget, req.signal);
        // every part read is chosen from: a fact in it is never thrown away (Codex review)
        got = { text: withoutQuotes(r.text), cut: r.cut || m.bodyState === "partial" };
      }
    }
    read.push(got);
  }
  const items: SelectItem[] = chosen.map((id, k) => {
    const m = headers.get(id)!;
    return { text: read[k]?.text ?? "", group: m.fromEmail.trim().toLowerCase(), words: [...(wordsOf.get(id) ?? [])], header: `${m.fromName} ${m.fromEmail} ${m.subject}`, cap };
  });
  const selected = await selectPassages(items, req.find ?? null, { ...(io.yieldTo ? { yieldTo: io.yieldTo } : {}), ...(req.signal ? { signal: req.signal } : {}) });
  if (!selected) return { messages: [], incomplete: true };
  let chars = 0;
  const messages: AskSource[] = [];
  for (const [k, id] of chosen.entries()) {
    const m = headers.get(id)!;
    chars += headerOf(id);
    const left = req.maxChars - chars;
    if (left <= 0) break;
    const chose = read[k] ? selected[k]! : null;
    const body = clipped(chose?.text || m.snippet, left);
    chars += body.length;
    const part = !chose?.text || chose.part || read[k]!.cut || body.length < chose.text.length;
    messages.push({ messageId: m.id, threadId: m.threadId, accountId: m.accountId, fromName: m.fromName, fromEmail: m.fromEmail, subject: m.subject, date: m.date, own: m.own, text: body, ...(part ? { part: true } : {}) });
  }
  // a copy of a shown email was shown; anything matched and never read, or read only from a header, wasn't
  const shownEmails = new Set(messages.map((m) => emailOf(headers.get(m.messageId)!)));
  const shown = (id: number) => {
    const m = headers.get(id);
    return !!m && shownEmails.has(emailOf(m));
  };
  const gone = (id: number) => {
    const m = headers.get(id);
    return !!m && (m.spam || m.trash || m.draft);
  };
  // Codex review: mail read from its snippet is said per email (`part`), never as more matching
  const omitted = matchIncomplete || [...byThread.values()].some((ids) => ids.some((id) => !shown(id) && !gone(id)));
  return { messages, incomplete, omitted };
}

/** One turn as it's written: every field with a length, trimmed the same way in both stores (revision 11). */
export interface AskTurnWrite {
  conversationId: number | null;
  kind: "question" | "command";
  question: string;
  answer: string | null;
  status: AskTurnStatus;
  sources: readonly AskSourceRef[];
  queries: readonly AskPlanQuery[];
  checks: AskCheck;
  /** every account that fed it, cited or not (revision 3) */
  accountIds: readonly number[];
  model: string | null;
  provider: string | null;
  promptVersion: number | null;
  /** plan 369: how much its answer read; `best` isn't written (it's what a missing value reads as) */
  reach?: AskReach;
  now: number;
  /** `history.clearGeneration()` before it read anything: a clear since then refuses the write */
  clearGeneration: number;
}

/** plan 499: the links a kept answer can have, and the longest */
const ASK_LINKS_MAX = 20;
const ASK_LINK_MAX = 2000;

const headerOf = (value: string) => clipped(value, ASK_SOURCE_HEADER_MAX);

export function boundedTurn(w: AskTurnWrite): { title: string; question: string; answer: string | null; sourcesJson: string; queriesJson: string; checksJson: string; accountIdsJson: string } {
  const sources = w.sources.slice(0, ASK_SOURCES_MAX).map((s) => ({ ...s, fromName: headerOf(s.fromName), fromEmail: headerOf(s.fromEmail), subject: headerOf(s.subject) }));
  let queries = JSON.stringify(w.queries);
  // a plan too long to keep isn't kept: Ask again plans afresh
  if (queries.length > ASK_QUERIES_JSON_MAX) queries = "[]";
  const checks: AskCheck = { unlinked: w.checks.unlinked, unsupported: w.checks.unsupported.slice(0, 20).map((s) => clipped(s, 200)) };
  // (plan 499: a long address goes rather than being cut, which would be another one)
  const links = (w.checks.links ?? []).filter((l) => l.length <= ASK_LINK_MAX).slice(0, ASK_LINKS_MAX);
  if (links.length) checks.links = links;
  return {
    title: clipped(w.question, ASK_TITLE_MAX),
    question: clipped(w.question, ASK_TITLE_MAX * 5),
    answer: w.answer === null ? null : clipped(w.answer, ASK_ANSWER_MAX),
    sourcesJson: JSON.stringify(sources),
    queriesJson: queries,
    checksJson: JSON.stringify(checks),
    accountIdsJson: JSON.stringify([...new Set(w.accountIds)]),
  };
}

const parsed = <T,>(json: string | null | undefined, fallback: T): T => {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
};

/** A stored row as both stores read it. */
export interface AskTurnRow {
  id: number;
  conversation_id: number;
  kind: "question" | "command";
  question: string;
  answer: string | null;
  status: AskTurnStatus;
  sources_json: string;
  queries_json: string;
  checks_json?: string | null;
  account_ids_json?: string | null;
  model: string | null;
  provider: string | null;
  created_at: number;
  /** plan 369; absent or unknown: `best` */
  reach?: string | null;
}

export const turnOfRow = (r: AskTurnRow): AskTurn => ({
  id: r.id,
  conversationId: r.conversation_id,
  kind: r.kind,
  question: r.question,
  answer: r.answer,
  status: r.status,
  sources: parsed<AskSourceRef[]>(r.sources_json, []),
  queries: parsed<AskPlanQuery[]>(r.queries_json, []),
  model: r.model,
  provider: r.provider,
  createdAt: r.created_at,
  checks: parsed<AskCheck>(r.checks_json, { unlinked: false, unsupported: [] }),
  accountIds: parsed<number[]>(r.account_ids_json, []),
  reach: askReachOf(r.reach),
});

/** A deleted conversation as Undo brings it back. */
export interface AskConversationCopy {
  summary: AskConversationSummary;
  rows: AskTurnRow[];
}

/** The history a store keeps. `add` refuses (null) a conversation deleted or cleared since the request began, or one drawing on an account that's gone. */
export interface AskHistory {
  add(write: AskTurnWrite): Promise<{ conversationId: number; turnId: number } | null>;
  list(): Promise<AskConversationSummary[]>;
  turns(conversationId: number): Promise<AskTurn[]>;
  /** how many turns it has (null: gone) */
  turnCount(conversationId: number): Promise<number | null>;
  /** the accounts that have fed it, so a follow-up depends on them too */
  accountsOf(conversationId: number): Promise<number[]>;
  /** what Undo needs, and it's gone */
  remove(conversationId: number): Promise<AskConversationCopy | null>;
  restore(copy: AskConversationCopy): Promise<void>;
  /** the conversations that went */
  removeForAccount(accountId: number): Promise<number[]>;
  /** Settings → Storage → Clear AI data; refuses every `add` that started before it */
  clear(): Promise<void>;
  clearGeneration(): number;
}
