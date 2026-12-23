import type { IncomingReadAdmission } from "./incoming";
import type { IncomingProcessor } from "./incoming-processing";
import { textRef, type Account, type AccountSyncState, type Address, type TextRef } from "@terno/core";
import type { Localized } from "@terno/i18n";
import type { FlagUpdate, IncomingMessage, ProviderFolder, ProviderStore } from "@terno/store";

export type { FlagUpdate } from "@terno/store";

export interface SendPayload {
  replyTo?: string;
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  text: string;
  /** plan 16: the text/html alternative (a rich draft); absent: a single text/plain part, as before */
  html?: string;
  /**
   * plan 464: an iTIP REPLY (RFC 6047 §2.4), the last alternative beside the text: `text/calendar; method=REPLY`. The
   * backend builds it from its own copy of the invitation (`invitations.answer`), never from what a renderer sends.
   * Plan 475 stage 6: an organizer's REQUEST or CANCEL the same way, built from the stored event (`calendar.tellGuests`).
   */
  calendar?: { method: "REPLY" | "REQUEST" | "CANCEL"; ics: string };
  /** Persisted as immutable refs; dispatch resolves dataBase64 before submission. */
  attachments?: (import("@terno/core").AttachmentRef & { dataBase64?: string })[];
  /** RFC Message-ID we generated, without angle brackets */
  messageId: string;
  inReplyTo: string | null;
  references: string[];
  providerThreadId: string | null;
}

export interface ProviderOp {
  id: string;
  kind: string;
  target: { messageIds?: number[] };
  payload: unknown;
  requestRun?: RequestRun;
  submissionAccepted?(): void;
  recipientOutcomes?(outcomes: import("./smtp").RecipientOutcome[]): void;
  submissionWarning?(warning: Localized | undefined): void;
  recovery?: { raw: Uint8Array; envelope: { from: string; to: string[] } };
  beforeSubmission?(): Promise<void>;
  sentCopy?: import("./sent-copy").SentCopyHooks;
  sentCopyRequested?: boolean;
}

export type HttpRequestContext =
  | { readonly endpoint: "gmail-api"; readonly purpose: "mail" | "identity-proof" }
  | { readonly endpoint: "oauth-token"; readonly purpose: "refresh" | "authorization-code" }
  | { readonly endpoint: "google-userinfo"; readonly purpose: "identity-proof" }
  // plan 259: Outlook's Graph API, Microsoft's token endpoint and its identity read (/me)
  | { readonly endpoint: "graph-api"; readonly purpose: "mail" | "identity-proof" }
  | { readonly endpoint: "microsoft-token"; readonly purpose: "refresh" | "authorization-code" }
  | { readonly endpoint: "microsoft-identity"; readonly purpose: "identity-proof" }
  | { readonly endpoint: "unknown"; readonly purpose: "unknown" };

export type BoundedHttpHeader =
  | { readonly kind: "not-visible" }
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "too-long" };

export type HttpReceipt =
  | { readonly source: "date-now"; readonly kind: "wall"; readonly wallMs: number }
  | { readonly source: "date-now"; readonly kind: "invalid" };

export interface HttpResponseEvidence {
  readonly source: "http-response";
  readonly request: HttpRequestContext;
  readonly status: number;
  readonly quotaScope: "unknown";
  readonly received: HttpReceipt;
  readonly retryAfter: BoundedHttpHeader;
  readonly serverDate: BoundedHttpHeader;
}

/**
 * retryable: transient (network, 5xx, 429) → backoff and retry.
 * ambiguous: the outcome is unknown (e.g. connection lost after SMTP DATA) → never retried.
 * network: the server couldn't be reached at all (DNS, refused, reset, unreachable, timed out):
 * retryable, never ambiguous; ops wait for the network instead of spending attempts (plan 20).
 */
export class ProviderError extends Error {
  /** set when the message is a catalog message (L()): the renderer translates it */
  readonly i18n?: TextRef;
  /** Local evidence only: raw response fields must never enter error projections. */
  declare readonly httpResponse?: HttpResponseEvidence;
  /**
   * Plan 293: a saved secret couldn't be opened, and why (the keychain refused it, or it is still Única's). The
   * message is the same either way; this decides plan 264's local recheck.
   */
  secretFailure?: "keychain" | "legacy";
  constructor(
    message: string | Localized,
    readonly retryable: boolean,
    readonly ambiguous = false,
    readonly network = false,
    httpResponse?: HttpResponseEvidence,
  ) {
    super(typeof message === "string" ? message : message.message);
    this.name = "ProviderError";
    const i18n = textRef(message);
    if (i18n) this.i18n = i18n;
    if (httpResponse) Object.defineProperty(this, "httpResponse", { value: httpResponse });
  }

  /** the server couldn't be reached: retryable, and the network is the likely cause */
  static network(message: string | Localized): ProviderError {
    return new ProviderError(message, true, false, true);
  }

  /** set by deferred(): the server answered "later" (SMTP 4xx, a throttled IMAP command) */
  declare readonly deferred?: true;
  /** The server answered "not now": retried far longer than a fault (servers defer for minutes to hours). */
  static deferred(message: string | Localized): ProviderError {
    const error = new ProviderError(message, true);
    Object.defineProperty(error, "deferred", { value: true });
    return error;
  }

  /** transient (offline, 5xx, 429) or unknowable: the provider classified it, not our bug */
  get expected(): boolean {
    return this.retryable || this.ambiguous;
  }
}

/** The target has no proven IMAP identity; keep its intent parked until trusted evidence arrives. */
export class ProviderIdentityError extends ProviderError {
  constructor(message: string | Localized) { super(message, false); }
}

/**
 * The user has to sign in again (expired or revoked authorization). Ops
 * wait for it without spending attempts and resume when the account works
 * again (a successful sync, a reconnect).
 *
 * Plan 184, the contract for every provider kind: a refusal the user fixes by signing in again (a wrong or
 * changed password, an expired, revoked or under-scoped grant, a secret the keychain won't open) is this
 * error, and nothing else is (a temporary refusal is retryable; one a sign-in can't fix, such as an
 * administrator's block, is a plain ProviderError). Throw it from any method: the backend marks the account
 * as needing a sign-in wherever it came from. Work the provider does on its own (push, a Sent copy) that
 * swallows it reports it through `ProviderContext.refused`.
 */
export class ProviderAuthError extends ProviderError {
  /**
   * Plan 293 (CASA 2.2.1): the token endpoint said the grant itself is gone (OAuth's `invalid_grant`: revoked, expired,
   * a password change), so the refresh token that was refused is dead and goes. Never set for anything transient, nor
   * for a refusal that asks the user to act on a grant that may still be good (Microsoft's interaction_required).
   */
  readonly grantRejected: boolean;
  constructor(message: string | Localized, httpResponse?: HttpResponseEvidence, o: { grantRejected?: boolean; secretFailure?: "keychain" | "legacy" } = {}) {
    super(message, false, false, false, httpResponse);
    this.name = "ProviderAuthError";
    this.grantRejected = o.grantRejected === true;
    if (o.secretFailure) this.secretFailure = o.secretFailure;
  }

  override get expected(): boolean {
    return true;
  }
}

/** Where providers deliver synced data. The backend implements it (chunking, filters, events). */
/** plan 101: a pass's share of older mail; then another pass (new mail and its notices are never more than this behind) */
export const BACKFILL_CHUNK_MS = 30_000;

export interface SyncSink {
  captureRetry?: { locator: import("@terno/core").CaptureLocator; revision: number };
  blockCapture?(locator: import("@terno/core").CaptureLocator, reason: import("@terno/core").CaptureReason, revision: number): Promise<void>;
  retireCapture?(locator: import("@terno/core").CaptureLocator): Promise<void>;
  /**
   * `live` (plan 41): the server says these are new since the last cursor (Gmail's history, IMAP's
   * UIDs past a known uidnext), not a first sync, a resync or a re-fetch. Only live mail may notify.
   */
  ingest(messages: IncomingMessage[], o?: { live?: boolean }): Promise<void>;
  setBody(messageId: number, text: string | null, html: string | null, attachments?: import("@terno/store").IncomingAttachment[], capture?: { signal?: AbortSignal; bodyParts?: import("@terno/core").ExactBodyParts; preparedBodyTokens?: Uint16Array[]; captureUnavailable?: "size"; repair?: import("@terno/core").CaptureTicket }): Promise<void>;
  removeMessages(messageIds: number[]): Promise<void>;
  /** Applies provider state, preserving fields affected by queued/running local operations. */
  updateFlags(updates: FlagUpdate[], o?: { authoritative?: false }): Promise<void>;
  /** Sync window start (ms): only mail newer than this is downloaded initially. */
  windowStart: number;
  /** Effective configured window; stable across retries even as windowStart advances with the clock. */
  windowDays?: number;
  /**
   * Plan 101: older mail a widened window asks for (ms), downloaded after the pass's own work, a bounded chunk a
   * pass: `backfillMore()` asks for another pass soon, `backfillDone(request)` says the span is all here.
   */
  backfill?: import("@terno/core").BackfillRequest;
  backfillMore?(): void;
  /** plan 102: more of this account's sync remains (a first sync's next chunk): another pass soon */
  again?(): void;
  /**
   * Plan 176: a quick check (only to a provider with `quickChecks`): new mail and changes since the cursor, nothing
   * else. Repairs, flag snapshots, attachment captures, backfill and a first sync or catch-up wait for an ordinary
   * pass; one that can't go on from its cursor (history expired) asks for one with `again()` and stops.
   */
  quick?: true;
  /** plan 540: a phone's wake has seconds: the Inbox's newest text comes right after its new mail, before any other folder */
  brief?: true;
  /** plan 103: how far a first sync or a backfill has got (the host throttles what it writes) */
  progress?(progress: import("@terno/core").SyncProgress): void;
  backfillDone?(request: import("@terno/core").BackfillRequest): Promise<void>;
  /** Message ids with queued/running local operations; field protection is applied by updateFlags. */
  pendingMessageIds(): Promise<Set<number>>;
  setSyncState(patch: Partial<AccountSyncState>): Promise<void>;
  /**
   * plan 68: the account's own folders now (the store compares; an unchanged list writes nothing). The backend's sink
   * has it; a bare test sink may not. plan 107: `renamed`, renames made here that this list shows done and that the
   * backend hasn't followed (Codex code review round 15 #2: the provider's acknowledgement decides); `deleted`,
   * paths deleted here that this list shows done and that nothing announced yet (their answer was lost); `unproven`,
   * new keys of renames this pass retired whose carried rows no read proved (the new path read as another generation):
   * cleared and derived again from their places (Codex code review round 25 #1)
   */
  setFolders?(folders: readonly ProviderFolder[], renamed?: readonly FolderMove[], deleted?: readonly string[], unproven?: readonly string[]): Promise<void>;
  signal: AbortSignal;
}


export type MailAdmission = "background" | "send" | "reader";

export interface AccountRequests {
  generation(): number;
  check(request: HttpRequestContext, admission?: MailAdmission): void;
  request(descriptor: RequestDescriptor, input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response>;
  /** The host invokes read with a generation-fenced, shared proof starter. */
  prove(read: () => Promise<string>, admission?: MailAdmission): Promise<void>;
  tokenUnavailable(): void;
  accessAvailable(): void;
}

export interface ProviderContext {
  /** Give interactive work a turn after a page that produced no sliced effects. */
  yield?(): Promise<void>;
  /** Installed by BackendCore for every saved OAuth account (plan 259); standalone transports own their policy. */
  requests?: AccountRequests;
  /** One result from the shared refresh, qualified to its issuing credentials. */
  tokenResult?(generation: number, error?: ProviderAuthError): void | Promise<void>;
  /** A verified preflight response contradicted the sender on a queued Gmail message. */
  sendAsChanged?(list: import("@terno/core").SendAs[]): Promise<void>;
  /**
   * Plan 184: the account's sign-in was refused by work no caller sees fail (push, a Sent copy after SMTP
   * accepted). The backend marks the account as a thrown ProviderAuthError would; the provider keeps its own
   * outcome (push stops knocking, the copy is recorded as it ended).
   */
  refused?(error: ProviderAuthError): void;
  /** The backend owns durable flag observations and committed snapshot paging. */
  flagObservation?: true;
  /** Shared by this backend; standalone provider callers may retain their own read limit. */
  incoming?: IncomingReadAdmission;
  incomingProcessor?: Pick<IncomingProcessor, "run">;
  /** the provider's reads and IMAP identity (never the database itself) */
  store: ProviderStore;
  account: Account;
  config: Record<string, unknown>;
  getSecret(name: string): Promise<string | null>;
  setSecret(name: string, value: string): Promise<void>;
  /** Durable encrypted CAS for this lifetime/mailbox. False means missing or changed credentials; failures throw.
   * Equal plaintext asserts ownership without rewriting. After an uncertain commit, next→next can confirm it.
   * Success is checked again after persistence; a closed lifetime never publishes success.
   */
  replaceSecret(name: string, expectedPlaintext: string, nextPlaintext: string): Promise<boolean>;
  /** app-wide secrets (e.g. the Gmail OAuth client secret) */
  getAppSecret(name: string): Promise<string | null>;
  /** plans 99, 259: the OAuth client this account's refresh token belongs to (null: it isn't here any more) */
  oauthClient?(): Promise<{ clientId: string; clientSecret: string | null } | null>;
  /** persistent provider sync cursor (stored on the account) */
  loadCursor<T>(): Promise<T | null>;
  saveCursor(cursor: unknown, check?: () => void): Promise<void>;
  /** every HTTP request a provider makes goes through this (the backend's network policy, purpose "mail") */
  fetch: typeof fetch;
  /** plan 20: push stopped or came back (diagnostics; counts and durations only) */
  event?(code: "push.lost" | "push.restored", fields?: { durationMs?: number }): void;
  /** Plan 475: scopes beyond mail's that this account was granted (its calendar), and what a refresh proved. */
  oauthScopes?: OAuthScopeHooks;
}

/**
 * Plan 475: a refresh that asks for scopes beyond mail's (Microsoft names them in the request) and reports the grant it
 * got. A refusal with extras asked is retried with mail's alone, so a calendar consent withdrawn never signs mail out.
 */
export interface OAuthScopeHooks {
  /** the extra scopes to ask for now (empty: mail's only) */
  extra(): readonly string[];
  /** the scopes the token endpoint granted (absent from Google's refresh; Microsoft names them) */
  granted(scopes: readonly string[]): void;
}

/**
 * Plan 475: the account's access tokens, lent to work beside mail (the calendar) without owning the session: the mail
 * provider's lifetime (the account's) opens and closes it; a lender used after it closed throws AbortError.
 */
export interface TokenLender {
  token(run?: RequestRun, admission?: MailAdmission): Promise<string>;
  invalidate(token: string): void;
}

/** Plan 107: an account's own folders after a change, as its server lists them now. */
/**
 * Plan 107: a folder that moved (a rename). `stale`: the store's rows under `from` are another generation of that
 * path than the one that moved (made again since, nothing of the moved one cached): announced, never carried (Codex
 * code review round 8).
 */
export interface FolderMove {
  from: string;
  to: string;
  stale?: true;
}

export interface FolderChange {
  folders: ProviderFolder[];
  /** part of it didn't happen (a refusal midway): what to tell; `folders` and the keys say what did */
  partial?: ProviderError;
}

/** Plan 141: what a server search looks for, as Ask's plan validated it. */
export interface ProviderQuery {
  /** all of them */
  terms: string[];
  /** one of each group */
  anyOf?: string[][];
  from?: string;
  to?: string;
  subject?: string;
  /** ms */
  after?: number;
  before?: number;
  hasAttachment?: boolean;
}

/** One message a server found: only what it takes to fetch it and to put it in date order. */
export interface ProviderHit {
  id: string;
  /** ms */
  date: number;
  /** IMAP: where it is */
  place?: { mailbox: string; uidvalidity: number; uid: number };
}

/** Plan 351: an address's signature as its provider keeps it (Gmail's sendAs). */
export interface ProviderSignature {
  email: string;
  /** HTML as the provider gives it ("" for none) */
  html: string;
  /** the address the account signs in with */
  primary: boolean;
}

/**
 * Plan 320 §4.7 item 6: a hidden join message's place. `kind` is the connection kind; `id` the provider's own (Gmail's
 * message id; IMAP's `<mailbox>\n<uidvalidity>\n<uid>`; Graph's immutable id).
 */
export interface JoinPointer { kind: "gmail" | "imap" | "graph"; id: string }

/** Plan 320 §4.7 item 6: where a provider keeps the hidden join messages (`buildJoinMessage`'s bytes), out of sight. */
export interface JoinMailbox {
  /**
   * Writes buildJoinMessage's bytes into the hidden place; `kept(ptr)` is awaited as soon as the provider has an id and
   * before any second step (Gmail's trash), so a quit between them is finished by `hide`. null: no place to hide one
   * here (IMAP with no \Trash; Graph's reserved folder name taken by a folder that isn't hidden): the caller uses a code.
   */
  write(raw: Uint8Array, kept: (ptr: JoinPointer) => Promise<void>, signal: AbortSignal): Promise<JoinPointer | null>;
  /**
   * Graph only (plan 320, the real-mailbox run): when the newest message in the hidden folder arrived, or null. Terno's
   * sync never lists that folder, so a join written there by another device knocks by this look, once a pass at most.
   */
  newest?(signal: AbortSignal): Promise<number | null>;
  /** Makes sure a written message sits in its hidden place (Gmail: trashed); idempotent; gone already: fine. */
  hide(ptr: JoinPointer, signal: AbortSignal): Promise<void>;
  /**
   * The message's whole bytes as it sits in the hidden place now; null: gone, not there yet, or no longer in the hidden
   * place (Gmail: not TRASH-labelled or INBOX-labelled; IMAP: another UIDVALIDITY; Graph: not in the hidden folder).
   */
  read(ptr: JoinPointer, signal: AbortSignal): Promise<Uint8Array | null>;
  /**
   * Deletes it as far as the provider allows: Gmail leaves it trashed (Terno has no full-mail scope); IMAP STORE +FLAGS
   * (\Deleted) and UID EXPUNGE only with UIDPLUS, after checking UIDVALIDITY; Graph permanentDelete. Gone already: fine.
   */
  remove(ptr: JoinPointer, signal: AbortSignal): Promise<void>;
  /**
   * Removes join messages (the X-Terno-Join header, the account's own envelope) older than `before` found in the hidden
   * place; Gmail trashes any it finds untrashed. Bounded (a page or two).
   */
  sweep(before: number, signal: AbortSignal): Promise<void>;
}

export interface MailProvider {
  /** Device-owned, renewable notification leases. Provider credentials stay in this adapter. */
  mailPush?: {
    renew(input: { topic?: string; callback: string; route: string; subscription: string | null; signal: AbortSignal }): Promise<{ expires: number; subscription: string | null }>;
    remove?(subscription: string, signal: AbortSignal): Promise<void>;
  };
  /** Plan 475: the account's OAuth tokens for the calendar (absent: IMAP and the demo) */
  authorization?: TokenLender;
  /** Plan 320 §4.7 item 6: the hidden join messages' place (absent: this provider can't keep one; the join uses a code) */
  joinMailbox?: JoinMailbox;
  /** Plan 351: the signatures the provider keeps, read on a person's click (Gmail only: Graph and IMAP document none). */
  sendAs?(signal: AbortSignal): Promise<import("@terno/core").SendAs[]>;
  signatures?(input: { signal: AbortSignal }): Promise<ProviderSignature[]>;
  /**
   * Plan 141: asks the server, on a person's click, which older messages match. Reads no body and stores nothing.
   * `partial`: part of the mailbox wasn't searched (a deadline, a folder that refused).
   */
  search?(input: { queries: readonly ProviderQuery[]; before: number; limit: number; signal: AbortSignal }): Promise<{ hits: ProviderHit[]; partial: boolean }>;
  /** Plan 141: downloads these and ingests them as old mail (`live: false`). */
  fetchHits?(hits: readonly ProviderHit[], sink: SyncSink): Promise<void>;
  /** This provider can supply fresh authoritative evidence for all user-controlled flags. */
  flagSnapshots?: true;
  /** Envelopes describe a single location and cannot confirm all-location state. */
  flagSnapshotSource?: "locations";
  verify(): Promise<void>;
  sync(sink: SyncSink): Promise<void>;
  /**
   * Plan 267: the subject, sender and date of a message whose capture was refused (never stored), read on the user's
   * opening of the repairs list from the provider's own parse of its headers; undefined when it can't be read.
   */
  describe?(providerId: string, signal: AbortSignal): Promise<import("@terno/core").CaptureDetail | undefined>;
  /** Explicit cached-message body read; never enumerates mail or loads embedded resources. */
  readBody?(target: { id: number; providerMsgId: string }, signal: AbortSignal): Promise<{ parsed: import("./mime").ParsedMessage; release(): void } | null>;
  /**
   * Plan 272: the message's source as its server holds it (Show original), read on the user's click and stored nowhere;
   * at most MAX_INCOMING_MIME_BYTES (larger: a ProviderError). null: the server no longer has it. The provider holds its
   * read permits only while it reads: the bytes it returns are the caller's.
   */
  readOriginal?(target: { id: number; providerMsgId: string }, signal: AbortSignal): Promise<Uint8Array | null>;
  /** Plan 275: Focused Inbox's rule for one sender now (Outlook), read before an action changes it; null: none */
  senderOverride?(address: string, signal: AbortSignal): Promise<"focused" | "other" | null>;
  /**
   * Plan 68: after a pass that worked, the account's own folders when the provider keeps them apart from its
   * mail (Gmail's /labels: read when unknown, stale or met in the pass; otherwise nothing). IMAP lists them in sync.
   */
  folders?(sink: SyncSink): Promise<void>;
  /**
   * Executes a queued op. For `send`, returns the provider's id of the sent message when known.
   *
   * `send` is every message Terno sends: the composer's, a scheduled one (plan 94) and an automatic forward
   * (plan 116) all arrive here as the same SendPayload, files included, and nothing else is asked of a provider
   * for them. A new provider (Outlook) proves it in packages/backend/src/forwarding-delivery.int.test.ts:
   * add a harness for its server to DELIVERIES.
   */
  execute(op: ProviderOp): Promise<{ providerMsgId?: string; providerThreadId?: string; warning?: string | Localized } | void>;
  /**
   * Plan 392: whether the server holds a message with this Message-ID, one Terno made for a send whose outcome is
   * unknown: then it went. Gmail (any label, Spam and Trash too) and IMAP (Sent); Outlook documents no way to ask.
   * Throws when it can't tell; never a guess.
   */
  sentMessage?(messageId: string, signal: AbortSignal): Promise<boolean>;
  /** Deliberate copy-only recovery. Never submits a message to SMTP. */
  repairSentCopy?(input: { raw: Uint8Array; messageId: string; mailbox: string | null }, hooks: import("./sent-copy").SentCopyHooks): Promise<void>;
  /** Push notifications (IMAP IDLE). Calls onChange when a sync is worthwhile. */
  watch?(onChange: () => void): () => void;
  /**
   * Plan 176: the provider honours `SyncSink.quick`, and a quick pass with nothing new is one small request (Gmail:
   * one /history read, 2 of its 6,000 quota units a minute). Such an account is checked every 5 s for a minute after
   * a Terno window gains focus, since someone coming to Terno is often waiting for a code or a link. A provider with
   * push (`watch`) hears of new mail anyway and leaves it unset. A new provider without push (Outlook over Microsoft
   * Graph, whose change notifications need a public webhook) sets it once its quick pass is that cheap (Graph: a
   * delta query on the Inbox); until then it is only polled. docs/plans/176-quick-checks-on-focus.md.
   */
  readonly quickChecks?: true;
  /**
   * The network changed (plan 20): every socket the provider holds is presumed dead. Drop them
   * now without waiting on them; requests safe to repeat fail fast (retryable), a send in flight
   * is left alone; push reconnects at once.
   */
  reset?(): void;
  /**
   * Plan 387: the app left the screen (the phone): the host has stopped push (`watch`'s stop) first, so nothing
   * reconnects behind it; every other socket goes now, without LOGOUT (the system is about to freeze or kill them).
   * Nothing reconnects until something asks: a background check's pass, or the wake's `reset`.
   */
  suspend?(): void;
  /** plan 20: the sync tick asks push whether it still hears the server (a dead session reconnects) */
  heartbeat?(): void;
  /**
   * Plan 107: the account's own folders changed on its server (IMAP mailboxes, Gmail labels), checked against its
   * catalog first. `folders`: the account's list as stored, for a provider with no catalog of its own (the demo).
   * Each answers with the list as the server has it now; the host holds the account's sync and ops meanwhile.
   */
  createFolder?(input: { parent: string | null; name: string; folders: readonly ProviderFolder[] }): Promise<FolderChange & { key: string }>;
  /** Plan 107: its subfolders follow; `renamed`: where each went (Gmail: the same keys) */
  renameFolder?(input: { key: string; name: string; folders: readonly ProviderFolder[] }): Promise<FolderChange & { renamed: FolderMove[] }>;
  /** Plan 107: with its subfolders (IMAP: and their mail, which the next sync forgets here); `deleted`: the keys that went */
  deleteFolder?(input: { key: string; folders: readonly ProviderFolder[] }): Promise<FolderChange & { deleted: string[] }>;
  /**
   * Plan 107: the host has persisted what followed these deletions (their favorites went), so no pass announces them
   * again. Called only after that write: a change that failed before it (a LIST after the DELETE) leaves them for the
   * pass that shows them gone (Codex code review round 13 #1).
   */
  deletionsFollowed?(deleted: readonly string[]): Promise<void>;
  /**
   * Plan 107: the host has stored and announced these moves and followed them (favorites), so a pass never holds them
   * back. Called only after that write: a change that failed before it (a LIST after the RENAME) leaves them for a
   * pass to settle (Codex code review round 14 #1).
   */
  renamesFollowed?(renamed: readonly FolderMove[]): Promise<void>;
  close(): Promise<void>;
}

export interface ImapAccountConfig {
  imap: { host: string; port: number; secure: boolean; user: string };
  smtp: { host: string; port: number; secure: boolean; user: string };
  senderName: string;
  /** whether to APPEND sent mail to the Sent folder (most generic IMAP servers need it) */
  appendToSent: boolean;
  /** plan 392: the server was seen putting sent mail in Sent itself: a send looks for that copy longer before appending */
  sentFiledByServer?: boolean;
}

export interface GmailAccountConfig {
  /** Verified on explicit consent only; never inferred from the mailbox. */
  googleSubject?: string;
  /** plan 99: the OAuth client that issued the refresh token (it works with no other) */
  googleClientId?: string;
  senderName: string;
}

export interface GmailConnectResult {
  email: string;
  name: string;
  refreshToken: string | null;
  /** OpenID subject: Google's stable id for the person (evidence for owner identity) */
  sub: string | null;
  emailVerified: boolean;
  /** effective grant; omitted token-response scope means the originally requested scopes */
  grantedScopes?: string[];
  /** plan 320: the sign-in's ID token, for Terno's server to check Pro by (never stored) */
  idToken?: string;
}

/** Plan 259: an Outlook account over Microsoft Graph. */
export interface OutlookAccountConfig {
  senderName: string;
  /** `<tid>:<oid>` from the id_token: Microsoft's stable id for the person in their tenant (owner evidence, admission) */
  microsoftSubject: string;
  /** the app registration that issued the refresh token (it works with no other) */
  microsoftClientId: string;
  /** a personal Microsoft account (the consumer tenant) or a work or school one */
  tenant: MicrosoftTenant;
  /**
   * Plan 259 stage 2b: the id_token's `preferred_username`, the name the person signs in with (a work account's can
   * differ from its mailbox address): pre-filled when signing in again. Mutable, so a hint only, never identity.
   */
  microsoftUsername?: string;
}

export type MicrosoftTenant = "consumers" | "organizations";

export interface MicrosoftConnectResult {
  /** the mailbox: Graph's `mail`, else the user principal name (personal accounts often have no `mail`) */
  email: string;
  name: string;
  /** with offline_access Microsoft always issues one, and it rotates on every refresh */
  refreshToken: string;
  /** `<tid>:<oid>` */
  subject: string;
  tenant: MicrosoftTenant;
  /** effective grant; an omitted token-response scope means the requested scopes */
  grantedScopes: string[];
  /** plan 320: the sign-in's ID token, for Terno's server to check Pro by (never stored) */
  idToken?: string;
  /** the id_token's `preferred_username` (a sign-in hint: OutlookAccountConfig.microsoftUsername) */
  username?: string;
}

export interface MicrosoftConnectOptions {
  clientId: string;
  openExternal: (url: string) => Promise<void>;
  signal?: AbortSignal;
  /** the backend's network-policy fetch (purpose "mail") */
  fetch: typeof fetch;
  /** pre-fills the account on Microsoft's sign-in page (signing an account in again) */
  loginHint?: string;
  /** the cooldown ledger's admission for the code exchange and the identity reads (as Gmail's `google`): review round 3 */
  requests?: Pick<AccountRequests, "request">;
  /** plan 320: Terno's one-time value for this sign-in, so its ID token proves this install's own sign-in to Terno */
  nonce?: string;
  /** plan 475: ask for the calendar too (MICROSOFT_CALENDAR_SCOPES), only when connecting it or keeping it connected */
  calendar?: boolean;
}

/** The web's Gmail sign-in: short-lived access tokens from Google's token model, kept in memory. */
export interface GmailTokenBroker {
  /** whose mailbox the token opens (Gmail profile + OpenID userinfo) */
  inspect(accessToken: string, netFetch: typeof fetch, options?: { signal?: AbortSignal; timeoutMs?: number; google?: Pick<AccountRequests, "request"> }): Promise<Omit<GmailConnectResult, "refreshToken">>;
  /** hands the token to that account's provider until it expires */
  set(accountId: number, accessToken: string, expiresAt: number): void;
  /** release the removed account's in-memory credential */
  forget?(accountId: number): void;
}

export interface GmailRenewalProof {
  readonly scopeSource: "refresh-response" | "resource-proof";
  readonly grantedScopes?: readonly string[];
  readonly refreshToken: string;
  readonly expiresAt: number;
  /** Uses this forced refresh's access, never a cached or newly consented token. */
  inspect(signal?: AbortSignal): Promise<Omit<GmailConnectResult, "refreshToken">>;
}

export interface GmailRenewalOptions {
  clientId: string;
  clientSecret: string | null;
  refreshToken: string;
  fetch: typeof fetch;
  signal?: AbortSignal;
}

export interface ProviderRegistry {
  /** Socket hosts only. Used with an independent, verified sending address. */
  smtp?: import("./imap-runtime").ImapRuntime["smtp"]["send"];
  /** demo registries never verify anything, so they never establish an owner */
  readonly kind?: "demo";
  /** web: Gmail connects through the page's Google sign-in instead of connectGmail */
  readonly gmailTokens?: GmailTokenBroker;
  create(ctx: ProviderContext): MailProvider;
  verifyImap(config: ImapAccountConfig, password: string): Promise<void>;
  connectGmail(options: { clientId: string; clientSecret: string | null; openExternal: (url: string) => Promise<void>; signal?: AbortSignal; fetch: typeof fetch; google?: Pick<AccountRequests, "request">; loginHint?: string; calendar?: boolean; allowOmittedRefreshToken?: boolean }): Promise<GmailConnectResult>;
  /** Cold proof is optional: custom registries without it must refuse omitted renewal credentials. */
  beginGmailRenewal?(options: GmailRenewalOptions): Promise<GmailRenewalProof>;
  /** plan 125: withdraw a removed account's Google grant (desktop only: the endpoint has no CORS; absent in test and
   * demo registries, which never try) */
  revokeGoogle?(token: string, netFetch: typeof fetch, signal: AbortSignal): Promise<"revoked" | "failed">;
  /**
   * Plan 259: Microsoft's installed-app sign-in (desktop only: the loopback; absent in test and demo registries, and
   * the web's refuses it). Microsoft has no endpoint that withdraws one app's grant, so there is no revoke beside it.
   */
  connectMicrosoft?(options: MicrosoftConnectOptions): Promise<MicrosoftConnectResult>;
}

export interface RequestRun { markDispatched(): void; markSubmissionDispatched?(): void }
export interface RequestDescriptor {
  readonly admission?: MailAdmission;
  readonly request: HttpRequestContext;
  readonly run?: RequestRun;
  readonly generation?: number;
  /** Host-owned synchronous status capture; no I/O, throw or await. */
  /** Gmail hands back one bounded-body classification; the ticket stays owned until settlement. */
  readonly onForbidden?: (settle: (kind: "quota" | "policy" | "none", policyError?: ProviderError) => Promise<void>) => void;
  /**
   * Plan 259: a JSON batch (Graph's `$batch`). Its 200 says nothing of the requests inside, any of which may be throttled
   * ("it fails with a status of 429": learn.microsoft.com/graph/json-batching). The ticket stays owned until the reader
   * settles: with a throttled sub-response's observation (recorded as a top-level 429 is), or none.
   */
  readonly onBatch?: (settle: (throttled?: Observation429) => Promise<void>) => void;
  readonly onHeaders?: (status: number, evidence?: HttpResponseEvidence) => void;
}
export interface Observation429 {
  readonly received: HttpReceipt;
  readonly minimum: import("./retry-after-deadline").RetryMinimum;
}
export interface RequestTicket {
  readonly request: HttpRequestContext;
  dispatch(transport: () => Promise<Response>): Promise<Response>;
  headers429(observation: Observation429): Promise<"committed" | "unconfirmed">;
  headers(status: number): void;
  release(): void;
}
export interface ProviderRequests {
  check(descriptor: RequestDescriptor): void;
  reserve(descriptor: RequestDescriptor): RequestTicket;
  accessAvailable(): void;
  tokenUnavailable(): void;
  close(): void;
}
