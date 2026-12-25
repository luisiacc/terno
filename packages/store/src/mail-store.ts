import type { FolderMoved, MoveToFolderResult } from "./folder-move";
import type { ProviderCooldownStore, OpAdmission } from "./provider-cooldown";
import type { AutocompleteSource } from "./autocomplete-source";
import type { SyncChange } from "./sync-records";
import type {
  CategoryPatch,
  AccountPatch,
  Account,
  AccountKind,
  AccountSyncState,
  Address,
  AutoCategorize,
  CategorizeScope,
  CategorizerModel,
  Category,
  Folder,
  CategoryColor,
  CategoryModelStats,
  Counts,
  ThreadFilter,
  Filter,
  FilterSave,
  FilterState,
  FilterRule,
  OpState,
  PersonRule,
  Prediction,
  QuickActions,
  Reason,
  Pin,
  Reminder,
  SimilarTarget,
  SimilarOffers,
  SimilarPage,
  SimilarScope,
  StorageBucket,
  StorageThreadRow,
  ThreadAction,
  ThreadDetail,
  ThreadSummary,
  TrainExample,
  UserActionKind,
  Vetoes,
} from "@terno/core";
import type { OwnerIdentity } from "@terno/core/rpc";
import { isOAuthKind, OAUTH_SUBJECT, type OAuthKind } from "@terno/core";
import type { MailStoreSearch, SearchCursor, SearchFeed, SearchMessageDoc, SearchThreadDoc, StoreSearchPage } from "./search";
import type {
  AddedBy,
  ClassifyResult,
  Cursor,
  DraftInput,
  DraftRow,
  ExampleKey,
  FlagUpdate,
  FlagObservation,
  FlagObservationOptions,
  FlagReconciliation,
  FlagSnapshotRequest,
  FlagSnapshotPage,
  IncomingMessage,
  InboxPartScope,
  ListParams,
  ModelDelta,
  MovePhase,
  OpPark,
  OpRow,
  OwnerClaim,
  Page,
  MessageState,
  PendingSuggestion,
  SuggestionKey,
  ProviderFolder,
  ScheduledRow,
  ScheduledSend,
  ScopeParams,
  ThreadFeatureSet,
} from "./types";

/** Plan 201: the copies of one Message-ID a link considers (the same message in a few accounts; more is a sender reusing it) */
export const LINK_COPIES_MAX = 50;

export interface SnapshotMessage {
  id: number;
  threadId: number;
  accountId: number;
  providerMsgId: string | null;
  rfcMessageId: string | null;
  date: number;
  fromName: string;
  fromEmail: string;
  recipients: string;
  subject: string;
  bodyText: string | null;
  bodyState: "none" | "partial" | "full";
  listId: string | null;
  hasAttachments: boolean;
  isRead: boolean;
  isStarred: boolean;
  inInbox: boolean;
  isSent: boolean;
  isDraft: boolean;
  isTrash: boolean;
  isSpam: boolean;
  /** what plan 17's facts read: To and Cc as stored (JSON), the bulk headers, Gmail's labels (JSON), the references */
  toJson: string;
  ccJson: string;
  replyToJson: string;
  isBulk: boolean;
  /** plan 96: List-Unsubscribe as stored (JSON), null when none */
  unsubscribe: string | null;
  gmailLabels: string | null;
  inReplyTo: string | null;
  references: string[];
}

export interface SnapshotThread {
  id: number;
  accountId: number;
  providerThreadId: string | null;
  subject: string;
  snippet: string;
  lastDate: number;
  lastFromName: string;
  lastFromEmail: string;
  messageCount: number;
  unreadCount: number;
  hasAttachments: boolean;
  isStarred: boolean;
  inInbox: boolean;
  hasSent: boolean;
  inTrash: boolean;
  inSpam: boolean;
  categoryIds: number[];
  /** plan 17: null until computed */
  person: boolean | null;
  waitingSince: number | null;
}

export interface StoreSnapshot {
  accounts: { id: number; email: string; display_name: string }[];
  categories: { id: number; name: string }[];
  messages: SnapshotMessage[];
  threads: SnapshotThread[];
  memberships: { threadId: number; categoryId: number; addedBy: AddedBy; batchId: number | null }[];
  examples: { threadId: number; categoryId: number; label: 1 | -1; source: string; weight: number; content: boolean; sender: string; batchId: number | null }[];
  ops: { id: string; accountId: number; kind: string; state: OpState; attempts: number; messageIds: number[] }[];
  /** what a search engine indexes */
  search: { messages: SearchMessageDoc[]; threads: SearchThreadDoc[] };
}

export interface StoreCapabilities {
  /** "sqlite-node" | "sqlite-wasm-opfs" | "indexeddb" | … */
  engine: string;
  /** id of the SearchEngine answering searches */
  search: string;
  /** filter preview/apply over all mail */
  bulkRuleScan: "indexed" | "scan";
  /** ImapLocationStore available */
  imapLocations: boolean;
  /** other connections may read the file (MCP, checkpoint worker) */
  externalReaders: boolean;
  durability: "fsync" | "browser";
}

/** The classifier's part of an ingestion command: pure scoring over the in-memory model, read-only. */
export interface ClassifierInput {
  model: CategorizerModel;
  mode: AutoCategorize;
}

export interface IngestOutcome extends FlagReconciliation {
  inserted: number[];
  /** threads to announce as changed */
  touched: number[];
  deltas: ModelDelta[];
  auto: ClassifyResult["auto"];
  backfill: number;
  /** provider ops the command queued (filter actions) */
  opIds: string[];
  /** plan 282: conversations the command put away (a rule or the engine took them out of the Inbox view) */
  placed?: number[];
  /** plan 320 §5.2a: the threads that took in another this slice (each once, as it is after the slice): their sync records fold again */
  merged?: number[];
}

/** The survivors of a slice's thread merges (`from → into`, a survivor merged again followed to the last), for `IngestOutcome.merged`. */
export function mergedOutcome(merges: ReadonlyMap<number, number>): { merged?: number[] } {
  if (!merges.size) return {};
  const last = (id: number) => {
    for (let i = 0; merges.has(id) && i < merges.size; i++) id = merges.get(id)!;
    return id;
  };
  return { merged: [...new Set([...merges.values()].map(last))] };
}

export interface CategorizeOutcome {
  added: number[];
  deltas: ModelDelta[];
}

export interface SendCommand {
  sendAs?: string;
  accountId: number;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  bodyText: string;
  /** plan 16: the text/html alternative (the renderer's own, built from a document) */
  bodyHtml?: string;
  inReplyToMessageId?: number;
  draftId?: number;
  draftRevision?: number;
  draftGeneration?: string;
  attachments?: import("@terno/core").AttachmentRef[];
  /** explicit user replies feed learned filters; agents' don't */
  recordReply: boolean;
  /** plan 94: a scheduled send: only while this schedule is current (STALE "unscheduled" otherwise) */
  scheduled?: ScheduledRow;
  /** plan 116: one send of a claimed forward: only while that send isn't queued yet (STALE "forwardGone" otherwise) */
  forward?: { id: number; chunk: number };
  /** plan 371 revision 5: the Message-ID minted when it was scheduled, so every device sends the same message (`MESSAGE_ID_RE`) */
  messageId?: string;
  /** plan 371 revision 5: another device's send: its threading as worked out where it was scheduled (no local reply source) */
  threading?: import("./shared-sends").SendThreading;
  /**
   * plan 371: a shared send under this device's claim (kept first, `sharedSends.reports.begin`): its op is linked to the
   * claim in this transaction. `revision`: another device's send, only while it's still held here at that revision (its
   * row goes with it; STALE "unscheduled" otherwise)
   */
  shared?: { sendId: string; revision?: number };
  /** plan 133 §8: a draft's generation becomes this message's, in this transaction */
  writing?: import("./writing").GenerationTransfer;
  /**
   * Plan 392: a reply marks what it answers read, in this transaction: the unread messages of the answered message's
   * conversation dated up to it (date, then id), as their own messages (a Gmail op names only those), with their flag
   * ops; never a learning signal. A message that came after it stays unread.
   */
  readAnswered?: boolean;
  /**
   * plan 464: an answer to an invitation: its REPLY rides as the message's calendar alternative, and the answer is written
   * with the send in this transaction (`checkAnswer`: STALE when another answer overtook it, or it's a second click)
   */
  invitation?: { ics: string; answer: import("./invitations").InvitationAnswerWrite };
  /**
   * plan 475 stage 6: an organizer's invitation, update or cancellation, the calendar alternative beside the text (built by
   * the backend from its stored event, never from what a renderer sends); never with `invitation`
   */
  calendar?: { method: "REQUEST" | "CANCEL"; ics: string };
  now: number;
}

/** Plan 392: what a reply's read changed (SendCommand.readAnswered). */
export interface AnsweredRead extends FlagReconciliation {
  threadIds: number[];
  opIds: string[];
}

/** Replaces ProviderContext.db: what providers read and write besides syncing through the backend. */
export interface ProviderStore {
  repairs?: Pick<import("./capture-repair").CaptureRepairs, "get" | "list">;
  pendingFlagSnapshots(request: FlagSnapshotRequest): Promise<FlagSnapshotPage>;
  /** `isDraft`: plan 259, a draft whose content another app may still change (Outlook keeps its id when it sends it) */
  messageByProviderId(providerMsgId: string): Promise<{ id: number; subject: string; fromEmail: string; isDraft?: boolean } | null>;
  /** Scan at most 50 account/provider keys, then exclude local rows. next is the last scanned key; absent only on an empty scan. */
  syncedMessagePage(after?: string): Promise<{ items: { id: number; providerMsgId: string }[]; next?: string }>;
  /**
   * Plan 259 (review round 3): one folder's stored messages (`message_folders`), 50 past `after` (a message id) in id
   * order; `next` is the last, absent once there are no more. What a folder no longer synced had is read again by id.
   */
  folderMessagePage(folder: string, after?: number): Promise<{ items: { id: number; providerMsgId: string }[]; next?: number }>;
  /** synced (non-local) messages of the account */
  syncedMessages(): Promise<{ id: number; providerMsgId: string; date: number }[]>;
  /** messages whose body hasn't been downloaded, newest first, with one IMAP location each */
  pendingAttachmentBodies(limit: number): Promise<{ id: number; providerMsgId: string }[]>;
  pendingBodies(limit: number): Promise<{ id: number; mailbox: string; uid: number; uidvalidity: number }[]>;
  countPendingBodies(): Promise<number>;
  /** provider ids of the given messages (missing ids are absent) */
  providerIds(messageIds: readonly number[]): Promise<Map<number, string | null>>;
  setting<T>(key: string): Promise<T | null>;
  locations: ImapLocationStore;
  /**
   * Plan 259 stage 2b: where a one-folder provider's server put these messages, as its answers confirmed it (Outlook: a
   * move's answer names the folder; null: a role folder, its flags saying which). Written as each answer arrives, so a
   * retry starts from it and a partial success is kept; a row whose provider id changed meanwhile is left. Only an
   * Outlook account's are written. The threads whose membership changed.
   */
  placeMessages(placements: readonly MessagePlacement[]): Promise<number[]>;
}

/** Plan 259 stage 2b: a message's folder as its provider confirmed it (`folder` as IncomingMessage.folder). */
export interface MessagePlacement {
  messageId: number;
  providerMsgId: string;
  folder: string | null;
}

export interface ImapLocation {
  message_id: number;
  mailbox: string;
  uid: number;
  uidvalidity: number;
  flags: string;
}

export class ImapIdentityError extends Error {
  constructor() { super("IMAP identity unavailable"); }
}

export interface ImapLocationStore {
  /** Durable identity holds survive journal truncation; a new fence invalidates any older admission owner. */
  fence(messageIds: readonly number[]): Promise<void>;
  unresolved(messageIds: readonly number[]): Promise<number[]>;
  /** A completed sync may resume parked work whose targets are all already trusted; never releases holds. */
  resumeResolved(): Promise<void>;
  /** Validate every target and locator, then start without an async gap. Undispatched failure releases only its owned holds. */
  dispatch<T>(messageIds: readonly number[], expected: readonly ImapLocation[], start: (holdOwner?: string) => Promise<T>, fenceIds?: readonly number[]): Promise<T>;
  mappedMove(source: readonly ImapLocation[], mailbox: string, uidvalidity: number, mapping: readonly { messageId: number; uid: number }[], copy: boolean, expected: readonly ImapLocation[], holdOwner: string): Promise<void>;
  /** The server refused the one command a dispatch started (a tagged NO/BAD): nothing moved, so this admission's holds go. */
  refused(messageIds: readonly number[], holdOwner: string): Promise<void>;
  /**
   * Plan 114: a message another mail app moved (or a mailbox reset renumbered) found at its new place. The held
   * message takes `place` and its hold goes only when that is provably the same mail and nothing of ours can be
   * misdirected: a hold left by a lost location (no owner: no command of ours in flight), no place left anywhere,
   * the only message of the account with its Message-ID, the same size and date (header), and no action of ours queued,
   * running or unknown for it. False, with nothing written, otherwise: it stays held.
   */
  adopt(messageId: number, place: { mailbox: string; uidvalidity: number; uid: number; flags: string[] }, expect: { rfcMessageId: string; size: number; date: number }): Promise<boolean>;
  upsert(messageId: number, mailbox: string, uidvalidity: number, uid: number, flags: string[]): Promise<void>;
  /**
   * plan 107 (Codex code review round 20 #5): many places of one mailbox and generation, each as `upsert`, in one unit
   * (the caller bounds how many): one transaction a place grew SQLite's WAL past 300 MB for a 20,000-message folder
   */
  upsertMany(mailbox: string, uidvalidity: number, places: readonly { messageId: number; uid: number; flags: string[] }[]): Promise<void>;
  remove(messageId: number, mailbox: string): Promise<void>;
  /**
   * plan 68 (Codex R11): many locations of one mailbox gone (a sweep's expunges), a slice at a time with a yield
   * between; each thread's membership looked at once. `deleted` (plan 107, Codex code review round 6 #1): the places of
   * a mailbox the user deleted, whose path holds a new one now: no identity is held, as `resetMailbox`'s.
   */
  removeMany(messageIds: readonly number[], mailbox: string, o?: { deleted?: true }): Promise<void>;
  setFlags(messageId: number, mailbox: string, flags: string): Promise<void>;
  of(messageIds: readonly number[]): Promise<ImapLocation[]>;
  at(mailbox: string, uidvalidity: number, uid: number): Promise<number | null>;
  get(messageId: number, mailbox: string): Promise<{ uid: number; uidvalidity: number; flags: string } | null>;
  count(messageId: number): Promise<number>;
  inMailbox(mailbox: string, uidvalidity: number): Promise<{ message_id: number; uid: number; flags: string }[]>;
  /**
   * plan 68 (Codex R40): the same, UIDs above `afterUid` ascending, at most `limit`: a store whose reads hold the
   * loop (SQLite's) pages a big mailbox; one in memory may leave it out (its whole read is quick)
   */
  inMailboxPage?(mailbox: string, uidvalidity: number, afterUid: number, limit: number): Promise<{ message_id: number; uid: number; flags: string }[]>;
  /**
   * UIDVALIDITY changed: forgets every location in the mailbox, returns the messages that had one. `deleted` (plan
   * 107): the user deleted the mailbox on its server, so what was in it is gone, not moved: no identity is held.
   */
  resetMailbox(mailbox: string, o?: { deleted?: true }): Promise<number[]>;
  /**
   * plan 68 (Codex R15): the account's messages with no location, ids in (afterId, afterId + span], ascending; `more`
   * while messages above the window exist. A cut journal's messages are found again this way, a window at a time.
   */
  unlocated(afterId: number, span: number): Promise<{ ids: number[]; more: boolean }>;
  /** plan 68 (Codex R19, R20, R26): the account's ID-less messages (or, with `rfcMessageId`, those with that Message-ID) with this envelope (under any key), ids above `afterId` ascending, at most `limit` (an index of exactly that) */
  twins(e: { subject: string; fromEmail: string; date: number; size: number; rfcMessageId?: string | null }, afterId: number, limit: number): Promise<number[]>;
  /** plan 68: these messages' envelopes (a renamed folder's copies are recognised by them) */
  envelopes(messageIds: readonly number[]): Promise<{ id: number; subject: string; fromEmail: string; date: number; size: number; rfcMessageId: string | null }[]>;
  /** after a reset: an ID-less message among `candidates` with this exact envelope, not yet re-located in `mailbox`; `rfcMessageId`: one with that Message-ID instead (plan 68: a renamed folder's twin) */
  resetCandidate(c: { candidates: readonly number[]; subject: string; fromEmail: string; date: number; size: number; mailbox: string; rfcMessageId?: string | null }): Promise<{ id: number } | null>;
}

/** Plan 69: one storage.remove unit's ask. */
export interface StorageRemove {
  threadIds: readonly number[];
  buckets: readonly StorageBucket[];
  cutoff: number;
  maxMessages: number;
  /** conversations this removal already began: they go on whatever view their rest is in now (storageGoes) */
  continuing?: readonly number[];
}

/** Plan 69: what one storage.remove unit did. */
export interface StorageRemoval {
  touched: number[];
  /** conversations now gone entirely */
  threads: number;
  messages: number;
  /** messages of eligible threads still there (a thread larger than the unit): the caller runs another */
  remaining: number;
  /** the provider ids it removed, per account (a sync pass that fetched one before may not bring it back) */
  removed: { accountId: number; providerMsgIds: string[] }[];
  /** conversations it took messages from that are still there (the next unit continues them) */
  partial: number[];
}

/**
 * Explicit verification can deliberately replace a missing credential; ordinary refresh CAS never upserts. Plan 259: any
 * OAuth kind (Gmail, Outlook): the account row's own kind names where its subject lives (`OAUTH_SUBJECT`), so the check
 * and the commit are one atomic unit whatever the provider.
 */
export interface OAuthAdmission {
  /** whose proof this is: the store admits it only for an account of this kind (Codex review: never a Google proof on an Outlook row) */
  kind: OAuthKind;
  expectedSubject: string | null;
  subject: string;
  /** Evaluated synchronously at actual store admission. */
  eligible?: () => boolean;
}

/** Whether an admission holds for an account row of this kind and config: an OAuth kind whose stored subject is the one expected. */
export function oauthAdmits(kind: string | null | undefined, config: Record<string, unknown> | null | undefined, admission: OAuthAdmission): boolean {
  if (!isOAuthKind(kind) || kind !== admission.kind || !config) return false;
  const stored = (config[OAUTH_SUBJECT[kind]] ?? null) as unknown;
  return stored === admission.expectedSubject && (admission.expectedSubject === null || admission.expectedSubject === admission.subject) && (!admission.eligible || admission.eligible());
}

/** The config with the admitted subject stored, or null when it is already there (nothing to write). */
export function oauthAdmittedConfig(kind: OAuthKind, config: Record<string, unknown>, subject: string): Record<string, unknown> | null {
  const key = OAUTH_SUBJECT[kind];
  return config[key] === subject ? null : { ...config, [key]: subject };
}

export type SecretIntent = { oauth?: OAuthAdmission } & (
  | { kind: "retain"; name: string; expectedBlob: Uint8Array }
  | { kind: "replace"; name: string; expectedBlob: Uint8Array | null; blob: Uint8Array });

export interface OwnerDecision {
  claim: OwnerClaim;
  stamp: { createdAt: number; email: string };
  secret: SecretIntent;
  reason: string;
  now: number;
}

/**
 * The storage boundary the backend uses. Every method is ONE atomic unit of
 * work; there is no generic cross-call transaction. Returned model deltas and
 * touched ids describe what already committed.
 */
/** Plan 143: what a preview needs of a thread. The name is as stored: never fallen back on the address (revision 8). */
export interface ActionThreadFacts {
  id: number;
  accountId: number;
  subject: string;
  lastDate: number;
  lastFromName: string;
  lastFromEmail: string;
  messageCount: number;
  unread: boolean;
  starred: boolean;
  replied: boolean;
  inInbox: boolean;
  inTrash: boolean;
  inSpam: boolean;
  inCategory: boolean;
}

/** Plan 278: the threads whose facts a rule's change recomputed inline (a sender with more: the facts' job, woken by the caller). */
export interface PersonRuleChange {
  threadIds: number[];
}
/** Plan 278: a rule set (`set` null: the sender had that rule already), the one it replaced (`prior`), or the cap reached. */
export type PersonRuleSet = (PersonRuleChange & { set: PersonRule | null; prior: PersonRule | null }) | "full";

/** Store thread detail before the backend strips internal fields for the RPC `ThreadDetail` wire shape. */
export type StoredThreadDetail = ThreadDetail & {
  /** plan 561: `threads.newsletter_from` when `threads.newsletter = 1`, else null */
  newsletterFrom: string | null;
};

export interface MailStore {
  /** Ordinary commands wait until exclusive durable upgrades have retired. */
  readonly ready?: Promise<void>;
  cancelOpening?(): Promise<void>;
  captureRepairs: import("./capture-repair").CaptureRepairs;
  readonly capabilities: StoreCapabilities;
  readonly isOpen: boolean;
  close(): Promise<void>;
  /**
   * Bulk writers await this between slices: the store may hold them back
   * (asynchronously) until its own upkeep caught up with what they wrote
   * (SQLite: the WAL checkpoint, so the log starts over instead of growing
   * by gigabytes). Absent or immediate when there is nothing to wait for.
   */
  settle?(): Promise<void>;

  /** every committed change to what search indexes, as revisioned batches (the transactional outbox) */
  readonly feed: SearchFeed;
  /** headers and sent text for autocomplete's in-memory models (plan 18), from the same log */
  readonly autocomplete: AutocompleteSource;

  threads: MailStoreSearch & {
    list(p: ListParams): Promise<Page>;
    summaries(ids: readonly number[]): Promise<ThreadSummary[]>;
    /** a view's thread ids above `after`, ascending, up to `limit`, straight from the indexes (keyset pages, no display rows) */
    scopeIds(p: ScopeParams & { after?: number; limit: number }): Promise<number[]>;
    /** how many threads a view holds, counted up to `limit` */
    scopeCount(p: ScopeParams & { limit: number }): Promise<number>;
    /** plan 96: the message Unsubscribe acts on (none of yours), its List-Unsubscribe, else its body; null: nothing to act on */
    unsubscribeSource(id: number): Promise<import("@terno/core").UnsubscribeSource | null>;
    get(id: number, options?: { bodyFormat?: "parts" }): Promise<(StoredThreadDetail & { categorization: { auto: { categoryId: number; reasons: Reason[] }[]; suggestions: PendingSuggestion[] } }) | null>;
    bodyPart(input: { accountId: number; messageId: number; version: string; field: "text" | "html"; ordinal: number }): Promise<string>;
    /** `now`: the clock the waiting count reads its window from (plan 17) */
    /** `accounts` (plan 326): a space's counts (see the engines' getCounts) */
    counts(now: number, accounts?: readonly number[]): Promise<Counts>;
    /** plan 419: unread threads in each of the phone's pills, with exactly the lists' predicates (`part`, a tab over `tabAccounts`) */
    inboxPartCounts(scope: InboxPartScope): Promise<import("@terno/core").InboxPartCounts>;
    /**
     * plan 419: the sender each conversation's newsletter fact names (`newsletter_from`), as its newest message from them
     * wrote it (address and name); a conversation that's no newsletter is left out
     */
    newsletterSenders(threadIds: readonly number[]): Promise<{ threadId: number; email: string; name: string }[]>;
    /** resolves account:/category: and searches within one unit of work */
    /** an RPC cursor without revision/key (older renderers) continues this query */
    /** `signal`: the caller no longer wants the answer (a newer search); a slow path may stop and reject with SearchCancelledError */
    /** `threadFilter` (`threadAttachments`: its plan 15 name for attachments): the list's thread filters, applied by the engine before paging; waiting reads `now` */
    /** `place` (plan 185): where a query that names none looks (an agent's: `all`, Spam and Trash only when named) */
    /** `accountIds` (plan 287): in any of these accounts (`accountId`, when given, wins) */
    searchText(p: { query: string; accountId?: number; accountIds?: readonly number[]; categoryId?: number; place?: import("@terno/core").SearchView; threadAttachments?: boolean; threadFilter?: ThreadFilter; cursor?: Cursor & Partial<Pick<SearchCursor, "revision" | "queryKey">>; limit: number; now: number; signal?: { readonly aborted: boolean } }): Promise<StoreSearchPage>;
    /**
     * Plan 565: newest matching thread's `lastDate` per email (`place: "all"` — Spam and Trash excluded unless named
     * in the query), omitting unmatched emails. Exact parity with `searchText({ query: email, place: "all", limit: 1, accountIds, now })`.
     */
    lastDatesByEmail(emails: readonly string[], o: { accountIds?: readonly number[]; now: number }): Promise<Record<string, number>>;
    /** local optimistic change + learning signal + provider ops, atomically; `before`: each changed message as it was */
    act(c: { threadIds: readonly number[]; action: ThreadAction; signal: UserActionKind | null; now: number }): Promise<{ threadIds: number[]; opIds: string[]; before: MessageState[] } & FlagReconciliation>;
    /**
     * An undo: every message back to the given state (those still there),
     * with the provider ops that take it there, in order per message; never a
     * learning signal.
     */
    restore(c: { messages: readonly MessageState[]; now: number }): Promise<{ threadIds: number[]; opIds: string[] } & FlagReconciliation>;
    /**
     * Plan 127: threads into one of their account's folders (others of another account, or in Trash or Spam, are
     * skipped), out of `from` and out of the Inbox unless kept there. Local change and ops, atomically: a thread's
     * membership shows at once, and it's out of the Inbox the way an archive takes it (same flags, intents and undo).
     */
    moveToFolder(c: { threadIds: readonly number[]; accountId: number; folder: string; from: string | null; now: number }): Promise<MoveToFolderResult & FlagReconciliation>;
    /** Plan 127: an undo's first half: what a move put in the folder comes out (`restore` then brings the Inbox back). */
    leaveFolder(c: { moved: FolderMoved; now: number }): Promise<{ threadIds: number[]; opIds: string[] }>;
  };

  sync: {
    beginObservation(accountId: number, options: FlagObservationOptions): Promise<FlagObservation | null>;
    /** threading, aggregates, filters (claims, actions, ops) and classification of one slice */
    /** `forwardEligible` (plan 116): live mail it inserts may be forwarded (forward_eligible), in the same commit */
    /** `newMail` (plan 131 revision 5): live mail it inserts is new mail the named features want (ai_new_mail), in the same commit */
    /** a message marked `ternoJoin` (plan 320 §4.7 item 6) is dropped: no row is written for it */
    ingest(batch: readonly IncomingMessage[], o: { applyFilters: boolean; now: number; classifier: ClassifierInput | null; observation?: FlagObservation; check?: () => void; forwardEligible?: boolean; newMail?: import("./ai-summaries").NewMailWants; liveSent?: { wanted: boolean; since?: number | null }; /** plan 204: live received mail the dated reader wants (on: mail since `since`) */ datedMail?: { since: number | null }; /** plan 280: live received mail the follow-ups reader wants for promises owed to you */ owedMail?: { since: number | null }; /** plan 321 §5: on a syncing device, how filters' mailbox actions run (absent: as today) */ filterSync?: import("./category-sync").IngestFilterSync }): Promise<IngestOutcome>;
    setBody(messageId: number, text: string | null, html: string | null, o: { bodyParts?: import("@terno/core").ExactBodyParts; preparedBodyTokens?: Uint16Array[]; now: number; classifier: ClassifierInput | null; attachments?: import("./types").IncomingAttachment[]; captureUnavailable?: "size"; repair?: import("@terno/core").CaptureTicket; check?: () => void; expected?: { accountId: number; threadId: number; providerMsgId: string }; /** plan 321 §5: on a syncing device, a body filter's mailbox actions run only for mail that came in live */ filterSync?: import("./category-sync").FilterSync }): Promise<{ touched: number[]; deltas: ModelDelta[]; auto: ClassifyResult["auto"]; opIds: string[]; /** plan 282 */ placed?: number[]; /** plan 419: the body moved its conversation into or out of Newsletters (lists that don't show it must look again) */ newsletterChanged?: boolean } & FlagReconciliation>;
    /** provider state for existing messages; preserves fields affected by queued/running ops inside the same unit */
    updateFlags(accountId: number, updates: readonly FlagUpdate[], observation?: FlagObservation, check?: () => void): Promise<{ touched: number[] } & FlagReconciliation>;
    remove(messageIds: readonly number[], check?: () => void): Promise<{ touched: number[] }>;
    pendingMessageIds(accountId: number): Promise<Set<number>>;
    /** plan 41: newly inserted messages as they are now (missing ids left out), for the notification rule; bounded by the caller */
    arrivals(messageIds: readonly number[]): Promise<import("@terno/core").ArrivalRow[]>;
    /**
     * Plan 304: the newest message in the account from exactly `fromEmail` (any case), dated at or after `since`, that
     * carries a code (plan 261's, stored when its text was known), Spam included, Trash, sent mail and drafts not.
     * `includeTrash`: plan 320 §4.7 item 1's knock, which a rule filing Terno's mail in Trash mustn't miss.
     */
    latestCode(p: { accountId: number; fromEmail: string; since: number; includeTrash?: boolean }): Promise<{ messageId: number; code: string; date: number } | null>;
  };

  ops: {
    claimReady(now: number, limit: number, admission?: OpAdmission): Promise<OpRow[]>;
    get(id: string): Promise<OpRow | null>;
    /** Point-read only send control/target metadata, without materializing the immutable wire payload. */
    sendSubmission(id: string): Promise<{ state: OpState; accepted: boolean; nativeSmtp?: boolean } | null>;
    /**
     * Plan 392: the account's mail as last synced holds this send's message: its own local copy taken over by the
     * server's (Gmail, Outlook), or another row of the account with its Message-ID (IMAP's own row). Drafts never count.
     */
    sentSeen(id: string): Promise<boolean>;
    /** success, including adopting the provider's ids for a sent message */
    complete(id: string, result: { providerMsgId?: string; providerThreadId?: string; warning?: string; sendAccepted?: import("./recipient-receipts").AcceptedRecipientEvidence } | void, now: number, o?: { followup?: boolean; since?: number | null; /** plan 210 (iteration 4): a handed forward's wait comes due after these days */ nudgeAfterDays?: number; /** plan 320 §6: the records of the hand-off's items it closes, made in the commit */ handed?: import("./handoff").HandedSync | null }): Promise<{ touched: number[]; deltas: ModelDelta[]; /** plan 210 (iteration 4): the send's hand-off closed What matters' items */ handed?: boolean; /** plan 470: a confirmed send's conversation, as it is after the commit */ sentThread?: number } & FlagReconciliation>;
    /** with `park` (plan 20): the server couldn't be reached, so it waits for resumeNetwork (an outage gives the attempt back) */
    fail(id: string, error: string, retryable: boolean, now: number, park?: OpPark): Promise<OpState>;
    markUnknown(id: string, error: string, now: number, sendAccepted?: import("./recipient-receipts").AcceptedRecipientEvidence): Promise<void>;
    /** the provider needs the user to sign in again: back to the queue without spending the attempt, until resumeAuth */
    awaitAuth(id: string, error: string, now: number): Promise<void>;
    /** claimed but never started (the app is quitting): back to the queue as it was, ready now, the attempt given back */
    release(id: string, now: number): Promise<void>;
    /** the account's authorization works again: its waiting ops are ready now (their ids) */
    resumeAuth(accountId: number, now: number): Promise<string[]>;
    /** the network is back (one account's, or every account's with null): ops parked for it are ready now (their ids) */
    resumeNetwork(accountId: number | null, now: number): Promise<string[]>;
    /**
     * Plan 321 §5: a forward's send this device may not make now (not the account's forward home, or past its hour):
     * back to the queue without spending the attempt, parked (AWAITING_HOME) until resumeHome; the account's other
     * sends go on
     */
    awaitHome(id: string, error: string, now: number): Promise<void>;
    /** the home confirmed: the account's (every account's with null) forward sends parked for it are ready now (their ids) */
    resumeHome(accountId: number | null, now: number): Promise<string[]>;
    /**
     * Plan 321 §5: another device is the home: a forward's send not dispatched yet (queued, parked or not, never
     * accepted) is cancelled in one transaction, as discarding an unknown send is: the op, its optimistic Sent copy,
     * its files' links and its IMAP reservations go, and its forward reads cancelled (`reason`) or, a part having gone,
     * partly sent. False (nothing changed): it's running or settled, or not a forward's.
     */
    cancelForwardOp(id: string, reason: string, now: number): Promise<{ cancelled: boolean; touched: number[] }>;
    recover(now: number): Promise<{ requeued: number; unknown: number }>;
    /** when the next op can actually be claimed (one blocked behind an older op on its messages isn't due) */
    nextAttemptAt(admission?: OpAdmission): Promise<number | null>;
    defer(id: string, now: number, o: { refundClaim: boolean }): Promise<void>;
    recent(limit: number): Promise<OpRow[]>;
    /** plan 275: an op of the account's that names no messages (`ACCOUNT_OPS`: Focused Inbox's sender override); its id */
    enqueueAccount(c: { accountId: number; kind: string; payload: unknown; now: number }): Promise<string>;
    resolveUnknown(id: string, resolution: "markSent" | "retry" | "discard", now: number): Promise<{ touched: number[] } & FlagReconciliation>;
  };

  recipientReceipts: {
    get(id: string): Promise<import("./recipient-receipts").RecipientReceiptHeader | null>;
    claimRecovery(id: string, expected: import("./recipient-receipts").RecipientReceiptHeader, now: number, active?: () => void): Promise<string>;
    list(accountId: number): Promise<import("./recipient-receipts").RecipientReceiptHeader[]>;
    readPart(id: string, kind: "envelope" | "outcomes", index: number): Promise<string | null>;
    retireSlice(id: string, force?: boolean): Promise<boolean>;
    finishRetire(id: string): Promise<void>;
  };

  sendCopies: {
    pinned(id: string): Promise<boolean>;
    get(id: string): Promise<import("./send-copies").SendCopyRow | null>;
    list(accountId: number): Promise<import("@terno/core").SentCopyInfo[]>;
    resetWireSlice(id: string): Promise<boolean>;
    startWire(id: string, size: number): Promise<void>;
    appendWire(id: string, index: number, data: string): Promise<void>;
    sealWire(id: string): Promise<void>;
    readWire(id: string, index: number): Promise<string | null>;
    accepted(id: string, warning: string | null): Promise<void>;
    record(id: string, copy: import("@terno/core").SentCopyState, identity?: { mailbox: string; uidValidity?: string; uid?: number }): Promise<void>;
    forgetSlice(id: string, force?: boolean): Promise<boolean>;
    pruneSavedSlice(id: string): Promise<boolean>;
  };

  attachments: {
    current(accountId: number, message: { id: number } | { providerMsgId: string }): Promise<import("./types").IncomingAttachment[]>;
    retry(accountId: number, messageId: number, check?: () => void): Promise<void>;
    create(p: { accountId: number; filename: string; mime: string; size: number; contentId?: string | null; now: number }): Promise<import("@terno/core").AttachmentRef>;
    append(accountId: number, assetId: string, index: number, dataBase64: string): Promise<void>;
    seal(accountId: number, assetId: string): Promise<void>;
    info(accountId: number, assetId: string): Promise<import("@terno/core").AttachmentRef>;
    read(accountId: number, assetId: string, index: number): Promise<string | null>;
    /** Only orphan assets; pinned draft/message/op assets cannot be removed. */
    discard(accountId: number, assetId: string): Promise<void>;
    /**
     * Plan 434: the messages this account sent the person `replyTo` is from (To, Cc or Bcc), with their files, newest
     * first (sent-files.ts says which and how far). None when that message can't ask (mine, Spam, Trash, a list's, bulk).
     * `only`: that one message (its files read again after a capture).
     */
    sentFiles(p: { accountId: number; replyTo: number; threadId: number; only?: number; limit: number }): Promise<import("@terno/core").SentFiles[]>;
  };

  compose: {
    /** optimistic local copy (`messageId`) + durable send op (+ draft removal, reply signal), atomically */
    queueSend(c: SendCommand): Promise<{ opId: string; threadId: number; messageId: number; deltas: ModelDelta[]; /** plan 392 */ read?: AnsweredRead }>;
    /**
     * plan 371 revision 5: a reply's threading as `queueSend` would work it out now (BAD_REQUEST errors.replySourceGone as
     * it would refuse); none for a new message or a forward
     */
    threading(c: Pick<SendCommand, "accountId" | "subject" | "inReplyToMessageId" | "draftId" | "draftRevision">): Promise<import("./shared-sends").SendThreading>;
  };

  /** plan 116 */
  forwards: import("./forwards").ForwardsStore;
  filters: {
    list(): Promise<Filter[]>;
    get(id: number): Promise<Filter | null>;
    /** plan 321: `sync`, the records layer's write, in the same unit */
    save(f: FilterSave, now: number, sync?: SyncChange | null): Promise<Filter>;
    /** plan 90: with `expect`, only while the filter is still exactly that (else CANCELLED) */
    delete(id: number, expect?: FilterState, sync?: SyncChange | null): Promise<void>;
    preview(rule: FilterRule, now: number, limit: number): Promise<{ count: number; sample: ThreadSummary[] }>;
    /** message id bounds, for windowed matching */
    messageIdRange(): Promise<{ lo: number; hi: number } | null>;
    /** messages matching the rule in one id window */
    matchWindow(rule: FilterRule, now: number, window: { from: number; to: number }): Promise<number[]>;
    /** plan 90: which of these messages (a few hundred at most) the rule matches */
    matchMessages(rule: FilterRule, now: number, messageIds: readonly number[]): Promise<number[]>;
    /** Plan 143 revision 11: one walk over the messages, newest first: each `next` goes on from the last, without enumerating every key again. */
    messageWalk(): { next(limit: number): Promise<number[]> };
    /** Plan 143: these threads as a preview judges them, cheaply. `categoryId`: whether each is already there. */
    actionFacts(threadIds: readonly number[], categoryId?: number): Promise<ActionThreadFacts[]>;
    /** each message's thread, once */
    threadsOf(messageIds: readonly number[]): Promise<number[]>;
    /** claims + actions + ops for one chunk; refuses (CANCELLED) if the filter changed since `ruleJson` */
    /** Plan 282: `placed`, the conversations it took out of the Inbox view (put away, as new mail's rules do) */
    /** plan 321 §5: `filterSync`, on a syncing device: the mailbox actions it runs write done records (it never forwards) */
    applyChunk(id: number, ruleJson: string, messageIds: readonly number[], now: number, o?: { filterSync?: import("./category-sync").FilterSync }): Promise<{ applied: number; touched: number[]; opIds: string[]; placed: number[] } & FlagReconciliation>;
  };

  /**
   * Plan 131 revision 5: live mail marked for the AI features that want it, by the ingest that inserted it. A merge
   * moves a mark with its message; removing the message removes it.
   */
  newMail: {
    /** a feature's marks, oldest first, after a keyset */
    page(want: import("./ai-summaries").NewMailWant, after: { arrivedAt: number; messageId: number } | null, limit: number): Promise<import("./ai-summaries").NewMailMark[]>;
    /** the feature is done with these; a mark nothing wants any more goes */
    consume(want: import("./ai-summaries").NewMailWant, messageIds: readonly number[]): Promise<void>;
    /** the feature was turned off: it wants nothing of what's marked */
    clear(want: import("./ai-summaries").NewMailWant): Promise<void>;
    /** marks past their moment go; how many */
    prune(now: number): Promise<number>;
  };

  /**
   * Plan 132: a thread's summary and the queue of those still to make. Queueing happens in `sync.ingest`; a delete
   * cascades from the thread; a merge invalidates. Not exported, not synced, not searched.
   */
  /** Plan 142: Follow-ups. */
  followups: import("./followups").FollowupStore;
  /** Plan 204: dated items from mail the user got. */
  dated: import("./dated").DatedStore;
  /** plan 484: addresses that reach an account (forwards, aliases) */
  routes: import("./routes").RoutesStore;
  /** Plan 249: What matters in the user's words: the record, verdicts, wanted items and their marks. */
  whatMatters: import("./what-matters").WhatMattersStore;
  replies: import("./replies").ReplyStore;
  today: import("./today").TodayStore;
  /** Plan 141: a question's passages and the history of questions (the last 100 conversations). */
  ask: {
    passages(request: import("./ask").AskPassageRequest): Promise<import("./ask").AskPassages>;
    /** where a source is now, for showing it; absent: it's gone */
    sourceStates(messageIds: readonly number[]): Promise<Map<number, { state: "ok" | "spam" | "trash"; threadId: number }>>;
    history: import("./ask").AskHistory;
  };
  aiSummaries: {
    get(threadId: number): Promise<import("./ai-summaries").AiSummaryRow | null>;
    /** the thread and its messages as summaries see them, no bodies: an indexed read of one thread */
    sources(threadId: number): Promise<import("./ai-summaries").SummarySources | null>;
    /** plan 563: ready summaries whose stored stamp still matches their live sources, in one batch */
    readyBodies(threadIds: readonly number[]): Promise<Map<number, import("./ai-summaries").ReadySummaryBody>>;
    /** the start of these messages' text (null: none here), read in one go */
    text(requests: readonly { messageId: number; limit: number }[]): Promise<Map<number, string | null>>;
    /** `pending` rows, oldest first, after a keyset */
    pending(after: { createdAt: number; threadId: number } | null, limit: number): Promise<import("./ai-summaries").AiSummaryRow[]>;
    pendingCount(): Promise<number>;
    /** the newest failure, for Settings */
    lastFailure(): Promise<{ kind: string; at: number } | null>;
    /** a failed attempt on a pending row: it stays pending until `max` attempts, then fails; the state it's left in */
    attempt(threadId: number, kind: string, max: number, now: number): Promise<import("./ai-summaries").AiSummaryState | null>;
    fail(threadId: number, kind: string, now: number): Promise<void>;
    /** it no longer qualifies: out of the queue (a result it held stays, hidden by its stamp) with its marks; never when the queue moved past `expectThrough` */
    drop(threadId: number, expectThrough: number): Promise<void>;
    /** the result (or a reuse), in one transaction with its re-checks: spam and trash block it, a change of sources makes it `moved` */
    finish(write: import("./ai-summaries").SummaryWrite): Promise<import("./ai-summaries").SummaryWriteOutcome>;
    /** the setting went off: nothing stays queued */
    dropPending(): Promise<void>;
    /** Settings → Storage → Clear AI data. Refuses every `finish` that started before it. */
    clear(): Promise<void>;
    /** how many clears so far, in this process: nothing in flight outlives it, so nothing needs it on disk */
    clearGeneration(): number;
    /** the bounds: pending rows past their moment, then the oldest results over `maxRows`; how many went */
    prune(now: number, maxRows: number): Promise<number>;
  };

  /**
   * Plan 133: what drafting reads and keeps. Mail content: only ever behind renderer-only RPCs. Not exported, not
   * synced, not searched; an account takes its rows with it.
   */
  writing: {
    corpus: {
      /** Sent mail worth learning from (no drafts, spam, trash, body-less, oversized or unchanged AI text), newest first by (date, id). No bodies. */
      headers(p: { accountId: number; before?: import("./writing").CorpusCursor; limit: number }): Promise<import("./writing").CorpusHeader[]>;
      /** Bodies for chosen ids (at most CORPUS_TEXTS_MAX, at most 64 KB each). */
      texts(ids: readonly number[]): Promise<import("./writing").CorpusText[]>;
      /** Which of these `headers` would return. */
      usable(ids: readonly number[]): Promise<number[]>;
    };
    /** Newest first by date, exact address in To or Cc, usable body. Bounded candidate pages, in slices. */
    sentTo(p: { addresses: readonly string[]; accountId?: number; limit: number }): Promise<import("./writing").SentToResult>;
    /**
     * Plan 446: which accounts wrote straight to this address (in To, not Cc or Bcc), from headers alone: every live
     * send, body or not; no drafts, spam or trash. Within `accounts` (absent: all; empty: none). Bounded, in slices.
     */
    sentHeadersTo(address: string, accounts?: readonly number[]): Promise<import("./writing").SentHeadersResult>;
    /** Threads with this person on this account, newest first: mail to them, mail from them; no spam or trash. */
    threadsWith(p: { address: string; accountId?: number; exclude?: number; limit: number }): Promise<number[]>;
    /** Headers first, then body prefixes for the ids it selects. Never reads every body. */
    threadContext(threadId: number, budget: import("./writing").ThreadBudget): Promise<import("./writing").ThreadContext | null>;
    profiles: {
      /** Single lookups by identity, in the order asked; a missing one is left out. */
      read(keys: readonly { scopeKey: string; language: string }[]): Promise<import("./writing").WritingProfileRow[]>;
      /** A page by (scope_key, language), optionally one scope or account. */
      list(p: { scope?: import("@terno/core").VoiceScope; accountId?: number; after?: { scopeKey: string; language: string }; limit: number }): Promise<import("./writing").WritingProfileRow[]>;
      /** One pass's rows and the learner's checkpoint, in one commit; the bounds apply in it. An edited row keeps its content. */
      commit(c: import("./writing").ProfilesCommit): Promise<void>;
      /** A model's judgment, resetting `new_since`; false when it was edited meanwhile or is gone. */
      judge(w: import("./writing").ProfileJudgmentWrite): Promise<boolean>;
      /** The user's edit, pinning the row; false when it's gone or doesn't fit. */
      edit(e: import("./writing").ProfileEdit): Promise<boolean>;
      /** Unpins and removes it: the next pass builds it again. */
      reset(scopeKey: string, language?: string): Promise<void>;
      /** Plan 161: a reset undone: these rows back as they were, replacing what a pass built since (an account gone since: skipped). */
      restore(rows: readonly import("./writing").WritingProfileRow[]): Promise<void>;
      /** "Learn from my sent mail" off: judgments go, counts stay until cleared. All of them, or one account's. */
      clearJudgments(accountId?: number): Promise<void>;
      /** Every profile and generation, and these settings, in one commit. */
      clear(stateKeys: readonly string[]): Promise<void>;
    };
    generations: {
      /** A commit of model text into a draft (the latest for a draft wins); false when that draft or generation is gone. */
      commit(c: import("./writing").GenerationCommit): Promise<boolean>;
      forDraft(draftId: number): Promise<import("./writing").GenerationRow | null>;
      forMessage(messageId: number): Promise<import("./writing").GenerationRow | null>;
      /** What people changed: sent rows with both texts, newest first. */
      pairs(p: { accountId: number; address?: string; limit: number }): Promise<{ generated: string; final: string; address: string; at: number }[]>;
    };
  };

  /**
   * Plan 87: a thread's reminder (one per thread). A thread that goes takes its
   * reminder with it; a merge keeps the survivor's, or the vanished one's when
   * the survivor had none (the earlier when both had one).
   */
  reminders: {
    /** every reminder (at most REMINDERS_MAX), by thread id */
    list(): Promise<Reminder[]>;
    /**
     * Sets these, replacing what those threads had, all or nothing: refused
     * (`ok: false`) when the reminders not among them plus these would pass
     * `cap`. Threads that are gone are skipped. `replaced`: what they had.
     * `ifAbsent`: only threads that have none now (an Undo never overwrites a reminder set since).
     */
    put(rows: readonly Reminder[], cap: number, o?: { ifAbsent?: boolean; sync?: SyncChange | null }): Promise<{ ok: true; put: number[]; replaced: Reminder[] } | { ok: false }>;
    /** removes these threads' reminders (`dueBy`: only those due by then); what it removed */
    delete(threadIds: readonly number[], o?: { dueBy?: number; sync?: SyncChange | null }): Promise<Reminder[]>;
    /** removes these reminders only if they are still exactly these (a replacement meanwhile stays) */
    deleteExact(rows: readonly Reminder[], sync?: SyncChange | null): Promise<Reminder[]>;
    /**
     * The threads among these "noReply" reminders that were answered: a
     * message after `setAt` that is not a draft, spam or trash, and not from
     * one of your addresses.
     */
    answered(rows: readonly Reminder[]): Promise<number[]>;
  };

  /**
   * Plan 179: conversations pinned to the Inbox's top (one row per thread). A
   * thread that goes takes its pin with it; a merge keeps the survivor's pin,
   * or the vanished one's when the survivor had none.
   */
  pins: {
    /** every pin (at most PINS_MAX), by thread id */
    list(): Promise<Pin[]>;
    /**
     * Pins these, all or nothing: refused (`ok: false`) when the pins now plus
     * the new ones would pass `cap`. A thread already pinned keeps its pin (and
     * isn't counted twice); threads that are gone are skipped. `added`: the rows written.
     */
    add(rows: readonly Pin[], cap: number, sync?: SyncChange | null): Promise<{ ok: true; added: Pin[] } | { ok: false }>;
    /** unpins these threads; what it removed */
    delete(threadIds: readonly number[], sync?: SyncChange | null): Promise<Pin[]>;
    /** removes these pins only if they are still exactly these (one made again since stays) */
    deleteExact(rows: readonly Pin[], sync?: SyncChange | null): Promise<Pin[]>;
  };

  /** Plan 320 §5.3: the records layer's local mirror, push queue and state, per Terno account (sync-records.ts) */
  syncRecords: import("./sync-records").SyncRecordsStore;
  /** Plan 320 §5.2a: what names threads and messages across devices (sync-identity.ts) */
  syncIdentity: import("./sync-identity").SyncIdentityStore;

  /**
   * Plan 94: drafts scheduled to send (one row per draft; deleting the draft
   * removes it). The draft stays as it was until the send deletes it.
   */
  scheduled: {
    /** every scheduled send (at most SCHEDULED_MAX), soonest first */
    list(): Promise<ScheduledSend[]>;
    get(draftId: number): Promise<ScheduledRow | null>;
    /**
     * "stale": the draft is gone or isn't that generation and revision; "full": `cap.count` others are scheduled, or the
     * params would pass `cap.bytes` together. Scheduled again, a shared send keeps its sync id and Message-ID, its revision raised (plan 371)
     */
    put(row: import("./types").ScheduledPut, cap: { count: number; bytes: number }): Promise<"ok" | "full" | "stale">;
    /** a new moment; a failure noted before is forgotten */
    reschedule(draftId: number, sendAt: number): Promise<boolean>;
    /** it couldn't go yet: why, and when to try again (only for the schedule that was tried) */
    fail(expected: ScheduledRow, error: string, retryAt: number): Promise<boolean>;
    /** plan 371 (Astra's review 6): a shared one leaves a cancel for the server (`sharedSends.cancels`), in the same transaction */
    delete(draftId: number, expected?: ScheduledRow): Promise<boolean>;
    /**
     * plan 371: the send shared with the account's other devices (its sync id, revision, Message-ID, Terno account and
     * when its id was minted), or local again (null: every shared column cleared); false: it isn't scheduled. A new
     * moment (`reschedule`) raises a shared send's revision by itself
     */
    share(draftId: number, shared: import("./types").ScheduledShareRow | null): Promise<boolean>;
    /** plan 371 (Astra's review 7): the server took this revision's records and put; false: it isn't that send at that revision */
    published(draftId: number, syncId: string, revision: number): Promise<boolean>;
    /** plan 371 (Astra's review 3): a cancel the server couldn't be asked yet, kept on the row (it's never sent meanwhile) */
    cancelLater(draftId: number, syncId: string, at: number): Promise<boolean>;
    /**
     * plan 371 (Astra's review 11): the server's word on this shared send, only while the row is still that send: the row
     * goes, and for `sent` its draft too, only as it was scheduled (its generation and revision); in one transaction.
     */
    settle(draftId: number, syncId: string, outcome: "sent" | "back"): Promise<boolean>;
    /** plan 435: mail from someone else in a conversation since a line, oldest first (at most a few per thread); null: no such conversation here */
    replies(q: import("./types").ScheduledReplies): Promise<import("./types").ScheduledReply[] | null>;
  };

  /** plan 371: other devices' shared sends held here, and this device's claims (shared-sends.ts) */
  sharedSends: import("./shared-sends").SharedSendsStore;

  /** plan 68: the accounts' own folders, as their providers list them (membership is the store's own: see refreshFolders) */
  folders: {
    list(): Promise<Folder[]>;
    /**
     * an account's list now (a sync pass); `changed`: false when it's the same; a newly listed IMAP folder whose mailbox
     * already has locations gets a rebuild job, as does one whose `except` changed (plan 107, Codex code review round 8
     * #1). `carried`: keys a rename's threads were just carried to (`carry`, before this): they keep those rows.
     * A folder's `aliases` (a pending rename's old path and generation) derive its membership too, in every derivation
     * and rebuild, until a listing without them (Codex code review round 16 #1); a change of them rebuilds nothing.
     * `rebuild`: keys a rename carried from a folder whose own rebuild was pending (`carry`'s `pending`): what it
     * carried may be partial, so each gets a rebuild job from its places and aliases, listed before or not (Codex
     * code review round 23 #1); one with neither keeps what was carried.
     */
    replace(accountId: number, folders: readonly ProviderFolder[], carried?: readonly string[], rebuild?: readonly string[]): Promise<{ changed: boolean; touched: number[] }>;
    /** one slice (up to `limit` rows) of a pending rebuild, durable and resumable (Codex R5); `more`: a job remains */
    rebuild(limit: number): Promise<{ more: boolean; touched: number[] }>;
    /**
     * plan 107: how many of the account's messages are in these folders (a delete's confirmation): IMAP, a location
     * in one; Gmail, one of them in its labels, outside trash and spam as membership is. Read through the folders' own
     * rows, never the whole mailbox. A slice at a time (Codex code review round 4 #3: overlapping sublabels over one
     * long conversation were seconds in one call): `limit` bounds what's looked at, each thread and message once
     * however many of the folders hold it; `messages` is this slice's; `next`: where the count goes on, null when done.
     * `restarted`: a thread merge since the last slice moved messages into a thread already passed, so the count began
     * again with this slice (what earlier slices counted is dropped: Codex code review round 19 #2).
     */
    count(accountId: number, keys: readonly import("./types").FolderPlace[], after: import("./types").FolderCountCursor | null, limit: number): Promise<{ messages: number; next: import("./types").FolderCountCursor | null; restarted?: true }>;
    /**
     * Plan 107: a renamed IMAP folder keeps its threads under its new key until the next pass proves where its mail
     * went (membership is derived: that pass, or any refresh of a thread, rewrites it from locations). Up to `limit`
     * threads above `after`, by id; `next`: where the next slice starts, null when done. `pending`: `from` has a
     * rebuild under way, so its rows may be partial (Codex code review round 23 #1: see `replace`'s `rebuild`).
     */
    carry(accountId: number, from: string, to: string, after: number, limit: number): Promise<{ next: number | null; pending?: true }>;
    /**
     * Plan 107: up to `limit` of the rows a folder no longer listed left under its key, gone, before a rename carries
     * another folder's threads there (Codex code review round 14 #2: Work → Job, then Other → Work before a pass,
     * showed the old Work's threads beside Other's). `more`: rows remain.
     */
    clear(accountId: number, key: string, limit: number): Promise<{ more: boolean }>;
  };

  /**
   * Plan 107: what an .mbox export of a folder reads, from this computer's copy. A folder holds the messages that
   * carry its key (a Gmail label, an IMAP location), never in trash or spam; a standard row the account's messages
   * in that place (inbox, sent, archive: neither trash nor spam; spam; trash), drafts never.
   */
  folderExport: {
    /**
     * One stretch of the place, from `after` (null: the start): its threads by id, and the messages there that are in
     * it (unordered). `limit` bounds the work, threads visited and messages looked at together, so one long
     * conversation is read a stretch at a time too (Codex code review round 2 #6). `next`: where the walk goes on;
     * null: none left. `rewound`: a thread merge since the last stretch moved messages behind the walk, which went
     * back to read them, so ids already given may come again (the caller keeps each once; Codex code review round 17 #1).
     */
    ids(target: import("./types").FolderExportTarget, after: import("./types").FolderExportCursor | null, limit: number): Promise<{ messages: { id: number; date: number }[]; next: import("./types").FolderExportCursor | null; rewound?: true }>;
    /** these messages (a batch), in this order, without their bodies; gone ones are left out */
    messages(ids: readonly number[]): Promise<import("./types").ExportMessage[]>;
    /**
     * A stretch of a message's stored body part, about `size` of the store's own units from `at` (0: the start), never
     * half a character; `next`: where the rest starts, null at its end; null: the message or the part is gone. A big
     * body is never read whole into one call (Codex code review round 6 #4): captured bodies read at most two
     * fixed-size UTF-16 parts. Legacy inline SQLite reads a byte range; inline IndexedDB reads once, then slices.
     * `lease`: the export session reading it. IndexedDB holds the session's body being written under it, outside its
     * body cache (which lets one past its budget go after every call: Codex code review round 27 #3), until `release`,
     * another message's body under it, a write to the message, or more sessions than it keeps.
     */
    body(id: number, part: "text" | "html", at: number, size: number, lease?: string): Promise<{ text: string; next: number | null } | null>;
    /** the session ended (finished, cancelled, expired): what it held goes */
    release(lease: string): void;
  };

  categories: {
    list(): Promise<Category[]>;
    exists(id: number): Promise<boolean>;
    /** plan 143: anything filed there, Trash and Spam too */
    hasThreads(id: number): Promise<boolean>;
    /**
     * shown in the Inbox unless `showInInbox: false` (seeds and imports keep their data's; the RPC hides new ones);
     * `syncId` (plan 321): another device's category under its name there (absent: a new name). Plan 321: every command
     * here that changes a synced thing takes the records layer's write (`sync`) into its own unit, written only when it
     * changed something.
     */
    create(name: string, color: CategoryColor, options?: { showInInbox?: boolean; syncId?: string }, sync?: SyncChange | null): Promise<Category>;
    /** `aiNote` (plan 319): null clears it */
    update(id: number, patch: CategoryPatch, sync?: SyncChange | null): Promise<Category | null>;
    /** positions in this order, in one unit (ids it leaves out keep their order after those); the new list */
    reorder(ids: readonly number[], sync?: SyncChange | null): Promise<Category[]>;
    delete(id: number, sync?: SyncChange | null): Promise<void>;
    createBatch(categoryId: number, source: string, scope: unknown, now: number): Promise<number>;
    /** adds (and trains on explicit origins); counts the adds into the batch, in one unit */
    add(a: { categoryId: number; threadIds: readonly number[]; addedBy: AddedBy; now: number; batchId?: number | null }, sync?: SyncChange | null): Promise<CategorizeOutcome>;
    remove(r: { categoryId: number; threadIds: readonly number[]; reason: "user" | "undo"; now: number }, sync?: SyncChange | null): Promise<{ removed: number[]; deltas: ModelDelta[] }>;
    batchThreads(batchId: number): Promise<number[]>;
    undoBatchPart(batchId: number, threadIds: readonly number[], now: number, sync?: SyncChange | null): Promise<{ removed: number[]; deltas: ModelDelta[] }>;
    finishUndo(batchId: number, now: number): Promise<void>;
    /**
     * an exclusive move, recorded: afterwards every thread will be in `to` and no other category; applyMoveSlice moves them.
     * `leave` (plan 77): they only leave `to` instead, journaled alike (undone exactly by categorize.undo)
     */
    beginMove(m: { to: number; threadIds: readonly number[]; addedBy: AddedBy; now: number; source: string; leave?: boolean }): Promise<{ batchId: number }>;
    /** what an applied move did: the threads it added to `to`, and those it took out of another category */
    moveOutcome(batchId: number): Promise<{ added: number[]; moved: number[] }>;
    movePhase(batchId: number): Promise<MovePhase | null>;
    /** the threads the current phase (moving, training, unmoving, restoring) hasn't reached yet */
    movePending(batchId: number): Promise<number[]>;
    unfinishedMoves(): Promise<{ batchId: number; phase: "moving" | "training" | "unmoving" | "restoring" }[]>;
    /** one slice of a move, one unit: these threads leave every other category (journaled per row) and join `to` */
    /** Plan 143: a move that failed: what it hadn't reached isn't resumed at startup; what it did stays, and still comes back with its Undo. */
    abandonMove(batchId: number): Promise<void>;
    applyMoveSlice(batchId: number, threadIds: readonly number[], now: number, sync?: SyncChange | null): Promise<{ deltas: ModelDelta[]; touched: number[] }>;
    trainMoveSlice(batchId: number, threadIds: readonly number[], now: number): Promise<ModelDelta[]>;
    /** starts an undo (false: nothing left to undo); undoMoveSlice then restores memberships and decisions */
    undoMoveBegin(batchId: number, now: number): Promise<boolean>;
    undoMoveSlice(batchId: number, threadIds: readonly number[], now: number, sync?: SyncChange | null): Promise<{ removed: number[]; restored: number[]; deltas: ModelDelta[] }>;
    restoreMoveSlice(batchId: number, threadIds: readonly number[]): Promise<ModelDelta[]>;
    /** plan 321 §1: categories and filters without a `sync_id` get one, at most `limit` of them a call (the background fill) */
    fillSyncIds(limit: number): Promise<import("./category-sync").SyncIdFill>;
    /** plan 321 §4: a category or filter takes the account's name for it at a first join (false: it's gone, or the name is taken) */
    setSyncId(kind: import("./category-sync").SyncedRuleKind, id: number, syncId: string): Promise<boolean>;
    /** these threads' categories, and who filed each */
    memberships(threadIds: readonly number[]): Promise<import("./category-sync").ThreadMembership[]>;
    /** plan 321: threads a person filed (user, agent, suggestion, bulk), by id after `after`, at most `limit` (the first upload) */
    personFiled(after: number, limit: number): Promise<number[]>;
    /** plan 321: what a batch's next slice (a move's, its undo's, an add's undo) will leave these threads in; [] for a batch with nothing to do */
    slicePreview(batchId: number, threadIds: readonly number[]): Promise<import("./category-sync").BatchSlice[]>;
    /** plan 321 §3: a thread's categories as another device's record says, training as a local act would, in one unit */
    reconcileThread(r: import("./category-sync").ReconcileThread, sync?: SyncChange | null): Promise<import("./category-sync").ReconcileOutcome>;
  };

  /**
   * Plan 69: what the mailbox takes on this device, and removing this device's copy of old conversations (the
   * provider keeps its own: nothing here is sent to it).
   */
  storage: {
    /** the conversations above `after`, ascending, at most `limit`, as the report and removal read them */
    threads(after: number, limit: number): Promise<StorageThreadRow[]>;
    /**
     * One unit: re-reads these threads and keeps only those `removable()` passes now (their account synced and
     * signed in), then deletes at most `maxMessages` of their messages, oldest first (a thread's age holds until it
     * is gone). Expires the orphan grace of the attachments it unpinned (only those), for collect().
     */
    remove(r: StorageRemove): Promise<StorageRemoval>;
    /** one bounded cleanup unit of an expired orphan attachment (any account); false: none left */
    collect(now: number): Promise<boolean>;
    /** what the database takes, measured (null: the store can't tell); `free`: pages it reuses for new mail */
    footprint(): Promise<{ bytes: number; free: number } | null>;
    /**
     * Gives up to `pages` free pages back to the disk; `more` while some remain. A store that can't do it now
     * says whether it will the next time it opens (`onRestart`, then also in footprint's report).
     */
    compact(pages: number): Promise<{ more: boolean; onRestart: boolean }>;
    /** a compaction waits for the next open */
    compactPending(): Promise<boolean>;
  };

  /** Plan 63: received mail similar to some threads (same sender, sender + subject, domain or list), for archive, trash and spam. */
  similar: {
    /** what the threads' root inbound messages share (≤ 200 read), with eligible counts; targets still in place count too */
    offers(threadIds: readonly number[], action: SimilarTarget): Promise<SimilarOffers>;
    /** plan 80: the same shared scopes, not counted (the sender's display name with them) */
    scopes(threadIds: readonly number[]): Promise<{ senderName: string | null; scopes: SimilarScope[] }>;
    /**
     * One page of what a sweep acts on, examining at most `limit` of the scope's messages from
     * `cursor` (this store's own token from the last page's `next`; null: from the start, and the
     * targets still in place join). Ids are threads in place, not starred or replied unless targeted.
     */
    resolvePage(scope: SimilarScope, action: SimilarTarget, targets: readonly number[], cursor: number | null, limit: number): Promise<SimilarPage>;
    /** plan 90: each thread's root inbound message (what sender and subject rules decide on) */
    roots(threadIds: readonly number[]): Promise<number[]>;
    /** plan 91: every thread is known not to be from a person (its facts computed: person = 0, never still unknown) */
    automated(threadIds: readonly number[]): Promise<boolean>;
    /** which of these threads the user values now (starred, or with a message they sent): a sweep re-reads it per slice */
    kept(threadIds: readonly number[]): Promise<number[]>;
  };

  categorize: {
    quickActions(categoryId: number, threadIds: readonly number[], model: CategorizerModel | null): Promise<QuickActions>;
    countScope(categoryId: number, scope: CategorizeScope, now: number): Promise<{ count: number; capped: boolean }>;
    /** the scope's threads, fixed once (filing changes the scope's own "not yet filed" predicate) */
    resolveScope(categoryId: number, scope: CategorizeScope, now: number, limit?: number): Promise<number[]>;
    predict(threadId: number, model: CategorizerModel, mode: AutoCategorize, now: number): Promise<Prediction[]>;
    /** inAllInbox (plan 323): only threads of accounts in the all-accounts Inbox (To sort's list); its counts always are */
    /** `accounts` (plan 326): a space's To sort, its accounts' (wins over inAllInbox: the space names them) */
    pendingSuggestions(o: { categoryId?: number; threadId?: number; limit: number; inAllInbox?: boolean; accounts?: readonly number[] }): Promise<PendingSuggestion[]>;
    reject(threadId: number, categoryId: number, now: number, sync?: SyncChange | null): Promise<ModelDelta[]>;
    stats(): Promise<CategoryModelStats[]>;
    // model upkeep
    loadSnapshot(): Promise<{ snapshot: { featuresV: number; builtAt: number; fingerprint: string; blob: Uint8Array } | null; fingerprint: string }>;
    saveSnapshot(s: { featuresV: number; builtAt: number; blob: Uint8Array }): Promise<void>;
    /** plan 325: a full re-check is owed: no saved model may be adopted until one ends (a quit midway rebuilds next start) */
    dropSnapshot(): Promise<void>;
    backfillExamples(limit: number): Promise<number>;
    examples(): Promise<TrainExample[]>;
    examplesPage(after: ExampleKey | null, limit: number): Promise<{ example: TrainExample; key: ExampleKey }[]>;
    backgroundCandidates(now: number): Promise<number[]>;
    threadFeatures(threadIds: readonly number[]): Promise<Map<number, ThreadFeatureSet>>;
    backfillCandidates(now: number): Promise<number[]>;
    suggestBackfill(r: { threadIds: readonly number[]; now: number; mode: AutoCategorize; model: CategorizerModel }): Promise<{ touched: number[] }>;
    /** plan 325: a category's pending suggestions after `after`, oldest first (an index seek per page) */
    suggestionKeys(o: { categoryId: number; after: SuggestionKey | null; limit: number }): Promise<SuggestionKey[]>;
    /**
     * Plan 325: each still-pending suggestion looked at again with the model and the vetoes of now. What they no longer
     * support is withdrawn; the rest keep their row and `at` (Review's order), `p` and reasons refreshed. Never adds
     * or files. The AI's suggestions are only checked against the vetoes. `withdrawn`: the threads that lost one;
     * `refreshed`: those whose reasons or whole-percent score changed (the reader shows them).
     */
    recheckSuggestions(r: {
      pairs: readonly { threadId: number; categoryId: number }[];
      now: number;
      mode: AutoCategorize;
      model: CategorizerModel;
      /** asked inside the command, before anything is read or written: false (the model was replaced) → `stale`, nothing done */
      valid?: () => boolean;
      /** only the rows whose root sender has one of these model keys (`senderHash`): a "no" re-checks its sender's at once */
      senders?: readonly number[];
    }): Promise<{ withdrawn: number[]; refreshed: number[]; stale?: boolean }>;
    matureDecisions(now: number): Promise<number>;
    /** the AI assist may look at it: a new-mail-like thread nobody decided on */
    aiCandidate(threadId: number): Promise<boolean>;
    vetoes(threadId: number, sender: string, categoryIds: readonly number[], now: number): Promise<Map<number, Vetoes>>;
    /** records the AI's suggestion if the thread is still undecided and nothing vetoes it now */
    recordAiSuggestion(s: { threadId: number; categoryId: number; p: number; explain: Reason[]; sender: string; encoded: Uint32Array; model: CategorizerModel; now: number }): Promise<boolean>;
    /**
     * Plan 134: files the thread as the engine would (auto, never trains, a removal is a revert) if every rule still
     * holds in this transaction. A category with auto-apply off, too few examples, a paused valve, hidden from the Inbox
     * or forwarding gets a suggestion instead; a veto or a thread someone decided on gets nothing.
     */
    recordAiFiling(f: { threadId: number; categoryId: number; p: number; explain: Reason[]; suggestExplain: Reason[]; sender: string; encoded: Uint32Array; model: CategorizerModel; now: number }): Promise<{ outcome: import("./types").AiFilingOutcome; deltas: ModelDelta[] }>;
    /**
     * Plan 134: every category, most recently used first, with its newest threads the user placed by hand, accepted or
     * bulk-added. Plan 211: `excludeAccounts`' threads are never samples (the AI may not read them).
     */
    categoryEvidence(o: { perCategory: number; limit: number; excludeAccounts?: readonly number[] }): Promise<import("./types").CategoryEvidence[]>;
  };

  accounts: {
    list(): Promise<Account[]>;
    get(id: number): Promise<Account | null>;
    config<T>(id: number): Promise<{ config: T; secretRef: string | null } | null>;
    stamp(id: number): Promise<{ id: number; email: string; createdAt: number } | null>;
    /** the account, its first secret and (optionally) the owner claim commit together */
    create(a: {
      kind: AccountKind;
      email: string;
      displayName: string;
      color: string;
      providerConfig?: unknown;
      /** stored as account:<id>:<key> */
      secret?: { key: string; blob: Uint8Array };
      ownerClaim?: Omit<OwnerClaim, "accountId" | "email">;
      now: number;
    }): Promise<{ account: Account; claimed: boolean }>;
    /**
     * name and color in their columns; sender name, signature and sync window in the provider config, in one unit. `sync`
     * (plan 348): the records layer's write for it, in the same unit, when the account is there
     */
    changeSender(id: number, change: import("./sender").SenderChange): Promise<void>;
    update(id: number, patch: AccountPatch, sync?: SyncChange | null): Promise<Account | null>;
    /** plan 169: positions in the given order, in one unit; accounts it leaves out keep their order after those */
    reorder(ids: readonly number[]): Promise<Account[]>;
    /** the account, its mail and its secrets; the owner row survives with account_id cleared */
    remove(id: number): Promise<void>;
    setSyncState(id: number, patch: Partial<AccountSyncState>): Promise<void>;
    setProviderConfig(id: number, config: unknown): Promise<void>;
    /** Explicit browser consent: conditional pin admission without a durable token. */
    admitOAuth(stamp: { id: number; email: string; createdAt: number }, admission: OAuthAdmission): Promise<boolean>;
    /** the provider's sync cursor, merged into the latest stored config in one unit (preferences beside it are kept) */
    setCursor(id: number, cursor: unknown, check?: () => void): Promise<void>;
  };

  owner: {
    get(): Promise<OwnerIdentity | null>;
    /**
     * Moves ownership and its exact credential atomically. eligible is a synchronous, pure predicate
     * evaluated inside the command before any mutation; false leaves owner/history/secret unchanged.
     * A thrown predicate aborts the command. It must not start async work or mutate store state.
     */
    change(c: OwnerDecision & { eligible?: () => boolean }): Promise<boolean>;
    /** Read-only atomic confirmation of the resulting owner, proof, credential bytes and account stamp. */
    confirm(c: OwnerDecision): Promise<boolean>;
  };

  drafts: {
    /** null: `id` no longer exists (sent or deleted); a stale baseRevision inserts a new draft instead of overwriting */
    save(d: DraftInput, now: number): Promise<DraftRow | null>;
    /** `unscheduled`: omit drafts scheduled to send, in the same store read snapshot (plan 94, 562). */
    list(options?: { unscheduled?: boolean }): Promise<DraftRow[]>;
    /** Drafts belonging to `threadId` after orphan normalization, newest first (plan 562). */
    listForThread(threadId: number, options?: { unscheduled?: boolean }): Promise<DraftRow[]>;
    sourceContext(messageId: number): Promise<{ threadId: number; accountId: number } | null>;
    /**
     * The RPC boundary always supplies its immutable generation; internal maintenance may delete by numeric id. Plan 299:
     * with a revision too, only while the draft is at that revision (STALE `draftChanged` otherwise).
     */
    delete(id: number, generation?: string, revision?: number): Promise<void>;
    /** a message's Message-ID (what a draft answers or forwards, portably, in an export) */
    messageRef(messageId: number): Promise<string | null>;
    /** the newest message of an account with that Message-ID (any case, with or without <>), for an import */
    findMessage(accountId: number, rfcMessageId: string): Promise<{ id: number; threadId: number } | null>;
  };

  /** Plan 201: links to emails name a message by its canonical Message-ID (`@terno/core` mail-link). */
  links: {
    /** the messages with that Message-ID (any form) in every account, first stored first, at most LINK_COPIES_MAX */
    find(rfcMessageId: string): Promise<{ id: number; threadId: number; accountId: number; spam: boolean; trash: boolean }[]>;
    /**
     * each conversation's link: its newest message with a Message-ID (no drafts) outside Spam and Trash; one in Spam or
     * Trash only when the whole conversation is there (a mixed one never links to what its summary leaves out); a
     * conversation with none is left out
     */
    newest(threadIds: readonly number[]): Promise<Map<number, string>>;
  };

  /** Private fixed-key cooldown ledger; never included in ProviderStore or preferences. */
  providerCooldown: ProviderCooldownStore;

  /** plan 282 */
  putAway: import("./put-away").PutAwayStore;

  /** plan 464 */
  invitations: import("./invitations").InvitationStore;

  /** plan 475: the calendar (empty until Calendar is turned on) */
  calendar: import("./calendar").CalendarStore;

  settings: {
    get<T>(key: string, fallback: T): Promise<T>;
    set(key: string, value: unknown): Promise<void>;
    /**
     * read-modify-write in one unit; `fn` is pure and may throw to abort. `sync` (plan 348): the records layer's write for
     * it, in the same unit (not written when `fn` throws)
     */
    update<T, R>(key: string, fallback: T, fn: (current: T) => { value: T; result: R }, sync?: SyncChange | null): Promise<R>;
  };

  secrets: {
    /** every stored secret's name, sorted */
    names(): Promise<string[]>;
    get(name: string): Promise<Uint8Array | null>;
    has(name: string): Promise<boolean>;
    put(name: string, blob: Uint8Array): Promise<void>;
    /** Exact byte CAS, never an upsert. Optional mailbox stamp is checked atomically; equal bytes assert ownership without rewriting. */
    replace(name: string, expectedBlob: Uint8Array, nextBlob: Uint8Array, accountStamp?: { id: number; email: string; createdAt: number }): Promise<boolean>;
    /** Explicit verified flow only: stamp and exact expected secret are one transaction. */
    commit(intent: SecretIntent, stamp: { id: number; email: string; createdAt: number }): Promise<boolean>;
    delete(name: string): Promise<void>;
    /** Plan 293: deletes `name` only while it holds exactly `expectedBlob` (a compare-and-delete); true when it did. */
    remove(name: string, expectedBlob: Uint8Array): Promise<boolean>;
  };

  learning: {
    actionsSince(since: number): Promise<{ action: UserActionKind; fromEmail: string; fromDomain: string; listId: string | null; at: number }[]>;
    /** dismissed proposals and keys that already have a learned filter */
    excludedKeys(): Promise<Set<string>>;
    /** plan 348: the dismissed proposals, each with when (what a first join of `offerDismissed` reads) */
    dismissed(): Promise<{ key: string; at: number }[]>;
    /** `sync` (plan 348): the records layer's write for it, in the same transaction */
    dismiss(key: string, now: number, sync?: SyncChange | null): Promise<void>;
  };

  /**
   * Plan 17's thread facts: the backfill of mail stored before them, and of
   * threads requeued since. Each call is ONE unit of work and does at most
   * `limit` message ids (while it collects your addresses) or threads.
   */
  facts: {
    backfill(o: { limit: number }): Promise<{ phase: "senders" | "threads" | "rescan" | "done"; processed: number; more: boolean; next?: "senders" | "threads" }>;
    /** nothing is pending (cheap: what a wake checks first) */
    idle(): Promise<boolean>;
    /**
     * Plan 278: your word on who is a person (at most `PERSON_RULES_MAX` senders, newest first). Each change is one command:
     * the rule and the sender's threads' facts, recomputed inline when few (`threadIds`), else by the facts' sender job
     */
    rules: {
      list(): Promise<PersonRule[]>;
      /** `sync` (plan 348): the records layer's write for it, in the same transaction, when the rule changed */
      set(r: Omit<PersonRule, "key">, sync?: SyncChange | null): Promise<PersonRuleSet>;
      /** `id`: only that entry */
      remove(key: string, id?: string, sync?: SyncChange | null): Promise<PersonRuleChange & { removed: PersonRule | null }>;
      /**
       * An exact Undo: the sender's rule becomes `to` (none when null) only while it's still `expect` (an entry's id, or none),
       * so a later change from another window stays. Past the cap if it must
       */
      restore(key: string, expect: string | null, to: PersonRule | null, sync?: SyncChange | null): Promise<PersonRuleChange & { restored: boolean }>;
    };
  };

  /**
   * Plan 86: the Gmail tabs of mail stored before them (each message's
   * category, then each Inbox thread's tab), in slices of at most `limit`
   * message ids or threads. Resumes where it stopped; done once.
   */
  tabs: {
    backfill(o: { limit: number }): Promise<{ processed: number; more: boolean }>;
    idle(): Promise<boolean>;
  };

  providerStore(accountId: number): ProviderStore;

  /** test-only, required: plain rows for oracles and property tests */
  debug: {
    snapshot(): Promise<StoreSnapshot>;
    /** internal consistency (FTS5: integrity-check against the content) */
    verify(): Promise<void>;
    /** plan 17: back to the state right after the facts migration (no facts, no correspondents, the backfill from its start) */
    resetFacts(): Promise<void>;
    /** plan 278: the facts as if computed with this version of who is a person (what an upgrade from an older one finds) */
    stampRules(version: number): Promise<void>;
  };

  /** development hosts and tests */
  dev: {
    /** loads a mock dataset into an empty store (deterministic) */
    seed(data: unknown, options: { now?: number; learningSignals?: boolean; /** plan 292: whose mail the learning example archived (default the fixture's Morning Brew) */ learningSender?: string; categorizeRate?: number }): Promise<{ accountIds: number[]; categoryIds: number[]; messageCount: number; threadCount: number }>;
  };
}
