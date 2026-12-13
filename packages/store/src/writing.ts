import type { Address, VoiceScope } from "@terno/core";
import type { SummarySourceMessage, SummarySources } from "./ai-summaries";
import { addressesOf } from "./autocomplete-source";

/**
 * Plan 133: what drafting reads and keeps. Reads of sent mail by date and by exact recipient, a bounded read of one
 * thread, the profiles and the provenance of what the model wrote. Not exported, not synced, not searched.
 *
 * - `writing_profiles`: one row a scope and language; `scope_key` is its identity in both stores.
 * - `writing_generations`: one row a draft until it's sent, then the message's. An unchanged send (`final` null) keeps
 *   that message out of the corpus, so past its text's bound it stays as a marker with no text.
 */

/** Newest sent mail read per account (§2). */
export const CORPUS_WINDOW = 3000;
export const CORPUS_PAGE_MAX = 500;
/** Bodies per `corpus.texts`. */
export const CORPUS_TEXTS_MAX = 64;
/** A recipient list longer than this is mass mail: not read, and no evidence of how someone writes to one person. */
export const RECIPIENTS_JSON_MAX = 16 * 1024;
/** More people than this on a message makes it bulk. */
export const BULK_RECIPIENTS = 20;
/** `sentTo`'s candidates looked at: the phrase also matches `x.tom@acme.com`, and a look-alike may hold thousands. */
export const SENT_TO_CANDIDATES = 5000;
export const SENT_TO_PAGE = 500;
/**
 * Plan 446: `sentHeadersTo`'s candidates looked at, at most: SQLite's FTS rows for the address (mail received and
 * look-alikes among them), 40 pages. Past it the answer says `complete: false`; IndexedDB reads every sent row.
 */
export const SENT_HEADERS_CANDIDATES = 20_000;

export const PROFILES_MAX_ROWS = 2000;
export const PROFILES_MAX_BYTES = 4 * 1024 * 1024;
/** One row: what can't fit isn't a profile. */
export const PROFILE_MAX_BYTES = 16 * 1024;
export const GENERATIONS_MAX_ROWS = 200;
export const GENERATIONS_MAX_BYTES = 1024 * 1024;
/** The markers kept once a message's text is gone: more than a window's worth across accounts. */
export const GENERATION_MARKERS_MAX = 20_000;
/** One side of a generation: past what the model can write (`MAX_STREAM_CHARS` is a stream's own bound). */
export const GENERATION_TEXT_MAX_STORE = 64 * 1024;

export interface CorpusCursor {
  date: number;
  id: number;
}

/** A sent message, no body: enough to choose what to read. */
export interface CorpusHeader {
  id: number;
  threadId: number;
  accountId: number;
  date: number;
  subject: string;
  /** lowercased */
  to: string[];
  cc: string[];
  /** by address, lowercased, for greetings */
  names: Record<string, string>;
  isReply: boolean;
  bulk: boolean;
}

export interface CorpusText {
  id: number;
  text: string;
}

export interface SentRef {
  id: number;
  threadId: number;
  accountId: number;
  date: number;
  subject: string;
  to: string[];
  cc: string[];
  isReply: boolean;
}

export type SentToState = "none" | "found" | "unavailable";
export interface SentToResult {
  refs: SentRef[];
  state: SentToState;
}

/** Plan 446: one account's sends straight to someone. */
export interface SentHeadersAccount {
  accountId: number;
  count: number;
  lastDate: number;
}

export interface SentHeadersResult {
  /** newest send first */
  accounts: SentHeadersAccount[];
  /** false: the walk's bound cut it short, or a To list too long to read may have held the address */
  complete: boolean;
}

/**
 * Plan 446: which accounts wrote straight to one address, as both stores count it: the address in To (not Cc or Bcc:
 * "who did I write to" is who a message was for), any send, body or not. The stores walk their live sent rows.
 */
export class SentHeadersTally {
  private readonly by = new Map<number, SentHeadersAccount>();
  private unreadable = false;
  readonly address: string;

  constructor(address: string) {
    this.address = address.trim().toLowerCase();
  }

  note(accountId: number, date: number, toJson: string | null | undefined): void {
    const to = recipientList(toJson);
    if (to.tooLong) {
      this.unreadable = true;
      return;
    }
    if (!to.addresses.includes(this.address)) return;
    const a = this.by.get(accountId);
    if (!a) this.by.set(accountId, { accountId, count: 1, lastDate: date });
    else {
      a.count++;
      if (date > a.lastDate) a.lastDate = date;
    }
  }

  result(cut: boolean): SentHeadersResult {
    const accounts = [...this.by.values()].sort((a, b) => b.lastDate - a.lastDate || b.count - a.count || a.accountId - b.accountId);
    return { accounts, complete: !cut && !this.unreadable };
  }
}

export interface ThreadContextMessage extends SummarySourceMessage {
  to: Address[];
  cc: Address[];
  /** the start of its text, when the budget chose it; null otherwise */
  text: string | null;
}

export interface ThreadContext {
  threadId: number;
  accountId: number;
  subject: string;
  /** changes with any source: compared before re-using what was assembled */
  stamp: string;
  /** oldest first, without drafts or spam; trashed ones only when the thread itself is there */
  messages: ThreadContextMessage[];
  /** the newest message not from the user, if any */
  newestInbound: number | null;
  /** plan 446: the thread, or any message in it, is in Spam: no AI reads it, so no body was read */
  spam: boolean;
}

export interface ThreadBudget {
  maxBodies: number;
  maxChars: number;
  /** plan 446: the message being answered or forwarded (a pinned one, not always the newest inbound): its body comes first */
  first?: number;
}

export interface WritingProfileRow {
  id: number;
  scope: VoiceScope;
  scopeKey: string;
  language: string;
  accountId: number | null;
  habitsJson: string;
  phrasesJson: string;
  judgmentJson: string | null;
  samples: number;
  newSince: number;
  sampleHash: string | null;
  edited: boolean;
  model: string | null;
  provider: string | null;
  promptVersion: number | null;
  updatedAt: number;
}

/** What a pass of counting knows: a judgment and an edit are never its to overwrite. */
export interface ProfileUpsert {
  scope: VoiceScope;
  scopeKey: string;
  language: string;
  accountId: number | null;
  habitsJson: string;
  phrasesJson: string;
  samples: number;
}

export interface ProfilesCommit {
  upserts: readonly ProfileUpsert[];
  /** the account's rows these upserts don't name went below their minimum: they go, unless edited */
  replaceAccount?: number;
  /** "you" is rebuilt from the accounts: its languages that no longer exist go */
  replaceYou?: boolean;
  /** rows this pass wrote in earlier commits: `replaceAccount` and `replaceYou` leave them alone too */
  keep?: readonly { scopeKey: string; language: string }[];
  /** messages newly part of a row, whatever else left its window meanwhile: what `newSince` counts */
  incorporated?: readonly { scopeKey: string; language: string; count: number }[];
  /** settings written in the same commit: the learner's checkpoint */
  state: Readonly<Record<string, unknown>>;
  now: number;
}

export interface ProfileJudgmentWrite {
  scopeKey: string;
  language: string;
  judgmentJson: string;
  sampleHash: string;
  model: string;
  provider: string;
  promptVersion: number;
  now: number;
}

export interface ProfileEdit {
  scopeKey: string;
  language: string;
  habitsJson?: string;
  phrasesJson?: string;
  judgmentJson?: string | null;
  now: number;
}

export interface GenerationRow {
  id: number;
  accountId: number;
  draftId: number | null;
  draftGeneration: string | null;
  messageId: number | null;
  opId: string | null;
  address: string;
  generated: string;
  final: string | null;
  at: number;
}

export interface GenerationCommit {
  accountId: number;
  draftId: number;
  draftGeneration: string;
  address: string;
  /** canonical authored form (`canonicalAuthored`) */
  generated: string;
  now: number;
}

/** The send's side of provenance, in `compose.queueSend`'s transaction. */
export interface GenerationTransfer {
  /** canonical authored text of what's going, before signature and quotes; null when nobody said (an agent's send) */
  authored: string | null;
}

/** Lowercased addresses in a stored list, without parsing one too long to be about one person. */
export function recipientList(json: string | null | undefined): { addresses: string[]; names: Record<string, string>; tooLong: boolean } {
  if (json && json.length > RECIPIENTS_JSON_MAX) return { addresses: [], names: {}, tooLong: true };
  const addresses: string[] = [];
  const names: Record<string, string> = {};
  for (const a of addressesOf(json)) {
    const address = a.email.toLowerCase();
    addresses.push(address);
    if (a.name) names[address] = a.name;
  }
  return { addresses, names, tooLong: false };
}

export function rankSentRefs(refs: SentRef[], limit: number): SentRef[] {
  return refs.sort((a, b) => b.date - a.date || b.id - a.id).slice(0, limit);
}

/** The FTS phrase for any of these addresses in the recipients column. */
export const recipientsMatch = (addresses: readonly string[]): string => addresses.map((a) => `recipients : "${a.replace(/"/g, '""')}"`).join(" OR ");

/**
 * Plan 133 §6.2: a thread's headers first, then the start of the bodies the budget chooses, never every body. The
 * message being answered (the budget's `first`, else the newest inbound) comes first and takes up to half, the rest
 * newest first, sharing what's left. Plan 446: mail in Spam reaches no AI: a spam message is never listed, and a thread
 * with any (or in Spam itself) has no body read at all, and says so.
 */
export async function readThreadContext(sources: SummarySources, recipients: ReadonlyMap<number, { to: Address[]; cc: Address[] }>, budget: ThreadBudget, text: (requests: readonly { messageId: number; limit: number }[]) => Promise<Map<number, string | null>>): Promise<ThreadContext> {
  const hidden = (m: SummarySourceMessage) => (m.trash && !sources.inTrash) || m.spam;
  const spam = sources.inSpam || sources.hasSpam;
  const messages = sources.messages.filter((m) => !hidden(m));
  const inbound = [...messages].reverse().find((m) => !m.own) ?? null;
  const lead = (budget.first !== undefined ? messages.find((m) => m.id === budget.first) : undefined) ?? inbound;
  const room = spam ? 0 : budget.maxBodies;
  const others = [...messages].reverse().filter((m) => m !== lead).slice(0, Math.max(0, room - (lead ? 1 : 0)));
  const leadShare = others.length ? Math.floor(budget.maxChars / 2) : budget.maxChars;
  const share = others.length ? Math.floor((budget.maxChars - (lead ? leadShare : 0)) / others.length) : 0;
  const requests = [...(lead && room > 0 ? [{ messageId: lead.id, limit: leadShare }] : []), ...others.map((m) => ({ messageId: m.id, limit: share }))];
  const bodies = requests.length ? await text(requests) : new Map<number, string | null>();
  return {
    threadId: sources.threadId,
    accountId: sources.accountId,
    subject: sources.subject,
    stamp: sources.stamp,
    newestInbound: inbound?.id ?? null,
    spam,
    messages: messages.map((m) => ({ ...m, to: recipients.get(m.id)?.to ?? [], cc: recipients.get(m.id)?.cc ?? [], text: bodies.get(m.id) ?? null })),
  };
}

/** Whether a row with the given sizes stays within a profile's bound. */
export const profileFits = (u: { habitsJson: string; phrasesJson: string; judgmentJson?: string | null }): boolean => u.habitsJson.length + u.phrasesJson.length + (u.judgmentJson?.length ?? 0) <= PROFILE_MAX_BYTES;
