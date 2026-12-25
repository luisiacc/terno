import { isAccountKind } from "@terno/core";
import type { Address, FeatureSource, ListFilter, OpState, Reason, ThreadFeatures, ThreadSummary, TrainExample, View } from "@terno/core";

// ───────────────────────────── ingestion ─────────────────────────────

export interface IncomingAttachment {
  filename: string;
  mime: string;
  size: number;
  contentId?: string | null;
  providerRef?: string | null;
  assetId?: string;
  /** Decoded MIME bytes, staged before the message transaction. */
  bytes?: Uint8Array;
}

/** plan 68: a folder as its provider lists it (its account is the sync's) */
export type ProviderFolder = Omit<import("@terno/core").Folder, "accountId">;

export interface IncomingLocation {
  mailbox: string;
  uidvalidity: number;
  uid: number;
  flags: string[];
}

export interface IncomingMessage {
  repair?: import("@terno/core").CaptureTicket;
  accountId: number;
  providerMsgId: string | null;
  /** Gmail threadId; when null, threading uses RFC headers */
  providerThreadId: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: Address;
  /** Absent on partial/legacy ingestion; an empty list explicitly clears Reply-To. */
  replyTo?: Address[];
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  date: number;
  /**
   * Plan 321 §5: when the mail server received it (Gmail's internalDate, IMAP's INTERNALDATE, Graph's receivedDateTime),
   * the one time every device agrees on; absent when the provider didn't say. A live forward's eligibility mark keeps it.
   */
  receivedAt?: number;
  snippet: string;
  bodyParts?: import("@terno/core").ExactBodyParts;
  preparedBodyTokens?: Uint16Array[];
  /** `code`: plan 261, the body's verification code, when staging knew the subject (undefined: it didn't) */
  bodyCapture?: { id: string; preview: string | null; snippet: string; tail: string; code?: string | null };
  bodyText: string | null;
  bodyHtml: string | null;
  bodyState: "none" | "partial" | "full";
  listId: string | null;
  /** plan 17: bulk headers (List-Unsubscribe, Precedence bulk/list/junk, Auto-Submitted); absent: none seen */
  bulk?: boolean;
  /** plan 96: how the sender says to stop their mail (List-Unsubscribe); absent or null: none seen */
  unsubscribe?: import("@terno/core").Unsubscribe | null;
  isRead: boolean;
  isStarred: boolean;
  inInbox: boolean;
  isSent: boolean;
  isDraft: boolean;
  isTrash: boolean;
  isSpam: boolean;
  hasAttachments: boolean;
  gmailLabels?: string[] | null;
  /**
   * Plan 275: a category the provider says outright (Outlook's Focused Inbox: 1 focused, 6 other), for a kind without
   * Gmail's labels; absent: Gmail's from `gmailLabels`, or none
   */
  category?: import("@terno/core").MessageCategory;
  /**
   * Plan 275 (code review #6): a new row's category when the provider didn't say one (Outlook: Focused). Never written
   * over a stored message's (a read again for its attachments keeps what it had).
   */
  defaultCategory?: import("@terno/core").MessageCategory;
  size: number;
  attachments?: IncomingAttachment[];
  captureUnavailable?: "size";
  locations?: IncomingLocation[];
  /**
   * Plan 259: an Outlook message's user folder (Graph's folder id), beside IMAP's `locations` and Gmail's `gmailLabels`.
   * null: a role folder (Inbox, Sent, Deleted Items, Junk, Archive…: the flags say which); absent: unchanged (a new
   * message has none). Another provider's is ignored.
   */
  folder?: string | null;
  /**
   * Plan 320 §4.7 item 6: a hidden join message (its whole envelope the account's own, `isJoinEnvelope`), marked by
   * the provider's parse. Both stores drop it at `ingest`: no row, so nothing shows, counts, searches or reaches AI.
   */
  ternoJoin?: true;
}

/** Plan 320 §4.7 item 6: the batch without its join messages; the same array when it has none (the common case). */
export function withoutJoinMessages<T extends { ternoJoin?: true }>(batch: readonly T[]): readonly T[] {
  return batch.some((m) => m.ternoJoin) ? batch.filter((m) => !m.ternoJoin) : batch;
}

/** A message's state an action may change: what an undo puts back, exactly. */
export interface MessageState {
  id: number;
  isRead: boolean;
  isStarred: boolean;
  inInbox: boolean;
  isTrash: boolean;
  isSpam: boolean;
  /** plan 86: the Gmail category (MessageCategory); null or absent: not Gmail, or a snapshot from before plan 86 */
  category?: number | null;
  /**
   * Plan 259 (exact undo): a one-folder (Outlook) message's user folder as a location action found it (`oneFolderPlace`):
   * null, a role folder its flags name. Absent: another provider, or an action that doesn't move mail.
   */
  folder?: string | null;
  /**
   * The one flag a read or star action changed (`flagScope`): its undo puts back that flag alone, never a place or the
   * other flag the message took since (another app moved it, the person starred it). Absent: the whole state, as before.
   */
  only?: "read" | "star" | "category";
}

export interface FlagUpdate {
  messageId: number;
  expectedProviderMsgId?: string;
  /** Complete locator set verified by a real IMAP FLAGS read; compared inside the write transaction. */
  expectedImapLocations?: readonly { mailbox: string; uidvalidity: number; uid: number }[];
  flags: Partial<{ isRead: boolean; isStarred: boolean; inInbox: boolean; isTrash: boolean; isSpam: boolean; isSent: boolean; isDraft: boolean }>;
  /** Gmail: the message's labels now (its category decides who it's from, plan 17); absent: unchanged */
  gmailLabels?: string[];
  /** plan 275: Outlook's classification now (1 focused, 6 other); absent: unchanged (a sparse delta update never invents one) */
  category?: import("@terno/core").MessageCategory;
  /**
   * Plan 259 stage 2a: an Outlook message's user folder now, as a targeted read or a delta page saw it (another app moved
   * it): IncomingMessage.folder's rule (null: a role folder; absent: unchanged). Another provider's is ignored.
   */
  folder?: string | null;
}

export interface FlagObservation {
  accountId: number;
  protocolId: string;
  epoch: number;
}

export interface FlagObservationOptions {
  authoritativeFlags: boolean;
  signal?: { readonly aborted: boolean; readonly reason?: unknown };
}

export interface FlagReconciliation {
  flagReconcileAccounts?: number[];
}

export interface FlagSnapshotRequest {
  afterMessageId?: number;
  throughMessageId?: number;
  limit: number;
}

export interface FlagSnapshotPage {
  items: { id: number; providerMsgId: string }[];
  throughMessageId: number;
  hasMore: boolean;
}

// ───────────────────────────── lists ─────────────────────────────

export interface Cursor {
  lastDate: number;
  id: number;
}

/** A whole view (account/category optional), for "select all N": ids or a count, never display rows. */
export interface ScopeParams {
  view: View;
  accountId?: number;
  /** plan 326: a space's accounts (`accountScope`: with accountId, its intersection; empty, none) */
  accounts?: readonly number[];
  categoryId?: number;
  /** plan 68: one of the account's own folders (with accountId; never with a category) */
  folder?: string;
  /** plan 86: a Gmail tab of the account's Inbox (with accountId, or plan 419: a set of `accounts`, each its own; view "inbox") */
  tab?: import("@terno/core").Tab;
  /** plan 419: a part of the plain Inbox (view "inbox", no tab, folder or category); absent, the plain Inbox */
  part?: import("@terno/core").InboxPart;
  /**
   * plan 419: the senders (addressKeys) whose newsletters stay in the Inbox's main part (plan 166's list, What matters'
   * shown senders): bounded, passed by the backend, tested at read against a thread's `newsletter_from`
   */
  notNewsletters?: readonly string[];
  /** only threads with something unread (the list's unread filter; `filter: "unread"` since plan 15) */
  unreadOnly?: boolean;
  /** the list's quick filter (wins over unreadOnly) */
  filter?: ListFilter;
  /** the clock the Waiting filter reads its window from (plan 17; the backend passes its own) */
  now?: number;
}

export interface ListParams {
  view: View;
  accountId?: number;
  /** plan 326: a space's accounts (`accountScope`: with accountId, its intersection; empty, none) */
  accounts?: readonly number[];
  categoryId?: number;
  /** plan 68: one of the account's own folders (with accountId; never with a category) */
  folder?: string;
  /** plan 86: a Gmail tab of the account's Inbox (with accountId, or plan 419: a set of `accounts`, each its own; view "inbox") */
  tab?: import("@terno/core").Tab;
  /** plan 419: a part of the plain Inbox (see ScopeParams) */
  part?: import("@terno/core").InboxPart;
  /** plan 419: the senders whose newsletters stay in the main part (see ScopeParams) */
  notNewsletters?: readonly string[];
  /** only threads with something unread (the list's unread filter; `filter: "unread"` since plan 15) */
  unreadOnly?: boolean;
  /** the list's quick filter (wins over unreadOnly) */
  filter?: ListFilter;
  /** the clock the Waiting filter reads its window from (plan 17; the backend passes its own) */
  now?: number;
  /** with a filter: these threads too while they are in the view, read or not (the open and checked ones stay put; see keepInPage) */
  keepIds?: readonly number[];
  cursor?: Cursor;
  limit: number;
}

/**
 * Plan 419: what the pills' counts read: the Inbox's scope (one account, a space's, or all accounts, which leaves out plan
 * 238's), the accounts Promotions covers (resolved by the backend: in scope, with the tab, separating tabs) and the
 * senders kept in the main part.
 */
export interface InboxPartScope {
  accountId?: number;
  accounts?: readonly number[];
  tabAccounts: readonly number[];
  notNewsletters?: readonly string[];
}

export interface Page {
  items: ThreadSummary[];
  nextCursor: Cursor | null;
}

// ───────────────────────────── categorization ─────────────────────────────

export type AddedBy = "user" | "filter" | "agent" | "suggestion" | "auto" | "bulk";

export type ExampleKey = readonly [threadId: number, categoryId: number];

/**
 * In-memory model changes a store command produced. The caller applies them
 * only after the command committed, so a rollback never leaves RAM ahead of
 * the database.
 */
export type ModelDelta =
  /** key: the example's (thread, category) row, so a paged rebuild knows whether it already read it */
  | { op: "train" | "untrain"; example: TrainExample; key: ExampleKey }
  /** the thread is categorized now: it stops being a background (weak negative) thread */
  | { op: "unbackground"; threadId: number }
  /** the thread is uncategorized again (removal, undo) and old enough: back to the background */
  | { op: "background"; threadId: number; features: Uint32Array };

export interface RootMessage {
  threadId: number;
  messageId: number;
  date: number;
  inInbox: boolean;
  spam: boolean;
  trash: boolean;
  draft: boolean;
  bodyComplete: boolean;
  source: FeatureSource;
}

export interface ThreadFeatureSet {
  root: RootMessage;
  features: ThreadFeatures;
  encoded: Uint32Array;
}

export interface ClassifyResult {
  deltas: ModelDelta[];
  /** threads auto-added, per category */
  auto: Map<number, number[]>;
  suggested: number;
  /** threads with a decision (for change notifications) */
  touched: Set<number>;
  /** old threads that arrived (backfill): background and suggestions are stale by this many */
  backfill: number;
}

/** Plan 134: what the AI is told a category holds: the user's own placements, with a domain and never an address. */
export interface CategoryEvidence {
  id: number;
  name: string;
  /** plan 319: what the user wrote about what belongs there (absent: nothing) */
  note?: string;
  positives: number;
  samples: { fromName: string; fromDomain: string; subject: string }[];
}

/** What an AI filing became: the category's rules are re-read in its transaction (plan 134 revision 5). */
export type AiFilingOutcome = "filed" | "suggested" | "none";

/** Plan 325: a pending suggestion's place in the re-check's walk (a category, then oldest first). */
export interface SuggestionKey {
  categoryId: number;
  at: number;
  threadId: number;
}

export interface PendingSuggestion {
  threadId: number;
  categoryId: number;
  p: number;
  reasons: Reason[];
  at: number;
}

export type MovePhase = "moving" | "training" | "done" | "unmoving" | "restoring" | "undone" | "expired";

// ───────────────────────────── ops, owner, drafts ─────────────────────────────

/**
 * next_attempt_at of a queued op that waits for the user to sign in again
 * (expired or revoked authorization): never ready on its own, never counted
 * as an attempt, resumed by ops.resumeAuth when the account works again.
 */
export const AWAITING_AUTH = 8_640_000_000_000_000;

/**
 * next_attempt_at of a queued op that couldn't reach its server (plan 20): never
 * ready on its own (no timer spins on it), resumed by ops.resumeNetwork when the
 * network is back (its account synced, the network changed, the user asked).
 */
export const AWAITING_NETWORK = AWAITING_AUTH - 1;

/** ops.fail's network case: wait for the network; an outage gives the claim's attempt back */
export type OpPark = { retryAt: number; keepAttempt?: false } | { network: true; keepAttempt: boolean } | { identity: true; keepAttempt: true } | { deferred: true; keepAttempt?: false };

/** How long an op the server keeps deferring (SMTP 4xx, IMAP throttling) is retried, from its creation. */
export const DEFERRED_RETRY_MS = 24 * 60 * 60_000;

/** Identity holds resume only after trusted locator evidence, never a network/auth event or timer. */
export const AWAITING_IDENTITY = AWAITING_NETWORK - 1;

/**
 * Plan 321 §5: next_attempt_at of a forward's send this device may not make now (it isn't the mail account's forward
 * home, or hasn't confirmed it within the hour): never ready on its own (no timer spins on it), the account's other
 * sends going on, resumed by ops.resumeHome when the home confirms, or cancelled (ops.cancelForwardOp) when another
 * device is the home.
 */
export const AWAITING_HOME = AWAITING_IDENTITY - 1;

export interface OpRow {
  sent_copy?: import("@terno/core").SentCopyState;
  send_partial?: boolean;
  send_recipient_unknown?: boolean;
  id: string;
  seq: number;
  account_id: number;
  kind: string;
  target_json: string;
  payload_json: string;
  state: OpState;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
  created_at: number;
}

/**
 * The owner is the person this install belongs to (the future "Terno account"),
 * separate from mailboxes: removing its mailbox only clears account_id.
 */
export interface OwnerClaim {
  email: string;
  displayName: string;
  provider: "gmail" | "imap" | "outlook";
  verifiedBy: "google_oauth" | "imap_login" | "microsoft_oauth";
  /** {googleSub, emailVerified} | {imapHost, loginUser, emailMatchesLogin}; never leaves the backend */
  evidence: Record<string, unknown>;
  accountId: number;
}

const OWNER_VERIFIERS: readonly string[] = ["google_oauth", "imap_login", "microsoft_oauth"] satisfies OwnerClaim["verifiedBy"][];

/** Plan 267: `owner.provider` and `verified_by` have no CHECK list (v81), so both engines check what they write here. */
export function checkOwnerClaim(claim: OwnerClaim): void {
  if (!isAccountKind(claim.provider)) throw new Error("Unknown owner provider");
  if (!OWNER_VERIFIERS.includes(claim.verifiedBy)) throw new Error("Unknown owner verification");
}

export interface DraftRow {
  send_as?: string | null;
  id: number;
  /** Immutable target fence; empty/omitted only for drafts created before schema 20. */
  generation?: string;
  account_id: number;
  /** the conversation (null: new message, or the conversation is gone) */
  thread_id: number | null;
  /** 1: before v9, bodyText holds everything; 2: the quote is apart */
  format: number;
  mode: "new" | "reply" | "replyAll" | "forward";
  to_json: string;
  cc_json: string;
  bcc_json: string;
  subject: string;
  subject_edited: number;
  body_text: string;
  /** plan 16: the written part as mail HTML ('' = a plain draft) */
  body_html: string;
  attachments_json: string;
  quoted_text: string;
  include_quote: number;
  reply_context_json?: string | null;
  in_reply_to_message_id: number | null;
  forward_of_message_id: number | null;
  show_source_context?: number;
  presentation_thread_id?: number | null;
  ui_state: "open" | "collapsed";
  revision: number;
  updated_at: number;
  /** plan 210 (iteration 4): a forward's hand-off of What matters' items (`Handoff`, JSON); only on a forward (v70) */
  handoff_json?: string | null;
  /** plan 351: the draft's signature (`DraftSignature`, JSON); null follows its account's default (v88) */
  signature_json?: string | null;
  /** plan 433: the draft's dismissed checks (`DraftChecks`, JSON); null: none (v99) */
  checks_json?: string | null;
  /** plan 545: original forward attachments explicitly removed (`ForwardExcludedEntry[]`, JSON); null: legacy/unknown (v108) */
  forward_excluded_json?: string | null;
}

/** Plan 94: a draft scheduled to send, as listed (its draft's recipients and subject; no params). */
export interface ScheduledSend {
  draftId: number;
  sendAt: number;
  setAt: number;
  accountId: number;
  threadId: number | null;
  mode: DraftRow["mode"];
  to: unknown[];
  subject: string;
  /** why the last try didn't go (null: none failed) */
  error: string | null;
  /** when it is tried again after that (null: at sendAt) */
  retryAt: number | null;
  /** plan 371: shared with the account's other devices, by this id (null: it sends from this device alone) */
  syncId: string | null;
  /** plan 371 (Astra's review 3): a cancel asked while the server couldn't be reached: never sent, until the server answers */
  cancelAt: number | null;
  /** plan 435: it goes only if nobody replies: a reply is mail newer than this (its conversation's newest when scheduled); null: unconditional */
  unlessAfter: number | null;
  /** plan 449 (Codex 11): the shared revision kept here, and the last one the server took (null: none yet) */
  syncRev: number | null;
  pubRev: number | null;
}

/** Plan 94: a scheduled send as stored: the exact compose.send parameters, as JSON. */
export interface ScheduledRow {
  draftId: number;
  sendAt: number;
  setAt: number;
  paramsJson: string;
  error: string | null;
  retryAt: number | null;
  /** plan 371: the shared send's id, revision and the Message-ID minted for it (all null: not shared) */
  syncId: string | null;
  syncRev: number | null;
  messageId: string | null;
  /** plan 371, Astra's review: the Terno account it's shared under (5) */
  syncAcct: string | null;
  /** …when its id was minted, on the server's clock (1: a first put long after can't be told from one swept) */
  mintedAt: number | null;
  /** …the revision whose records and put the server took (7: anything else is published again before a claim) */
  pubRev: number | null;
  /** …a cancel asked while the server couldn't be reached (3: kept, never sent, until the server answers) */
  cancelAt: number | null;
  /** plan 435: as ScheduledSend's */
  unlessAfter: number | null;
  /** plan 435: the newest message row here when it was scheduled: one after it came in since, whatever its date */
  unlessId: number | null;
}

/** A schedule can be replaced under the same draft and time while its send is being prepared. */
export function sameSchedule(current: ScheduledRow | null, expected: ScheduledRow): boolean {
  return current !== null && current.draftId === expected.draftId && current.sendAt === expected.sendAt && current.setAt === expected.setAt &&
    current.paramsJson === expected.paramsJson && current.syncId === expected.syncId && current.syncRev === expected.syncRev &&
    current.cancelAt === expected.cancelAt && current.unlessAfter === expected.unlessAfter && current.unlessId === expected.unlessId;
}

/**
 * Plan 94: what scheduling a draft writes (only the draft as it was prepared: its generation and revision). Plan 435:
 * `unlessReply`, it goes only if nobody replies (the store keeps the line, its conversation's newest date now).
 */
export type ScheduledPut = Pick<ScheduledRow, "draftId" | "sendAt" | "setAt" | "paramsJson"> & { generation: string; revision: number; accountId?: number; sendAs?: string; unlessReply?: boolean };

/** Plan 435: where to look for a reply: the thread, or (another device's send, `threadId` null) the threads holding `refs` */
export interface ScheduledReplies {
  accountId: number;
  threadId: number | null;
  /** Message-IDs the send answers or references, without angle brackets */
  refs: readonly string[];
  /** only mail dated after this… */
  after: number;
  /** …or stored here after this row (this device's own send; absent: by date alone) */
  afterId?: number;
}
/** Plan 435: a message that may be a reply: someone else's, not Spam, Trash, sent or a draft (whether it's automatic is the app's call) */
export interface ScheduledReply {
  name: string;
  email: string;
  subject: string;
  /** bulk headers (Auto-Submitted, List-Unsubscribe, Precedence) or list mail */
  bulk: boolean;
  date: number;
}

/** Plan 371 (Astra's review 1, 5): what a scheduled send is shared as, kept on its row before anything goes up. */
export interface ScheduledShareRow {
  /** Only attach the identity to the schedule whose message was encoded. */
  expected?: Pick<ScheduledRow, "sendAt" | "setAt" | "paramsJson" | "syncId" | "syncRev">;
  syncId: string;
  syncRev: number;
  messageId: string;
  acct: string;
  mintedAt: number;
}

/** What drafts.save writes. Omitted fields keep their stored value on an update, their default on an insert. */
export interface DraftInput {
  sendAs?: string | null;
  id?: number;
  /** Immutable target fence; empty/omitted only for drafts created before schema 20. */
  generation?: string;
  /** the revision this edit was made on: a different stored one means another writer, so this becomes a new draft */
  baseRevision?: number;
  accountId: number;
  /** undefined: derived from inReplyToMessageId's conversation */
  threadId?: number | null;
  /** undefined: "reply" with inReplyToMessageId, else "new" */
  mode?: DraftRow["mode"];
  to: unknown[];
  cc: unknown[];
  bcc?: unknown[];
  subject: string;
  subjectEdited?: boolean;
  bodyText: string;
  /** omitted: '' (a plain draft; the body is rewritten on every save) */
  bodyHtml?: string;
  attachments?: import("@terno/core").AttachmentRef[];
  quotedText?: string;
  includeQuote?: boolean;
  replyContext?: import("@terno/core/rpc").ReplyContext | null;
  inReplyToMessageId?: number | null;
  forwardOfMessageId?: number | null;
  showSourceContext?: boolean;
  uiState?: "open" | "collapsed";
  /** plan 210 (iteration 4): undefined keeps what's stored, null clears it; kept only while the draft is a forward */
  handoff?: import("@terno/core").Handoff | null;
  /** plan 351: undefined keeps what's stored, null clears it (the account's default again) */
  signature?: import("@terno/core").DraftSignature | null;
  /** plan 433: undefined keeps what's stored, null clears it */
  checks?: import("@terno/core").DraftChecks | null;
  /** plan 545: undefined keeps stored state for the same forward, [] means no removals, null marks legacy/unknown */
  forwardExcluded?: import("@terno/core").ForwardExcludedEntry[] | null;
}

/** Plan 107: what an .mbox export reads: an account's own folder (`folder`: its key) or one of its standard rows */
/**
 * `aliases`: mailboxes whose locations are the folder's too: the old paths of an IMAP rename made here that no pass has
 * reconciled yet (its threads were carried to the new key, its locations weren't: Codex code review round 5 #2), each
 * by the UIDVALIDITY it had; `except`: the UIDVALIDITYs of the folder's own path that are such a renamed folder's,
 * cached under a path made again since (Codex code review round 6 #2)
 */
export type FolderExportTarget = { accountId: number; folder: string; aliases?: readonly FolderGeneration[]; except?: readonly number[]; view?: undefined } | { accountId: number; view: import("@terno/core").FolderView; folder?: undefined };

/** Plan 107: a mailbox's locations under one UIDVALIDITY */
export interface FolderGeneration {
  mailbox: string;
  uidvalidity: number;
}

/**
 * Plan 107: a place a count reads: a folder's key (its locations and its rows), with `except` the UIDVALIDITYs under
 * its path that are another folder's; or a renamed folder's old path under one UIDVALIDITY (`uidvalidity`: its
 * locations only, no rows). Codex code review round 6 #2: a path made again after a rename here is another folder.
 */
export type FolderPlace = string | { mailbox: string; except: readonly number[] } | FolderGeneration;

/**
 * Plan 107: where an export's id walk goes on: past thread `thread`, or inside it past `message` (a long conversation
 * is read a stretch at a time, in the store's own order). Given back as the store returned it.
 */
export interface FolderExportCursor {
  thread: number;
  message?: { id: number; date: number };
  /**
   * the store's thread merges the walk has seen (`ThreadMerges`): a merge since of a thread not read yet into one
   * already passed sends the walk back to read it again (Codex code review round 17 #1)
   */
  merges?: number;
  /** the export's own walk of the place, where the store keeps one between calls (Codex code review round 18 #2) */
  walk?: number;
  /** plan 259: an Outlook folder's walk goes by message (its own folder index), past this one; `thread` is 0 */
  folderMessage?: number;
}

/**
 * Plan 107: where a folder count goes on: in the `key`-th folder, past one of its places (`places`: its locations, in
 * the store's own order) or past a thread of its rows (and inside it, past a message). Given back as the store returned it.
 */
export interface FolderCountCursor {
  key: number;
  places: boolean;
  after: number[];
  /** the count's own walk of the places, where the store keeps one between slices (Codex code review round 17 #3) */
  walk?: number;
  /**
   * the store's thread merges the count has seen (`ThreadMerges`): a merge since into a thread the count already
   * passed starts it over (`restarted`), the messages merged in counted once (Codex code review round 19 #2)
   */
  merges?: number;
}

/** Plan 107: a message as the .mbox export writes it, from this computer's copy */
export interface ExportMessage {
  id: number;
  accountId: number;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: Address;
  to: Address[];
  cc: Address[];
  replyTo: Address[];
  date: number;
  subject: string;
  listId: string | null;
  /** which body parts are stored: read a stretch at a time by `folderExport.body` (Codex code review round 6 #4) */
  hasText: boolean;
  hasHtml: boolean;
  bodyState: "none" | "partial" | "full";
  /** `assetId`: its bytes are here (a complete stored asset); null: they aren't */
  attachments: { filename: string; mime: string; size: number; contentId: string | null; assetId: string | null }[];
}
