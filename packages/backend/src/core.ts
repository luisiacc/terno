import { senderOf } from "@terno/store";
import { isNativeRef } from "@terno/core";
import { NativeSenders, SenderPaused } from "./native-senders";
import { AccountStatus, type StatusAuthority } from "./account-status";
import { observeRefusals } from "./refusals";
import { captureLocator, forwardOfTarget, handoffOfTarget } from "@terno/store";
import { ProviderCooldown } from "./provider-cooldown";
import { savedAccountRequests, type SavedAccountRequests } from "./account-requests";
import { CLASSIFY_SENDER, UNCLASSIFY_SENDER, copyOpAdmission, OAUTH_SERVICES, rejectedRecipients, type CooldownStamp, type KindAdmission, type OAuthServices, type OpAdmission, type OpPark } from "@terno/store";
import { prepareCopyWire, readCopyWire } from "./sent-copy";
import type { PendingGmailRenewal } from "./identity";
import type { AiTasks } from "@terno/ai";
import { isAccountKind, isOAuthKind, hasRecipient, syncFacts, signInMethod, accessAllows, aiFeaturesAvailable, AGENT_METHODS, ruleAwaitsBody, agentRefusal, agentsMaySend, asciiEmail, canonicalAuthored, decodeText, encodeText, messageOf, aiCanRun, managedRuns, textRef, type Account, type SendAs, type AccountKind, type OAuthKind, type AccountPrefs, type DevAiKeys, type FavoriteFolder, type FavoriteFoldersSnapshot, type Space, type SpaceEditError, type SpacesSnapshot, type AccountSyncState, type SyncProgress, type OpState, type ThreadAction, type DevicesState, type ForwardSyncState } from "@terno/core";
import { breadcrumb, captureError, log, type FieldValueOf } from "@terno/core/diag";
import { RpcError, RpcServer, type AppSettings, type CallContext, type HostInfo, type MethodName, type OpInfo, type ResultOf, type SyncDetails, type Transport } from "@terno/core/rpc";
import { hasKey, L } from "@terno/i18n";
import { AWAITING_AUTH, FlagObservationError, isFolderOp, oneFolderPerMessage, operationFlagFields, type FlagObservation, type ClassifierInput, type ForwardFiling, type IncomingMessage, type MailStore, type OpRow, type Platform, type ProviderStore } from "@terno/store";
import type { ImapAccountConfig, SentCopyHooks } from "@terno/mail";
import { IncomingPipeline, throttled, ProviderIdentityError, ProviderCooldownError, ProviderAuthError, ProviderError, RequestNotDispatchedError, type IncomingProcessor, type MailProvider, type ProviderRegistry, type RequestDescriptor, type MailAdmission, type SendPayload, type SyncSink } from "@terno/mail/portable";
import { Autocomplete, DESKTOP_AUTOCOMPLETE_PEAK, DESKTOP_CONTACT_CAPS, WEB_AUTOCOMPLETE_PEAK, WEB_CONTACT_CAPS, type OwnAddress } from "@terno/store/autocomplete";
import { AiService, defaultAiFactory, type AiFactory } from "./ai-service";
import { ProService } from "./cloud/pro";
import type { ProAccess } from "./pro/types";
import type { TrustedKey } from "@terno/cloud-protocol";
import { Connectivity, type ConnectivityOptions, type NetReason } from "./connectivity";
import { SyncTrace } from "./sync-trace";
import { QUICK_CHECK_EVERY_MS, QuickChecks, type QuickCheckOptions } from "./quick-checks";
import { AgentSearches } from "./agent-searches";
import { AGENT_ARRIVALS_MAX, AgentMailWaits, AgentWaitBusyError, type AgentWaitMatch, type AgentWaitResult } from "./agent-mail-waits";
import { CodeWatch } from "./code-watch";
import { AiAssist } from "./ai-assist";
import { upgradeChecks } from "./account-checks";
import { AccountGate, type GateChange } from "./account-gate";
import { ActionsService } from "./actions";
import { ReplyService } from "./replies";
import { PeopleService } from "./people";
import { TodayService } from "./today";
import { AskService } from "./ask";
import { TaskService } from "./ask-task";
import { FollowupWorker } from "./followups";
import { ItemPublication } from "./item-publication";
import { DatedWorker } from "./dated";
import { DatedMutes } from "./dated-mutes";
import { ShownSenders } from "./shown-senders";
import { PersonRules } from "./person-rules";
import { WhatMattersWords } from "./preferences";
import { SummaryWorker } from "./summaries";
import { WritingService } from "./writing";
import { SignatureBook } from "./signatures";
import { Attention, type AttentionHost, type PassArrivals } from "./attention";
import { AlertedPhone, PhoneAlerts, type AlertName, type AlertSearch, type PhoneNoticePort } from "./sync/alerts";
import { FrontGate } from "./front-gate";
import { LeftForNextWake, WakeReading } from "./wake-reading";
import { assertGmailSendable, hydrateSendAttachments } from "./attachments";
import { Categorizer } from "./categorizer";
import { FactsBackfill } from "./facts";
import { Reminders } from "./reminders";
import { Pins } from "./pins";
import { RoutesBackfill, TabsBackfill } from "./tabs";
import { ScheduledSends, type ComposeSendParams } from "./scheduled";
import { ScheduledSync } from "./sync/scheduled-sync";
import { Forwarding } from "./forwarding";
import { Invitations } from "./invitations";
import { Scheduling } from "./scheduling";
import { SchedulingAi } from "./scheduling-ai";
import { CalendarService } from "./calendar/service";
import { CalendarSync } from "./sync/kinds/calendar";
import { googleAdapter } from "./calendar/google-sync";
import { graphAdapter } from "./calendar/graph-sync";
import { ForwardHomes } from "./sync/homes";
import { ForwardTakeover } from "./sync/takeover";
import { createHandlers } from "./handlers";
import { forgetOwnGoogleClient, oauthClientFor, rememberedClient, type GoogleClients, type OAuthClientSet } from "./oauth-clients";
import { restorePending } from "./import";
import { blobFingerprint, migrateLegacySecrets, readKeychainState, SecretUnreadableError, type LegacySecretReader } from "./keychain";
import { SecretAccess, SecretStorageError, type SecretComponent } from "./secret-access";

/** Plan 293: a secret that won't open is the account's sign-in to redo, with the one message and why (plan 264's recheck). */
const unreadableSecret = (error: SecretUnreadableError) => new ProviderAuthError(messageOf(error), undefined, { secretFailure: error.legacy ? "legacy" : "keychain" });
import { createNetworkPolicy, type LookupAll, type NetDecision, type NetworkPolicy } from "./net-policy";
import { CARRY_SLICE, carryRenamed } from "./folders";
import { followFolderFilters } from "./similar";
import { aiAllowed, followFavoriteFolders, provideDevAi, provideProAccess, readAgents, readAutoCategorize, readCalendarEnabled, readGeneral, readPolicy, readSettings, readSiteIcons, readSpaces, readContactPhotos, setContactPhotos } from "./settings";
import { IconService } from "./icons/service";
import { ContactPhotos, type ContactPhotoSource } from "./icons/contact-photos";
import type { IconTransport } from "./icons/transport";
import { browserUnsubscribeTransport, type UnsubscribeTransport } from "./unsubscribe";
import { BULK_SLICE, SliceSizer, type SliceBudget } from "./slicer";
import { Evictions } from "./storage";
import { assistedArrival, holdsMailPush, MailWatches, resolveMailHint, type MailHint } from "./sync/mail-wakes";
import type { WatchPhone } from "./sync/phone";
import { DevicesService } from "./sync/devices";
import type { JoinBox } from "./sync/joining";
import { CallShareClient, CLEAR_PENDING_KEY } from "./sync/calls";
import { promptIdentity } from "./prompt-identity";
import { deviceAdapter, KindRegistry } from "./sync/kinds";
import { PersonalSync } from "./sync/kinds/personal";
import { ThreadChoicesSync } from "./sync/kinds/threads";
import { AiActsSync } from "./sync/kinds/acts";
import { CategoriesSync } from "./sync/kinds/categories";
import { FilingsSync } from "./sync/kinds/filings";
import { SyncThreads } from "./sync/threads";
import { SettingsCommands } from "./settings-commands";
import { sinkChanges } from "./sync/changes";
import { choicesKinds } from "./sync/kinds/choices";
import { Originals, type OriginalRead } from "./originals";
import type { SignerPort } from "@terno/sync";

class FlagConnectionError extends ProviderError {
  constructor() { super(L("errors.mail.flagConnection"), false); }
  override get expected(): boolean { return true; }
}

export interface SecretCipher {
  encrypt(plain: string): Promise<Uint8Array>;
  decrypt(blob: Uint8Array): Promise<string>;
}

/** Dev/test only: no encryption. Production uses Electron safeStorage via the main process. */
export const plaintextCipher: SecretCipher = {
  async encrypt(plain) {
    return new TextEncoder().encode(`plain:${plain}`);
  },
  async decrypt(blob) {
    return new TextDecoder().decode(blob).replace(/^plain:/, "");
  },
};


/** Electron and the Node dev host: everything. */
export const FULL_HOST: HostInfo = { kind: "desktop", capabilities: { imap: true, agents: true, backgroundSync: true, network: "pinned" } };

/** plan 103: a sync's progress is written at most this often (the sidebar's card reads it) */
const PROGRESS_EVERY_MS = 2000;

export interface BackendCoreOptions {
  store: MailStore;
  /** ids, event-loop yields and files */
  platform: Platform;
  version: string;
  cipher: SecretCipher;
  providers: ProviderRegistry;
  /** plan 475: where Google Calendar's API is (tests and the dev backend move it to a synthetic Google) */
  googleCalendarRoot?: string;
  /** plan 475 stage 3: where Microsoft Graph's calendar API is (tests move it to a synthetic Graph) */
  microsoftGraphRoot?: string;
  /** Lazy host worker; only a lifetime-fenced run capability reaches providers. */
  incomingProcessor?: IncomingProcessor;
  /**
   * Plan 320 (the post-quantum review, A5): a dedicated worker that signs ML-DSA-65 where WebCrypto has none (the web
   * build), made the first time an epoch's key needs it; the desktop signs through Electron's WebCrypto and sets none.
   */
  signingWorker?: () => SignerPort;
  watchPhone?: WatchPhone;
  /** plan 540 stage 3, a phone: what its notification extension keeps */
  phoneNotices?: PhoneNoticePort;
  aiFactory?: AiFactory;
  /** offer the offline demo model in Settings (dev, demo and test hosts) */
  demoAi?: boolean;
  /** plan 146: a local build: the environment's keys, for Dev mode. Never set in a packaged app or the web build. */
  devAi?: DevAiKeys;
  /**
   * Plan 345: a dev run's stand-in for Terno's server (cloud/stand-in.ts), when it's the run's Pro server: Dev Stuff's
   * simulated purchase pays its checkouts. Never set in a packaged app, a test build or the web build.
   */
  devStandIn?: { pay(claimId?: string): void };
  /**
   * Plan 298: Terno's server (`TERNO_CLOUD_URL`) and the keys its entitlements are signed with. Unset (every release
   * build until the server is deployed), nothing offers or sells Pro and nothing is ever asked of it; a local build or
   * a test sets them.
   */
  cloudUrl?: string;
  entitlementKeys?: readonly TrustedKey[];
  /** plan 320: this device's name as the Terno account's other devices list it (desktop: the Mac's host name) */
  deviceName?: string;
  /** plan 298, tests only: Pro as the AI sees it, in place of the cloud's (`pro`) */
  proAccess?: ProAccess;
  /** demo build: no owner identity (defaults to true with the demo provider registry) */
  demo?: boolean;
  /** backend-dev E2E only: let the demo registry's no-op verification establish an owner */
  allowDemoOwnerClaims?: boolean;
  /** the host enforces the policy outside the backend too (Electron main fences the renderer) */
  onPolicy?: (policy: { localMode: boolean; errorReports: "ask" | "always" | "never"; language: AppSettings["language"] }) => void;
  openExternal?: (url: string) => Promise<void>;
  /** plan 99: Terno's own Google Desktop clients, baked into the build (oauth-clients.ts) */
  googleClients?: GoogleClients | null;
  /** plan 259: Terno's own Microsoft clients (public: no secret), baked into the build */
  microsoftClients?: OAuthClientSet | null;
  now?: () => number;
  log?: (level: "info" | "warn" | "error", message: string, extra?: unknown) => void;
  /** lift plan 62 clock holds on start (default); tests of its explicit Check clock contract disable it */
  checkClockOnStart?: boolean;
  /** plan 267: how long opening the repairs list waits for Gmail (tests shorten it); REPAIR_DETAIL_MS otherwise */
  repairDetailMs?: number;
  /** plan 392: how long a retried send's server lookup may take (tests shorten it); SENT_CHECK_MS otherwise */
  sentCheckMs?: number;
  /** start sync loops and the ops worker on start() (tests disable) */
  autoSync?: boolean;
  /** how often every account is polled (default SYNC_INTERVAL_MS) */
  syncIntervalMs?: number;
  /** target duration of one ingestion/filter slice before yielding to interactive RPCs */
  sliceBudgetMs?: number;
  /** tests: the most threads a similar sweep takes on (plan 63; else the scope cap) */
  similarCap?: number;
  /** tests: the messages a similar sweep reads per page while resolving (plan 63) */
  similarPage?: number;
  /** DNS for the network policy; without it (browsers) only literal loopback hosts count as local and nothing is pinned */
  lookup?: LookupAll;
  /** plan 161: told every network policy decision; only a test host sets it (the desktop's demo mailbox, TERNO_TEST_NET_LOG) */
  onNet?: (decision: NetDecision) => void;
  /** the host's kind and capabilities, reported to the renderer (default: everything, as on desktop) */
  host?: HostInfo;
  /** desktop: opens secrets sealed under Única's keychain item, so start() seals them again under Terno's (see keychain.ts) */
  legacySecrets?: LegacySecretReader;
  /** plan 20: what the host says about the network at startup (default online) */
  online?: boolean;
  /** plan 20: the host drops its own pooled HTTP sockets when the network changes (Node: fetch's dispatcher) */
  onNetworkReset?: () => void;
  /** tests: the retry schedule, the offline probe and the settle delay (see connectivity.ts) */
  connectivity?: Pick<ConnectivityOptions, "delays" | "offlineRetryMs" | "settleMs" | "random">;
  /** tests: how often and how long accounts without push are checked after a focus (plan 176, quick-checks.ts) */
  quickChecks?: Pick<QuickCheckOptions, "everyMs" | "forMs" | "steadyMs">;
  /** plan 22: how website icons are fetched (Node: node-transport.ts); none: this host shows no website icons (the web) */
  iconTransport?: IconTransport | null;
  /** plan 96: how a one-click unsubscribe is POSTed (Node: unsubscribe-node.ts; the web: a no-cors fetch); null: never, its page opens instead */
  unsubscribeTransport?: UnsubscribeTransport | null;
  /** tests: the icon fetcher's deadlines */
  iconTimeouts?: { requestMs?: number; budgetMs?: number };
  /** plan 328: where the contacts' photos come from (desktop: the Mac's Contacts through main); none: no such setting here */
  contactPhotos?: ContactPhotoSource | null;
  /** plan 41: a host that shows the Dock badge and notifications itself (desktop main); without one, notices go to the page */
  attention?: AttentionHost;
  /**
   * Plan 381: what a launch's first pass brings is news (the phone: its engine starts afresh on every wake, a background
   * check's included). An account that finished a pass in an earlier life is primed at start; a first sync stays quiet.
   */
  catchUpIsNews?: boolean;
  /**
   * Plan 381: started away from the screen (the phone, launched in the background): model calls wait for the front, and so
   * does everything that reaches Terno's server or answers a join (Pro's wake, Devices' start, the join knocks) until
   * `away(false)`.
   */
  away?: boolean;
}

/**
 * Plan 387: the IMAP accounts one background check reaches. iOS gives a refresh about 30 s, and a TLS connect and login
 * cost one to two seconds each before any mail: the least recently checked go first, so none starves.
 */
export const BACKGROUND_IMAP_ACCOUNTS = 3;

/** Plan 381: how long before a background check's end its passes stop being waited for, so what they found is said in time */
export const BACKGROUND_SETTLE_MS = 4000;
/**
 * Plan 381 (Astra's review, 4): a send a background check starts gets this long to finish before the check settles: no op
 * starts later than this before the settle, so iOS never suspends the app with a send still talking to its server
 */
export const BACKGROUND_DRAIN_MS = 5000;
/** Plan 540 (2c): how long a wake asks for Pro's proof before it goes on without it */
const PROOF_MS = 2000;
/** Plan 540 (2c): how much of the settle a stopped reading may take to put its mark back */
const READING_END_MS = 500;

/** One background check: the accounts it caught up, with when each one's pass began, and whether it brought mail */
interface MailGrant {
  task: Promise<{ finished: boolean }>;
  checked: Map<number, number>;
  inserted: boolean;
}

/** Plan 540: this check's pass of the account began after the hint, so what the hint is about was there to find. */
const heard = (grant: MailGrant, accountId: number, hint: MailHint) => (grant.checked.get(accountId) ?? -Infinity) >= hint.at;

/** plan 540: a tapped alert whose mail isn't here yet waits this long for it, then opens its mailbox */
const TAP_SYNC_MS = 5000;

/** Plan 381: `work`'s answer, or undefined once the monotonic clock passes `by` or `signal` aborts (iOS's time is up) */
async function within<T>(work: Promise<T>, by: number, signal?: AbortSignal): Promise<T | undefined> {
  if (signal?.aborted) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), Math.max(0, by - performance.now()));
        onAbort = () => resolve(undefined);
        signal?.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

class StatusHeld extends RequestNotDispatchedError {
  constructor() { super(L("errors.waitingForSignIn")); }
}

/** plan 321 §5: a forward's send this Mac may not make now (not its account's home, or past its hour): it waits for the home */
class HomeHeld extends RequestNotDispatchedError {
  constructor() { super(L("errors.waitingForHome")); }
}

interface AccountLifetime {
  id: number;
  abort: AbortController;
  pending: Set<Promise<unknown>>;
  removing: boolean;
  captureRequests: number;
  provider?: MailProvider;
}

const COUNTS_EVERY_MS = 200;

const accountKindOf = (kind: string | undefined): FieldValueOf<"accountKind"> => (kind === "imap" || kind === "gmail" || kind === "outlook" ? kind : "other");
const OP_KINDS = new Set<string>(["archive", "trash", "spam", "notSpam", "moveToInbox", "markRead", "markUnread", "star", "unstar", "send", "move", "moveToFolder", "leaveFolder", "returnTo", "toPrimary", "toPromotions", "toSocial", "toUpdates", "toForums", "toNoCategory", "toOther", "classifySender", "unclassifySender"]);
const opKindOf = (kind: string): FieldValueOf<"opKind"> => (OP_KINDS.has(kind) ? (kind as FieldValueOf<"opKind">) : "other");

const OP_SUMMARY = {
  archive: "backend.op.archive",
  trash: "backend.op.trash",
  spam: "backend.op.spam",
  notSpam: "backend.op.notSpam",
  moveToInbox: "backend.op.moveToInbox",
  markRead: "backend.op.markRead",
  markUnread: "backend.op.markUnread",
  star: "backend.op.star",
  unstar: "backend.op.unstar",
  move: "backend.op.move",
  moveToFolder: "backend.op.move",
  leaveFolder: "backend.op.move",
  returnTo: "backend.op.move",
  // plan 471: a Gmail tab or Outlook's Focused/Other, never "toPromotions · 3 messages" (the tab's name differs by kind)
  toNoCategory: "backend.op.tab",
  toPrimary: "backend.op.tab",
  toPromotions: "backend.op.tab",
  toSocial: "backend.op.tab",
  toUpdates: "backend.op.tab",
  toForums: "backend.op.tab",
  toOther: "backend.op.tab",
} as const;

/** What an op is, for the outbox and failure notices: English, plus the catalog message the renderer shows. */
export function opSummary(kind: string, subject: string, count: number): Pick<OpInfo, "summary" | "summaryI18n"> {
  // plan 275: Focused Inbox's sender override is the account's, with no messages to count
  const m = kind === "send" ? L("backend.op.send", { subject }) : kind === CLASSIFY_SENDER ? L("backend.op.senderOverride") : kind === UNCLASSIFY_SENDER ? L("backend.op.senderOverrideUndo") : Object.hasOwn(OP_SUMMARY, kind) ? L(OP_SUMMARY[kind as keyof typeof OP_SUMMARY], { count }) : L("backend.op.other", { kind, count });
  return { summary: m.message, summaryI18n: textRef(m)! };
}

/** plan 191 (the owner): the poll, every account's ordinary pass; Gmail hears of new mail only from it (and quick checks) */
export const SYNC_INTERVAL_MS = 40_000;

const AUTO_NOTICE_GATHER_MS = 1500;
/** plan 25: a window's focus rechecks a refused saved password at most this often (a refused login, again and again, locks accounts out) */
const RECHECK_FOCUS_MS = 10 * 60_000;
/** plan 267: how long opening the repairs list waits for Gmail to say which messages they are (the rest next time) */
export const REPAIR_DETAIL_MS = 8000;
/** Plan 392: a retried send's server lookup, under the 30 s an RPC caller waits by default. */
export const SENT_CHECK_MS = 20_000;

/** plan 228: the accounts' addresses for the recipient index, each by the name its mail goes out under */
function ownAddresses(accounts: readonly Account[]): OwnAddress[] {
  return accounts.map((a) => ({ email: a.email, name: a.senderName }));
}

/** plan 176: synced and healthy: no first sync or backfill under way, no failure, nothing waiting on the user or the network */
function quickHealthy(s: AccountSyncState): boolean {
  return s.status === "idle" && s.lastSyncAt !== null && !s.lastError && !s.connection && !s.authRequired && !s.progress;
}
const AUTO_NOTICE_EVERY_MS = 30_000;

const DESTRUCTIVE_OR_SIGNAL: Partial<Record<ThreadAction, "archive" | "trash" | "spam" | "star">> = {
  archive: "archive",
  trash: "trash",
  spam: "spam",
  star: "star",
};

/**
 * The single domain writer. Owns the store, the RPC surface, provider
 * operations and sync. Portable: Electron's utility process and the Node
 * hosts run it as `Backend` (node:sqlite defaults), the web runs it in a
 * dedicated worker on SQLite-WASM. Serves any number of transports
 * (renderer, MCP, dev WS, MessagePort).
 */
/** plan 68: rows a folder rebuild handles per slice */
const REBUILD_SLICE = 250;

export class BackendCore {
  readonly store: MailStore;
  /** plan 293: every seal, open, write and delete of a stored secret, and its record */
  readonly secrets: SecretAccess;
  readonly nativeSenders: NativeSenders;
  readonly server: RpcServer;
  readonly options: Required<Pick<BackendCoreOptions, "now" | "sliceBudgetMs" | "syncIntervalMs">> & BackendCoreOptions;
  private readonly incoming: IncomingPipeline;
  /** plan 320 §4.7 items 1, 6: a sync met hidden join messages (marked, which the store drops): a knock */
  joinMessagesSeen?: (accountId: number) => void = (accountId) => void this.joinMessageKnock(accountId).catch(() => {});
  private cooldown?: ProviderCooldown;
  /** plan 259: every saved OAuth account's request policy (its provider's cooldowns, capacity and mailbox proof) */
  private readonly requests = new Map<number, SavedAccountRequests>();
  private readonly cooldownAccounts = new Map<number, CooldownStamp & { kind: string }>();
  private admissionSnapshot?: Promise<OpAdmission>;
  private cooldownVersion = 0;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  /** when the cooldown timer is due (performance.now(), the timers' monotonic clock) */
  private cooldownDue = 0;
  private readonly identityReads = new WeakMap<MailProvider, Promise<void>>();
  private readonly providers = new Map<number, Promise<MailProvider | null>>();
  private readonly lifetimes = new Map<number, AccountLifetime>();
  private readonly statuses = new Map<number, AccountStatus>();
  /**
   * plan 184: sign-in refusals already reported to their account (each once, by whoever knows its generation best),
   * with the account's write of it: a sync still fails when that couldn't be saved
   */
  private readonly refusals = new WeakMap<ProviderAuthError, Promise<void>>();
  private readonly statusLoads = new Map<number, Promise<AccountStatus>>();
  /** plan 25: when each IMAP account's refused saved password was last rechecked, and those being rechecked now */
  private readonly rechecked = new Map<number, number>();
  private readonly rechecking = new Set<number>();
  private statusNotification: Promise<void> | null = null;
  private statusDirty = false;
  private readonly syncing = new Map<number, Promise<void>>();
  /** plan 451: accounts whose running pass is a quick check, and those a poll came to during one (a full pass follows it) */
  private readonly quickPasses = new Set<number>();
  private readonly pollBehindQuick = new Set<number>();
  /** plan 451: what the passes and the network did lately, for `sync.details` */
  readonly syncTrace = new SyncTrace(() => this.now());
  /** plan 107 (Codex R2): an account's folder change in flight (it opens when done; one queued behind it replaces it) */
  private readonly folderChanges = new Map<number, Promise<void>>();
  /** plan 107 (Codex code review round 10 #4): an account's folder list and the favorites that follow it, written one at a time */
  private readonly folderLists = new Map<number, Promise<unknown>>();
  private favoriteWrites: Promise<unknown> = Promise.resolve();
  /** the last favorites write's number (writeFavorites) */
  private favoritesRevision = 0;
  /** plan 326: the spaces written one at a time, numbered and announced as favorites are */
  private spaceWrites: Promise<unknown> = Promise.resolve();
  /** (from the clock at start, so a window's newest never outranks a list read after a restart) */
  private spacesRevision = Date.now();
  /** plan 107: what talks to an account's provider now (sync passes, ops, body reads, copy repairs): a folder change waits for it */
  private readonly providerWork = new Map<number, Set<Promise<unknown>>>();
  /** accounts waiting for Google to admit them again: refused for capacity, or a pass asked for while it wasn't ready (plan 263) */
  private readonly admissionSync = new Set<number>();
  /** plan 267: accounts whose repairs list is reading what its Gmail messages are (one opening at a time) */
  private readonly describing = new Set<number>();
  private readonly bodyJobs = new Map<number, { threadId: number; promise: Promise<ResultOf<"reader.hydrate">> }>();
  private bodyWaiters = 0;
  /** plan 272: Show original's reads and the bytes kept for their downloads */
  readonly originals = new Originals((threadId, messageId, signal) => this.readOriginal(threadId, messageId, signal));
  /** a change arrived while syncing: run another pass when the current one ends */
  private readonly syncAgain = new Set<number>();
  private readonly flagSyncAgain = new Set<number>();
  /** plan 25: bumped per account each time a sign-in stores new credentials (a refusal from before doesn't count) */
  private readonly credentials = new Map<number, number>();
  /** plan 25: the Google sign-in in flight per account (a new one aborts it: one flow, one secret written) */
  readonly signIns = new Map<number, AbortController>();
  readonly gmailRenewals = new Map<number, PendingGmailRenewal>();
  private readonly credentialFlows = new Map<number, Promise<unknown>>();
  private readonly unwatch = new Map<number, () => void>();
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private workerTimer: ReturnType<typeof setTimeout> | null = null;
  private workerRunning = false;
  private readonly workerIdle: (() => void)[] = [];
  private workerKicked = false;
  private stopped = false;
  /** plan 69: what a storage removal took off this device, kept from sync passes that overlapped it */
  readonly evictions = new Evictions();
  /** the backend is shutting down: long jobs stop between units */
  get isStopped(): boolean {
    return this.stopped;
  }
  /** quitting or updating (quiesce): no op starts; claimed ones go back to the queue */
  private draining = false;
  /** sends talking to their server or recording its outcome, and who waits for them to finish */
  private readonly sendsInFlight = new Set<string>();
  /** claimed by the worker, not yet at their provider: quiesce gives them back at once */
  private readonly undispatched = new Set<string>();
  private sendsSettled: (() => void)[] = [];
  private pendingThreadIds = new Set<number>();
  private pendingArrived = new Set<number>();
  private pendingViews = false;
  /** plan 425: everything pending is a first download's or a backfill's (the phone gathers those) */
  private pendingBackground = true;
  private flushScheduled = false;
  private lastCountsAt = -Infinity;
  private countsTimer: ReturnType<typeof setTimeout> | null = null;
  readonly searchSeq = new Map<string, number>();
  /** plan 281: each client's People search, latest wins */
  readonly peopleSeq = new Map<string, number>();
  /** each client's search in flight: a newer one aborts it (slow paths stop early) */
  readonly searchAborts = new Map<string, AbortController>();
  /** plan 299: agents' searches, side by side, a few at once per session */
  readonly agentSearches = new AgentSearches();
  /** the excerpts being read for each client (and lane, plan 331): its next ask replaces them (plan 158) */
  readonly excerptAborts = new Map<string, AbortController>();
  readonly abort = new AbortController();
  readonly platform: Platform;
  /** the only way out of the backend: every outbound request asks it first */
  readonly net: NetworkPolicy;
  /** plan 298: Pro on this install (the purchase, the sign-in, the entitlement); the AI service reads it as `ProAccess` */
  readonly pro: ProService;
  /**
   * Plan 320: Settings → My Account → Devices and the records engine it runs (nothing at all until a second device is
   * added). Plans 348 and 321 register their record kinds in `syncKinds` and ask `devices.records()` for their changes.
   */
  readonly devices: DevicesService;
  readonly mailWatches?: MailWatches;
  /** plan 320 §2: background AI answers asked once per Terno account (only on Terno AI, paired, the switch on) */
  readonly callShare: CallShareClient;
  readonly syncKinds = new KindRegistry().register(deviceAdapter);
  /** plan 348: the person's settings and choices on every device (what its commands record, and its record kinds) */
  readonly personal = new PersonalSync(this);
  /** plan 320 §5.2a: threads and messages named alike on every device (plan 321's thread records build on it) */
  readonly threadSync: SyncThreads;
  /** plan 348: pins, reminders and Needs you on every device */
  readonly threadChoices: ThreadChoicesSync;
  /** plan 320 §6: the person's acts on AI rows, recorded and applied */
  readonly aiActs: AiActsSync;
  readonly publication: ItemPublication;
  /** plan 321: categories, their order, filters, kept senders and forward approvals on every device (`recorded`: their commands) */
  readonly categorySync: CategoriesSync;
  /** plan 321: a thread's categories, the machine's decisions, rejections and filters' done records on every device */
  readonly filings: FilingsSync;
  /** the general settings' writes, one at a time, each with what it sets off (Settings' own, another device's) */
  readonly settingsCommands = new SettingsCommands(this);
  readonly aiService: AiService;
  /** plan 211: each account's two switches (Use AI, Show in What matters), which every worker asks */
  readonly gate = new AccountGate();
  readonly categorizer: Categorizer;
  readonly aiAssist: AiAssist;
  /** plan 132: summaries of new mail, and by hand; asleep on an empty queue */
  readonly summaries: SummaryWorker;
  readonly ask: AskService;
  /** plan 446: Ask's tasks (a draft, a reply, a forward, a reminder from a sentence) */
  readonly tasks: TaskService;
  readonly actions: ActionsService;
  readonly replies: ReplyService;
  readonly today: TodayService;
  /** plan 281 */
  readonly people: PeopleService;
  readonly followups: FollowupWorker;
  /** plan 204: dated items in mail the user got */
  readonly dated: DatedWorker;
  /** plan 210 (iteration 4): the senders and kinds muted in What matters */
  readonly mutes: DatedMutes;
  /** plan 240: the senders always shown in What matters */
  readonly shown: ShownSenders;
  /** plan 278: your word on who is a person */
  readonly personRules: PersonRules;
  /** plan 249: What matters in the user's words, and its background worker (idle with no rules) */
  readonly words: WhatMattersWords;
  /** plan 133: drafting: what goes into a draft, and the learner, asleep until the feature is used */
  readonly writing: WritingService;
  /** plan 351: the signatures and their pictures, and what each account's mail gets */
  readonly signatures: SignatureBook;
  /** plan 18: recipient suggestions, in memory, built on first use (plan 316 removed the body's) */
  readonly autocomplete: Autocomplete;
  /** plan 17: the thread facts' backfill, woken at start and by changes */
  readonly facts: FactsBackfill;
  /** plan 86 */
  readonly tabs: TabsBackfill;
  /** plan 484 */
  readonly routes: RoutesBackfill;
  /** plan 20: retries, offline and network changes */
  readonly connectivity: Connectivity;
  /** plan 176: the minute after a window gains focus, accounts without push are checked every 5 s */
  readonly quickChecks: QuickChecks;
  /** plan 191: agents waiting for new mail on one account */
  readonly agentWaits: AgentMailWaits;
  /** plan 304: Terno's sign-in code, found in the owner's mailbox while its field is open */
  readonly codeWatch: CodeWatch;
  /** plan 22: sender icons (website icons), idle until the first lookup */
  readonly icons: IconService;
  /** plan 328: the contacts' photos, memory only, and the switch's lifecycle */
  readonly photos: ContactPhotos;
  /** plan 41: the Dock badge and notifications for important new mail */
  readonly attention: Attention;
  /** plan 540 stage 3: a Mac telling the person's phones, and a phone asking to be told */
  private readonly phoneAlerts: PhoneAlerts | null = null;
  private readonly alerted: AlertedPhone | null = null;
  /** plan 381: the phone behind other apps: background tasks' model calls wait for the front */
  readonly front: FrontGate = new FrontGate();
  /** plan 87: reminders: one timer for the next one, a snapshot to the windows when they change */
  readonly reminders: Reminders;
  /** plan 179: conversations pinned to the Inbox's top: a snapshot to the windows when they change */
  readonly pins: Pins;
  /** plan 94: scheduled sends: one timer for the next one, sent through compose.send's own path */
  readonly scheduled: ScheduledSends;
  /** plan 371: Send later kept by every device holding the account */
  readonly scheduledSync: ScheduledSync;
  /** plan 435: when each account's last pass that ended well began (in memory: a start begins with a pass) */
  private readonly mailCheckedAt = new Map<number, number>();
  /** plan 116: forwards of new mail: one timer for the next one, sent through compose's own durable path */
  readonly forwards: Forwarding;
  /** plan 464: invitations in a conversation, and answering them by email */
  readonly invitations: Invitations;
  /** plan 511: what a conversation arranges, for the reader's line */
  readonly scheduling: Scheduling;
  /** plan 475: the calendars and their events (nothing runs while Calendar is off) */
  readonly calendar: CalendarService;
  /** plan 475 stage 5: the Terno calendar between devices, on a records engine of its own (Pro, Calendar on) */
  readonly calendarSync: CalendarSync;
  /** plan 321 §5: each mail account's forward home (only the home sends an account's synced forwards) */
  readonly forwardHomes: ForwardHomes;
  /** plan 321 §5: taking a home over from a device that's away, and what the windows show of the homes */
  readonly takeover: ForwardTakeover;
  /** what Devices last said (the take-over reads the account's devices; the dialog, whether syncing is off here) */
  private devicesState: DevicesState | null = null;
  private forwardSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private forwardSyncSent = "";
  /** plan 96 */
  readonly unsubscribeTransport: UnsubscribeTransport | null;
  private warming: Promise<void> | null = null;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  /** auto-filed threads waiting to be announced, per category */
  private readonly autoNotices = new Map<number, { threadIds: Set<number>; timer: ReturnType<typeof setTimeout> | null; lastAt: number }>();

  constructor(options: BackendCoreOptions) {
    // explicit `undefined` must not clobber defaults
    const defined = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as BackendCoreOptions;
    this.options = { now: Date.now, sliceBudgetMs: 8, syncIntervalMs: SYNC_INTERVAL_MS, ...defined };
    this.incoming = new IncomingPipeline(options.incomingProcessor);
    this.platform = options.platform;
    this.store = options.store;
    this.secrets = new SecretAccess(options.cipher, this.store, () => this.options.now());
    this.nativeSenders = new NativeSenders({
      smtp: options.providers.smtp, store: this.store, secrets: this.secrets,
      signal: (id) => this.lifetime(id).abort.signal,
      write: (id, work) => this.accountWrite(this.lifetime(id), work),
      open: (key) => this.openStored(key, "mailLogin"),
      changed: async (removed) => {
        if (removed) {
          this.scheduled.poke();
          this.server.emit("drafts", { reason: "sender" });
        }
        await this.emitAccounts();
      }, now: () => this.now(),
    });
    if (options.devAi) provideDevAi(this.store, options.devAi);
    this.net = createNetworkPolicy({ siteIcons: () => readSiteIcons(this.store), lookup: options.lookup, providerChanged: () => this.cooldownChanged(), observe: options.onNet });
    // the web host POSTs through the policy (no-cors); other hosts pass theirs (Node's in backend.ts)
    this.unsubscribeTransport = options.unsubscribeTransport !== undefined ? options.unsubscribeTransport : options.host?.kind === "web" ? browserUnsubscribeTransport(this.net.fetchFor("unsubscribe")) : null;
    this.pro = new ProService({
      store: this.store,
      secrets: this.secrets,
      fetch: this.net.fetchFor("cloud"),
      now: () => this.now(),
      cloudUrl: options.cloudUrl,
      entitlementKeys: options.entitlementKeys,
      standIn: Boolean(options.devStandIn),
      // plan 347: a dev demo's simulated Pro is started for the demo's first account (a demo mailbox has no owner)
      ...(options.devStandIn && options.demo ? { standInOwner: async () => (await this.store.accounts.list())[0]?.email ?? null } : {}),
      // plan 380 (Neon's review, 10): the phone never opens a checkout or the subscription's page in the browser (App
      // Store 3.1.1); Pro is bought there through Apple (plan 372)
      opener: () => (options.host?.kind === "mobile" ? undefined : this.options.openExternal),
      emit: (state) => this.server.emit("plan", state, { origins: ["renderer", "dev"] }),
      // plan 304: the code was confirmed, or the owner changed: nothing watches for it any more
      codeEnded: () => this.codeWatch.end(),
      // plan 320: the code's watch follows the Terno account's mailbox, whichever connected account holds its address
      mailboxOf: (email) => this.mailboxOf(email),
      // plan 320 §3.5: the Terno account's keys, queue and mirror follow its sign-in
      onSignedIn: async () => {
        await this.devices.signedIn();
        this.retryDevicesCatchUp({ deferIfRunning: true });
      },
      onSignedOut: async (accountId) => {
        await this.devices.signedOut(accountId);
        this.retryDevicesCatchUp({ deferIfRunning: true });
      },
      onSigningOut: (accountId) => this.devices.leaving(accountId),
      beforeSigningOut: (accountId) => this.devices.beforeLeaving(accountId),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    if (options.watchPhone) this.mailWatches = new MailWatches({
      store: this.store, link: () => this.devices.mailAccess(true), now: () => this.now(), provider: (id) => this.provider(id),
      ended: () => void this.devices.mailPushChanged().catch(() => {}),
    });
    this.calendarSync = new CalendarSync(
      {
        store: this.store,
        account: () => this.devices.account(),
        members: () => this.devices.memberIds(),
        // another device's change is applied in turn with the calendar's own writes
        write: (fn) => this.calendar.serial(fn),
        calendarOpen: (id) => this.calendar.calendarOpen(id),
        pendingInvitation: (row) => this.calendar.pendingInvitation(row),
        dismiss: (rows) => this.calendar.dismiss(rows),
        changed: () => void this.calendar.syncChanged().catch(() => {}),
        now: () => this.now(),
        uuid: () => globalThis.crypto.randomUUID(),
        yieldTurn: () => this.yieldTurn(),
        log: (level, message, extra) => this.log(level, message, extra),
      },
      () => readCalendarEnabled(this.store),
    );
    this.devices = new DevicesService({
      store: this.store,
      // plan 475 stage 5: the Terno calendar's records, on their own engine
      calendar: this.calendarSync,
      secrets: this.secrets,
      pro: this.pro,
      registry: this.syncKinds,
      heldAccounts: async () => (await this.store.accounts.list()).map((a) => ({ kind: a.kind, email: a.email })),
      // none (the web): the windows word it
      deviceName: () => options.deviceName ?? "",
      emit: (state) => {
        this.server.emit("devices", state, { origins: ["renderer", "dev"] });
        // plan 321 §5: a device removed may be a home to take over at once; syncing on or off changes the dialog
        this.devicesState = state;
        void this.alerted?.refresh();
        this.takeover?.refresh();
        this.forwardHomes?.standingChanged();
      },
      // plan 321 §5: what each pull says of the forward homes, and leaving sync releasing them
      homes: (views) => this.forwardHomes.pulled(views),
      leavingSync: async () => {
        await this.scheduledSync.leaveSync().catch(() => {});
        await this.forwardHomes.leaveSync();
      },
      // plan 371: a shared scheduled send's outcome is read after a pull
      pulled: () => void this.scheduledSync.wake(),
      // plan 320 §3.5 (A8): a Clear AI data kept from before goes once this Mac is a member again
      sharingSettled: () => void this.callShare.resume().catch(() => {}),
      // plan 551: a wake after an exhausted catch-up gets one bounded foreground retry
      woke: () => this.retryDevicesCatchUp(),
      // plan 320 §4.7: the Pro mailbox's connection here, when its provider can hide a join message; a window in front
      joinMailbox: (email) => this.joinMailboxOf(email),
      inFront: () => this.inFront.size > 0,
      recordsSocket: this.net.recordsSocket,
      watchPhone: options.watchPhone,
      phoneChanged: (force) => this.mailWatches?.changed(force),
      mailPush: () => holdsMailPush(this.store),
      alerts: () => this.alerted?.wants ?? [],
      alertingChanged: () => void this.phoneAlerts?.attention.refresh(),
      online: () => this.connectivity.online,
      // plan 381 (Astra's review, 5): behind other apps, nothing of Devices reaches Terno's server
      away: () => this.front.away,
      now: () => this.now(),
      yieldTurn: () => this.platform.yield(),
      ...(options.signingWorker ? { signingWorker: options.signingWorker } : {}),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.callShare = new CallShareClient({
      access: (o) => this.devices.aiShare(o),
      localGuard: (until) => this.devices.localGuard(until),
      // A8: kept per Terno account, beside its other sync state
      clearPending: {
        get: async (acct) => (await this.store.syncRecords.state.get(acct, CLEAR_PENDING_KEY)) === "1",
        set: (acct, pending) => this.store.syncRecords.state.set(acct, [{ k: CLEAR_PENDING_KEY, v: pending ? "1" : null }]),
      },
      now: () => this.now(),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    for (const kind of this.personal.adapters()) this.syncKinds.register(kind);
    // Pro started or ended, signed in or out: where this Mac stands with its devices follows (no request of its own,
    // but Pro arriving for the signed-in account joins it, plan 320 §4.7 item 2)
    this.pro.onChange(() => {
      void this.devices
        .proChanged()
        .catch(() => {})
        .then(() => {
          this.retryDevicesCatchUp({ deferIfRunning: true });
        });
    });
    // plan 298: what reads settings reads Terno AI's readiness, and the AI service runs on it
    const proAccess = options.proAccess ?? this.pro;
    provideProAccess(this.store, proAccess);
    this.aiService = new AiService(this, options.aiFactory ?? defaultAiFactory, proAccess);
    this.categorizer = new Categorizer(this);
    this.aiAssist = new AiAssist(this);
    this.summaries = new SummaryWorker({
      store: this.store,
      now: () => this.now(),
      settings: () => readSettings(this.store),
      // readSettings says `devAi` only on a local build
      runs: (s) => s.summaries.enabled && (!options.devAi || s.devAi || managedRuns(s.ai)) && aiCanRun("summary", s.ai),
      allowed: (accountId) => this.gate.ai(accountId),
      // plan 320 §1.1: the worker's own runs share (a summary by hand never does)
      forTask: (o) => this.aiService.forTask("summary", { foreground: o.foreground, share: !o.foreground }),
      promptIdentity: () => this.promptIdentity(),
      begin: (requestId, clientId) => this.aiService.begin(requestId, clientId),
      ready: (threadId) => {
        this.server.emit("aiSummary", { threadId }, { origins: ["renderer", "dev"] });
        // plan 204, second round: Needs you reads a current summary's who-has-to-act, so its list and count follow it
        this.today.changed();
      },
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.writing = new WritingService(this);
    this.ask = new AskService(this);
    this.tasks = new TaskService(this);
    this.actions = new ActionsService(this);
    this.replies = new ReplyService(this);
    this.today = new TodayService(this);
    this.people = new PeopleService(this);
    this.signatures = new SignatureBook(this.store, {
      signatures: (list) => this.server.emit("signatures", list, { origins: ["renderer", "dev"] }),
      accounts: () => (this.store.isOpen ? this.emitAccounts() : Promise.resolve()),
    }, () => this.personal.writes);
    // plan 320 §6: made after the workers (its records name their rows), read when they act
    const acts = () => this.aiActs;
    this.publication = new ItemPublication({
      catchingUp: () => this.connectivity.online && !this.front.away ? this.startingDevices ?? this.devices.records()?.pendingPull ?? null : null,
      extracted: (ids) => {
        // The mark is gone. A notice waiting for publication needs a fresh snapshot even before changed() runs.
        this.today.touched();
        return this.aiActs.extracted(ids);
      },
      readEmpty: (id) => void this.aiActs.extracted([id]),
    });
    this.followups = new FollowupWorker({
      store: this.store,
      now: () => this.now(),
      settings: () => readSettings(this.store),
      forTask: () => this.aiService.forTask("followup", { foreground: false, share: true }),
      promptIdentity: () => this.promptIdentity(),
      begin: (requestId, clientId) => this.aiService.begin(requestId, clientId),
      // plan 211: and the account's AI and What matters switches
      accountWanted: (accountId) => this.followupsWanted(accountId),
      inFeed: (accountId) => this.gate.reads(accountId),
      allowed: async (settings) => aiFeaturesAvailable(settings) && (await aiAllowed(this.store)),
      signature: () => this.signatures.texts(),
      templated: (accountId) => this.writing.learner.templatedIn(accountId),
      emit: (snapshot) => {
        this.server.emit("followups", snapshot, { origins: ["renderer", "dev"] });
        // plan 204: a promise made, done, moved or come due changes What matters: its list and count reload, its clock re-arms
        this.today.changed();
      },
      statusChanged: (status) => {
        this.server.emit("followupsStatus", status, { origins: ["renderer", "dev"] });
        // plan 470: stopped or going again, the requests waiting for a reply's reading show or leave with it
        this.today.verdictsChanged();
      },
      notify: (notice) => this.attention.remind(notice),
      summaries: (ids) => this.store.threads.summaries(ids),
      // plan 210 (iteration 3): a reply waits only on a reader that's running
      datedPending: async (threadId, before) => this.dated.isActive && !this.dated.blockedBy && (await this.store.dated.marks.pendingOn(threadId, before)),
      requestsAnswered: () => this.today.changed(),
      replyRead: (threadId) => this.today.replyRead(threadId),
      publication: this.publication,
      acts: { get syncing() { return acts().syncing; }, items: (after) => acts().items(after), written: (change) => acts().written(change) },
      runBudgeted: (items, work) => this.runBudgeted(items, work),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.dated = new DatedWorker({
      newestLiveFirst: options.host?.kind === "mobile",
      store: this.store,
      now: () => this.now(),
      settings: () => readSettings(this.store),
      allowed: async (settings) => aiFeaturesAvailable(settings) && (await aiAllowed(this.store)),
      gate: this.gate,
      forTask: () => this.aiService.forTask("dated", { foreground: false, share: true }),
      front: this.front,
      promptIdentity: () => this.promptIdentity(),
      begin: (requestId, clientId) => this.aiService.begin(requestId, clientId),
      changed: () => this.today.changed(),
      waitingChanged: () => this.today.waitingChanged(),
      promisesMoved: () => void this.followups.look().catch(() => {}),
      replies: () => (this.followups.isActive ? { since: this.followups.since } : undefined),
      // plan 249: what the words' second reader waited on (v16's reading of the same message) is done
      caughtUp: () => {
        this.followups.wake();
        this.words.worker.wake();
      },
      // plan 273: a notice that waits for this reading
      looked: (messageId) => {
        for (const a of this.deciders) a.readerLooked(messageId);
      },
      statusChanged: (status) => this.server.emit("datedStatus", status, { origins: ["renderer", "dev"] }),
      runBudgeted: (items, work) => this.runBudgeted(items, work),
      log: (level, message, extra) => this.log(level, message, extra),
      wantedMark: (m) => this.wantedMark(m),
      publication: this.publication,
    });
    this.words = new WhatMattersWords({
      store: this.store,
      now: () => this.now(),
      settings: () => readSettings(this.store),
      allowed: async (settings) => aiFeaturesAvailable(settings) && (await aiAllowed(this.store)),
      gate: this.gate,
      forTask: (o) => this.aiService.forTask("dated", o),
      promptIdentity: () => this.promptIdentity(),
      changed: () => this.today.changed(),
      shown: () => this.today.verdictsChanged(),
      emit: (state) => this.server.emit("whatMattersWords", state, { origins: ["renderer", "dev"] }),
      runBudgeted: (items, work) => this.runBudgeted(items, work),
      log: (level, message, extra) => this.log(level, message, extra),
      sync: { change: (words) => this.personal.wordsChange(words), written: (change) => this.personal.writes.written(change) },
      publication: this.publication,
    });
    this.mutes = new DatedMutes({
      store: this.store,
      now: () => this.now(),
      changed: (muted) => {
        this.dated.mutesChanged(muted);
        this.today.changed();
      },
      shownStopped: () => void this.shownChanged(),
      sync: sinkChanges(() => this.devices),
    });
    this.shown = new ShownSenders({
      store: this.store,
      now: () => this.now(),
      uuid: () => globalThis.crypto.randomUUID(),
      unmuting: (key) => this.mutes.unmutedFrom(key),
      threadsChanged: (threadIds) => this.notifyChanged(threadIds),
      listChanged: (senders, mutes) => {
        this.server.emit("shownSenders", { senders: [...senders] }, { origins: ["renderer", "dev"] });
        if (mutes) void this.mutes.muted().then((muted) => this.dated.mutesChanged(muted), () => {});
        // What matters reads its rows again (the dated rows' trust, the digest's senders), the digest's exclusions too
        this.today.shownChanged();
      },
      sync: sinkChanges(() => this.devices),
    });
    this.personRules = new PersonRules({
      store: this.store,
      now: () => this.now(),
      uuid: () => globalThis.crypto.randomUUID(),
      // lists, counts and What matters read the facts again; the facts' job wakes for a sender with more threads
      threadsChanged: (threadIds) => this.notifyChanged(threadIds),
      listChanged: (rules) => {
        // plan 281: People leaves out who you said isn't a person (and keeps who you said is)
        this.people.rulesChanged();
        this.server.emit("personRules", { rules: [...rules] }, { origins: ["renderer", "dev"] });
      },
      sync: sinkChanges(() => this.devices),
    });
    for (const k of choicesKinds({ store: this.store, mutes: this.mutes, shown: this.shown, personRules: this.personRules, notNewsletters: this.today.notNewsletterList, offersChanged: () => this.learningChanged() })) this.syncKinds.register(k);
    this.facts = new FactsBackfill(this);
    this.reminders = new Reminders({
      store: this.store,
      now: () => this.now(),
      emit: (snapshot) => {
        this.server.emit("reminders", snapshot);
        // plan 210 (iteration 4): What matters draws and counts your reminders due today
        this.today.remindersChanged();
      },
      notify: (notice) => this.attention.remind(notice),
      runBudgeted: (items, work) => this.runBudgeted(items, work),
      log: (level, message, extra) => this.log(level, message, extra),
      sync: { set: (rows) => this.threadChoices.reminderSet(rows), cleared: (ids) => this.threadChoices.reminderCleared(ids), written: (c) => this.threadChoices.written(c) },
    });
    this.pins = new Pins({
      store: this.store,
      now: () => this.now(),
      emit: (snapshot) => this.server.emit("pins", snapshot),
      sync: { pinned: (rows) => this.threadChoices.pinned(rows), unpinned: (ids) => this.threadChoices.unpinned(ids), written: (c) => this.threadChoices.written(c) },
    });
    this.threadSync = new SyncThreads({ store: this.store, engine: () => this.devices.records(), now: () => this.now(), yieldTurn: () => this.platform.yield(), log: (level, message, extra) => this.log(level, message, extra) });
    this.threadChoices = new ThreadChoicesSync(this.threadSync, {
      store: this.store,
      applyPin: (threadId, pinnedAt) => this.pins.applySynced(threadId, pinnedAt),
      applyReminder: (threadId, reminder) => this.reminders.applySynced(threadId, reminder),
      applyNeedsYou: (messageId, choice) => this.today.applySyncedWaiting(messageId, choice),
      now: () => this.now(),
    });
    for (const k of this.threadChoices.adapters()) this.syncKinds.register(k);
    this.aiActs = new AiActsSync(this.threadSync, {
      store: this.store,
      engine: () => this.devices.records(),
      applyItem: (find) => this.today.applySyncedAct(find),
      applyReply: (seen, value) => this.replies.applySynced(seen, value),
      now: () => this.now(),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.syncKinds.register(this.aiActs.adapter());
    this.categorySync = new CategoriesSync({
      store: this.store,
      sink: () => this.devices,
      uuid: () => globalThis.crypto.randomUUID(),
      now: () => this.now(),
      categoriesChanged: async () => {
        this.server.emit("categories", await this.store.categories.list());
        this.notifyChanged([]);
      },
      categoryDropped: (id) => this.categorizer.dropCategory(id),
      rulesChanged: async () => {
        await this.forwards.rules();
        this.putAwayChanged({ rules: true });
        this.forwardRulesChanged();
      },
      categoryArrived: (syncId) => this.filings.categoryArrived(syncId),
      home: (address) => this.forwardHomes.home(address),
      homeKept: (address) => this.forwardHomes.homeKept(address),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.filings = new FilingsSync({
      store: this.store,
      engine: () => this.devices.records(),
      threads: this.threadSync,
      now: () => this.now(),
      yieldTurn: () => this.platform.yield(),
      applied: (threadId, deltas) => {
        this.categorizer.apply([...deltas]);
        this.notifyChanged([threadId]);
      },
      // §5: a person's filing on another device plans a category's forward here as a local one would (only the home plans)
      filed: (threadId, o) => this.planForwards({ threadIds: [threadId], filed: o.one && !o.agent ? [{ threadId, categoryIds: o.categoryIds }] : [] }),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    for (const k of [...this.categorySync.adapters(), ...this.filings.adapters()]) this.syncKinds.register(k);
    this.tabs = new TabsBackfill(this);
    this.routes = new RoutesBackfill(this, () => this.now(), () => this.dated.wake());
    this.scheduled = new ScheduledSends({
      store: this.store,
      now: () => this.now(),
      emit: (snapshot) => this.server.emit("scheduled", snapshot),
      send: async ({ scheduled, shared, messageId: rfc, ...p }) => {
        const { threadId, messageId } = await this.queueComposeSend(p, { renderer: true, scheduled, ...(shared && rfc && { shared, messageId: rfc }) });
        return { threadId, messageId };
      },
      sent: (info) => this.server.emit("scheduledSent", info, { origins: ["renderer", "dev"] }),
      draftsBack: () => this.server.emit("drafts", { reason: "scheduled" }),
      mailCheckedAt: (accountId) => this.mailCheckedAt.get(accountId) ?? null,
      checkMail: (accountId) => this.syncInBackground(accountId),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.scheduledSync = new ScheduledSync({
      store: this.store,
      engine: () => this.devices.records(),
      link: () => this.devices.homesLink(),
      standing: () => this.devices.standing(),
      // the worker's own admission (Astra's review 10): a claim is asked only when the send could go at once
      canSend: async (accountId) => {
        if (!this.connectivity.online || !(await this.store.accounts.get(accountId))) return false;
        const status = await this.accountStatus(accountId);
        return !status.signInRequired && !status.holds("send");
      },
      sendable: (accountId, refs) => this.assertGmailSendable(accountId, [...refs]),
      mailCheckedAt: (accountId) => this.mailCheckedAt.get(accountId) ?? null,
      checkMail: (accountId) => this.syncInBackground(accountId),
      queue: async (params, o) => void (await this.queueComposeSend(params, { renderer: true, ...o })),
      settled: (draftId, sendId, outcome) => this.scheduled.settledElsewhere(draftId, sendId, outcome),
      waitsChanged: () => this.scheduled.sharedChanged(),
      changed: () => this.scheduled.poke(),
      now: () => this.now(),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    for (const k of this.scheduledSync.adapters()) this.syncKinds.register(k);
    this.scheduled.useShare(this.scheduledSync);
    this.invitations = new Invitations({
      store: this.store,
      now: () => this.now(),
      yieldTo: () => this.yieldTurn(),
      language: async () => (await readPolicy(this.store)).language,
      queued: (deltas, threadId) => {
        this.categorizer.apply(deltas);
        this.notifyChanged([threadId]);
        this.kickWorker();
      },
      // plan 475: a plain IMAP account's Terno calendar follows its invitations (the service does nothing while Calendar is off)
      calendar: { enabled: () => readCalendarEnabled(this.store), follow: (p) => this.calendar.fromInvitation(p), reply: (p) => this.calendar.fromReply(p), kick: (accountId) => this.calendar.remote.kick(accountId), answering: (accountId) => this.calendar.answersInvitations(accountId), answerOf: (accountId, uid, at) => this.calendar.invitationAnswer(accountId, uid, at), answer: (accountId, a) => this.calendar.answerInvitation(accountId, a) },
      log: (level, message, detail) => this.log(level, message, detail),
    });
    this.scheduling = new Scheduling({ store: this.store, now: () => this.now(), enabled: () => readCalendarEnabled(this.store), event: (id) => this.calendar.event(id), calendarAccounts: async () => new Map((await this.calendar.state()).calendars.map((c) => [c.id, c.accountId])), yieldTurn: () => this.yieldTurn(), ai: new SchedulingAi(this) });
    this.calendar = new CalendarService({
      feedFetch: (url, init) => this.net.fetchFor("calendar-feed")(url, init),
      store: this.store,
      sync: this.calendarSync,
      now: () => this.now(),
      uuid: () => globalThis.crypto.randomUUID(),
      enabled: () => readCalendarEnabled(this.store),
      emit: (state) => this.server.emit("calendar", state, { origins: ["renderer", "dev"] }),
      yieldTurn: () => this.yieldTurn(),
      log: (level, message, extra) => this.log(level, message, extra),
      language: async () => (await readPolicy(this.store)).language,
      // plan 475: an event's alert, as a reminder's notice is said
      notify: (notice) => this.attention.remind(notice),
      // stage 5: and as it would be said, for the phone's system to show while Terno sleeps
      shape: (notice) => this.attention.shaped(notice),
      // stage 6: an invitation queued, as an answer's is
      queued: (deltas, threadId) => {
        this.categorizer.apply(deltas);
        this.notifyChanged([threadId]);
        this.kickWorker();
      },
      // stages 2–3: a connected account's calendars, on its mail session's tokens (borrowed, never owned) and mail's network
      remote: {
        adapters: [
          googleAdapter((input, init) => this.net.fetchFor("mail")(input, init), this.options.googleCalendarRoot),
          graphAdapter((input, init) => this.net.fetchFor("mail")(input, init), this.options.microsoftGraphRoot),
        ],
        tokens: async (accountId) => (await this.provider(accountId).catch(() => null))?.authorization ?? null,
      },
    });
    this.forwards = new Forwarding({
      store: this.store,
      now: () => this.now(),
      signature: async (accountId) => {
        const account = await this.store.accounts.get(accountId);
        return account ? this.signatures.textFor(account, "reply") : "";
      },
      emit: (snapshot) => this.server.emit("forwards", snapshot),
      queued: ({ threadId, deltas }) => {
        this.categorizer.apply(deltas);
        this.notifyChanged([threadId]);
        this.kickWorker();
      },
      agentsMaySend: async () => agentsMaySend(await readAgents(this.store)),
      language: async () => (await readPolicy(this.store)).language,
      yieldTurn: () => this.yieldTurn(),
      log: (level, message, extra) => this.log(level, message, extra),
      // plan 321 §5: only an account's home plans and sends its synced forwards; every holding device keeps marks
      heldAccounts: () => this.forwardHomes.heldAccounts(),
      planningHeld: () => this.forwardHomes.planningHeld(),
      keepAccounts: () => this.forwardHomes.keepAccounts(),
      beforeFirstLook: () => this.forwardHomes.ready(),
      // plan 321 §5: a synced rule no device holding the account approved as it is now isn't planned for its mail
      unapproved: () => this.categorySync.unapproved(),
      // plan 321 §5: after a take-over or a move, what came before is the old home's (or the person's to decide)
      floors: () => this.takeover.floors(),
    });
    this.forwardHomes = new ForwardHomes({
      store: this.store,
      engine: () => this.devices.records(),
      // plan 321 §5 (review G1): a lapse changes nothing for forwards: the home keeps confirming through a light link
      link: () => this.devices.homesLink(),
      standing: () => this.devices.standing(),
      bodiesRead: async () => (await this.store.filters.list()).some((f) => f.enabled && ruleAwaitsBody(f.rule) && f.rule.actions.some((a) => a.type === "forward")),
      forwardsPlanned: () => this.forwards.planned(),
      drained: (accountId, ms) => this.forwards.drained(accountId, ms),
      // a planned move's hand-off (review A4): what was marked up to the boundary is planned, the move's hold aside
      planThrough: (accountId, through) => this.forwards.sweep({ through, also: accountId }),
      // awaited: a home's sent-through time moves past a held stretch only once this sweep planned it (review G3)
      resumed: async (accountId) => {
        void this.store.ops.resumeHome(accountId, this.now()).then((ids) => ids.length && this.kickWorker(), () => {});
        await this.forwards.sweep().catch(() => {});
        await this.takeover.resumed(accountId);
        this.forwardSyncChanged();
      },
      dropped: (_accountId, touched) => {
        if (touched.length) this.notifyChanged(touched);
        this.forwards.poke();
        this.forwardSyncChanged();
      },
      // plan 321 §5 (review G2, A5, G12): a move's hand-over point and a take's split are kept before anything plans
      became: (accountId, view) => this.takeover.became(accountId, view),
      taken: (accountId, take) => this.takeover.taken(accountId, take),
      takeRefused: (accountId) => this.takeover.takeRefused(accountId),
      lost: (accountId) => this.takeover.lost(accountId),
      // plan 321 §5: the first home is a device the forward was approved on for the account
      mayClaim: async (accountId) => (await this.categorySync.approvedAccounts()).has(accountId),
      changed: () => this.takeover.refresh(),
      now: () => this.now(),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    // plan 321 §5: an account's forwards are gated by its home exactly when a synced forward rule exists for it (none while
    // this Mac doesn't sync: plan 116 as today)
    this.forwardHomes.useSyncedForwards(async (accountId) => (await this.categorySync.syncedForwardAccounts()).has(accountId));
    this.takeover = new ForwardTakeover({
      store: this.store,
      homes: this.forwardHomes,
      engine: () => this.devices.records(),
      members: () => {
        const listed = this.devicesState?.devices ?? [];
        return listed.length && listed.every((d) => d.installId) ? new Set(listed.map((d) => d.installId!)) : null;
      },
      // plan 426: asked where another device approved it too; taking it over approves it here
      offered: async (accountId) => (await this.categorySync.offeredAccounts()).has(accountId),
      carried: (accountId) => this.categorySync.carried(accountId),
      approveTaken: (accountId) => this.categorySync.approveTaken(accountId),
      unapproved: () => this.categorySync.unapproved(),
      planned: () => this.forwards.poke(),
      changed: () => this.forwardSyncChanged(),
      yieldTurn: () => this.yieldTurn(),
      now: () => this.now(),
      log: (level, message, extra) => this.log(level, message, extra),
    });
    this.syncKinds.register(this.takeover.adapter());
    // a browser tab and a phone have the smaller memory budget (plan 370: the phone's engine shares the tab's)
    const web = options.host?.kind === "web" || options.host?.kind === "mobile";
    this.autocomplete = new Autocomplete({
      source: this.store.autocomplete,
      platform: this.platform,
      contactCaps: web ? WEB_CONTACT_CAPS : DESKTOP_CONTACT_CAPS,
      peakBytes: web ? WEB_AUTOCOMPLETE_PEAK : DESKTOP_AUTOCOMPLETE_PEAK,
      sliceMs: web ? 6 : 4,
      onEvent: (event, f) => {
        const fields = { model: f.model, ...(f.count !== undefined && { count: f.count }), ...(f.durationMs !== undefined && { durationMs: f.durationMs }), ...(f.bytes !== undefined && { bytes: f.bytes }), ...(f.errorClass && { errorClass: f.errorClass }) };
        if (event === "rebuild" || event === "disabled") log.warn(`autocomplete.${event}`, fields as never);
        else log.info(`autocomplete.${event}`, fields as never);
      },
    });
    this.connectivity = new Connectivity(
      {
        signInRequired: (id) => this.statuses.get(id)?.signInRequired ?? false,
        sync: (accountId) => this.syncInBackground(accountId),
        reconnect: (reason) => this.inBackground(this.reconnect(reason)),
        offline: () => this.inBackground(this.wentOffline()),
      },
      { online: options.online, now: () => this.now(), retries: options.autoSync !== false, ...options.connectivity },
    );
    this.quickChecks = new QuickChecks({ check: () => void this.quickCheck() }, { now: () => this.now(), ...(options.host?.kind === "mobile" && { steadyMs: 10_000 }), ...options.quickChecks });
    this.agentWaits = new AgentMailWaits({
      watch: (key, accountId, forMs) => this.quickChecks.watch(key, accountId, forMs),
      unwatch: (key) => this.quickChecks.unwatch(key),
      arrivals: (ids) => this.store.sync.arrivals(ids),
      summaries: (ids) => this.store.threads.summaries(ids),
      bodyFilters: async () => (await this.store.filters.list()).some((f) => f.enabled && ruleAwaitsBody(f.rule)),
      yieldTurn: () => this.platform.yield(),
      now: () => this.now(),
      log: (message, error) => this.log("warn", message, error instanceof Error ? error.message : error),
    });
    this.photos = new ContactPhotos(options.contactPhotos ?? null, {
      on: () => readContactPhotos(this.store),
      turnOff: () => setContactPhotos(this.store, false),
      // the windows ask again for what they show (refs to photos that went are dropped)
      changed: (gone) => this.server.emit("icons", { icons: {}, reset: true, ...(gone ? { photosGone: true as const } : {}) }, { origins: ["renderer", "dev"] }),
      yieldTurn: () => this.platform.yield(),
      failed: () => log.warn("icons.contacts_failed", {}),
      listed: (durationMs) => log.info("icons.contacts", { durationMs }),
      now: () => this.now(),
    });
    this.codeWatch = new CodeWatch({
      lookup: async (p) => {
        // review #3, plan 320: a mailbox that no longer holds the code's address (removed, replaced) gives nothing; its
        // watch ends. It follows the Terno account's mailbox, not the owner's
        const code = this.pro.codeChallenge();
        if (!code || code.accountId !== p.accountId || (await this.mailboxOf(code.email)) !== p.accountId) {
          this.codeWatch.end();
          return null;
        }
        const hit = await this.store.sync.latestCode(p);
        return hit && { code: hit.code };
      },
      found: (clientId, code) => this.server.emitTo(clientId, "proCode", { code }),
      ended: (clientId) => this.server.emitTo(clientId, "proCode", { code: null }),
      syncNow: (accountId) => this.syncInBackground(accountId),
      watch: (key, accountId, forMs) => this.quickChecks.watch(key, accountId, forMs),
      unwatch: (key) => this.quickChecks.unwatch(key),
      now: () => this.now(),
      log: (message, error) => this.log("warn", message, error instanceof Error ? error.message : error),
    });
    this.icons = new IconService({
      transport: options.iconTransport ?? null,
      files: this.platform.files,
      base: this.store.autocomplete.snapshotBase,
      web,
      now: () => this.now(),
      assertSite: async (url) => void (await this.net.assert("icons", url)),
      siteIconsOn: () => readSiteIcons(this.store),
      // the senders' icons are for the user's own windows, never for agents
      emit: (payload) => this.server.emit("icons", payload, { origins: ["renderer", "dev"] }),
      timeouts: options.iconTimeouts,
      photos: this.photos,
    });
    if (options.online === false) this.icons.network(false);
    // plan 381: a background launch starts away, before anything can call a model or Terno's server
    if (options.away) this.front.set(true);
    if (options.phoneNotices) this.alerted = new AlertedPhone({ store: this.store, port: options.phoneNotices, link: () => this.devices.alertLink(), changed: () => this.devices.updateListener() });
    // the web build has no process of its own to be awake in: only a Mac speaks for the phone
    if ((options.host?.kind ?? "desktop") === "desktop")
      this.phoneAlerts = new PhoneAlerts({ store: this.store, engine: () => this.devices.records(), now: () => this.now(), yieldTurn: () => this.platform.yield(), whatMatters: (arrivals) => this.today.noticeVerdict(arrivals) });
    this.left = new LeftForNextWake(this.store);
    this.attention = new Attention({
      store: this.store,
      host: options.attention ?? null,
      // mail for the user's own windows, never for agents
      emit: (notice) => this.server.emit("notify", notice, { origins: ["renderer", "dev"] }),
      publishCounts: () => this.emitCounts(),
      now: () => this.now(),
      yieldTurn: () => this.platform.yield(),
      // plan 273: with What matters first, what it counts
      whatMatters: (arrivals) => this.today.noticeVerdict(arrivals),
      ...(options.host?.kind === "mobile" && { announces: "whatMatters" as const, said: (ids: number[]) => this.left.said(ids).catch(() => {}) }),
      ...(this.alerted && { peer: this.alerted }),
    });
    this.gate.onChange((changes) => this.switchesChanged(changes));
    this.ready = this.init();
    this.server = new RpcServer(createHandlers(this), {
      onError: (error, method, payload) => {
        // the original failure, captured once here (an RpcError wrapping it carries it as its cause)
        const original = error instanceof Error && error.cause !== undefined ? error.cause : error;
        captureError(original, { code: "rpc.handler_threw", fields: { method, rpcCode: payload.code }, expected: false });
        this.log("error", `rpc ${method} failed`, original instanceof Error ? original.stack : original);
      },
      authorize: async (method, ctx) => {
        await this.ready;
        return this.authorize(method, ctx);
      },
      onDisconnect: (ctx) => {
        // plan 272: a renderer that went (closed, reloaded) leaves no read running and no bytes kept
        this.originals.dropClient(ctx.clientId);
        this.nativeSenders.disconnected(ctx.clientId);
        this.aiService.disconnected(ctx.clientId);
        this.writing.disconnected(ctx.clientId);
        this.actions.disconnected(ctx.clientId);
        this.replies.disconnected(ctx.clientId);
        this.quickChecks.disconnected(ctx.clientId);
        this.agentWaits.disconnected(ctx.clientId);
        this.agentSearches.disconnected(ctx.clientId);
        this.codeWatch.disconnected(ctx.clientId);
        this.calendar.editingCalendars(ctx.clientId, []);
        this.calendar.remote.forget(ctx.clientId);
      },
    });
  }

  /** Startup reads: the persisted model and crash recovery of ops, before any RPC or worker runs. */
  readonly ready: Promise<void>;

  /** the MCP socket while it listens, set by startAgentSocket */
  agents: {
    connected(): number;
    tokenSince(): number;
    rotate(): { disconnected: number; tokenSince: number };
    /** plan 185: copies of files handed to agents (Node only: the socket is) */
    files: { ticket(): number; write(store: MailStore, accountId: number, ref: import("@terno/core").AttachmentRef, yieldTo: () => Promise<void>, ticket: number): Promise<string> };
  } | null = null;
  /** plan 183: opens and closes that socket as the user turns agents on and off; on hosts that have one (Node) */
  agentConnector: {
    /** listens while agents are on, nothing exists while they're off */
    sync(): Promise<void>;
    /** on, but the last start failed (the next sync retries) */
    failed(): boolean;
    /** for good: what is open closes, and nothing opens after */
    stop(): Promise<void>;
  } | null = null;

  get host(): HostInfo {
    const host = this.options.host ?? FULL_HOST;
    // plan 22: website icons where there is a way to fetch them; plan 328: contacts' photos where a source is installed
    return { ...host, capabilities: { ...host.capabilities, ...(this.options.providers.smtp && { nativeSmtp: true }), siteIcons: !!this.options.iconTransport, contactPhotos: this.photos.available } };
  }

  private async init(): Promise<void> {
    await this.store.ready;
    // plan 264: the start compacts the ledger against the accounts that exist (removed ones' bindings, retired pauses);
    // an inventory that can't be read just now leaves it as it is (a start's job, never a reason not to start)
    let live: Set<string> | undefined = new Set<string>();
    try {
      for (const account of await this.store.accounts.list()) {
        const stamp = await this.store.accounts.stamp(account.id);
        if (stamp) live.add(`${stamp.id}/${stamp.createdAt}`);
      }
    } catch { live = undefined; }
    const accounts = live;
    this.cooldown = await ProviderCooldown.open(this.store.providerCooldown, { wallNow: () => this.now(), elapsedNow: () => performance.now(), random: () => Math.random() }, { changed: () => this.cooldownChanged(), loaded: () => void this.cooldownLoaded(true).catch(() => {}) }, accounts && ((id, createdAt) => accounts.has(`${id}/${createdAt}`)));
    await this.cooldownLoaded();
    // plan 211: before any worker asks
    this.gate.set(await this.store.accounts.list());
    await this.categorizer.load();
    // plan 351 §2.3: an old plain-text signature joins the list once (a few accounts; never a reason not to start)
    await this.signatures.adoptLegacy(this.now()).catch((error: unknown) => this.log("warn", "Old signatures could not be moved", { error: String(error) }));
    const recovered = await this.store.ops.recover(this.now());
    if (recovered.requeued || recovered.unknown) {
      log.info("ops.recovered", { count: recovered.requeued + recovered.unknown });
      this.log("info", "recovered ops after restart", recovered);
    }
  }

  /**
   * What a start does with the Google ledger once it is read (plan 264: at once, or when a recovery reads it after the
   * start's read failed). A hold (plan 62: a clock check, or evidence it couldn't resolve) is only lifted by Check clock,
   * and no control for it ships: each start lifts them, re-waiting each hold's full retained pause from now (nothing is
   * released early). In batches below the gate's write slots, drained between.
   */
  private async cooldownLoaded(late = false): Promise<void> {
    const cooldown = this.cooldown!;
    const lifted = this.options.checkClockOnStart === false ? 0 : await cooldown.liftHolds();
    if (lifted) {
      const wait = cooldown.nextWakeDelay();
      this.log("info", `${lifted} held Google pause(s) were lifted; ${wait === null ? "nothing waits" : `requests resume in ${Math.ceil(wait / 1000)} s`}`);
    }
    for (const id of cooldown.boundAccountIds()) {
      const stamp = await this.store.accounts.stamp(id);
      if (stamp) this.cooldownAccounts.set(id, { ...stamp, kind: (await this.store.accounts.get(id))?.kind ?? "" });
    }
    if (late) this.cooldownChanged();
  }

  private cooldownChanged(): void {
    this.cooldownVersion++;
    this.admissionSnapshot = undefined;
    if (this.stopped || this.options.autoSync === false || !this.cooldown) return;
    // plan 263 (Codex critique #7): a change that lands after the timer is due but before its callback would erase the
    // wake (the row is ready now, so nextWakeDelay skips it): it runs here instead
    // (the next delay first: a row that expires between the two reads is due here, never skipped by both; review #3)
    const delay = this.cooldown.nextWakeDelay();
    const due = this.cooldownTimer !== null && performance.now() >= this.cooldownDue;
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    this.cooldownTimer = null;
    if (due) this.cooldownWake();
    if (delay !== null) {
      this.cooldownDue = performance.now() + delay;
      this.cooldownTimer = setTimeout(() => {
        this.cooldownTimer = null;
        this.cooldownWake();
        this.cooldownChanged();
      }, delay);
    }
    this.kickWorker();
    for (const id of this.admissionSync) {
      if (this.syncing.has(id) || !this.connectivity.canSync(id) || !this.requestsReady(id)) continue;
      this.admissionSync.delete(id);
      this.syncInBackground(id);
    }
  }

  /**
   * A timed Google cooldown ended: every account Google admits now syncs, whatever the network says (the pass is a
   * probe offline). One in a pass is followed by another (syncAgain: that runs offline too); the admission set's loop
   * that follows skips what's syncing, so nothing starts twice (plan 263, Codex critique #6, code review #4).
   */
  private cooldownWake(): void {
    for (const id of this.requests.keys()) {
      if (!this.requestsReady(id)) continue;
      if (this.syncing.has(id)) this.syncAgain.add(id);
      else this.syncInBackground(id);
    }
  }

  /**
   * Plan 263 (Codex code review #1): the sync machinery nobody awaits (the poll, a reconnect, going offline) reports
   * its failure; never an unhandled rejection.
   */
  private inBackground(work: Promise<unknown>): void {
    work.catch((error: unknown) => { if (!this.stopped) captureError(error, { code: "sync.failed" }); });
  }

  /**
   * Plan 263 (Codex critique #2): a pass nobody awaits (the poll, a retry, a push, a wake). What fails before its own
   * error handling (a store read, a provider that can't be made) is reported, never an unhandled rejection: on desktop
   * that ends the backend, and every account with it. The next pass (the poll, or offline the probe) tries again.
   */
  private syncInBackground(accountId: number, o?: { quick?: boolean }): void {
    (o ? this.syncAccount(accountId, undefined, o) : this.syncAccount(accountId)).catch((error: unknown) => {
      if (this.stopped) return;
      captureError(error, { code: "sync.failed" });
      this.log("warn", `sync failed for account ${accountId}`, error instanceof Error ? error.message : String(error));
    });
  }

  /** Before mailbox proof, Google admission belongs to the installation, never a claimed address. */
  initialGoogleRequests(codeExchange = false, accountId?: number) {
    return this.initialOAuthRequests("gmail", codeExchange, accountId);
  }

  /**
   * A sign-in's requests (the code exchange, the identity reads), admitted by the installation's ledger for that
   * provider's services, and by the account's once it's bound (plan 259, review round 3: Microsoft's too).
   */
  async initialOAuthRequests(kind: OAuthKind, codeExchange = false, accountId?: number) {
    const services = OAUTH_SERVICES[kind]!;
    const busy = kind === "outlook" ? "errors.microsoft.capacity" : "errors.google.capacity";
    await this.ready;
    const policy = this.cooldown!.requestsFor("installation", () => !this.stopped && !this.abort.signal.aborted);
    const stamp = accountId === undefined ? null : await this.store.accounts.stamp(accountId);
    // A known target may refuse admission; unverified proof responses still charge installation only.
    const bound = stamp && await this.cooldown!.bindingFor(stamp) ? await this.cooldown!.requestsForAccount(stamp, () => !this.stopped && !this.abort.signal.aborted) : undefined;
    const close = () => { policy.close(); bound?.close(); };
    const failure = (error: unknown) => {
      return error instanceof ProviderCooldownError && error.cooldown.kind === "capacity" ? new ProviderError(L(busy), true) : error;
    };
    const check = () => {
      try {
        for (const scope of [policy, ...(bound ? [bound] : [])]) {
          scope.check({ request: { endpoint: services.mail, purpose: "identity-proof" } });
          scope.check({ request: { endpoint: services.identity, purpose: "identity-proof" } });
          if (codeExchange) scope.check({ request: { endpoint: services.token, purpose: "authorization-code" } });
        }
        if (this.net.providerPending() >= 64) throw new ProviderError(L(busy), true);
      } catch (error) { throw failure(error); }
    };
    try { check(); } catch (error) { close(); throw error; }
    return {
      request: (descriptor: RequestDescriptor, input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        check();
        return this.net.fetchProvider(policy, descriptor)(input, init).catch((error: unknown) => {
          throw failure(error);
        });
      },
      close,
    };
  }

  private requestsReady(id: number): boolean {
    const requests = this.requests.get(id);
    try { requests?.check({ endpoint: requests.services.mail, purpose: "mail" }); return true; }
    catch { return false; }
  }

  private operationAdmission(): Promise<OpAdmission> {
    if (this.admissionSnapshot) return this.admissionSnapshot;
    const version = this.cooldownVersion;
    return this.admissionSnapshot = (async () => {
      const snapshot = await this.cooldown!.admission((id) => this.cooldownAccounts.get(id));
      const blocked = [...snapshot.blockedAccountIds, ...[...this.requests].filter(([id, requests]) => requests.paused && !this.statuses.get(id)?.signInRequired).map(([id]) => id)];
      // plan 259: each OAuth provider's lanes: its own mail service at the installation, the shared request capacity
      const kinds: Partial<Record<OAuthKind, KindAdmission>> = { ...snapshot.kinds };
      for (const [kind, services] of Object.entries(OAUTH_SERVICES) as [OAuthKind, OAuthServices][]) {
        const lanes = snapshot.kinds[kind];
        const all = !!lanes?.all || this.cooldown!.state("installation", services.mail).kind !== "ready";
        kinds[kind] = { unverified: !!lanes?.unverified, all: all || version !== this.cooldownVersion, sends: !this.net.providerAvailable("send"), background: !this.net.providerAvailable("background") };
      }
      return copyOpAdmission({ ...snapshot, blockedAccountIds: blocked, kinds,
        // plan 107: an account changing its folders is passed by until it's done (the worker is kicked then)
        pausedAccountIds: [...this.folderChanges.keys()] });
    })();
  }

  now(): number {
    return this.options.now();
  }

  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void {
    this.options.log?.(level, message, extra);
  }

  connect(transport: Transport, ctx: CallContext): () => void {
    return this.server.connect(transport, ctx);
  }

  /** Plan 249: live mail the dated reader passed its hard gates, marked for the words' second reader when a show rule exists. */
  private async wantedMark(m: { messageId: number; threadId: number; arrivedAt: number }): Promise<void> {
    if (!(await this.words.rules()).some((r) => r.effect === "show")) return;
    if (await this.store.whatMatters.wanted.marks.add({ ...m, source: "live" }, this.now())) this.words.worker.wake();
  }

  /** Starts background work (model rebuild, unfinished moves, sync loops, the ops worker); resolves once they are scheduled. */
  async start(): Promise<void> {
    // plan 475: the calendar grants, before any account's session refreshes (Microsoft's asks the calendar's scope by them)
    await this.calendar.remote.load().catch((error: unknown) => this.log("warn", "calendar grants couldn't be read", error instanceof Error ? error.name : error));
    await this.ready;
    if (this.stopped) return;
    // plan 123: only Terno's own Google clients; a secret saved for one of the user's goes (before the keychain move,
    // which would otherwise open and seal it again)
    await forgetOwnGoogleClient(this).catch((error: unknown) => void captureError(error, { code: "google.own_client_cleanup_failed" }));
    // plan 258: what Photos from Google left on disk (its contacts' addresses and photo URLs)
    void this.icons.forgetGooglePhotos();
    // plan 328: on, with a source: watching Contacts and listed (in the background; the avatars ask again once it lands)
    void this.photos.start().catch(() => {});
    // before anything syncs: secrets sealed by Única are sealed again (or stay pending, and Settings asks for them)
    if (this.options.legacySecrets) {
      // plan 293 (CASA 4.1.4): its failures are logged by fixed codes, never an exception's text or a secret's name
      await migrateLegacySecrets(this.store, this.secrets, this.options.legacySecrets).catch((error: unknown) => {
        captureError(error, { code: "keychain.migration_failed" });
        this.log("warn", "keychain migration failed; it is retried on the next start");
      });
      if (this.stopped) return;
    }
    if (this.stopped) return;
    // plan 426: what planned forwards before device-local approvals still plans, kept once before anything syncs
    await this.categorySync.migrateApprovals().catch((error: unknown) => this.log("warn", "forward approvals couldn't be kept; tried again on the next start", error instanceof Error ? error.name : error));
    // plan 134: marked mail waits for the engine's turn
    if (!this.categorizer.ready) void this.categorizer.rebuild().then(() => this.aiAssist.wake());
    // plan 41: the badge as it is now (a restarted backend puts it back), before any sync changes it
    await this.attention.start().catch((error: unknown) => void captureError(error, { code: "notify.failed" }));
    if (this.stopped) return;
    // plan 381: an account synced in an earlier life brings news from its first pass in this one (a first sync doesn't)
    if (this.options.catchUpIsNews) for (const account of await this.store.accounts.list()) if (account.syncState.lastSyncAt != null) for (const a of this.deciders) a.prime(account.id);
    // plan 17: old mail's facts, and threads requeued before a quit, in slices
    this.facts.wake();
    // plan 321 §1: categories and filters made before v91 get their name on every device, in slices
    void this.fillSyncIds().catch((error: unknown) => this.log("warn", "categories' sync ids couldn't be filled", error instanceof Error ? error.message : error));
    // the digest's timer, and anything a quit left pending
    void this.today.start().catch((error: unknown) => captureError(error, { code: "ai.failed" }));
    // plan 87: reminders come due whether or not mail syncs (what came due while it was closed shows at once); a background
    // launch reads them once its check's passes are in (a reply they bring ends a no-reply reminder before it's said:
    // Astra's review, 12), or at the front
    if (!this.front.away) this.refreshReminders();
    // plan 179: what's pinned (a change to mail looks again only while something is)
    this.pins.refresh().catch((error: unknown) => {
      captureError(error, { code: "pins.failed" });
      this.log("warn", "pins couldn't be read", error instanceof Error ? error.message : error);
    });
    // plan 86: the Gmail tabs of mail stored before them, once (and again whenever what's yours changes)
    this.tabs.start();
    // plan 484: the addresses that reach you, from the mail stored before them, once
    this.routes.start();
    // plan 94: what came due while Terno was closed goes now
    this.scheduled.poke();
    // plan 298: the stored entitlement verified; Terno's server asked only for a linked account's due refresh
    // plan 381: away (a background launch), Pro's entitlement is read but Terno's server isn't asked: the front asks (windowFocus)
    await this.pro.start({ wake: !this.front.away }).catch((error: unknown) => this.log("warn", "Pro couldn't start", error instanceof Error ? error.name : error));
    // plan 320: a paired Mac's records engine pulls once; an unpaired one does nothing
    // plan 551: open() builds local state and the engine (needed by beforeIngest); catchUp() talks to Terno's server
    // unawaited so launch doesn't block on it; scheduledSync waits until catchUp() settles in front (plan 371 revision 3)
    const devices = async () => {
      if (this.stopped) return;
      await this.devices.open().catch((error: unknown) => this.log("warn", "Devices couldn't start", error instanceof Error ? error.name : error));
      if (this.stopped) return;
      this.pendingCatchUp = true;
      this.startDevicesCatchUp();
    };
    // plan 381: Devices pulls records and may join, Pro asks Terno's server: away, they wait for the front
    if (this.front.away) {
      if (this.options.watchPhone) await this.devices.prepareDecisions().catch(() => {});
      this.atFront = async () => {
        this.refreshReminders();
        await this.pro.front().catch((error: unknown) => this.log("warn", "Pro couldn't start", error instanceof Error ? error.name : error));
        await devices();
      };
    } else await devices();
    // plan 116: forwards a quit left waiting (or half sent), and new mail a crash left unlooked-at
    void this.forwards.start().catch((error: unknown) => {
      captureError(error, { code: "forward.failed" });
      this.log("warn", "forwards couldn't start", error instanceof Error ? error.message : error);
    });
    // plan 211 (revision 10): the offers' answers become the accounts already checked, once, before either worker starts;
    // failed, nothing is checked until a start where it works (Codex code review 3: a declined check would be made)
    const checks = await upgradeChecks(this.store, this.now()).then(
      () => true,
      (error: unknown) => {
        captureError(error, { code: "ai.failed" });
        this.log("warn", "the checks' upgrade failed; it is retried on the next start", error instanceof Error ? error.name : "error");
        return false;
      },
    );
    if (this.stopped) return;
    // plan 132: summaries a quit left queued; awaited (one settings read): no sync may start before ingest knows it's on
    await this.followups.start({ checks }).catch((error: unknown) => {
      captureError(error, { code: "ai.failed" });
    });
    // plan 204: what a quit left marked; awaited, for ingest's question
    await this.dated.start({ checks }).catch((error: unknown) => {
      captureError(error, { code: "ai.failed" });
    });
    await this.summaries.start().catch((error: unknown) => {
      captureError(error, { code: "ai.failed" });
      this.log("warn", "summaries couldn't start", error instanceof Error ? error.message : error);
    });
    // plan 134: the one-time reset, then what a quit left marked; awaited like summaries, for ingest's question
    await this.aiAssist.start().catch((error: unknown) => {
      captureError(error, { code: "ai.failed" });
      this.log("warn", "categorization assist couldn't start", error instanceof Error ? error.message : error);
    });
    // plan 133: one setting read; nothing runs unless the feature has been used
    void this.writing.learner.start().catch((error: unknown) => {
      captureError(error, { code: "ai.failed" });
      this.log("warn", "voice learner couldn't start", error instanceof Error ? error.name : "error");
    });
    // plan 68: a folder rebuild a quit interrupted goes on where it was
    void this.rebuildFolders();
    // a resume that fails waits for the next start (its journal is intact); it must never crash the backend
    for (const m of await this.store.categories.unfinishedMoves()) {
      this.finishMove(m.batchId).catch((error: unknown) => {
        captureError(error, { code: "move.resume_failed" });
        this.log("warn", `move ${m.batchId} couldn't be resumed`, error instanceof Error ? error.message : error);
      });
    }
    // plan 183: the MCP socket, only if the user turned agents on
    await this.agentConnector?.sync();
    if (this.options.autoSync === false) return;
    this.idleTimer = setInterval(() => void this.categorizer.idle(), 10 * 60_000);
    this.idleTimer.unref?.();
    // a new start is a fresh look at the network: ops parked for it in the last session try again
    if (this.connectivity.online) await this.store.ops.resumeNetwork(null, this.now());
    for (const account of await this.store.accounts.list()) {
      // plan 25: a refusal kept across the quit gets one recheck, and no watcher knocking with the same password
      if (this.connectivity.online && account.kind === "imap" && (await this.accountStatus(account.id)).recheck) {
        this.lifetime(account.id);
        this.connectivity.track(account.id);
        void this.recheckSignIn(account.id, "start");
      } else {
        // plan 540: launched behind, the check's own pass is the first (or the front's wake): one before it would bring mail
        // its reading and Pro's proof aren't ready for
        this.startAccount(account, !this.front.away);
        // plan 264: a Gmail session the keychain wouldn't open last time may open now
        if (isOAuthKind(account.kind) && (await this.accountStatus(account.id)).keychainRefused) void this.recheckSignIn(account.id, "start");
      }
    }
    this.syncTimer = setInterval(() => this.inBackground(this.tick()), this.options.syncIntervalMs);
    this.kickWorker();
  }

  /**
   * The poll (folders push doesn't watch) and push's heartbeat. Nothing while offline (the
   * connectivity probes cover it); an account in backoff waits for its retry.
   */
  private async tick(): Promise<void> {
    if (!this.connectivity.online || this.stopped) return;
    // plan 475: connected calendars ride this tick (every time while Calendar shows, about every 15 minutes otherwise)
    this.calendar.remote.tick();
    for (const account of await this.store.accounts.list()) {
      // started here, not after the sync: a long or failing pass mustn't postpone it (one probe per watcher)
      const life = this.lifetimes.get(account.id);
      void this.providers.get(account.id)?.then((p) => { if (life && this.current(life)) p?.heartbeat?.(); }, () => {});
      // plan 25: one that needs a sign-in isn't asked at every poll (a refused login, again and again, locks
      // accounts out); signing in again lifts it, and recheckSignIn tries the saved password at moments the user would
      // plan 263 (Codex code review #1): one account's failed read (removed meanwhile) doesn't end the others' poll
      // plan 451 (Codex critique 1): nor behind a pass still running: queued, it would start the moment a failing pass ended
      // and pass over the retry's backoff (a read times out at 60 s, the poll comes every 40); the next poll looks again
      try {
        // read after the await: a pass a push started meanwhile counts (Codex code review 2); a quick check doesn't hold the
        // poll off (it reads the Inbox only): the full pass follows it if the account may sync then, so a quick check that
        // failed still waits its retry (Codex code review 4)
        if ((await this.accountStatus(account.id)).signInRequired || this.connectivity.pending(account.id)) continue;
        if (!this.syncing.has(account.id)) this.syncInBackground(account.id);
        else if (this.quickPasses.has(account.id)) this.pollBehindQuick.add(account.id);
      } catch (error) { if (this.stopped) return; captureError(error, { code: "sync.failed" }); }
    }
  }

  /**
   * Plan 176: a window gained or lost focus (a renderer's own on the web; on desktop, main's word for every window,
   * which a mail frame's focus doesn't hide). With autoSync off nothing syncs by itself, so nothing starts here.
   */
  windowFocus(clientId: string, focused: boolean): void {
    if (focused) this.inFront.add(clientId);
    else this.inFront.delete(clientId);
    this.devices.updateListener();
    if (this.options.autoSync !== false) this.quickChecks.focus(clientId, focused);
    // plan 328: back in front, access to Contacts may have been taken away in System Settings meanwhile
    if (focused) void this.photos.recheck();
    // plan 298: a purchase being paid in the browser is asked about when Terno comes back to the front
    if (focused) this.pro.focused();
    // plan 320 §4.5: a paired Mac pulls its devices' records when it comes to the front
    if (focused) this.devices.wake();
    // plan 540: iOS's permission may have changed in Settings meanwhile
    if (focused) void this.alerted?.refresh();
    if (focused) void this.mailWatches?.front();
    // plan 475: a window showing Calendar back in front reads its connected calendars
    if (focused) this.calendar.remote.front();
  }

  /**
   * Plan 381: the phone left the screen (true) or came back (false). Away, background tasks' model calls wait for the
   * front (plan 370 §3): a phone behind other apps makes none and takes no leases.
   */
  away(away: boolean): void {
    this.front.set(away && !this.stopped);
    if (away && !this.stopped) this.frontGen++;
    this.devices.updateListener();
    if (away && !this.stopped) {
      // plan 549: flush deferred lastSyncAt before the OS suspends or kills the app so background checks don't starve accounts
      for (const status of this.statuses.values()) void status.flush().catch(() => {});
      return void this.suspendBehind();
    }
    if (this.stopped) return;
    // a background check left the ops quiet as it ended: in front they run
    this.resumeBehind();
    // plan 540: what was left for the front is read now; the app is open, so no later wake announces it, and one still
    // under way reads nothing more from behind if the app leaves again
    this.wakeReading?.revoke();
    this.dated.wake();
    void this.left.keep([]).catch(() => {});
    const start = this.atFront;
    this.atFront = null;
    // what a start away left (Devices' start), then what Devices was asked while away (Astra's review, 5)
    const ready = (async () => {
      await start?.();
      if (!start && this.pendingCatchUp) this.startDevicesCatchUp();
      await this.devices.front();
    })().catch(() => {});
    // Plan 488: after a background launch the reader can resume before Devices has even made its engine.
    if (start) this.startingDevices = ready.then(() => this.devices.records()?.settled()).finally(() => { this.startingDevices = null; });
  }

  /**
   * Plan 387 (Astra's review, 7): behind, push stops first (each watcher's pending connect and timer with it, so nothing
   * reconnects behind the app), then every provider drops its sockets. Back in front, the host's wake resets them and
   * push comes back (`reconnect`).
   */
  private suspendBehind(): void {
    for (const off of this.unwatch.values()) off();
    this.unwatch.clear();
    for (const [id, p] of this.providers) {
      const life = this.lifetimes.get(id);
      void p.then((provider) => { if (life && this.current(life)) provider?.suspend?.(); }, () => {});
    }
  }

  /** plan 381: the ops are quiet because the phone went behind (not for a quit or an update) */
  private quietBehind = false;

  /** plan 387 (Codex code review 7): when a background check last took each IMAP account (in memory: a cold launch
   * orders by the last pass that worked) */
  private readonly behindAdmitted = new Map<number, number>();

  /**
   * Plan 381 (Astra's review, 3): the ops go quiet as the phone's background work ends (a check, a notification's
   * action), so no send is left talking to its server when iOS suspends the app. Only while away: back in front meanwhile
   * (the drain awaits), they run again rather than stay paused. "sending": a send still is at `deadlineMs`; its op stays
   * running, so a relaunch's recovery reads it as unknown and never sends it again.
   */
  async quietForBackground(deadlineMs: number): Promise<"idle" | "sending"> {
    if (!this.front.away || this.stopped) return "idle";
    this.quietBehind = true;
    const quiet = await this.quiesce(deadlineMs);
    // back in front while it drained: the front's resume may have come before the drain went quiet, so it's done again
    if (!this.front.away) {
      this.quietBehind = false;
      this.resume();
    }
    return quiet;
  }

  /** plan 540 stage 3: who hears of arriving mail: this device's own notices, and the person's phones */
  private get deciders(): Attention[] {
    return this.phoneAlerts ? [this.attention, this.phoneAlerts.attention] : [this.attention];
  }

  private beginArrivals(accountId: number): PassArrivals {
    const all = this.deciders.map((a) => a.beginPass(accountId));
    return { add: (ids) => all.forEach((a) => a.add(ids)), end: () => all.forEach((a) => a.end()) };
  }

  /** the person's notification switches changed */
  async noticesChanged(): Promise<void> {
    await this.attention.refresh();
    await this.alerted?.refresh();
  }

  /**
   * Plan 540 stage 3: where a tapped alert opens: its message, or its mailbox once that was checked; null: neither is here.
   * One known only by its id may be in any mailbox: they're all checked, and the first to have it ends the wait.
   */
  async alertTarget(alert: AlertName, signal: AbortSignal, threads?: readonly number[]): Promise<{ accountId: number; threadId: number | null } | null> {
    const find = async (o?: AlertSearch) => (await this.alerted?.where(alert, o)) ?? null;
    const at = await find({ threads });
    const settled = at ? at.threadId !== null || !("ref" in alert) : "holds" in alert;
    if (settled || signal.aborted) return at;
    const accounts = at ? [at.accountId] : (await this.store.accounts.list()).map((a) => a.id);
    let over = false;
    const brought = async (id: number) => {
      // a pass already under way (the launch's) may bring it: another only when it didn't
      for (const pass of [() => this.syncing.get(id), () => this.syncAccount(id)]) {
        const running = over ? undefined : pass();
        if (!running) continue;
        await running.catch(() => {});
        if (over) break;
        const found = await find({ accounts: [id] });
        if (found?.threadId) return found;
      }
      throw new Error("not here yet");
    };
    const found = await within(Promise.any(accounts.map(brought)).catch(() => null), performance.now() + TAP_SYNC_MS, signal);
    over = true;
    return found ?? (await find()) ?? at;
  }

  /** plan 381: the ops a background end left quiet run again (a new check, an action, the front) */
  resumeBehind(): void {
    if (!this.quietBehind) return;
    this.quietBehind = false;
    this.resume();
  }

  /** plan 381: what a start away from the screen left for the front (Devices' start) */
  private startingDevices: Promise<void> | null = null;
  private atFront: (() => Promise<void>) | null = null;
  /** plan 551: catchUp() hasn't completed in the foreground yet; if away(true) or exhaustion cuts it short, a later recovery event retries it before scheduledSync.started() */
  private pendingCatchUp = false;
  /** plan 551: a Pro/session recovery arrived while catchUp() was already running; retry once if that run exhausts */
  private retryCatchUpOnExhausted = false;
  private devicesCatchUp: Promise<void> | null = null;
  /** monotonic generation bumped on away(true) so a rapid away(true) -> away(false) while catchUp() is suspended still forces a foreground retry */
  private frontGen = 0;

  private retryDevicesCatchUp(o?: { deferIfRunning?: boolean }): boolean {
    if (!this.pendingCatchUp || this.stopped || this.front.away) return false;
    if (this.devicesCatchUp) {
      if (o?.deferIfRunning) this.retryCatchUpOnExhausted = true;
      return false;
    }
    this.startDevicesCatchUp();
    return true;
  }

  private startDevicesCatchUp(): void {
    if (this.stopped || this.front.away || this.devicesCatchUp) return;
    this.retryCatchUpOnExhausted = false;
    const gen = this.frontGen;
    const run = this.devices
      .catchUp()
      .catch((error: unknown): "settled" | "interrupted" | "exhausted" => {
        this.log("warn", "Devices couldn't catch up", error instanceof Error ? error.name : error);
        return this.stopped || this.front.away || this.frontGen !== gen ? "interrupted" : "settled";
      })
      .then((result) => {
        if (this.devicesCatchUp === run) this.devicesCatchUp = null;
        if (this.stopped) return;
        if (result === "interrupted" || this.front.away || this.frontGen !== gen) {
          if (!this.front.away && this.pendingCatchUp) this.startDevicesCatchUp();
          return;
        }
        if (result === "exhausted") {
          if (this.retryCatchUpOnExhausted && this.pendingCatchUp && !this.front.away) {
            this.startDevicesCatchUp();
          }
          return;
        }
        this.retryCatchUpOnExhausted = false;
        this.pendingCatchUp = false;
        this.scheduledSync.started();
      });
    this.devicesCatchUp = run;
  }

  /** A decision wake only refreshes the local projection and its notifications. */
  async decisionWake(signal: AbortSignal): Promise<"idle" | "updated" | "failed"> {
    if (!this.front.away || this.stopped || signal.aborted) return "idle";
    await this.renewProof(signal);
    // The headless engine hasn't run start(). A reminder can post during application itself.
    await this.attention.refresh();
    const finished = await this.devices.pullDecisions(signal);
    if (this.stopped || signal.aborted || !this.front.away) return "idle";
    if (finished !== "updated") return finished;
    await this.reminders.refresh();
    await this.sendCounts();
    await this.attention.settle();
    return finished;
  }

  /**
   * Plan 381: one bounded look for a background wake (iOS's app refresh), `until` on the monotonic clock (performance.now).
   * What a wake can't leave for the screen goes first (reminders that came due, scheduled sends, queued actions); then a
   * pass of every account that may sync, waited for until BACKGROUND_SETTLE_MS before `until`; then the counts (the badge)
   * and what the passes found is said at once (Attention.settle). `finished` is false when `until` came first: the passes
   * go on until the app is suspended, and finish on the next wake or in front. Never the Pro account's records or a join:
   * those are for the screen (plan 370 §3).
   */
  private mailGrant?: MailGrant;

  async backgroundCheck(o: { until: number; signal?: AbortSignal; hint?: MailHint }, done?: ReadonlyMap<number, number>): Promise<{ finished: boolean; updated?: boolean }> {
    const running = this.mailGrant;
    if (running) {
      const result = await within(running.task, o.until, o.signal);
      if (!result || o.signal?.aborted) return { finished: false };
      const covered = !o.hint || (!o.hint.renew && o.hint.accounts.every((a) => heard(running, a.accountId, o.hint!)));
      if (result.finished && covered) return this.finishGrant(o, running, true);
      if (performance.now() + BACKGROUND_DRAIN_MS + BACKGROUND_SETTLE_MS >= o.until) return { finished: false };
      // the check that ran did the others: this one is for what the hint names
      return this.backgroundCheck(o, result.finished ? running.checked : undefined);
    }
    const grant: MailGrant = this.mailGrant = { task: this.checkMail(o, done).finally(() => { this.mailGrant = undefined; }), checked: new Map(), inserted: false };
    const result = await grant.task;
    return this.finishGrant(o, grant, result.finished);
  }

  private async finishGrant(o: { hint?: MailHint; signal?: AbortSignal }, grant: MailGrant, finished: boolean) {
    if (!o.hint) return { finished };
    const { hint } = o;
    const ids = hint.accounts.filter((a) => heard(grant, a.accountId, hint)).map((a) => a.id);
    if (ids.length && !o.signal?.aborted) await o.hint.ack(ids).catch(() => {});
    return { finished: finished && (!o.hint.accounts.length || ids.length > 0), updated: grant.inserted };
  }

  /** Plan 540 (2c): Pro's proof ran out while the phone slept: asked for again, for this long at most, before what needs it. */
  private async renewProof(signal?: AbortSignal): Promise<void> {
    if (this.front.away && this.connectivity.online) await within(this.pro.renewBehind().catch(() => {}), performance.now() + PROOF_MS, signal);
  }

  /**
   * Plan 540 (2c): What matters' reader reads this wake's mail, beside the passes that bring it, starting with what the last
   * wakes left. `end` stops it, waits for it to be still, and leaves what it didn't reach for the next wake.
   */
  private wakeReading: WakeReading | null = null;
  private readonly left: LeftForNextWake;

  private async readBehind(until: number, signal?: AbortSignal): Promise<void> {
    const left = await this.left.read().catch(() => []);
    await this.attention.resume(left);
    // the front may have come meanwhile: it reads the whole queue
    if (!this.front.away || this.stopped) return;
    this.dated.readBehind(this.wakeReading = new WakeReading(left, { until, signal }));
  }

  private async endReading(by: number): Promise<void> {
    // back in front meanwhile, the reader has the whole queue: what it's asking about goes on
    if (this.front.away) this.wakeReading?.end();
    else this.wakeReading?.revoke();
    this.wakeReading = null;
    this.dated.readBehind(null);
    if (this.front.away) await within(this.dated.settled(), by);
  }

  async mailHint(signal: AbortSignal): Promise<MailHint | null> {
    if (!this.options.watchPhone || !this.front.away || this.stopped) return null;
    return resolveMailHint(this.store, async () => {
      return this.front.away && !this.stopped ? this.devices.backgroundMailAccess(signal) : null;
    }, signal);
  }

  private async checkMail(o: { until: number; signal?: AbortSignal; hint?: MailHint }, done?: ReadonlyMap<number, number>): Promise<{ finished: boolean }> {
    try {
      return await this.checkWithin(o, done);
    } finally {
      // whatever threw: no permission to read outlives its wake
      if (this.wakeReading) await this.endReading(0);
    }
  }

  private async checkWithin(o: { until: number; signal?: AbortSignal; hint?: MailHint }, done?: ReadonlyMap<number, number>): Promise<{ finished: boolean }> {
    if (this.stopped) return { finished: true };
    // iOS's expiry (Astra's review, 6): nothing more is waited for, and the ops go quiet with what time is left
    const signal = o.signal;
    if (signal?.aborted) return { finished: false };
    const settleBy = o.until - BACKGROUND_SETTLE_MS;
    // a send started here has BACKGROUND_DRAIN_MS to finish before the settle (Astra's review, 4)
    const drainFrom = settleBy - BACKGROUND_DRAIN_MS;
    await this.renewProof(signal);
    if (this.front.away) await this.readBehind(settleBy, signal);
    // the ops a check before this one left quiet (below) go again
    this.resumeBehind();
    // scheduled sends that came due while the phone slept go now (plan 370 §8 4), queued actions with them
    await within(this.scheduled.refresh().catch(() => undefined), drainFrom, signal);
    this.kickWorker();
    const passes: Promise<void>[] = [];
    const watches = this.mailWatches;
    if (watches && this.front.away && this.connectivity.online && drainFrom > performance.now()) {
      // Pairing can be waiting on another operation. Ordinary account passes always start independently.
      const deadline = AbortSignal.timeout(Math.max(1, Math.floor(drainFrom - performance.now())));
      const grant = signal ? AbortSignal.any([signal, deadline]) : deadline;
      const renew = this.devices.backgroundMailAccess(grant).then((link) => {
        if (link && !grant.aborted && !this.stopped && this.front.away && this.connectivity.online)
          return watches.behind(link, grant, o.hint?.renew);
      }).catch(() => {});
      passes.push(within(renew, drainFrom, grant));
    }
    /** plan 387 (Astra's review, 6): IMAP passes this check starts, closed at its settle unless the front took them */
    const behind = new AbortController();
    const owned: number[] = [];
    if (this.connectivity.online) {
      const imap: { id: number; lastSyncAt: number }[] = [];
      const requested = new Set(o.hint?.accounts.map((a) => a.accountId));
      for (const account of await this.store.accounts.list()) {
        if (this.stopped) break;
        if (done?.has(account.id) && !requested.has(account.id)) continue;
        // one waiting out a retry or a cooldown keeps its own time (a frozen timer that's overdue fires as the app wakes)
        const retryAt = this.connectivity.retryAt(account.id);
        if (this.connectivity.pending(account.id) && retryAt !== null && retryAt > this.now()) continue;
        const status = await this.accountStatus(account.id);
        if (status.signInRequired) continue;
        // a pass already running (the launch's own) is waited for, not followed by another (Neon's review, 3)
        const running = this.syncing.get(account.id);
        // plan 540: a hint is about mail a pass already under way may have missed: another follows that one
        if (running && requested.has(account.id)) {
          if (account.kind === "imap") owned.push(account.id);
          passes.push(running.catch(() => {}).then(() => this.stopped || signal?.aborted ? undefined : this.syncAccount(account.id, undefined, { signal: behind.signal })).catch(() => {}));
        } else if (running) passes.push(running.catch(() => {}));
        // the last time a check took it, too: a pass the settle cut keeps its old lastSyncAt (Codex code review 7)
        else if (account.kind === "imap") imap.push({ id: account.id, lastSyncAt: Math.max(status.project().lastSyncAt ?? 0, this.behindAdmitted.get(account.id) ?? 0) });
        else passes.push(this.syncAccount(account.id).catch(() => {}));
      }
      // a TLS connect and a login take a second or two each: a few accounts a check, the least recently checked first
      for (const { id } of imap.sort((a, b) => Number(requested.has(b.id)) - Number(requested.has(a.id)) || a.lastSyncAt - b.lastSyncAt).slice(0, BACKGROUND_IMAP_ACCOUNTS)) {
        owned.push(id);
        this.behindAdmitted.set(id, this.now());
        passes.push(this.syncAccount(id, undefined, { signal: behind.signal }).catch(() => {}));
      }
    }
    // a server that stalls a handshake or a FETCH would hold the pass past iOS's time: at the settle (or once the passes
    // are in), still behind, the check's own IMAP passes end and their sessions close, so the app freezes with no socket
    // open (a pass the front took over meanwhile goes on)
    const releaseBehind = () => {
      if (!this.front.away || this.stopped || !owned.length) return;
      behind.abort(new DOMException("The background check ended", "AbortError"));
      for (const id of owned) void this.providers.get(id)?.then((provider) => provider?.suspend?.(), () => {});
    };
    // plan 449 (Codex 8): what's due goes before the drain: once the passes are in, the scheduled sends are looked at
    // again (a reply's check a pass just cleared) and the worker has its turn with what this check queued, by drainFrom
    const all = Promise.all(passes).then(async () => {
      if (this.stopped || signal?.aborted) return true;
      await this.scheduled.refresh().catch(() => undefined);
      await this.workerSettled(Math.max(0, drainFrom - performance.now()));
      return true;
    });
    // no send left talking to its server when iOS suspends the app (it would come back unknown): the worker goes quiet
    // once the passes are in or at drainFrom, whichever is first, with the drain's time still ahead (Neon's review, 4;
    // Astra's, 4), and stays quiet until the next wake or the front; the passes themselves may go on to settleBy
    const drained = within(all, drainFrom, signal).then(() => this.quietForBackground(signal?.aborted ? 0 : Math.max(0, settleBy - performance.now())));
    let finished = (await within(all, settleBy, signal)) ?? false;
    // plan 540: the reading of what the passes brought, for what's left before the settle
    if (this.wakeReading) {
      if (finished) await within(this.dated.settled(), settleBy, signal);
      await this.endReading(settleBy + READING_END_MS);
    }
    // nothing the worker sent is cut here (Codex code review 5, checked): ops share the passes' one session, in order, a
    // move waits for the pass (plan 107), and the drain stops the worker as the passes end; only a change queued behind a
    // pass the settle cuts is left unknown, as iOS's deadline would leave it
    releaseBehind();
    // after the passes: a reply this wake brought settles a no-reply reminder before it's said (Neon's review, 4)
    if (!this.stopped) await within(this.reminders.refresh().catch((error: unknown) => void captureError(error, { code: "reminders.failed" })), settleBy, signal);
    // a send still under way isn't a finished check: iOS hears so
    if ((await drained) === "sending") finished = false;
    if (this.stopped) return { finished };
    // the badge now, not after the counts' coalescing
    await this.sendCounts().catch((error: unknown) => void captureError(error, { code: "notify.failed" }));
    // bounded too: a screen still reading the store when iOS's time ends says its notice on the next wake
    await within(this.attention.settle(), o.until, signal);
    if (this.front.away) await within(this.left.keep(this.attention.unsaid).catch(() => {}), o.until, signal);
    return { finished: finished && !signal?.aborted };
  }

  /** Plan 335: how a copied code's conversation is read (the handlers' own read: the reader's journal and undo). */
  private readCopied: ((messageId: number) => Promise<void>) | null = null;

  bindCodeCopy(read: (messageId: number) => Promise<void>): void {
    this.readCopied = read;
  }

  /** Plan 335: a code was copied from its notification: read, as copying it in the app reads it. Never says the code. */
  async codeCopied(messageId: number): Promise<void> {
    await this.readCopied?.(messageId).catch((error: unknown) => void captureError(error, { code: "notify.code_read_failed" }));
  }

  /** Plan 328 revision 11: the source the profile's demo edition chose, set before start() (the desktop's demo). */
  useContactPhotos(source: ContactPhotoSource | null): void {
    this.photos.use(source);
  }

  /**
   * Plan 176: one quick check, the minute after a window gained focus. Only accounts whose provider takes quick passes
   * (`quickChecks`: Gmail; Outlook's when it comes) and that are synced and healthy: one in a first sync, a backfill
   * or a pass, one that failed (it waits for its retry or the poll; a failure that isn't retried isn't repeated every
   * 5 s) or that needs a sign-in is left alone. Push accounts (IMAP) already hear of new mail.
   */
  private async quickCheck(): Promise<void> {
    const admitted = (accountId: number) => !this.syncing.has(accountId) && this.quickAdmitted(accountId);
    for (const account of await this.store.accounts.list()) {
      if (!admitted(account.id) || !quickHealthy((await this.accountStatus(account.id)).project())) continue;
      const provider = await this.provider(account.id).catch(() => null);
      // admitted again: a blur, offline or another pass may have come while those were read
      if (provider?.quickChecks && admitted(account.id)) this.syncInBackground(account.id, { quick: true });
    }
  }

  /**
   * Plan 176: a quick pass may go now: a window has focus within the minute and the account may sync. The poll not
   * running yet (before start) or at all (autoSync off) has nothing to hurry. Asked again as the pass starts (it can
   * wait behind a folder change) and just before the provider, so a blur or offline meanwhile drops it quietly.
   */
  private quickAdmitted(accountId: number): boolean {
    return !this.stopped && this.syncTimer !== null && this.quickChecks.covers(accountId) && this.connectivity.canSync(accountId);
  }

  /**
   * Plan 304: this window's code field watches the mailbox the code was just sent to (plan 320: the Terno account's,
   * when it's connected here; the owner's or not); the code comes as `proCode` to this window only. Nothing to watch for
   * (no code mailed, its mailbox not here, expired, the window gone): `watching: false`, the field is typed as before.
   */
  watchCode(ctx: CallContext): { watching: boolean } {
    const c = this.pro.codeChallenge();
    if (!c || !this.server.connected(ctx)) return { watching: false };
    return { watching: this.codeWatch.start({ clientId: ctx.clientId, accountId: c.accountId, fromEmail: c.fromEmail, sentAt: c.sentAt, until: c.until }) };
  }

  /** Plan 320 §4.7 item 5: the windows in front now (a code prompt opens only on a Mac someone is looking at) */
  private readonly inFront = new Set<string>();

  /**
   * Plan 320 §4.7 item 6: the Pro account's mailbox here, as a place to hide a join message, when its provider has one
   * (null: not connected here, or a provider without one: a code instead). Each call reads the provider afresh.
   */
  private async joinMailboxOf(email: string): Promise<JoinBox | null> {
    const accountId = await this.mailboxOf(email);
    if (accountId === null) return null;
    const account = await this.store.accounts.get(accountId);
    const box = (await this.provider(accountId))?.joinMailbox;
    if (!account || !box) return null;
    const kind = account.kind === "outlook" ? "graph" : account.kind === "gmail" ? "gmail" : "imap";
    return { kind, write: (raw, kept, signal) => box.write(raw, kept, signal), hide: (p, s) => box.hide(p, s), read: (p, s) => box.read(p, s), remove: (p, s) => box.remove(p, s), sweep: (b, s) => box.sweep(b, s) };
  }

  /**
   * Plan 320 §4.7 item 1: a pass stored mail in the Pro mailbox: Terno's newest sign-in mail there (from the sender the
   * server names, a code in it, the last day, Spam and Trash included) knocks once per message. One indexed lookup.
   */
  private async codeMailKnock(accountId: number, account?: Pick<Account, "email"> | null): Promise<void> {
    // plan 381: a phone behind answers no join (plan 370 §3); a pass in front looks at the last day again
    if (this.front.away) return;
    // plan 567: skip DB, Keychain decrypt, and signature verify on non-Pro installs and non-Pro mailboxes;
    // the Pro mailbox still runs even on 0-arrival passes so background->foreground pairing stays intact
    const proEmail = this.pro.cachedShareEmail();
    if (proEmail === null) return;
    if (proEmail !== undefined && account !== undefined) {
      if (!account || account.email.trim().toLowerCase() !== proEmail.trim().toLowerCase()) return;
    }
    const access = await this.pro.shareAccess();
    if (!access?.pro || (await this.mailboxOf(access.email)) !== accountId) return;
    const from = await this.pro.codeFrom();
    if (!from) return;
    const hit = await this.store.sync.latestCode({ accountId, fromEmail: from, since: this.now() - 24 * 60 * 60_000, includeTrash: true });
    if (hit) await this.devices.codeMailSeen(hit.messageId);
  }

  /** per Outlook account: when its hidden folder was last looked at, and the newest join seen there */
  private readonly hiddenLooks = new Map<number, { at: number; newest: number | null }>();

  /** True while `seen` is within the 60 s Outlook hidden-folder cooldown (a backward clock jump never locks it out). */
  private hiddenLookCooling(seen: { at: number } | undefined): boolean {
    if (!seen) return false;
    const elapsed = this.now() - seen.at;
    return elapsed >= 0 && elapsed < 60_000;
  }

  /**
   * Plan 320, the real-mailbox run: Gmail's and IMAP's join messages sit in Trash, which a pass stores (and drops),
   * knocking; Outlook's sit in a hidden folder no pass lists, so a device signed in with the account's own proof (no
   * mail sent) went unheard. A pass of the Pro mailbox on Outlook looks at that folder's newest message, at most once a
   * minute, and knocks when it's new (the first look: when it's from the last day). Nothing for other accounts.
   */
  private async hiddenJoinKnock(accountId: number, account?: Pick<Account, "kind" | "email"> | null): Promise<void> {
    if (this.front.away) return;
    // plan 567: syncAccount already read `before` (account.kind is immutable); avoid accounts.get on Gmail/IMAP
    if (account !== undefined && account?.kind !== "outlook") return;
    const life = this.lifetime(accountId);
    if (!this.current(life)) return;
    const target = account === undefined ? await this.store.accounts.get(accountId) : account;
    if (!this.current(life) || target?.kind !== "outlook") return;
    // plan 567: check the 60 s cooldown and cached Pro mailbox before touching shareAccess/Keychain/accounts.list
    if (this.hiddenLookCooling(this.hiddenLooks.get(accountId))) return;
    const proEmail = this.pro.cachedShareEmail();
    if (proEmail === null) return;
    if (proEmail !== undefined && target.email.trim().toLowerCase() !== proEmail.trim().toLowerCase()) return;
    const access = await this.pro.shareAccess();
    if (!this.current(life) || !access?.pro || (await this.mailboxOf(access.email)) !== accountId) return;
    if (!this.current(life)) return;
    // re-check after awaits so overlapping passes still reserve the minute once
    const seen = this.hiddenLooks.get(accountId);
    if (this.hiddenLookCooling(seen)) return;
    // the minute reserved before the look (the Codex review: overlapping passes, and a failing look, each looked again)
    const reservation = { at: this.now(), newest: seen?.newest ?? null };
    this.hiddenLooks.set(accountId, reservation);
    const box = (await this.provider(accountId))?.joinMailbox;
    if (!this.current(life)) {
      if (this.hiddenLooks.get(accountId) === reservation) this.hiddenLooks.delete(accountId);
      return;
    }
    if (!box?.newest) return;
    let newest: number | null;
    try {
      newest = await box.newest(AbortSignal.timeout(30_000));
    } catch (error) {
      if (!this.current(life) && this.hiddenLooks.get(accountId) === reservation) this.hiddenLooks.delete(accountId);
      throw error;
    }
    // plan 567 (Codex review #3): don't repopulate hiddenLooks or knock if the account was removed while newest() ran
    if (!this.current(life) || this.hiddenLooks.get(accountId) !== reservation) {
      if (this.hiddenLooks.get(accountId) === reservation) this.hiddenLooks.delete(accountId);
      return;
    }
    this.hiddenLooks.set(accountId, { at: this.now(), newest: newest ?? seen?.newest ?? null });
    if (newest === null || !(seen ? newest > (seen.newest ?? 0) : newest > this.now() - 24 * 60 * 60_000)) return;
    // the joiner writes its message before it asks the server: knocked now, and twice more while that ask arrives
    this.devices.knock();
    for (const wait of [15_000, 45_000]) setTimeout(() => { if (this.current(life)) this.devices.knock(); }, wait).unref?.();
  }

  /** Plan 320 §4.7 item 1: a hidden join message knocks only in the Pro account's own mailbox (the code review, G14) */
  private async joinMessageKnock(accountId: number): Promise<void> {
    if (this.front.away) return;
    const access = await this.pro.shareAccess();
    if (access?.pro && (await this.mailboxOf(access.email)) === accountId) this.devices.knock();
  }

  /** Plan 320: the connected mailbox holding this address (Terno's code to it is watched for there), or null. */
  private async mailboxOf(email: string): Promise<number | null> {
    const address = email.trim().toLowerCase();
    return (await this.store.accounts.list()).find((a) => a.email.trim().toLowerCase() === address)?.id ?? null;
  }

  /** Plan 304: this window's code field went away (never another window's watch). */
  stopCodeWatch(ctx: CallContext): { ok: true } {
    this.codeWatch.stop(ctx.clientId);
    return { ok: true };
  }

  /**
   * Plan 191: an agent waits up to `waitMs` for new mail on one account (a code, a reply). Refused, in words for the
   * agent, when no mail can come (no such account, a sign-in to redo, offline). `checks` says how the account hears of
   * new mail meanwhile: every 5 s (a synced, healthy account whose provider takes quick checks: only then is it
   * watched), by push (IDLE on the Inbox), or only at the poll (a first sync or a backfill under way, a failure waiting
   * for its retry, autoSync off).
   */
  async waitForAgentMail(p: { ctx: CallContext; accountId: number; match: AgentWaitMatch; waitMs: number }): Promise<AgentWaitResult & { checks: "quick" | "push" | "poll" }> {
    // i18n-ignore: for the agent, which tells the user
    if (!(await this.store.accounts.get(p.accountId))) throw new RpcError("NOT_FOUND", `No account ${p.accountId}. list_accounts gives the ids.`);
    const account = await this.accountStatus(p.accountId);
    const status = account.project();
    // i18n-ignore: as above
    if (account.signInRequired) throw new RpcError("UNAVAILABLE", "This account needs the user to sign in again in Terno. No new mail arrives until they do.");
    // i18n-ignore: as above
    if (!this.connectivity.online || status.status === "offline" || status.connection?.state === "offline") throw new RpcError("UNAVAILABLE", "Terno is offline, so no new mail can arrive. Ask the user to check their connection.");
    const provider = await this.provider(p.accountId).catch(() => null);
    // watched whenever its provider takes quick checks: each check asks again whether the account is healthy, so one
    // mid-pass now is checked once that pass is over (Codex code review #4)
    const quick = !this.stopped && this.syncTimer !== null && provider?.quickChecks === true;
    const checks = quick && (quickHealthy(status) || (status.status === "syncing" && quickHealthy({ ...status, status: "idle" }))) ? "quick" : !this.stopped && this.syncTimer !== null && provider?.watch ? "push" : "poll";
    // the agent may have gone while those were read (its disconnect already ended its waits): nothing to start for it
    // i18n-ignore: nobody reads it (the connection is gone)
    if (!this.server.connected(p.ctx)) throw new RpcError("UNAVAILABLE", "The agent's connection closed.");
    try {
      return { ...(await this.agentWaits.wait({ clientId: p.ctx.clientId, accountId: p.accountId, match: p.match, waitMs: p.waitMs, quick })), checks };
    } catch (error) {
      if (error instanceof AgentWaitBusyError) throw new RpcError("UNAVAILABLE", error.message);
      throw error;
    }
  }

  // ───────────────────────────── network (plan 20) ─────────────────────────────

  /** The host's word on the network: desktop's main (a route or address change, a wake), the web page (online/offline). */
  networkChanged(online: boolean, reason: NetReason): void {
    if (this.stopped) return;
    this.syncTrace.network(online, reason);
    // plan 87: a timer runs late across sleep: a wake looks at once (sync or not)
    if (reason === "wake") {
      // plan 320 §4.5: a paired Mac pulls its devices' records on waking
      this.devices.wake();
      this.refreshReminders();
      // plan 475: and a window showing Calendar reads its connected calendars
      this.calendar.remote.front();
      this.today.wake();
      this.scheduled.poke();
      void this.scheduledSync.wake();
      // plan 321 §5: the look sends only what this Mac may (a home past its hour holds until it confirms, here)
      this.forwards.poke();
      this.forwardHomes.wake();
    }
    // plan 132: what waited for the provider to be reachable
    if (online) {
      // plan 551: coming back online retries a pending Devices catch-up ("wake" already retried via devices.wake())
      if (reason !== "wake") this.retryDevicesCatchUp();
      // plan 321 §5 (review A14): a home's confirmation or a take that couldn't go tries again now, not on its backoff
      if (reason !== "wake") this.forwardHomes.wake();
      // plan 371: a claim, a report or a cancel that couldn't go tries again now
      if (reason !== "wake") void this.scheduledSync.wake();
      this.summaries.wake({ network: true });
      this.followups.wake({ network: true });
      this.dated.wake({ network: true });
      this.aiAssist.wake({ network: true });
    }
    if (this.options.autoSync === false) return;
    breadcrumb("sync", "net.changed", { netReason: reason, online });
    this.connectivity.network(online, reason);
  }

  /**
   * Plan 400 (Astra's code review, 2): the passes running for these accounts (every one, or one) ended, or `bound` ms
   * went by, whichever is first. Count mail errors and a paired records check that failed or is still pending.
   */
  async passesEnded(accountId: number | null, records?: Promise<boolean>, bound = 20_000): Promise<number> {
    const ids = [...this.syncing.keys()].filter((id) => accountId === null || id === accountId);
    // a pass that threw failed; one that ended says so in its state: an error, offline, or the failure it'll retry
    // (a good pass clears lastError)
    const ended = ids.map((id) => this.syncing.get(id)!.then(() => true, () => false));
    let caughtUp = !records;
    if (records) ended.push(records.then((ok) => (caughtUp = ok)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcomes = await Promise.race([Promise.all(ended), new Promise<null>((done) => (timer = setTimeout(() => done(null), bound)))]);
    clearTimeout(timer);
    let failed = caughtUp ? 0 : 1;
    for (const account of await this.store.accounts.list()) {
      if (this.stopped || (accountId !== null && account.id !== accountId)) continue;
      const threw = outcomes !== null && outcomes[ids.indexOf(account.id)] === false;
      const { status, connection, lastError } = (await this.accountStatus(account.id)).project();
      if (threw || status === "error" || status === "offline" || connection || lastError) failed++;
    }
    return failed;
  }

  /** "Retry now" (the user: every account or one) or a window regaining focus (offline accounts, rate-limited). */
  async retryNow(accountId: number | null, reason: "user" | "focus"): Promise<void> {
    if (this.stopped) return;
    for (const account of await this.store.accounts.list()) if (accountId === null || account.id === accountId) await this.accountStatus(account.id);
    if (reason === "user") {
      // Retry starts its accounts itself: one also waiting for Google's admission isn't started again by the wake
      // its policy recovery causes (plan 263, Codex code review #6)
      for (const id of this.admissionSync) if (accountId === null || accountId === id) this.admissionSync.delete(id);
      for (const [id, requests] of this.requests) if (accountId === null || accountId === id) requests.recoverPolicy();
      // plan 264: the gate's own way back too: a faulted store read again, a held pause lifted (re-waited from now)
      await this.cooldown?.retry().catch(() => {});
      this.cooldownChanged();
    }
    const ids = this.connectivity.retryNow(accountId, reason);
    // those accounts' probes are gone now: they sync whatever resuming their ops does (plan 263, Codex critique #5)
    try {
      if (reason === "user") {
        let resumed = false;
        for (const id of ids) resumed = (await this.store.ops.resumeNetwork(id, this.now())).length > 0 || resumed;
        if (resumed) this.kickWorker();
      }
    } finally {
      for (const id of ids) this.syncInBackground(id);
    }
    for (const account of await this.store.accounts.list()) {
      if (accountId !== null && account.id !== accountId) continue;
      void this.recheckSignIn(account.id, reason);
    }
  }

  /** Plan 451: the syncing's details for a report (`sync.details`), from memory: nothing of the mail. */
  async syncDetails(): Promise<SyncDetails> {
    // the reads that wait first, then everything sampled in one turn: a pass that ends meanwhile can't show both ended and
    // running (Codex code review 7)
    const listed = await this.store.accounts.list();
    const statuses = await Promise.all(listed.map(async (account) => [account, await this.accountStatus(account.id)] as const));
    const trace = this.syncTrace.snapshot();
    const accounts = statuses.map(([account, status]): SyncDetails["accounts"][number] => {
      const state = status.project();
      const kept = trace.accounts.get(account.id);
      return {
        id: account.id,
        kind: isAccountKind(account.kind) ? account.kind : "unknown",
        // known values only, field by field, and the error as a key the catalog has (Codex critique 12, code review 3)
        ...syncFacts(state),
        error: state.lastErrorI18n && typeof state.lastErrorI18n.key === "string" && hasKey(state.lastErrorI18n.key) ? state.lastErrorI18n.key : null,
        paused: this.requests.get(account.id)?.paused ?? false,
        ready: this.requestsReady(account.id),
        retry: { at: this.connectivity.retryAt(account.id), failures: this.connectivity.failures(account.id), waiting: this.connectivity.pending(account.id) },
        syncing: this.syncing.has(account.id),
        again: this.syncAgain.has(account.id),
        admission: this.admissionSync.has(account.id),
        running: kept?.running ?? [],
        passes: kept?.passes ?? [],
      };
    });
    // a sync pass's requests are background ones: their own admission (Codex code review 8)
    return { at: this.now(), online: this.connectivity.online, epoch: this.connectivity.epoch, providerPending: this.net.providerPending(), providerAvailable: this.net.providerAvailable("background"), requests: this.net.providerRequests(), network: trace.network, push: this.mailWatches ? { registered: this.devices.phoneRegistered, ...this.mailWatches.facts() } : null, accounts };
  }

  /**
   * Plan 25: a server that refused an IMAP account's saved password may take it again (a glitch, a lockout
   * lifted). At a moment the user would try again (a launch, a network change, Retry, the window's focus at
   * most every ten minutes) the saved password gets one login: IMAP for a refusal IMAP made, IMAP and SMTP as a
   * sign-in proves them when the refusal's protocol is unknown (one kept across a quit). Accepted, the refusal
   * lifts as a sign-in would; refused, nothing changes. Gmail's refusal is a revoked grant: only a sign-in
   * answers it. Lifted, the account watches and syncs again.
   */
  private async recheckSignIn(accountId: number, reason: "start" | "network" | "user" | "focus"): Promise<boolean> {
    const life = this.lifetimes.get(accountId);
    if (!life || !this.current(life) || this.rechecking.has(accountId)) return false;
    const last = this.rechecked.get(accountId);
    if (reason === "focus" && last !== undefined && this.now() - last < RECHECK_FOCUS_MS) return false;
    this.rechecking.add(accountId);
    try {
      const account = await this.store.accounts.get(accountId);
      const status = await this.accountStatus(accountId);
      const scope = status.recheck;
      // plan 264: a Gmail refusal the keychain made (it wouldn't open the saved Google session) is ours to recheck,
      // locally: once the session opens, the refusal lifts as a sign-in would. Google's own refusal waits for one.
      if (isOAuthKind(account?.kind) && scope && status.keychainRefused && this.current(life)) {
        this.rechecked.set(accountId, this.now());
        const recover = status.localRecoveryProof(this.statusAuthority(life));
        if (!await this.accountRead(life, () => this.getSecret(`account:${accountId}:refreshToken`, "recheck")) || !this.current(life)) return false;
        await recover();
        if (status.signInRequired) return false;
        // as an IMAP recheck (plan 263): push and a pass start whatever resuming its ops does
        try { await this.resumeAuth(accountId); } finally {
          this.watchAccount(accountId);
          this.syncInBackground(accountId);
        }
        return true;
      }
      if (account?.kind !== "imap" || !scope || !this.current(life)) return false;
      // plan 387 (Codex code review 4): no login behind the screen; the front's wake rechecks (reconnect)
      if (this.front.away) return false;
      this.rechecked.set(accountId, this.now());
      // a refusal published while the login runs is newer than its answer
      const recover = status.recoveryProof(this.statusAuthority(life), scope);
      if (scope === "incoming") {
        const provider = await this.provider(accountId);
        if (!provider || !this.current(life)) return false;
        await provider.verify();
      } else {
        const config = (await this.store.accounts.config<ImapAccountConfig>(accountId))?.config;
        const password = await this.getSecret(`account:${accountId}:password`, "recheck");
        if (!config || !password || !this.current(life)) return false;
        await this.options.providers.verifyImap(config, password);
      }
      await recover();
      if (status.signInRequired) return false;
      // the hold is gone (no probe, no poll knew of it): push and a pass start whatever resuming its ops does (plan 263)
      try { await this.resumeAuth(accountId); } finally {
        this.watchAccount(accountId);
        this.syncInBackground(accountId);
      }
      return true;
    } catch {
      // a refused (or failed) recheck never discharges the sign-in hold
      return false;
    } finally {
      this.rechecking.delete(accountId);
    }
  }

  /**
   * Online, or the network changed: every socket is presumed dead. Providers drop theirs (push
   * reconnects at once), the host drops its pooled HTTP sockets, push that was paused offline comes
   * back and ops parked for the network go. Connectivity then syncs every account.
   */
  private async reconnect(reason: NetReason): Promise<void> {
    if (this.stopped) return;
    log.info("net.changed", { netReason: reason, online: true });
    this.options.onNetworkReset?.();
    // A phone wake follows its focus event, which just opened the socket.
    this.devices.reconnected(reason !== "wake" || this.options.host?.kind !== "mobile");
    if (reason !== "wake") this.retryDevicesCatchUp();
    this.icons.network(true);
    for (const [id, p] of this.providers) {
      const life = this.lifetimes.get(id)!;
      void p.then((provider) => { if (this.current(life)) provider?.reset?.(); }, () => {});
    }
    // each account on its own: one server slow to answer its login holds up nobody else's mail
    await Promise.all((await this.store.accounts.list()).map(async (account) => {
      await this.recheckSignIn(account.id, "network");
      // a watcher would only knock with a password its server refuses
      if (!this.unwatch.has(account.id) && !(await this.accountStatus(account.id)).signInRequired) this.watchAccount(account.id);
      await this.store.ops.resumeNetwork(account.id, this.now());
      // the worker paused while offline: whatever is due goes now
      this.kickWorker();
    }));
  }

  /** The host went offline: push stops (its sockets are dead anyway), the worker waits, accounts say so. */
  private async wentOffline(): Promise<void> {
    if (this.stopped) return;
    log.info("net.changed", { netReason: "offline", online: false });
    this.devices.updateListener();
    this.icons.network(false);
    for (const off of this.unwatch.values()) off();
    this.unwatch.clear();
    if (this.workerTimer) clearTimeout(this.workerTimer);
    this.workerTimer = null;
    const offline = L("errors.network.offline");
    const lifetimes = new Map(this.lifetimes);
    const networkEpoch = this.connectivity.epoch;
    for (const account of await this.store.accounts.list()) {
      // a sign-in to redo stays what it is
      const life = lifetimes.get(account.id);
      if (!life || account.syncState.status === "error" || !this.store.isOpen || !this.current(life)) continue;
      await (await this.accountStatus(account.id)).network({ live: () => this.current(life) && !this.connectivity.online && this.connectivity.epoch === networkEpoch }, {
        status: "offline",
        lastError: offline.message,
        lastErrorI18n: textRef(offline) ?? null,
        connection: { state: "offline", retryAt: this.connectivity.retryAt(account.id) },
      });
    }
    if (this.store.isOpen) await this.emitAccounts();
  }

  /**
   * Before a quit or an update: no op starts from now on (claimed ones go
   * back to the queue untouched), and a send already talking to its server
   * gets until `deadlineMs`. "sending" means one still is: the caller either
   * resumes and asks again once sends settle, or stops anyway (the send is
   * then recovered as unknown, never resent).
   */
  async quiesce(deadlineMs: number): Promise<"idle" | "sending"> {
    const until = this.now() + Math.max(0, deadlineMs);
    // plan 158: a send held for its Undo goes now: whoever quit a moment after Send means it to go, not at the next launch
    if (await this.scheduled.releaseHolds().catch(() => 0)) await this.workerSettled(deadlineMs);
    deadlineMs = until - this.now();
    this.draining = true;
    if (this.workerTimer) clearTimeout(this.workerTimer);
    this.workerTimer = null;
    // the rest of a claimed batch (behind a slow op of the same account) goes back now, before any answer:
    // a send waiting there must never be left "running" for recovery to call unknown
    for (const id of this.undispatched) {
      this.undispatched.delete(id);
      await this.store.ops.release(id, this.now());
    }
    if (this.sendsInFlight.size === 0) return "idle";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = await Promise.race([
      this.sendsIdle().then(() => true),
      new Promise<boolean>((r) => (timer = setTimeout(() => r(false), Math.max(0, deadlineMs)))),
    ]);
    clearTimeout(timer);
    return settled ? "idle" : "sending";
  }

  /** The quit or update was put off: ops run again. */
  resume(): void {
    if (!this.draining) return;
    this.draining = false;
    this.kickWorker();
  }

  /** Runs the worker now, and resolves once it has gone through what's ready, or at the deadline. */
  private async workerSettled(deadlineMs: number): Promise<void> {
    const running = this.workerRunning ? new Promise<void>((r) => this.workerIdle.push(r)) : this.runWorker();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([running, new Promise((r) => (timer = setTimeout(r, Math.max(0, deadlineMs))))]);
    clearTimeout(timer);
  }

  /** Resolves once no send is in flight. */
  sendsIdle(): Promise<void> {
    return this.sendsInFlight.size === 0 ? Promise.resolve() : new Promise((r) => this.sendsSettled.push(r));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    // plan 293: what's folded of the access record is written now
    this.nativeSenders.stop();
    this.secrets.flush();
    this.originals.stop();
    for (const timer of this.backfillTimers.values()) clearTimeout(timer);
    this.backfillTimers.clear();
    this.gmailRenewals.clear();
    for (const flow of this.signIns.values()) flow.abort();
    this.signIns.clear();
    this.abort.abort();
    const openingRetirement = this.store.cancelOpening?.();
    void this.ready.catch(() => {});
    this.aiAssist.stop();
    this.mailWatches?.close();
    this.devices.stop();
    this.summaries.stop();
    this.followups.stop();
    this.dated.stop();
    void this.words.worker.stop();
    this.incoming.close();
    const retirement = (async () => {
      let failed: { error: unknown } | undefined;
      try { await this.options.incomingProcessor?.close(); }
      catch (error) { failed = { error }; }
      try { await this.options.incomingProcessor?.whenIdle(); }
      catch (error) { failed ??= { error }; }
      return failed;
    })();
    // plan 183: agents cut off and the socket gone before anything they could call closes (a start in flight included)
    const agentsClosed = this.agentConnector?.stop();
    this.connectivity.stop();
    this.quickChecks.stop();
    // plan 191: waits end now; a look still reading the store is awaited before it closes (below)
    const agentWaitsStopped = this.agentWaits.stop();
    this.codeWatch.stopAll();
    const accountsClosed = Promise.allSettled([...this.lifetimes.values()].map((life) => this.dropAccount(life.id, { remove: life.removing })));
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.idleTimer) clearInterval(this.idleTimer);
    if (this.countsTimer) clearTimeout(this.countsTimer);
    for (const a of this.deciders) a.stop();
    this.front.set(false);
    this.reminders.stop();
    this.calendar.stop();
    // plan 475: the conversation the calendar is following finishes; nothing more is read for it (awaited below)
    const invitationsStopped = this.invitations.close();
    this.pins.stop();
    this.threadSync.stop();
    this.aiActs.stop();
    await this.today.stop();
    // plan 94: no new scheduled send starts; the one in flight finishes before the store closes (awaited below)
    const scheduledStopped = this.scheduled.stop();
    this.scheduledSync.stop();
    const forwardsStopped = this.forwards.stop();
    this.forwardHomes.stop();
    this.takeover.stop();
    if (this.forwardSyncTimer) clearTimeout(this.forwardSyncTimer);
    for (const n of this.autoNotices.values()) if (n.timer) clearTimeout(n.timer);
    this.categorizer.stop();
    // the slice in flight finishes; the next start resumes where the store's progress says
    await this.writing.learner.stop();
    await this.facts.stop();
    await this.tabs.stop();
    await this.routes.stop();
    if (this.workerTimer) clearTimeout(this.workerTimer);
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    for (const off of this.unwatch.values()) off();
    await accountsClosed;
    await agentsClosed;
    await scheduledStopped;
    await forwardsStopped;
    await invitationsStopped;
    await Promise.allSettled([...this.bodyJobs.values()].map((job) => job.promise));
    // let an in-flight ops batch finish writing before the database closes
    for (let i = 0; this.workerRunning && i < 200; i++) await new Promise((r) => setTimeout(r, 10));
    await openingRetirement;
    await this.ready.catch(() => {});
    // its snapshots are written before the store closes under them
    await this.autocomplete.close().catch(() => {});
    // fetches in flight aborted, the icon index written
    await this.icons.close().catch(() => {});
    try {
      await this.categorizer.persist();
    } catch (error) {
      captureError(error, { code: "categorize.persist_failed" });
      this.log("warn", "could not persist the categorization model", error instanceof Error ? error.message : error);
    }
    const failedRetirement = await retirement;
    // the store closes whatever came before it: a cooldown that couldn't confirm its last write still lets the database
    // go, so the phone can open it again (Astra's plan 379 review)
    try {
      await this.cooldown?.close();
    } finally {
      await agentWaitsStopped;
      await this.store.close();
    }
    if (failedRetirement) throw failedRetirement.error;
  }

  // ───────────────────────────── permissions ─────────────────────────────

  /** Plan 183: an agent reaches only what the user turned on, at the level they chose (AGENT_METHODS). */
  private async authorize(method: MethodName, ctx: CallContext): Promise<boolean> {
    if (ctx.origin !== "mcp") return true;
    const needed = AGENT_METHODS[method];
    if (!needed) return false;
    const agents = await readAgents(this.store);
    // a connection that outlived the switch gets nothing
    // i18n-ignore: for the agent, which tells the user
    if (!agents.enabled) throw new RpcError("FORBIDDEN", "Agents are turned off in Terno. Ask the user to turn on Settings → Agents → Allow agents.");
    if (!accessAllows(agents.access, needed)) throw new RpcError("FORBIDDEN", agentRefusal(needed, method));
    return true;
  }

  // ───────────────────────────── secrets ─────────────────────────────

  /**
   * null: none saved. Throws SecretUnreadableError when one is saved but can't be opened (sealed by Única and not
   * migrated, or refused by the keychain): a fixed message saying where to enter it again, never what the keychain said.
   * `component`: who asks, for the access record (plan 293).
   */
  async getSecret(name: string, component: SecretComponent = "other"): Promise<string | null> {
    return (await this.openStored(name, component))?.plain ?? null;
  }

  /** getSecret's read, with the exact blob it opened (plan 293: what a refused grant's delete compares against). */
  private async openStored(name: string, component: SecretComponent): Promise<{ plain: string; blob: Uint8Array } | null> {
    const stored = await this.store.secrets.get(name);
    if (!stored) {
      this.secrets.missing(name, component);
      return null;
    }
    const blob = Uint8Array.from(stored);
    if ((await readKeychainState(this.store))?.pending[name] === blobFingerprint(blob)) throw new SecretUnreadableError(name, true);
    try {
      return { plain: await this.secrets.open(name, blob, component), blob };
    } catch {
      // the access record holds the failure's category; this line says only which operation
      this.log("warn", "saved secret couldn't be opened", { op: "decrypt" });
      throw new SecretUnreadableError(name, false);
    }
  }

  async setSecret(name: string, value: string, component: SecretComponent = "other"): Promise<void> {
    await this.secrets.put(name, value, component);
  }

  // ───────────────────────────── events ─────────────────────────────

  /** plan 87: the reminders now (a start, a wake, a window's focus); a failure waits for the next one */
  refreshReminders(): void {
    this.reminders.refresh().catch((error: unknown) => {
      captureError(error, { code: "reminders.failed" });
      this.log("warn", "reminders couldn't be read", error instanceof Error ? error.message : error);
    });
    // plan 475: and the calendar's alerts (nothing while Calendar is off)
    this.calendar.alerts().catch((error: unknown) => this.log("warn", "calendar alerts couldn't be read", error instanceof Error ? error.message : error));
  }

  /**
   * compose.send's own path (plan 94's scheduled sends take it too): queued
   * (the draft deleted with it), then announced. Once queued, nothing after
   * it can fail the send: the announcing is logged instead.
   */
  /** Plan 293: refuses a Gmail message carrying a file Gmail won't send, in plain words (the composer's own). */
  async assertGmailSendable(accountId: number, attachments: ComposeSendParams["attachments"], sendAs?: string): Promise<void> {
    if (sendAs) {
      const account = await this.store.accounts.get(accountId);
      if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
      senderOf(account, sendAs);
      if (isNativeRef(sendAs)) {
        if (!this.options.providers.smtp) throw new RpcError("BAD_REQUEST", L("smtpSender.gone"));
        return;
      }
    }
    return assertGmailSendable(this.store, accountId, attachments, () => this.yieldTurn());
  }

  async queueComposeSend(p: ComposeSendParams, o: { renderer: boolean; scheduled?: import("@terno/store").ScheduledRow; /** plan 371: a shared send, under this Mac's claim */ shared?: { sendId: string; revision?: number }; messageId?: string; threading?: import("@terno/store").SendThreading }): Promise<{ opId: string; threadId: number; messageId: number }> {
    // plan 392: somebody in To, Cc or Bcc (the schema says so too; a scheduled row is parsed again at its time)
    if (!hasRecipient(p)) throw new RpcError("BAD_REQUEST", L("compose.noRecipient"));
    // plan 293 (CASA 5.2.1): never queue for Gmail what Gmail won't send (a send now, Undo Send's fallback, a scheduled send's turn)
    await this.assertGmailSendable(p.accountId, p.attachments, p.sendAs);
    const { opId, threadId, messageId, deltas, read } = await this.store.compose.queueSend({
      accountId: p.accountId,
      sendAs: p.sendAs,
      to: p.to,
      cc: p.cc,
      bcc: p.bcc,
      subject: p.subject,
      bodyText: p.bodyText,
      // HTML only from the renderer, which builds it from a document (agents send text)
      bodyHtml: o.renderer && p.bodyHtml ? p.bodyHtml : undefined,
      inReplyToMessageId: p.inReplyToMessageId,
      draftId: p.draftId,
      draftRevision: p.draftRevision,
      draftGeneration: p.draftGeneration,
      attachments: p.attachments,
      recordReply: o.renderer,
      ...(o.scheduled !== undefined && { scheduled: o.scheduled }),
      ...(o.shared && { shared: o.shared }),
      ...(o.messageId !== undefined && { messageId: o.messageId }),
      ...(o.threading && { threading: o.threading }),
      // plan 133 §8: only the renderer knows what was typed; a scheduled send kept what it said in its params
      ...(p.draftId !== undefined && { writing: { authored: o.renderer && p.authoredText !== undefined ? canonicalAuthored(p.authoredText) : null } }),
      // plan 392: a reply (the person's or an agent's) marks what it answers read, when it goes
      readAnswered: true,
      now: this.now(),
    });
    try {
      this.categorizer.apply(deltas);
      if (read) {
        this.opsQueued(read.opIds);
        this.reconcileFlags(read.flagReconcileAccounts);
      }
      this.notifyChanged([threadId, ...(read?.threadIds ?? [])]);
      // a reply of the user's is kept as a learning signal (it holds back archiving its sender)
      if (o.renderer && p.inReplyToMessageId !== undefined) this.learningChanged();
      this.kickWorker();
    } catch (error) {
      captureError(error, { code: "send.failed", expected: false });
      this.log("warn", "a queued send couldn't be announced", error instanceof Error ? error.message : error);
    }
    return { opId, threadId, messageId };
  }

  /** Coalesces change notifications within one turn of the event loop. */
  /** Plan 240: a sender mute ended a Show (the store recomputed these threads): every window and What matters hear it. */
  private async shownChanged(): Promise<void> {
    this.notifyChanged([]);
    this.server.emit("shownSenders", { senders: await this.shown.list() }, { origins: ["renderer", "dev"] });
    this.today.shownChanged();
  }

  /** Plan 435: a pass of the account that began at `startedAt` ended well: sends waiting on a check of its mail look again. */
  mailChecked(accountId: number, startedAt: number): void {
    this.mailCheckedAt.set(accountId, Math.max(startedAt, this.mailCheckedAt.get(accountId) ?? 0));
    this.scheduled.mailChecked(accountId);
    this.scheduledSync.mailChecked(accountId);
  }

  notifyChanged(threadIds: Iterable<number>, views = true, arrived: Iterable<number> = [], background = false): void {
    for (const id of threadIds) this.pendingThreadIds.add(id);
    for (const id of arrived) this.pendingArrived.add(id);
    this.pendingViews ||= views;
    this.pendingBackground &&= background;
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    void this.platform.yield().then(() => {
      this.flushScheduled = false;
      if (this.stopped) return;
      const threadIds = [...this.pendingThreadIds];
      const views = this.pendingViews;
      const arrived = [...this.pendingArrived];
      const background = this.pendingBackground && arrived.length === 0;
      this.pendingThreadIds.clear();
      this.pendingArrived.clear();
      this.pendingViews = false;
      this.pendingBackground = true;
      this.server.emit("changed", { threadIds, views, ...(arrived.length ? { arrived } : {}), ...(background ? { background: true as const } : {}) });
      this.reminders.touched();
      this.pins.touched();
      this.followups.touched();
      this.today.touched();
      this.scheduled.touched(threadIds);
      this.emitCounts();
      this.autocomplete.notify();
      this.facts.wake();
      this.tabs.start();
      this.writing.learner.wake();
    });
  }

  /**
   * Sidebar counts cost a couple of milliseconds: once per ingestion slice
   * that is a quarter of an 8 ms slice. Leading edge immediately, then at
   * most every COUNTS_EVERY_MS (trailing), so the last state always arrives.
   */
  /** Plan 204: Today's number moved without the mail changing (an item read or acted on, the clock). */
  countsChanged(): void {
    this.emitCounts();
  }

  /**
   * Plan 234: the learned-filter offers may have changed with no count moving: an action or a reply of the user's kept,
   * an offer answered, a filter that holds one back made or gone. Windows and dev tools only, never MCP.
   */
  /** Plan 282: placements changed (new ones, or one seen): the windows' Inbox line asks again. */
  /**
   * Plan 321 §5 and §8: forwarding as the windows see it where categories and filters sync: each account's home (who
   * forwards, held, away and offered, what a take-over left to the person, the devices to move it to), each rule's
   * approvals, and whether syncing is off here while paired (empty and false otherwise: plan 116 as it is).
   */
  async forwardSyncState(): Promise<ForwardSyncState> {
    const d = this.devicesState;
    const localOnly = !!d && d.status === "paired" && !d.switches.syncSettings;
    const base = await this.categorySync.syncState();
    const homes = await this.takeover.view();
    const none = { holding: false, away: null, unsure: null, devices: [], notHere: false };
    const accounts: ForwardSyncState["accounts"] = base.accounts.map((a) => ({ ...a, ...none, ...homes.get(a.accountId) }));
    // plan 321 §5 (review A1): forwards sync managed that don't go from here now (this Mac doesn't sync and isn't their home)
    for (const accountId of await this.forwardHomes.notHere()) {
      const had = accounts.find((a) => a.accountId === accountId);
      if (had) had.notHere = true;
      else accounts.push({ accountId, home: null, ...none, notHere: true });
    }
    return { accounts, rules: base.rules, localOnly };
  }

  /**
   * Plan 321 §5 (review A1): "Forward from this Mac too": an account whose forwards sync managed forwards from here too
   * while this Mac doesn't sync. From now on only (the mail before it was the other devices'), and plan 116's from then.
   */
  async forwardHere(accountId: number): Promise<boolean> {
    if (!(await this.forwardHomes.notHere()).includes(accountId)) return false;
    await this.takeover.floorAt(accountId, this.now());
    await this.categorySync.forwardedHere(accountId);
    const ok = await this.forwardHomes.forwardHere(accountId);
    this.forwardRulesChanged();
    return ok;
  }

  /** Plan 321 §5: a forward rule changed (here or from another device): which accounts are gated, a first home, the windows */
  forwardRulesChanged(): void {
    this.categorySync.forwardsChanged();
    this.forwardHomes.rulesChanged();
    this.forwardSyncChanged();
  }

  /** the windows hear the forward state again once a burst of changes settles (never twice the same) */
  forwardSyncChanged(): void {
    if (this.forwardSyncTimer) return;
    this.forwardSyncTimer = setTimeout(() => {
      this.forwardSyncTimer = null;
      void this.forwardSyncState().then((state) => {
        const key = JSON.stringify(state);
        if (key === this.forwardSyncSent) return;
        this.forwardSyncSent = key;
        this.server.emit("forwardSync", state, { origins: ["renderer", "dev"] });
      }, () => {});
    }, 200);
    (this.forwardSyncTimer as { unref?: () => void }).unref?.();
  }

  putAwayChanged(o: { rules?: boolean } = {}): void {
    this.server.emit("putAwayChanged", o.rules ? { rules: true } : {}, { origins: ["renderer", "dev"] });
  }

  learningChanged(): void {
    this.server.emit("learningChanged", {}, { origins: ["renderer", "dev"] });
  }

  private emitCounts(): void {
    const wait = this.lastCountsAt + COUNTS_EVERY_MS - performance.now();
    if (wait <= 0 && !this.countsTimer) {
      this.lastCountsAt = performance.now();
      void this.sendCounts();
      return;
    }
    if (this.countsTimer) return;
    this.countsTimer = setTimeout(() => {
      this.countsTimer = null;
      if (this.stopped) return;
      this.lastCountsAt = performance.now();
      void this.sendCounts();
    }, Math.max(0, wait));
  }

  private async sendCounts(): Promise<void> {
    if (this.stopped) return;
    // a read the stop overtook (the store closed under it) has nothing to tell: plan 211's readers, on by default, change
    // What matters' number often enough to be caught there
    let counts: Awaited<ReturnType<TodayService["withCount"]>>;
    try {
      counts = await this.today.withCount(await this.store.threads.counts(this.now()));
    } catch (error) {
      if (this.stopped) return;
      throw error;
    }
    if (this.stopped) return;
    this.server.emit("counts", counts);
    // plan 41: the Dock shows the sidebar's Inbox number (no query of its own)
    this.attention.counts(counts);
  }

  /**
   * Plan 267: a page of the repairs list, the user having opened it. A Gmail or Outlook repair's message was never stored, so what
   * it is (subject, sender, date) is read from Gmail's own parse of its headers now, once per message (kept on the row),
   * one at a time and within REPAIR_DETAIL_MS from the start (a provider being made counts): the page shows what's kept
   * by then, the rest the next time it's opened. One account reads for one opening at a time (another window's just lists).
   * A read made under other credentials, or after the account went, is dropped. The page is read again at the end, so
   * it shows what's committed (a row another window retried meanwhile keeps its new revision).
   */
  async listCaptureRepairs(accountId: number, after?: string): Promise<import("@terno/core").CaptureRepairPage> {
    const page = await this.store.captureRepairs.list(accountId, after);
    const missing = page.items.filter((r) => !r.detail && r.locator.kind !== "imap");
    if (!missing.length || this.stopped || this.describing.has(accountId)) return page;
    const life = this.lifetime(accountId), credentials = this.credentialsOf(accountId);
    const valid = () => this.current(life) && credentials === this.credentialsOf(accountId);
    const signal = AbortSignal.any([this.abort.signal, life.abort.signal, AbortSignal.timeout(this.options.repairDetailMs ?? REPAIR_DETAIL_MS)]);
    this.describing.add(accountId);
    const work = (async () => {
      const provider = await this.provider(accountId).catch(() => null);
      if (!provider?.describe) return;
      for (const r of missing) {
        if (signal.aborted || !valid() || r.locator.kind === "imap") return;
        const detail = await provider.describe(r.locator.providerId, signal).catch(() => undefined);
        // late (past the deadline), under other credentials or for an account that's gone: dropped
        if (!detail || signal.aborted || !valid()) continue;
        await this.accountWrite(life, () => this.store.captureRepairs.describe(accountId, r.key, r.revision, detail)).catch(() => {});
      }
    })();
    try {
      // whatever a provider does with the signal, the page comes back at the deadline (a late answer then writes nothing)
      await Promise.race([work.catch(() => {}), new Promise<void>((resolve) => { if (signal.aborted) resolve(); else signal.addEventListener("abort", () => resolve(), { once: true }); })]);
    } finally {
      void work.catch(() => {}).finally(() => this.describing.delete(accountId));
    }
    return this.store.captureRepairs.list(accountId, after);
  }

  async retryCapture(accountId: number, key: string, revision: number): Promise<import("@terno/core").CaptureRepair | null> {
    const life = this.lifetime(accountId), credentials = this.credentialsOf(accountId);
    const check = () => { this.assertCurrent(life); if (credentials !== this.credentialsOf(accountId)) throw new RequestNotDispatchedError(L("errors.accountGone")); };
    if (life.captureRequests >= 50) throw new RpcError("UNAVAILABLE", L("capture.busy"));
    life.captureRequests++;
    try {
      await this.accountWrite(life, () => this.store.captureRepairs.retry(accountId, key, revision, check));
      const locator = captureLocator(key);
      await this.syncAccount(accountId, { locator, revision: revision + 1, check });
      check();
      return this.store.captureRepairs.get(accountId, locator);
    } finally { life.captureRequests--; }
  }

  async retryAttachments(accountId: number, messageId: number): Promise<void> {
    const life = this.lifetime(accountId), credentials = this.credentialsOf(accountId);
    const check = () => { this.assertCurrent(life); if (credentials !== this.credentialsOf(accountId)) throw new RequestNotDispatchedError(L("errors.accountGone")); };
    if (life.captureRequests >= 50) throw new RpcError("UNAVAILABLE", L("capture.busy"));
    life.captureRequests++;
    try {
      await this.accountWrite(life, () => this.store.attachments.retry(accountId, messageId, check));
      const repair = await this.store.captureRepairs.forMessage(accountId, messageId);
      check();
      await this.syncAccount(accountId, repair ? { locator: repair.locator, revision: repair.revision, check } : undefined);
    } finally { life.captureRequests--; }
  }

  /**
   * Plan 101: an account's effective window grew from `oldDays` to `newDays`: the span between is recorded as a
   * request (merged with a pending one: their union), and a pass starts now (not awaited) to begin downloading it.
   */
  async widenWindow(accountId: number, oldDays: number, newDays: number): Promise<void> {
    if (!(newDays > oldDays)) return;
    const now = this.now();
    // merged in the store's own transaction (Codex review: two widenings at once never lose one another's span)
    if (!(await this.store.accounts.update(accountId, { backfill: { merge: { since: now - newDays * 86_400_000, until: now - oldDays * 86_400_000 } } }))) return;
    void this.syncAccount(accountId).catch(() => {});
  }

  /** Plan 101: storage removal wins: what the user removes isn't fetched back by a pending backfill. */
  async cancelBackfills(): Promise<void> {
    for (const account of await this.store.accounts.list()) {
      if (account.backfillSince != null) await this.store.accounts.update(account.id, { backfill: null });
    }
  }

  private async accountStatus(accountId: number): Promise<AccountStatus> {
    const existing = this.statuses.get(accountId);
    if (existing) return existing;
    let loading = this.statusLoads.get(accountId);
    if (!loading) {
      const life = this.lifetime(accountId);
      loading = (async () => {
        const account = await this.store.accounts.get(accountId);
        // Provider replacement retains this account owner; removal keeps its original fence.
        if (!account || life.removing || this.lifetimes.get(accountId)?.removing || this.stopped) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
        const status = new AccountStatus({
          initial: account.syncState,
          generation: () => this.credentialsOf(accountId),
          now: () => this.now(),
          write: (state) => {
            const owner = this.lifetimes.get(accountId) ?? life;
            const pending = this.store.accounts.setSyncState(accountId, state);
            owner.pending.add(pending);
            void pending.then(() => owner.pending.delete(pending), () => owner.pending.delete(pending));
            return pending;
          },
          changed: () => this.statusChanged(),
          failed: () => this.log("warn", "Account status could not be saved"),
          admissionChanged: () => {
            const signIn = this.statuses.get(accountId)?.signInRequired ?? false;
            this.connectivity.waitForSignIn(accountId, signIn);
            if (signIn && this.quickChecks.unregister(accountId)) this.unwatch.delete(accountId);
            this.cooldownChanged();
          },
        });
        this.statuses.set(accountId, status);
        return status;
      })();
      this.statusLoads.set(accountId, loading);
      void loading.then(() => this.statusLoads.delete(accountId), () => this.statusLoads.delete(accountId));
    }
    return loading;
  }

  private statusAuthority(life: AccountLifetime): StatusAuthority {
    return { generation: this.credentialsOf(life.id), live: () => this.current(life) };
  }

  private statusChanged(): void {
    this.statusDirty = true;
    this.statusNotification ??= Promise.resolve().then(async () => {
      try {
        while (this.statusDirty && !this.stopped) { this.statusDirty = false; await this.emitAccounts(); }
      } finally {
        this.statusNotification = null;
        if (this.statusDirty && !this.stopped) this.statusChanged();
      }
    }).catch(() => this.log("warn", "Account status could not be published"));
  }

  async accountViews(accounts: Account[]): Promise<Account[]> {
    await Promise.all(accounts.map(async (account) => { await this.accountStatus(account.id); }));
    // plan 293: why a saved secret wouldn't open stays in the backend (the window sees the one message)
    return accounts.map((account) => {
      const { lastErrorSecret: _why, ...syncState } = this.statuses.get(account.id)!.project();
      return { ...account, syncState };
    });
  }

  async emitAccounts(): Promise<void> {
    const stored = await this.store.accounts.list();
    this.mailWatches?.accounts(stored);
    void this.alerted?.refresh();
    // plan 211: the workers hear of a switch before any window does
    this.gate.set(stored);
    const accounts = await this.accountViews(stored);
    this.server.emit("accounts", accounts);
    // plan 228 (Codex review): warmed or not (one warming up read the accounts before this change)
    this.autocomplete.setOwn(ownAddresses(accounts));
    // plan 17 (Codex review 1, #7): an account added or removed changed your addresses; its rescan runs now, with or
    // without mail to sync (an empty account brings no change that would wake it). Idle, a wake is one probe.
    this.facts.wake();
    this.tabs.start();
    // plan 475: an IMAP account added while Calendar is on gets its Terno calendar
    void this.calendar.accountsChanged().catch((error: unknown) => captureError(error, { code: "calendar.accounts_failed" }));
  }

  /**
   * Plan 211: an account's switch moved. Turned off, what's in flight on its mail stops in every worker that reads it (as
   * `followups.accountOff`), and what they hold of it goes (the category examples, the merged voice, the actions' groups);
   * What matters reads again, so what the account made shows or hides at once. Nothing stored is deleted.
   */
  private switchesChanged(changes: readonly GateChange[]): void {
    for (const { accountId, before, after } of changes) {
      if (before.ai && !after.ai) {
        this.summaries.accountOff(accountId);
        this.replies.accountOff(accountId);
        this.ask.accountOff(accountId);
        this.tasks.accountOff(accountId);
        this.actions.invalidate(accountId);
        this.writing.accountOff(accountId);
      }
      if (before.ai && before.feed && !(after.ai && after.feed)) {
        this.followups.accountOff(accountId);
        this.dated.accountOff(accountId);
      }
      // back on: its mail already here is checked, never checked before (the window) or since a switch went off
      if (!(before.ai && before.feed) && after.ai && after.feed) {
        void this.followups.checkAccounts([accountId]);
        void this.dated.checkAccounts([accountId]);
        // plan 484 (the Codex code review, 10): a route's repair it kept while off runs now, new mail or not
        this.dated.wake();
      }
    }
    // either way: what's built across accounts is built again from those allowed now, and What matters (its digest too)
    // reads again
    this.aiAssist.accountsChanged();
    this.writing.accountsChanged();
    this.today.accountsChanged();
    this.today.changed();
  }

  /** Plan 211: an account's follow-ups are read and shown: its AI and What matters switches, and its own follow-ups switch (plan 281: People's rule too). */
  async followupsWanted(accountId: number): Promise<boolean> {
    return this.gate.reads(accountId) && (await this.store.accounts.config<AccountPrefs>(accountId))?.config.followups !== false;
  }

  /**
   * Plan 18: the first draft or recipient field of the session: the contact
   * index restores (or builds, in slices) with the user's addresses. Once;
   * returns when recipients can answer.
   */
  warmAutocomplete(): Promise<void> {
    this.warming ??= (async () => {
      this.autocomplete.setOwn(ownAddresses(await this.store.accounts.list()));
    })();
    return this.warming.then(() => this.autocomplete.warm());
  }

  /** Tells the host the current policy (at startup and whenever local mode changes). */
  async publishPolicy(): Promise<void> {
    this.options.onPolicy?.(await readPolicy(this.store));
  }

  /**
   * Plan 298: Terno AI started, ended, got the user's yes or paused (`AiService` saw it): every AI job hears it, as Dev
   * mode's switch reaches them (plan 150), and the windows get the AI settings their gates read.
   */
  async aiReachChanged(): Promise<void> {
    const next = await readSettings(this.store);
    this.summaries.settingsChanged(next);
    this.followups.settingsChanged(next);
    this.dated.settingsChanged(next);
    void this.words.settingsChanged(next);
    this.ask.settingsChanged(next.ask.enabled);
    // plan 505: hidden, what was waiting to be read isn't kept for later
    if (next.hideAi) this.aiAssist.settingsChanged({ aiCategorize: false });
    else this.aiAssist.targetChanged();
    this.replies.settingsChanged();
    this.today.settingsChanged();
    void this.writing.learner.aiChanged();
    this.server.emit("aiSettings", { ai: next.ai }, { origins: ["renderer", "dev"] });
  }

  async emitOwner(): Promise<void> {
    // the person's identity is for the user's own windows, never for agents
    this.server.emit("owner", await this.store.owner.get(), { origins: ["renderer", "dev"] });
    // plan 298 rev. 5: Pro follows the owner (a Terno account that isn't theirs stops being used)
    await this.pro.ownerChanged().catch((error: unknown) => this.log("warn", "Pro couldn't follow the owner", error instanceof Error ? error.name : error));
  }

  // ───────────────────────────── owner identity ─────────────────────────────

  get demo(): boolean {
    return this.options.demo ?? (this.options.providers.kind === "demo" && !this.options.allowDemoOwnerClaims);
  }

  /** Only a real verification establishes an owner: never demo builds or the demo registry's no-op checks. */
  canClaimOwner(): boolean {
    if (this.demo) return false;
    return this.options.providers.kind !== "demo" || this.options.allowDemoOwnerClaims === true;
  }

  // ───────────────────────────── actions → ops ─────────────────────────────

  /** A store command queued provider ops: run them. */
  opsQueued(opIds: readonly string[]): void {
    if (opIds.length) this.kickWorker();
  }

  reconcileFlags(accountIds: readonly number[] | undefined): void {
    if (!accountIds?.length || this.stopped || this.options.autoSync === false) return;
    for (const id of new Set(accountIds)) {
      if (!this.connectivity.canSync(id)) continue;
      if (this.syncing.has(id)) this.flagSyncAgain.add(id);
      else this.syncInBackground(id);
    }
  }

  static learningSignal(action: ThreadAction) {
    return DESTRUCTIVE_OR_SIGNAL[action];
  }

  // ───────────────────────────── ingestion (time-sliced) ─────────────────────────────

  /**
   * Ingests in slices sized to ~sliceBudgetMs and yields between slices so
   * interactive RPCs (list, search, open) interleave with big imports.
   */
  async ingestSliced(messages: IncomingMessage[], applyFilters = true, life?: AccountLifetime, onInserted?: (ids: number[]) => void, observation?: FlagObservation, checkCurrent?: () => void, pass?: { accountId: number; pass: number }, live = false): Promise<{ inserted: number[] }> {
    const inserted: number[] = [];
    await this.runSliced(messages, 50, async (chunk) => {
      // one store command per slice: messages, filter claims and actions with their ops, and
      // the categorizer's decisions commit together
      if (life) this.assertCurrent(life);
      const classifier = await this.classifier();
      checkCurrent?.();
      // plan 116: live mail may be forwarded (marked with its insertion), only while a rule forwards
      // plan 211: one question a slice (a pass is one account's): an account the AI may not read is marked for nothing
      const account = pass?.accountId ?? chunk[0]?.accountId;
      // plan 321 §5: and while a synced forward exists for the account, whether or not this device is its home
      const forwardEligible = live && (this.forwards.isActive || (account !== undefined && (await this.forwardHomes.marks(account))));
      const ai = account === undefined || this.gate.ai(account);
      const reads = account === undefined || this.gate.reads(account);
      // plan 131 revision 5: and it's new mail the AI features may want, with the message or never (off: this one boolean)
      const wants = live && ai ? { summary: this.summaries.isActive, category: await this.aiAssist.wanted() } : null;
      const newMail = wants && (wants.summary || wants.category) ? wants : undefined;
      // plan 142: mail you sent from elsewhere, only while live (a reply still closes your waits, read or not); the
      // account's follow-ups switch is the worker's to read
      const liveSent = live ? { wanted: reads && this.followups.isActive, since: this.followups.since } : undefined;
      // plan 204: live mail you got, for the dated reader (off: this one question)
      const datedMail = live && reads ? await this.dated.wanted() : undefined;
      // plan 280 (revision 1): live mail you got, for promises owed to you, by Follow-ups' own gate (the account's switch is
      // the worker's to read, as for what you send)
      const owedMail = live && reads && this.followups.isActive ? { since: this.followups.since } : undefined;
      // plan 321 §5: on a syncing device a filter's mailbox actions run on live mail only, once across devices (done records)
      const synced = applyFilters ? await this.filings.filterSync() : null;
      const filterSync = synced ? { ...synced, live } : undefined;
      const ingest = async (batch: IncomingMessage[]) => (batch.length ? this.store.sync.ingest(batch, { applyFilters, now: this.now(), classifier, observation, check: checkCurrent, forwardEligible, newMail, liveSent, datedMail, owedMail, filterSync }) : null);
      // plan 69: a sync pass's slice never overlaps a storage removal unit, and leaves out what one removed
      const write = () => (pass ? this.evictions.ingest(pass.accountId, pass.pass, chunk, ingest) : ingest(chunk));
      const r = await (life ? this.accountWrite(life, write) : write());
      if (!r) return;
      inserted.push(...r.inserted);
      // plan 41: each committed slice, so a pass that fails later still hands over what it stored
      onInserted?.(r.inserted);
      // plan 320 §5.2a: records waiting for this mail apply, merged threads fold again (after the commit; nothing unless syncing)
      void this.threadSync.arrived(r.inserted, r.merged);
      // RAM follows the database, never the other way round
      this.categorizer.apply(r.deltas);
      this.categorizer.noteBackfill(r.backfill);
      this.announceAuto(r.auto);
      // plan 282: something was put away: the windows ask for the Inbox's line again
      if (r.placed?.length) this.putAwayChanged();
      this.opsQueued(r.opIds);
      this.reconcileFlags(r.flagReconcileAccounts);
      // plan 195: live mail is news the list may show arriving; a first sync's or a backfill's isn't
      // plan 425: a first download's or a backfill's slice is background (the phone's screens hear those gathered)
      this.notifyChanged(r.touched, true, live && r.inserted.length ? r.touched : [], !live);
      // plan 116: what it inserted, and the bodies it completed (their filters and category may make them go)
      if (this.forwards.isActive) {
        this.planForwards({ messageIds: forwardEligible ? r.inserted : [], threadIds: r.touched });
        void this.forwards.filesArrived({ threadIds: r.touched }).catch(() => {});
      }
      // plan 132: what it queued, and any body it completed for what waits
      this.summaries.wake();
      if (live) this.followups.wake();
      // plan 204: what it marked, and any body it completed for what waits
      this.dated.wake();
      // plan 249: a body the words' second reader waits on
      this.words.worker.wake();
      // plan 134: after commit, outside the slice
      this.aiAssist.wake();
    });
    return { inserted };
  }

  /** The categorizer's pure part of an ingestion command (null until a model is ready). */
  async classifier(): Promise<ClassifierInput | null> {
    const model = this.categorizer.model;
    return model ? { model, mode: await readAutoCategorize(this.store) } : null;
  }

  /** Plan 321 §1: the background fill of categories' and filters' `sync_id`, a slice a turn (plan 112), resumable (only unnamed rows) */
  private async fillSyncIds(): Promise<void> {
    while (!this.stopped && this.store.isOpen && (await this.store.categories.fillSyncIds(50)).more) await this.platform.yield();
  }

  /** Plan 134: the AI filed it; announced like the engine's. */
  announceFiled(categoryId: number, threadId: number): void {
    this.announceAuto(new Map([[categoryId, [threadId]]]));
  }

  /** One "Terno added N conversations to X" per category at most every 30 s. */
  private announceAuto(auto: Map<number, number[]>): void {
    // plan 321 §2: the machine's filings are decisions on every device (after their unit; nothing while this Mac doesn't sync)
    if (auto.size) void this.filings.decided([...auto.values()].flat()).catch((error: unknown) => this.log("warn", "records sync: decisions couldn't be recorded", error instanceof Error ? error.name : error));
    for (const [categoryId, threadIds] of auto) {
      let n = this.autoNotices.get(categoryId);
      if (!n) this.autoNotices.set(categoryId, (n = { threadIds: new Set(), timer: null, lastAt: 0 }));
      for (const t of threadIds) n.threadIds.add(t);
      if (n.timer) continue;
      const notice = n;
      const wait = Math.max(AUTO_NOTICE_GATHER_MS, notice.lastAt + AUTO_NOTICE_EVERY_MS - Date.now());
      notice.timer = setTimeout(() => {
        notice.timer = null;
        if (this.stopped || notice.threadIds.size === 0) return;
        notice.lastAt = Date.now();
        this.server.emit("categorized", { categoryId, threadIds: [...notice.threadIds], by: "auto" });
        notice.threadIds.clear();
      }, wait);
      notice.timer.unref?.();
    }
  }

  private readonly moves = new Map<number, Promise<void>>();

  /**
   * Runs (or joins) whatever a move still has to do, in slices: its
   * memberships ("moving"), its training, an undo's memberships
   * ("unmoving") and its example restore. Resumable: progress is per thread
   * in the journal, so after a crash start() picks it up. `tally` collects
   * what an undo's slices took out and put back.
   */
  finishMove(batchId: number, tally?: { removed: Set<number>; restored: Set<number> }): Promise<void> {
    const running = this.moves.get(batchId);
    if (running) return running.then(() => (tally ? this.finishMove(batchId, tally) : undefined));
    const job = (async () => {
      await this.platform.yield();
      for (;;) {
        const phase = await this.store.categories.movePhase(batchId);
        if (phase !== "moving" && phase !== "training" && phase !== "unmoving" && phase !== "restoring") return;
        const pending = await this.store.categories.movePending(batchId);
        if (pending.length === 0) return;
        // a thread can mean 20 rows (one per category) or 20 examples: slices are sized by the time they take
        await this.runBudgeted(pending, async (chunk) => {
            const now = this.now();
            if (phase === "moving") {
              // plan 321 §2: the person's move recorded with each slice
              const r = await this.filings.slice(batchId, chunk, (sync) => this.store.categories.applyMoveSlice(batchId, chunk, now, sync));
              this.categorizer.apply(r.deltas);
              this.notifyChanged(r.touched);
            } else if (phase === "unmoving") {
              const r = await this.filings.slice(batchId, chunk, (sync) => this.store.categories.undoMoveSlice(batchId, chunk, now, sync));
              this.categorizer.apply(r.deltas);
              for (const t of r.removed) tally?.removed.add(t);
              for (const t of r.restored) tally?.restored.add(t);
              this.notifyChanged([...r.removed, ...r.restored]);
            } else {
              this.categorizer.apply(phase === "training" ? await this.store.categories.trainMoveSlice(batchId, chunk, now) : await this.store.categories.restoreMoveSlice(batchId, chunk));
            }
        });
        if (this.stopped) return;
      }
    })().finally(() => this.moves.delete(batchId));
    this.moves.set(batchId, job);
    return job;
  }

  /**
   * Processes items in slices whose size adapts so each slice takes about
   * sliceBudgetMs, yielding to the event loop in between. Any background job
   * (import, bulk filter) must go through here so it never blocks interactive
   * RPCs for longer than one slice.
   */
  async runSliced<T>(items: readonly T[], initialSize: number, work: (chunk: T[]) => void | Promise<void>, budgetMs = this.options.sliceBudgetMs): Promise<void> {
    let size = initialSize;
    for (let i = 0; i < items.length && !this.stopped; ) {
      const started = performance.now();
      const chunk = items.slice(i, i + size);
      await work(chunk);
      i += chunk.length;
      const took = performance.now() - started;
      // shrink immediately when over budget, grow cautiously (≤1.25× per slice, but at least +1: from 1 it must still grow)
      const ideal = (size * budgetMs) / Math.max(took, 0.25);
      size = Math.max(1, Math.min(1000, Math.floor(Math.min(ideal, Math.max(size + 1, size * 1.25)))));
      await this.platform.yield();
      await this.store.settle?.();
    }
  }

  /**
   * Bulk work the user started (scope actions, moves and their undo, large
   * filings) in time-budgeted slices: each sized from how long the previous
   * ones took (see slicer.ts), a yield between them and whatever the store
   * needs to catch up (settle).
   */
  async runBudgeted<T>(items: readonly T[], work: (chunk: T[]) => void | Promise<void>, budget: Partial<SliceBudget> = {}): Promise<void> {
    const sizer = new SliceSizer({ ...BULK_SLICE, ...budget });
    for (let i = 0; i < items.length && !this.stopped; ) {
      const chunk = items.slice(i, i + sizer.size);
      const started = performance.now();
      await work(chunk);
      sizer.record(chunk.length, performance.now() - started);
      i += chunk.length;
      await this.yieldTurn();
      await this.store.settle?.();
    }
  }

  /**
   * Gives the event loop a whole turn: work the slice scheduled for the next
   * one (the changed event, sidebar counts) runs there, and the next slice
   * only in the turn after, never back to back with it.
   */
  /** plan 68 (Codex R5): pending folder rebuilds, a slice per turn (REBUILD_SLICE rows: within a frame in IndexedDB, where a slice is a commit); one runner at a time, a failure waits for the next start or list change */
  private folderRebuild: Promise<void> | null = null;
  rebuildFolders(): Promise<void> {
    this.folderRebuild ??= (async () => {
      try {
        for (;;) {
          if (this.stopped || !this.store.isOpen) return;
          const r = await this.store.folders.rebuild(REBUILD_SLICE);
          if (r.touched.length) this.notifyChanged(r.touched);
          if (!r.more) return;
          // a bulk writer: the WAL checkpoint catches up between slices (Codex R13: a long backfill grew it)
          await this.store.settle?.();
          await this.yieldTurn();
        }
      } catch (error) {
        this.log("warn", "a folder rebuild stopped; it goes on at the next start", error instanceof Error ? error.message : error);
      } finally {
        this.folderRebuild = null;
      }
    })();
    return this.folderRebuild;
  }

  async yieldTurn(): Promise<void> {
    await this.platform.yield();
    await this.platform.yield();
  }

  // ───────────────────────────── providers & sync ─────────────────────────────

  private lifetime(accountId: number): AccountLifetime {
    let life = this.lifetimes.get(accountId);
    if (!life) {
      life = { id: accountId, abort: new AbortController(), pending: new Set(), removing: false, captureRequests: 0 };
      this.lifetimes.set(accountId, life);
    }
    return life;
  }

  private current(life: AccountLifetime): boolean {
    return !this.stopped && !life.abort.signal.aborted && this.lifetimes.get(life.id) === life;
  }

  private assertCurrent(life: AccountLifetime): void {
    if (!this.current(life)) throw life.abort.signal.reason ?? this.abort.signal.reason ?? new DOMException("Account closed", "AbortError");
  }

  private async accountRead<T>(life: AccountLifetime, read: () => Promise<T>): Promise<T> {
    this.assertCurrent(life);
    const result = await read();
    this.assertCurrent(life);
    return result;
  }

  /** Deletion waits for admitted store commands, including their asynchronous staging/persistence. */
  private accountWrite<T>(life: AccountLifetime, write: () => Promise<T>): Promise<T> {
    const pending = (async () => {
      this.assertCurrent(life);
      return write();
    })();
    life.pending.add(pending);
    void pending.then(() => life.pending.delete(pending), () => life.pending.delete(pending));
    return pending;
  }

  /**
   * Plan 293 (CASA 2.2.1): the token endpoint said this account's grant is gone (`invalid_grant`: revoked, expired, a
   * password change). The account already asks for sign-in (the refusal, reported first); now the refresh token that
   * was refused is deleted, exactly those bytes (a sign-in that saved another meanwhile is never touched) and only while
   * this provider is still the account's, and any access token cached for it goes. A failed delete changes nothing
   * else: it's recorded, and the next sign-in replaces the token.
   */
  private async discardRefusedGrant(life: AccountLifetime, blob: Uint8Array | null): Promise<void> {
    if (!blob || !this.current(life)) return;
    await this.accountWrite(life, () => this.secrets.remove(`account:${life.id}:refreshToken`, blob, "refresh")).catch(() => {});
    this.options.providers.gmailTokens?.forget?.(life.id);
  }

  private async replaceProviderSecret(life: AccountLifetime, stamp: { id: number; email: string; createdAt: number }, key: string, expected: string, next: string): Promise<boolean> {
    const name = `account:${life.id}:${key}`;
    let unreadable: ProviderAuthError | undefined;
    try {
      const blob = await this.accountRead(life, async () => {
        const stored = await this.store.secrets.get(name);
        return stored ? Uint8Array.from(stored) : null;
      });
      if (!blob) return false;
      const pending = await this.accountRead(life, () => readKeychainState(this.store));
      if (pending?.pending[name] === blobFingerprint(blob)) {
        unreadable = unreadableSecret(new SecretUnreadableError(name, true));
        throw unreadable;
      }
      const component = key === "refreshToken" ? "refresh" : "mailLogin";
      let plain: string;
      try {
        plain = await this.secrets.open(name, blob, component);
      } catch {
        unreadable = unreadableSecret(new SecretUnreadableError(name, false));
        throw unreadable;
      }
      this.assertCurrent(life);
      if (plain !== expected) return false;
      const candidate = next === expected ? blob : await this.secrets.seal(name, next, component);
      const replaced = await this.accountWrite(life, () => this.secrets.replace(name, blob, candidate, component, stamp));
      this.assertCurrent(life);
      return replaced;
    } catch (error) {
      this.assertCurrent(life);
      if (unreadable) throw unreadable;
      // plan 293: the keychain refusing to seal the rotated token is the one storage failure, kept as such
      if (error instanceof SecretStorageError) throw Object.assign(new ProviderError(messageOf(error), true), { secretFailure: error.secretFailure });
      throw new ProviderError(L("errors.secret.replaceFailed"), true);
    }
  }

  private providerStore(life: AccountLifetime): ProviderStore {
    const store = this.store.providerStore(life.id);
    const read = <T,>(fn: () => Promise<T>) => this.accountRead(life, fn);
    const write = <T,>(fn: () => Promise<T>) => this.accountWrite(life, fn);
    const locations = store.locations;
    return {
      repairs: {
        get: (_account, locator) => read(() => store.repairs!.get(life.id, locator)),
        list: (_account, after, state) => read(() => store.repairs!.list(life.id, after, state)),
      },
      messageByProviderId: (id) => read(() => store.messageByProviderId(id)),
      syncedMessagePage: (after) => read(() => store.syncedMessagePage(after)),
      folderMessagePage: (folder, after) => read(() => store.folderMessagePage(folder, after)),
      syncedMessages: () => read(() => store.syncedMessages()),
      pendingAttachmentBodies: (limit) => read(() => store.pendingAttachmentBodies(limit)),
      pendingFlagSnapshots: (request) => read(() => store.pendingFlagSnapshots(request)),
      pendingBodies: (limit) => read(() => store.pendingBodies(limit)),
      countPendingBodies: () => read(() => store.countPendingBodies()),
      providerIds: (ids) => read(() => store.providerIds(ids)),
      setting: <T,>(key: string) => read(() => store.setting<T>(key)),
      // plan 259 stage 2b: an Outlook move's answer, written as it comes: the lists it changed read again now
      placeMessages: (placements) => write(async () => {
        const touched = await store.placeMessages(placements);
        if (touched.length) this.notifyChanged(touched);
        return touched;
      }),
      locations: {
        fence: (...args) => write(() => locations.fence(...args)),
        unresolved: (...args) => read(() => locations.unresolved(...args)),
        resumeResolved: () => write(() => locations.resumeResolved()),
        dispatch: (ids, expected, start, fenceIds) => write(() => locations.dispatch(ids, expected, start, fenceIds)),
        mappedMove: (...args) => write(() => locations.mappedMove(...args)),
        refused: (...args) => write(() => locations.refused(...args)),
        adopt: (...args) => write(() => locations.adopt(...args)),
        upsert: (...args) => write(() => locations.upsert(...args)),
        upsertMany: (...args) => write(() => locations.upsertMany(...args)),
        remove: (...args) => write(() => locations.remove(...args)),
        removeMany: (...args) => write(() => locations.removeMany(...args)),
        setFlags: (...args) => write(() => locations.setFlags(...args)),
        resetMailbox: (...args) => write(() => locations.resetMailbox(...args)),
        of: (...args) => read(() => locations.of(...args)),
        at: (...args) => read(() => locations.at(...args)),
        get: (...args) => read(() => locations.get(...args)),
        inMailbox: (...args) => read(() => locations.inMailbox(...args)),
        ...(locations.inMailboxPage && { inMailboxPage: (...args: Parameters<NonNullable<typeof locations.inMailboxPage>>) => read(() => locations.inMailboxPage!(...args)) }),
        unlocated: (...args) => read(() => locations.unlocated(...args)),
        twins: (...args) => read(() => locations.twins(...args)),
      },
    };
  }

  provider(accountId: number): Promise<MailProvider | null> {
    if (this.stopped) return Promise.resolve(null);
    const life = this.lifetime(accountId);
    if (!this.current(life)) return Promise.resolve(null);
    const existing = this.providers.get(accountId);
    if (existing) return existing;
    const created = (async () => {
      await this.ready;
      const account = await this.store.accounts.get(accountId);
      if (!this.current(life) || !account) return null;
      const cfg = await this.store.accounts.config<Record<string, unknown>>(accountId);
      if (!this.current(life) || !cfg) return null;
      const stamp = await this.store.accounts.stamp(accountId);
      if (!this.current(life) || !stamp) return null;
      this.cooldownAccounts.set(accountId, { ...stamp, kind: account.kind });
      this.cooldownChanged();
      const status = await this.accountStatus(accountId);
      const authority = this.statusAuthority(life);
      const method = signInMethod(account.kind);
      const services = isOAuthKind(account.kind) && !cfg.config.demo ? OAUTH_SERVICES[account.kind] : undefined;
      const requests = services ? await savedAccountRequests({
        status, services,
        gate: this.cooldown!, net: this.net, store: this.store.providerCooldown, stamp,
        live: () => this.current(life), credentials: () => this.credentialsOf(accountId),
        write: (work) => this.accountWrite(life, work), changed: () => this.cooldownChanged(),
      }) : undefined;
      if (!this.current(life)) { requests?.close(); return null; }
      if (requests) this.requests.set(accountId, requests);
      // plan 293: the blob of the refresh token this provider last opened, the one an exchange used
      let grantBlob: Uint8Array | null = null;
      const created = this.options.providers.create({
        yield: () => this.platform.yield(),
        requests,
        sendAsChanged: async (sendAs) => {
          if (life.provider !== provider) return;
          await this.updateSendAs(life, provider, this.credentialsOf(accountId), Promise.resolve(sendAs));
        },
        tokenResult: async (generation, error) => {
          if (!(error instanceof ProviderAuthError)) return;
          this.reportRefusal(error, status.refuse({ ...authority, generation }, error));
          if (error.grantRejected) await this.discardRefusedGrant(life, grantBlob);
        },
        // plan 184: work no caller sees fail (push, a Sent copy): the credentials
        // now (a sign-in that replaced this provider's ended its lifetime; a renewal that kept it, they're its own)
        refused: (error) => {
          if (!this.refusals.has(error)) this.reportRefusal(error, this.refused(accountId, account.kind, life, this.credentialsOf(accountId), error, false));
        },
        flagObservation: true,
        // plan 475: a refresh asks the calendar's scopes too once it's granted (Microsoft names them), and says what it got
        oauthScopes: { extra: () => this.calendar.remote.refreshScopes(account), granted: (scopes) => this.calendar.remote.observeGranted(account, scopes) },
        store: this.providerStore(life), account, config: cfg.config,
        incoming: {
          acquire: (id, signal, reset, admission) => this.incoming.acquire(id, signal, reset, admission),
          promote: (id, signal, reset, admission) => this.promote(life, id, signal, reset, admission),
          retainCompleted: (bytes) => { this.assertCurrent(life); return this.incoming.retainCompleted(bytes); },
        },
        incomingProcessor: this.processing(life),
        getSecret: (name) => this.accountRead(life, async () => {
          try {
            const opened = await this.openStored(`account:${accountId}:${name}`, name === "refreshToken" ? "refresh" : "mailLogin");
            if (name === "refreshToken") grantBlob = opened?.blob ?? null;
            return opened?.plain ?? null;
          } catch (error) {
            throw error instanceof SecretUnreadableError ? unreadableSecret(error) : error;
          }
        }),
        setSecret: async (name, value) => {
          this.assertCurrent(life);
          const component = name === "refreshToken" ? "refresh" : "mailLogin";
          const blob = await this.secrets.seal(`account:${accountId}:${name}`, value, component);
          await this.accountWrite(life, () => this.secrets.putSealed(`account:${accountId}:${name}`, blob, component));
        },
        replaceSecret: (name, expected, next) => this.replaceProviderSecret(life, stamp, name, expected, next),
        getAppSecret: (name) => this.accountRead(life, () => this.getSecret(name, "other")),
        // plans 99, 259: the client this account's refresh token belongs to (read now: a reconnect may have recorded it)
        ...(method !== "password" && { oauthClient: () => this.accountRead(life, async () => oauthClientFor(this, method, await rememberedClient(this, accountId, method))) }),
        event: (code, fields) => {
          if (this.current(life)) breadcrumb("sync", code, { accountKind: accountKindOf(account.kind), ...(fields?.durationMs !== undefined && { durationMs: fields.durationMs }) });
        },
        loadCursor: async <T,>() => this.accountRead(life, async () => ((await this.store.accounts.config<{ cursor?: T }>(accountId))?.config.cursor ?? null) as T | null),
        saveCursor: (cursor, check) => this.accountWrite(life, () => this.store.accounts.setCursor(accountId, cursor, check)),
        // Providers cancel their reads on reset/close. Sends retain their own acceptance/ambiguity signal.
        fetch: (input, init) => {
          if (!this.current(life) || requests) throw new RequestNotDispatchedError(L("errors.accountGone"));
          return this.net.fetchFor("mail")(input, init);
        },
      });
      // plan 184: whichever method a refusal comes out of, the account says so before its caller hears of it
      const provider: MailProvider = observeRefusals(created, {
        generation: () => this.credentialsOf(accountId),
        refused: ({ error, generation, send }) => this.reportRefusal(error, this.refused(accountId, account.kind, life, generation, error, send)),
      });
      life.provider = provider;
      return provider;
    })().catch((error: unknown) => { if (!this.current(life)) return null; throw error; });
    this.providers.set(accountId, created);
    const forget = () => {
      if (this.providers.get(accountId) !== created) return;
      this.providers.delete(accountId);
      if (this.current(life) && !this.connectivity.tracked(accountId)) this.lifetimes.delete(accountId);
    };
    void created.then((p) => {
      if (!p && this.current(life)) this.connectivity.untrack(accountId);
      if (!p) forget();
    }, forget);
    return created;
  }

  private processing(life: AccountLifetime): Pick<IncomingProcessor, "run"> | undefined {
    const processor = this.options.incomingProcessor;
    if (!processor) return;
    return { run: async (input, signal) => {
      this.assertCurrent(life);
      const result = await processor.run(input, AbortSignal.any([signal, life.abort.signal, this.abort.signal]));
      this.assertCurrent(life);
      return result;
    } };
  }

  private async promote(life: AccountLifetime, accountId: number, signal: AbortSignal, reset?: AbortSignal, admission?: MailAdmission): Promise<() => void> {
    this.assertCurrent(life);
    const stop = AbortSignal.any(reset ? [signal, reset, life.abort.signal, this.abort.signal] : [signal, life.abort.signal, this.abort.signal]);
    const release = await this.incoming.promote(accountId, stop, undefined, admission);
    try {
      stop.throwIfAborted();
      this.assertCurrent(life);
    } catch (error) { release(); throw error; }
    return release;
  }

  startAccount(account: Account, sync = true): void {
    if (this.stopped) return;
    const life = this.lifetime(account.id);
    if (!this.current(life)) return;
    this.connectivity.track(account.id);

    void this.provider(account.id).then((provider) => {
      if (!provider || !this.current(life)) return;
      this.watchAccount(account.id, provider);
    }, () => {});
    if (sync) this.syncInBackground(account.id);
  }

  private watchAccount(accountId: number, known?: MailProvider): void {
    if (this.stopped) return;
    const life = this.lifetime(accountId);
    // plan 387: push only in front (a background check's passes connect, check and leave)
    if (this.front.away || !this.current(life) || !this.connectivity.online || this.unwatch.has(accountId) || !this.connectivity.tracked(accountId)) return;
    void (known ? Promise.resolve(known) : this.provider(accountId)).then((provider) => {
      if (!provider || this.front.away || !this.current(life) || !this.connectivity.online || this.unwatch.has(accountId) || !this.connectivity.tracked(accountId)) return;
      if (provider.watch) this.unwatch.set(accountId, provider.watch(() => { if (this.current(life)) this.syncInBackground(accountId); }));
      else if (provider.quickChecks && this.options.host?.kind === "mobile" && !this.connectivity.signInRequired(accountId)) this.unwatch.set(accountId, this.quickChecks.register(accountId));
    }, () => {}); // a provider that can't be made: the pass reports it (plan 263, code review round 2 #1)
  }

  async dropAccount(accountId: number, options: { remove?: boolean } = {}): Promise<void> {
    const life = this.lifetime(accountId);
    if (life.removing && !options.remove) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
    life.removing ||= options.remove === true;
    life.abort.abort(new DOMException("Account closed", "AbortError"));
    if (options.remove) {
      this.gmailRenewals.delete(accountId);
      this.signIns.get(accountId)?.abort(new RpcError("NOT_FOUND", L("errors.accountGone")));
      this.signIns.delete(accountId);
      this.hiddenLooks.delete(accountId);
    }
    this.connectivity.untrack(accountId);
    if (options.remove) this.syncTrace.forget(accountId);
    else this.syncTrace.retire(accountId);
    for (const a of this.deciders) a.forget(accountId);
    this.unwatch.get(accountId)?.();
    this.unwatch.delete(accountId);
    this.admissionSync.delete(accountId);
    this.syncAgain.delete(accountId);
    this.flagSyncAgain.delete(accountId);
    this.pollBehindQuick.delete(accountId);
    this.syncing.delete(accountId);
    this.providers.delete(accountId);
    this.requests.get(accountId)?.close();
    this.requests.delete(accountId);
    this.cooldownChanged();
    // Never wait for a stuck read, factory or close before cancelling its lifetime.
    if (life.provider) {
      life.provider.reset?.();
      void life.provider.close().catch(() => {});
      life.provider = undefined;
    }
    await this.statuses.get(accountId)?.flush();
    const outcomes = await Promise.allSettled(life.pending);
    const failed = outcomes.find((r) => r.status === "rejected" && r.reason !== life.abort.signal.reason);
    if (failed?.status === "rejected") throw failed.reason;
  }

  /** Called only after successful durable row deletion; failed deletion keeps its fence. */
  /** plan 101: the timers of the next backfill chunks (one an account; stop and removal clear them) */
  private readonly backfillTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private continueBackfill(accountId: number): void {
    if (this.stopped || this.backfillTimers.has(accountId)) return;
    const timer = setTimeout(() => {
      this.backfillTimers.delete(accountId);
      if (!this.stopped && this.connectivity.online) void this.syncAccount(accountId).catch(() => {});
    }, 1000);
    (timer as { unref?: () => void }).unref?.();
    this.backfillTimers.set(accountId, timer);
  }

  /**
   * Plan 211 (revision 9): a pass ended with the account synced: the workers check its mail already here once it is, and
   * after that it's a lookup in memory. Every pass, not only a first sync's end: one can end offline, or while a worker is off.
   */
  private mailHere(accountId: number): void {
    void this.dated.synced(accountId);
    void this.followups.synced(accountId);
  }

  /** Plan 320 §4.6: the addresses prompts call the reader's own: every account this Terno account's devices hold, and this Mac's. */
  promptIdentity(): Promise<ReadonlySet<string>> {
    return promptIdentity(this.store, () => this.devices.memberAddresses());
  }

  accountRemoved(accountId: number): void {
    this.originals.dropAccount(accountId);
    // plan 320 §4.6: what it had in flight on the call cache is released, so no other device waits on it
    this.callShare.accountRemoved();
    // plan 211: its checks are forgotten: its id may come back as another account's
    void this.dated.accountRemoved(accountId);
    void this.followups.accountRemoved(accountId);
    const backfill = this.backfillTimers.get(accountId);
    if (backfill) clearTimeout(backfill);
    this.backfillTimers.delete(accountId);
    this.behindAdmitted.delete(accountId);
    this.hiddenLooks.delete(accountId);
    const life = this.lifetimes.get(accountId);
    if (!life?.abort.signal.aborted) return;
    this.lifetimes.delete(accountId);
    this.credentials.delete(accountId);
    this.statuses.delete(accountId);
    this.admissionSync.delete(accountId);
    this.cooldownAccounts.delete(accountId);
    this.cooldownChanged();
    this.options.providers.gmailTokens?.forget?.(accountId);
  }

  hydrateBody(threadId: number, messageId: number): Promise<ResultOf<"reader.hydrate">> {
    const existing = this.bodyJobs.get(messageId);
    if (existing && existing.threadId !== threadId) return Promise.resolve<ResultOf<"reader.hydrate">>({ changed: false });
    if (this.bodyWaiters >= 8 || (!existing && this.bodyJobs.size >= 2)) return Promise.reject(new RpcError("UNAVAILABLE", L("attachments.busy")));
    const job = existing ?? { threadId, promise: Promise.resolve<ResultOf<"reader.hydrate">>({ changed: false }) };
    if (!existing) {
      job.promise = Promise.resolve().then(() => this.readSelectedBody(threadId, messageId)).finally(() => { if (this.bodyJobs.get(messageId) === job) this.bodyJobs.delete(messageId); });
      this.bodyJobs.set(messageId, job);
    }
    this.bodyWaiters++;
    return job.promise.finally(() => { this.bodyWaiters--; });
  }

  private async readSelectedBody(threadId: number, messageId: number): Promise<ResultOf<"reader.hydrate">> {
    await this.ready;
    // the message's state is all this needs: parts, so no body in the thread is read to learn it
    const detail = await this.store.threads.get(threadId, { bodyFormat: "parts" });
    const message = detail?.messages.find((m) => m.id === messageId);
    if (!message || message.bodyState === "full" || message.bodyUnavailable) return { changed: false };
    const life = this.lifetime(message.accountId);
    const credentials = this.credentialsOf(message.accountId);
    const eviction = this.evictions.generation;
    const check = () => {
      this.assertCurrent(life);
      if (life.abort.signal.aborted || credentials !== this.credentialsOf(message.accountId) || eviction !== this.evictions.generation) throw new RequestNotDispatchedError(L("errors.accountGone"));
    };
    check();
    const account = await this.accountRead(life, () => this.store.accounts.get(message.accountId));
    if (!account || (await this.accountStatus(message.accountId)).signInRequired) return { changed: false };
    const ids = await this.providerStore(life).providerIds([messageId]);
    const providerMsgId = ids.get(messageId);
    if (!providerMsgId || providerMsgId.startsWith("local:")) return { changed: false };
    const provider = await this.provider(message.accountId);
    check();
    if (!provider?.readBody) return { changed: false };
    // a refused sign-in marks the account at the provider's boundary (plan 184)
    const body = await this.afterFolderChange(message.accountId, () => provider.readBody!({ id: messageId, providerMsgId }, AbortSignal.any([life.abort.signal, this.abort.signal])));
    if (!body) { check(); return { changed: false, unavailable: true }; }
    try {
      check();
      const classifier = await this.classifier();
      // plan 321's code review, G9: opening mail never waits on Terno (plan 320 §4.5), so a body read here acts against the
      // records pulled last, as when Terno can't be reached (plan 321 §5); the message's own live mark decides whether at all
      const filterSync = (await this.filings.filterSync()) ?? undefined;
      const result = await this.evictions.write(() => this.accountWrite(life, () => this.store.sync.setBody(messageId, body.parsed.text, body.parsed.html, {
        now: this.now(), classifier, bodyParts: body.parsed.bodyParts, preparedBodyTokens: body.parsed.preparedBodyTokens, attachments: body.parsed.captureUnavailable ? undefined : body.parsed.attachments, captureUnavailable: body.parsed.captureUnavailable,
        expected: { accountId: message.accountId, threadId, providerMsgId }, check, filterSync,
      })));
      this.categorizer.apply(result.deltas);
      this.announceAuto(result.auto);
      // plan 282: something was put away: the windows ask for the Inbox's line again
      if (result.placed?.length) this.putAwayChanged();
      this.opsQueued(result.opIds);
      this.reconcileFlags(result.flagReconcileAccounts);
      // plan 419 (Astra's code review 1): a body that moved its conversation between the Inbox's parts changes lists that lack it
      this.notifyChanged(result.touched, result.newsletterChanged === true);
      this.bodyArrived(messageId, message.accountId);
      return { changed: result.touched.length > 0 };
    } finally { body.release(); }
  }

  /**
   * Plan 272: a message's source from its server, for Show original (`originals`): read on the click, stored nowhere.
   * What stops it short without anything going wrong is a reason: a message only on this computer, gone from the
   * server, an account to sign in to again, a provider that can't. The message must be in the conversation named.
   */
  async readOriginal(threadId: number, messageId: number, signal: AbortSignal): Promise<OriginalRead> {
    await this.ready;
    const detail = await this.store.threads.get(threadId, { bodyFormat: "parts" });
    const message = detail?.messages.find((m) => m.id === messageId);
    if (!message) throw new RpcError("NOT_FOUND", L("errors.original.gone"));
    const life = this.lifetime(message.accountId);
    const credentials = this.credentialsOf(message.accountId);
    const check = () => {
      signal.throwIfAborted();
      this.assertCurrent(life);
      if (life.abort.signal.aborted || credentials !== this.credentialsOf(message.accountId)) throw new RequestNotDispatchedError(L("errors.accountGone"));
    };
    check();
    const account = await this.accountRead(life, () => this.store.accounts.get(message.accountId));
    if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
    if ((await this.accountStatus(message.accountId)).signInRequired) return { unavailable: "signin" };
    const providerMsgId = (await this.providerStore(life).providerIds([messageId])).get(messageId);
    if (!providerMsgId || providerMsgId.startsWith("local:")) return { unavailable: "local" };
    const provider = await this.provider(message.accountId);
    check();
    if (!provider?.readOriginal) return { unavailable: "unsupported" };
    // a refused sign-in marks the account at the provider's boundary (plan 184)
    const bytes = await this.afterFolderChange(message.accountId, () => provider.readOriginal!({ id: messageId, providerMsgId }, AbortSignal.any([signal, life.abort.signal, this.abort.signal])));
    check();
    return bytes ? { accountId: message.accountId, bytes } : { unavailable: "gone" };
  }

  /**
   * One sync pass. `quick` (plan 176): a quick check, only new mail and changes (SyncSink.quick), quietly: it says
   * nothing of itself in the account's status (no "syncing", no new "synced at"), so a check with nothing new writes
   * and publishes nothing. One already running isn't followed by another: the running pass reads the same mail.
   */
  syncAccount(accountId: number, captureRetry?: { locator: import("@terno/core").CaptureLocator; revision: number; check(): void }, o: { quick?: boolean; signal?: AbortSignal } = {}): Promise<void> {
    if (this.stopped) return Promise.resolve();
    // plan 451: a pass refused before it began says so in the trace
    if (this.requests.get(accountId)?.paused) {
      this.syncTrace.refused(accountId, "paused", o.quick === true);
      return Promise.resolve();
    }
    const life = this.lifetime(accountId);
    if (!this.current(life)) {
      this.syncTrace.refused(accountId, "gone", o.quick === true);
      return Promise.resolve();
    }
    const running = this.syncing.get(accountId);
    if (running && o.quick) return Promise.resolve();
    if (running && !captureRetry) {
      // Don't drop the notification (IDLE/push during a long sync): schedule one more pass.
      this.syncAgain.add(accountId);
      return running.then(() => this.syncing.get(accountId));
    }
    let status: AccountStatus | undefined;
    let statusRun: ReturnType<AccountStatus["begin"]> | undefined;
    const setState = (patch: Partial<AccountSyncState>) => statusRun?.update(patch) ?? Promise.resolve();
    // plan 451: the pass's steps and its one end, for `sync.details` (an end not said below is settled with the run)
    const traced = this.syncTrace.begin(accountId, o.quick === true);
    const work = async () => {
      const began = performance.now();
      traced.step("status");
      captureRetry?.check();
      // before the provider: a provider made from older credentials never passes for the new ones (Codex code review #1)
      const credentials = this.credentialsOf(accountId);
      status = await this.accountStatus(accountId);
      if (status.signInRequired || !this.current(life)) return;
      // plan 387 (Codex code review 4): behind the screen an IMAP pass is a background check's own (a few accounts,
      // closed at its settle); a start away, a backfill's next chunk, a network change or a pass asked again wait for
      // the next check or the front's wake
      if (this.front.away && !o.signal && !captureRetry && (await this.store.accounts.get(accountId))?.kind === "imap") return;
      // plan 176: a quick pass that waited (a folder change) goes only if it still may, on an account still healthy
      if (o.quick && (!this.quickAdmitted(accountId) || !quickHealthy(status.project()))) return;
      const authority = this.statusAuthority(life);
      // plan 451 (Codex code review 1): what a background check's cut pass gives back is this run's own state, never the
      // stored one (a start reads a stored retry as offline; the store still has it)
      const held = status.held();
      statusRun = status.begin(authority);
      traced.step("provider");
      const provider = await this.provider(accountId);
      if (!provider || !this.current(life)) return;
      // an account that syncs is one whose failures are counted (dropAccount untracks it)
      this.connectivity.track(accountId);
      // plan 263: this is the pass an admission wait was for (a capacity refusal puts it back)
      if (!o.quick) this.admissionSync.delete(accountId);
      // plan 41: live mail this pass inserts is news once the account synced in this life (no first sync, no catch-up
      // at launch); it's looked at when the pass is over (its flags, filters and bodies settled)
      const arrivals = this.beginArrivals(accountId);
      // plan 547: the live messages this pass inserts: their bodies aren't background
      const liveHere = new Set<number>();
      // plan 191: what it inserts as live mail, for agents waiting on the account once the pass is over; only while one
      // listens, and bounded per slice (a catch-up inserts thousands)
      let agentArrivals: number[] = [];
      const collectAgentArrivals = (ids: readonly number[]) => {
        if (!ids.length || !this.agentWaits.listening(accountId)) return;
        agentArrivals.push(...ids.slice(-AGENT_ARRIVALS_MAX));
        if (agentArrivals.length > AGENT_ARRIVALS_MAX) agentArrivals = agentArrivals.slice(-AGENT_ARRIVALS_MAX);
      };
      // plan 69: a pass that overlaps a storage removal doesn't put back what it removed
      const pass = this.evictions.pass();
      let observation: FlagObservation | null = null;
      const before = await this.store.accounts.get(accountId);
      const assist = before?.kind === "imap" && before.syncState.lastSyncAt != null && (this.options.host?.kind ?? "desktop") === "desktop"
        ? this.devices.mailAccess() : null;
      let assisted = false;
      const interested = assist && before && assist.engine.requestedMail(before);
      if (!this.current(life)) return;
      const checkCurrent = () => {
        captureRetry?.check();
        this.assertCurrent(life);
        if (credentials !== this.credentialsOf(accountId)) throw new RequestNotDispatchedError(L("errors.gmail.requestOffline"));
      };
      const windowDays = before?.syncWindowDays ?? (await readGeneral(this.store)).syncWindowDays;
      // plan 101: older mail a widened window asks for, a chunk after this pass's own work
      const backfill = before?.backfillSince != null ? (await this.store.accounts.config<AccountPrefs>(accountId))?.config.backfill : undefined;
      // plan 101/102: more of this account's sync remains (older mail, or a first sync's next chunk)
      let more = false;
      // plan 435: the provider owes this account more of its mail (a chunk, a resync): not yet a check of it (Codex code review round 2 #3)
      let caughtUp = true;
      // plan 321 §5: when this pass began, and whether it took in new mail (the home's sent-through time follows it)
      const passStartedAt = this.now();
      let newMail = false;
      // plan 103: progress, written at most every PROGRESS_EVERY_MS (a batch can report many times a second)
      let progress: SyncProgress | null = null, progressAt = Number.NEGATIVE_INFINITY;
      let backfillFinished = false;
      const sink: SyncSink = {
        ...(captureRetry && { captureRetry: { locator: captureRetry.locator, revision: captureRetry.revision } }),
        ...(o.quick && { quick: true as const }),
        ...(this.front.away && { brief: true as const }),
        // plan 387: a background check's pass ends at the check's settle
        signal: o.signal ? AbortSignal.any([life.abort.signal, o.signal]) : life.abort.signal,
        blockCapture: async (locator, reason, revision) => {
          checkCurrent();
          const write = () => this.accountWrite(life, () => this.store.captureRepairs.block(accountId, locator, reason, revision, checkCurrent));
          if (locator.kind !== "imap") await this.evictions.capture(accountId, pass, locator.providerId, write);
          else await write();
        },
        retireCapture: async (locator) => {
          checkCurrent();
          await this.accountWrite(life, () => this.store.captureRepairs.retire(accountId, locator, checkCurrent));
        },
        ingest: async (messages, o) => {
          // plan 320 §4.5: new mail waits (≤ 1 s) for a pull when the last is over 30 s old, so a rule changed on another
          // device applies to it; nothing for an unpaired Mac
          if (o?.live && messages.length) await this.devices.beforeIngest();
          // plan 321 §5: an account's forward home confirms it still is before its new mail (≤ 1 s, when stale)
          if (o?.live && messages.length) {
            newMail = true;
            await this.forwardHomes.beforeIngest(accountId);
          }
          const { inserted } = await this.ingestSliced(messages, true, life, o?.live ? (ids) => { arrivals.add(ids); collectAgentArrivals(ids); this.wakeReading?.add(ids); for (const id of ids) liveHere.add(id); } : undefined, provider.flagSnapshotSource === "locations" ? undefined : observation ?? undefined, checkCurrent, { accountId, pass }, o?.live === true);
          if (o?.live && inserted.length && this.mailGrant) this.mailGrant.inserted = true;
          if (interested && !assisted && before && o?.live && inserted.length && this.current(life) && this.devices.records() === assist.engine) {
            assisted = await assistedArrival(assist, this.store, before, inserted, this.abort.signal, this.now()).catch(() => false);
          }
          if (messages.some((m) => m.ternoJoin)) this.joinMessagesSeen?.(accountId);
        },
        // the account's own window, else the general one
        windowDays,
        windowStart: this.now() - windowDays * 86_400_000,
        again: () => { more = true; caughtUp = false; },
        progress: (p) => {
          // a change of phase (downloading → finishing) is written at once, never held back (Codex review)
          const phase = Boolean(p.finishing) !== Boolean(progress?.finishing);
          progress = { ...p };
          const now = performance.now();
          if (!phase && now - progressAt < PROGRESS_EVERY_MS) return;
          progressAt = now;
          // only to the sync card (an accounts event would re-render the reader and the composer
          // every 2 s for the whole sync); saved with the pass's own state writes, at a chunk's end
          if (this.current(life)) this.server.emit("syncProgress", { accountId, progress });
        },
        ...(backfill && {
          backfill: { since: backfill.since, until: backfill.until },
          backfillMore: () => { more = true; },
          backfillDone: async (done) => {
            backfillFinished = true;
            checkCurrent();
            // only that request, compared and cleared in one store transaction: a wider one recorded meanwhile stays
            await this.accountWrite(life, () => this.store.accounts.update(accountId, { backfill: { clearIf: done } }));
            await this.emitAccounts();
          },
        }),
        updateFlags: async (updates, o) => {
          const touched = new Set<number>();
          await this.runSliced(updates, 200, async (chunk) => {
            checkCurrent();
            const result = await this.accountWrite(life, () => this.store.sync.updateFlags(accountId, chunk, o?.authoritative === false ? undefined : observation ?? undefined, checkCurrent));
            for (const t of result.touched) touched.add(t);
            this.reconcileFlags(result.flagReconcileAccounts);
          });
          this.notifyChanged(touched);
        },
        setBody: async (messageId, text, html, attachments, capture) => {
          const checkBody = () => { checkCurrent(); capture?.signal?.throwIfAborted(); };
          checkBody();
          // plan 320 §4.5: …and so does a body that runs body filters (only when one exists; opening mail never waits)
          await this.devices.beforeBodyFilters(async () => (await this.store.filters.list()).some((f) => f.enabled && ruleAwaitsBody(f.rule)));
          checkBody();
          const classifier = await this.classifier();
          checkBody();
          const filterSync = (await this.filings.filterSync()) ?? undefined;
          const r = await this.accountWrite(life, () => this.store.sync.setBody(messageId, text, html, { now: this.now(), classifier, attachments, bodyParts: capture?.bodyParts, preparedBodyTokens: capture?.preparedBodyTokens, captureUnavailable: capture?.captureUnavailable, repair: capture?.repair, check: checkBody, filterSync }));
          this.categorizer.apply(r.deltas);
          this.announceAuto(r.auto);
          // plan 282: something was put away: the windows ask for the Inbox's line again
          if (r.placed?.length) this.putAwayChanged();
          this.opsQueued(r.opIds);
          this.reconcileFlags(r.flagReconcileAccounts);
          // plan 419 (Astra's code review 1): a body that moved its conversation between the Inbox's parts changes lists that lack it
          // plan 547: a downloaded body is background, unless its message came live in this pass (its preview comes at
          // once) or a person asked for this one again (Codex code review 2)
          this.notifyChanged(r.touched, r.newsletterChanged === true, [], !captureRetry && !liveHere.has(messageId));
          this.bodyArrived(messageId, accountId);
        },
        removeMessages: async (ids) => {
          checkCurrent();
          this.notifyChanged((await this.accountWrite(life, () => this.store.sync.remove(ids, checkCurrent))).touched);
        },
        pendingMessageIds: () => this.accountRead(life, () => this.store.sync.pendingMessageIds(accountId)),
        setSyncState: (patch) => setState(patch),
        // plan 68: the account's own folders; an unchanged list writes and says nothing
        setFolders: async (folders, renamed = [], deleted = [], unproven = []) => {
          checkCurrent();
          // plan 107: a rename this list shows done that the backend hasn't followed (its answer was lost, Codex code
          // review round 5 #1) is announced as a change's is, and favorites follow it. The provider hands only those
          // (its records' acknowledgement), never decided by what the store lists: a stale listing of the new path
          // suppressed it (Codex code review round 15 #2)
          const moves = renamed.filter((m) => m.from !== m.to);
          // carried before the list is stored, as a change's are (Codex code review round 8 #1); only from a key the
          // store still shows (one followed before a crash kept its acknowledgement from being written has none, and
          // its new key's rows are the carry's already)
          const shown = moves.length ? new Set((await this.accountRead(life, () => this.store.folders.list())).filter((f) => f.accountId === accountId).map((f) => f.key)) : null;
          const carried = shown ? moves.filter((m) => shown.has(m.from)) : [];
          const partial = await carryRenamed(this, accountId, carried, folders, (work) => this.accountWrite(life, work), moves);
          // a retired rename's new key whose carried rows no read proved starts empty and is derived again from its
          // places (Codex code review round 25 #1: a server that renumbered it left a thread listed with none there)
          const again = unproven.filter((key) => folders.some((f) => f.key === key));
          for (const key of again) while ((await this.accountWrite(life, () => this.store.folders.clear(accountId, key, CARRY_SLICE))).more) await this.yieldTurn();
          // the list and the favorites that follow it, never between a favorite's check and its write (round 10 #4)
          await this.withFolderList(accountId, async () => {
            const r = await this.accountWrite(life, () => this.store.folders.replace(accountId, folders, carried.map((m) => m.to), [...partial, ...again]));
            if (r.changed || moves.length || partial.length || again.length) {
              this.server.emit("folders", await this.store.folders.list());
              this.notifyChanged(r.touched);
              void this.rebuildFolders();
            }
            // a DELETE whose answer was lost, shown done by this list, takes its favorites as a change's does (Codex code
            // review round 12 #3: they stayed, and a folder made again under the name came back a favorite); and so
            // does a folder gone in another app, this list being the account's whole one (Codex code review round 24 #3)
            await this.accountWrite(life, () => this.writeFavorites(() => followFavoriteFolders(this.store, accountId, { renamed: moves, deleted, listed: new Set(folders.map((f) => f.key)) })));
            await this.accountWrite(life, () => followFolderFilters(this.store, accountId, { renamed: moves, deleted }, this.now(), (m, d) => this.log("warn", m, d)));
          });
        },
      };
      if (!this.current(life)) return;
      const accountKind = accountKindOf(before?.kind);
      // once the account is offline it says so until a pass works: a retry reads "reconnecting", never healthy
      const wasDown = Boolean(before?.syncState.connection);
      const epoch = this.connectivity.epoch;
      const startedOffline = !this.connectivity.online;
      const started = performance.now();
      try {
        // plan 41: the pass is over (done or failed): what it stored as live mail is looked at now
        try {
          checkCurrent();
          // plan 176: the last moment to drop a quick pass whose focus or network went while it set up (nothing written)
          if (o.quick && !this.quickAdmitted(accountId)) return void (await statusRun.end({}));
          // plan 549: a routine pass on an already-healthy account skips "syncing" as quick checks do (first syncs, retries, offline, errors, policy/constraint recovery and backfill still publish it)
          if (!o.quick && (backfill || status.visibleStale || !quickHealthy(status.project()))) await setState({ status: "syncing", ...(wasDown && { connection: { state: "reconnecting", retryAt: null } }) });
          checkCurrent();
          traced.step("observation");
          observation = await this.accountWrite(life, () => this.store.sync.beginObservation(accountId, { authoritativeFlags: provider.flagSnapshots === true, signal: life.abort.signal }));
          checkCurrent();
          traced.step("mail");
          await provider.sync(sink);
          checkCurrent();
          traced.step("folders");
          // plan 68: the account's own folders (Gmail's labels), only when they may have changed; a failure waits for the next pass
          try {
            // plan 176: a quick check leaves the folders (labels met and unknown) to the ordinary pass
            if (!o.quick) await provider.folders?.(sink);
          } catch (error) {
            // the provider's own failure (offline, a malformed answer) waits; a sign-in to redo or a store failure doesn't
            if (!(error instanceof ProviderError) || error instanceof ProviderAuthError || error instanceof ProviderCooldownError || (this.requests.has(accountId) && (error.httpResponse?.status === 429 || (error.httpResponse?.status === 403 && (error.retryable || this.requests.get(accountId)?.paused))))) throw error;
          }
        } finally {
          arrivals.end();
          // plan 191: not a first sync's (its live mail is the mailbox, not news)
          if (agentArrivals.length && before?.syncState.lastSyncAt != null && this.current(life)) this.agentWaits.arrived(accountId, agentArrivals);
          // plan 304 (Codex critique #1–#4): whatever the pass stored (live or not, Spam, a first read of Junk, a body)
          if (this.current(life)) this.codeWatch.changed(accountId);
          // plan 320 §4.7 item 1: Terno's sign-in mail in the Pro mailbox knocks (one indexed lookup, each message once)
          if (this.current(life)) void this.codeMailKnock(accountId, before).catch(() => {});
          // …and a join another device wrote into Outlook's hidden folder, which no pass lists (at most a look a minute)
          if (this.current(life)) void this.hiddenJoinKnock(accountId, before).catch(() => {});
        }
        if (!this.current(life) || (isOAuthKind(before?.kind) && credentials !== this.credentialsOf(accountId))) return;
        // plan 549 (Codex review #4): a provider returning normally after abort is cancelled, not a completed pass
        if (o.signal?.aborted) {
          traced.say("background");
          return void (await statusRun.end(held));
        }
        traced.step("finishing");
        const durationMs = performance.now() - started;
        // plan 548: only a pass that says something (the first, one after a pass that wasn't ok or offline, new mail, one as
        // long as the quick checks' gap): a crumb of each routine one pushed the rest off the trail and wrote it to disk
        if (newMail || wasDown || durationMs >= QUICK_CHECK_EVERY_MS || this.syncTrace.last(accountId) !== "ok") breadcrumb("sync", "sync.done", { accountKind, durationMs });
        void this.forwardHomes.passDone(accountId, passStartedAt, newMail).catch(() => {});
        // plan 435: what came before this pass began is here now (a quick pass, or one cut by going offline, isn't counted,
        // nor one stopped early (a background check out of time, plan 381: Codex code review #2)
        if (!o.quick && caughtUp && !o.signal?.aborted && (this.connectivity.online || startedOffline)) this.mailChecked(accountId, passStartedAt);
        this.evictions.passDone(accountId, pass);
        for (const a of this.deciders) a.prime(accountId);
        this.connectivity.succeeded(accountId);
        if (!this.connectivity.online && !startedOffline) {
          // the host went offline while this pass ran: what it fetched is in, the account says offline,
          // and it keeps its probe (succeeded() just cleared it; nothing else would try it again)
          // plan 102 (Codex review): a first sync paused between chunks stays one here too (no "synced at" yet)
          await setState({ status: "offline", ...(!(more && before?.syncState.lastSyncAt === null) && { lastSyncAt: this.now() }), connection: { state: "offline", retryAt: this.connectivity.probeLater(accountId) } });
          // plan 549 (Codex review #7): if wentOffline already published the same offline state, still persist lastSyncAt while away
          if (this.front.away) await status.flush();
          traced.say("ok");
          // plan 211 (revision 9): a first sync that ended offline is synced too
          this.mailHere(accountId);
          return;
        }
        const finished = await this.accountRead(life, () => this.store.accounts.get(accountId));
        if (!finished) return;
        if (credentials !== this.credentialsOf(accountId)) return;
        // plan 102: a first sync that paused between chunks is still one (the pill stays; no "synced at" yet)
        const firstChunk = more && before?.syncState.lastSyncAt === null;
        // plan 103: a chunk leaves its latest progress; a sync that's done leaves none
        const kept = more || (backfill && !backfillFinished) ? (progress ?? before?.syncState.progress ?? null) : null;
        // plan 176: a quick check only ever runs on a synced, healthy account, which it leaves as it found it
        if (o.quick) await statusRun.end({ status: "idle", lastError: null, lastErrorI18n: null, connection: null });
        else {
          await statusRun.end({ ...(firstChunk ? { status: "syncing" as const } : { status: "idle" as const, lastSyncAt: this.now() }), lastError: null, lastErrorI18n: null, connection: null, progress: kept });
          // plan 549: persist lastSyncAt at once while away so a background kill never starves the least recently checked account
          if (!firstChunk && this.front.away) await status.flush();
        }
        traced.say("ok");
        if (!firstChunk) this.mailHere(accountId);
        if (!o.quick && caughtUp && !o.signal?.aborted) this.mailGrant?.checked.set(accountId, began);
        // the card hears the end too (a sync done: nothing left to show)
        // (only an account that showed some: a regular poll sends nothing)
        if (progress !== null || before?.syncState.progress) this.server.emit("syncProgress", { accountId, progress: kept });
        if (!this.current(life)) return;

        // a probe the host thought pointless worked: it was wrong about offline (reachability can be, with some VPNs)
        if (startedOffline && !this.connectivity.online) this.networkChanged(true, "other");
        // push, if it never started (its provider couldn't be made at the account's start): plan 263, code review #9
        if (this.options.autoSync !== false && !this.unwatch.has(accountId)) this.watchAccount(accountId, provider);
        // the account works: whatever waited for its sign-in, or for the network, goes now
        if (!status.holds("send")) await this.accountWrite(life, () => this.resumeAuth(accountId));
        if ((await this.accountWrite(life, () => this.store.ops.resumeNetwork(accountId, this.now()))).length) this.kickWorker();
        // its mail is here: drafts an import kept for it (answering messages that just synced) go in
        await this.accountWrite(life, () => restorePending(this, accountId, { fromSync: true })).catch((error: unknown) => {
          captureError(error, { code: "import.restore_failed" });
          this.log("warn", "restoring imported items failed", error instanceof Error ? error.message : error);
        });
        // plan 101/102: more to do (older mail, a first sync's next chunk): another pass in a second, which reads
        // new mail first (it stays a chunk away at most)
        if (more && this.current(life)) this.continueBackfill(accountId);
      } catch (caught) {
        if (!this.current(life) || (isOAuthKind(before?.kind) && credentials !== this.credentialsOf(accountId))) return;
        // plan 387: closed at a background check's end: no failure, the account says what it said before the pass,
        // and the next wake or the front checks again
        if (o.signal?.aborted) {
          traced.say("background");
          return void (await statusRun?.end(held));
        }
        const error = caught instanceof FlagObservationError ? new FlagConnectionError() : caught;
        const message = error instanceof Error ? error.message : String(error);
        const lastErrorI18n = textRef((error as { i18n?: unknown } | null)?.i18n) ?? null;
        const retryable = error instanceof ProviderError && error.retryable;
        // plan 102 (Codex review): what a pass brought in before failing is in; what the next one finds is new (a
        // first chunk that failed mustn't leave the retry's new mail unannounced)
        if (retryable) for (const a of this.deciders) a.prime(accountId);
        if (error instanceof ProviderCooldownError && error.cooldown.kind === "capacity") this.admissionSync.add(accountId);
        // offline or a sign-in to redo is the provider's verdict (expected); anything else is ours
        captureError(error, { code: "sync.failed", fields: { accountKind, retryable } });
        const wake = error instanceof ProviderCooldownError ? this.cooldown?.nextWakeDelay() : null;
        this.log("warn", `sync failed for account ${accountId}`, `${message}${syncFailureDetail(error)}${wake != null ? ` (tries again in ${Math.ceil(wake / 1000)} s)` : error instanceof ProviderCooldownError ? " (no retry scheduled)" : ""}`);
        if (!this.store.isOpen) return;
        // plan 259 (Codex code review #12): a throttle the ledger recorded (a 429, Graph's 503 with a Retry-After) waits for it
        const throttle = error instanceof ProviderError && error.httpResponse && throttled(error.httpResponse.request, error.httpResponse.status, error.httpResponse.retryAfter.kind === "value");
        if (error instanceof ProviderCooldownError || (this.requests.has(accountId) && error instanceof ProviderError && (throttle || (error.httpResponse?.status === 403 && (error.retryable || this.requests.get(accountId)?.paused))))) {
          this.connectivity.succeeded(accountId);
          traced.say("cooldown");
          await status.constrain(authority, { message, i18n: lastErrorI18n }, () => !this.requestsReady(accountId));
          await statusRun.end({ status: "error", lastError: message, lastErrorI18n, connection: null });
          return;
        }
        if (error instanceof FlagConnectionError) {
          // no retry schedule: the poll, or offline the probe the pass's end leaves it (plan 263)
          traced.say("error");
          await statusRun.end({ status: "error", lastError: message, lastErrorI18n, connection: null });
          return;
        }
        if (!retryable) {
          traced.say("error");
          const auth = error instanceof ProviderAuthError;
          // plan 25: refused with the credentials a sign-in has since replaced: it says nothing, the next pass decides
          if (auth && credentials !== this.credentialsOf(accountId)) return void this.syncAgain.add(accountId);
          // a configuration problem: no retry schedule (the poll and the user try again); offline the poll doesn't
          // run, so it keeps its 5-minute probe (some refusals pass: Gmail's 403 rate limits). A refused sign-in
          // (plan 25) waits for the user: no probe, no poll (a start and a network change still try it).
          this.connectivity.succeeded(accountId);
          // the provider's boundary marked the account (plan 184); a sync fails as before if that couldn't be saved
          if (auth) await this.refusals.get(error as ProviderAuthError);
          if (!this.connectivity.online && !auth) this.connectivity.probeLater(accountId);
          // anything else proves nothing about the sign-in: a request for one stays
          await statusRun.end({ status: "error", lastError: message, lastErrorI18n, connection: null, ...(auth && { authRequired: true, authScope: null }) });
          return;
        }
        const retry = this.connectivity.failed(accountId, epoch);
        // a pass our own reconnect cut short doesn't count: the pass that follows the change decides
        if (!retry) return void traced.say("not-counted");
        traced.say("retry");
        breadcrumb("sync", "sync.retry", { accountKind, attempt: retry.failures, delayMs: retry.at - this.now() });
        // a blip is retried quietly (2 s later); the second failure in a row, or the host offline, is honest about it
        const down = wasDown || retry.failures >= 2 || !this.connectivity.online;
        await statusRun.end({ status: down ? "offline" : "syncing", lastError: message, lastErrorI18n, connection: down ? { state: "offline", retryAt: retry.at } : null });
      }
    };
    // plan 107: a pass never overlaps a folder change of its account
    const gated = () => this.afterFolderChange(accountId, work);
    const run = (running ? running.then(gated) : gated()).then(() => traced.settle(false), (error: unknown) => {
      traced.settle(true);
      throw error;
    }).catch((error: unknown) => {
      if (error !== life.abort.signal.reason) throw error;
    }).finally(() => {
      if (this.syncing.get(accountId) !== run) return;
      this.syncing.delete(accountId);
      this.quickPasses.delete(accountId);
      const explicit = this.syncAgain.delete(accountId);
      const flags = this.flagSyncAgain.delete(accountId);
      const polled = this.pollBehindQuick.delete(accountId);
      const capacity = this.options.autoSync !== false && this.admissionSync.has(accountId) && this.connectivity.canSync(accountId);
      if (!this.current(life) || this.statuses.get(accountId)?.signInRequired) return;
      if (this.requestsReady(accountId) && (explicit || ((flags || capacity || polled) && this.connectivity.canSync(accountId)))) {
        this.admissionSync.delete(accountId);
        this.syncInBackground(accountId);
        return;
      }
      // plan 263: a pass asked for while Google refuses the account runs when it admits it again (cooldownChanged)
      if (explicit && !this.requestsReady(accountId)) this.admissionSync.add(accountId);
      this.keepScheduled(accountId);
    });
    this.syncing.set(accountId, run);
    if (o.quick) this.quickPasses.add(accountId);
    else this.quickPasses.delete(accountId);
    return run;
  }

  /**
   * Plan 263: whatever a pass ended in, its account keeps a way to sync again: online the poll, a retry, a cooldown
   * wake or a hold only the user lifts (a sign-in, a paused policy). Offline the poll is off, so one without a timer
   * gets its probe here (a cooldown refusal, the flag-connection error or a failure before the provider left none).
   */
  private keepScheduled(accountId: number): void {
    // a paused Gmail account (its policy, or another mailbox's sign-in) waits for the user: a probe would stop at once
    if (this.stopped || this.connectivity.online || this.connectivity.pending(accountId) || this.requests.get(accountId)?.paused) return;
    this.connectivity.probeLater(accountId);
  }

  // ───────────────────────────── folder changes (plan 107) ─────────────────────────────

  /** `work` is talking to the account's provider until it settles: a folder change waits for it. */
  private providerWorking<T>(accountId: number, work: Promise<T>): Promise<T> {
    let running = this.providerWork.get(accountId);
    if (!running) this.providerWork.set(accountId, (running = new Set()));
    running.add(work);
    const done = () => {
      running.delete(work);
      if (!running.size && this.providerWork.get(accountId) === running) this.providerWork.delete(accountId);
    };
    void work.then(done, done);
    return work;
  }

  /**
   * Runs `run` once no folder change holds the account, counted as provider work from its first step: the check and
   * the start are one synchronous step, so a change that begins after it waits for it, and one before it is waited for.
   */
  private async afterFolderChange<T>(accountId: number, run: () => Promise<T>): Promise<T> {
    for (let gate = this.folderChanges.get(accountId); gate; gate = this.folderChanges.get(accountId)) await gate;
    return this.providerWorking(accountId, run());
  }

  private admissionChanged(): void {
    this.cooldownVersion++;
    this.admissionSnapshot = undefined;
  }

  /**
   * Plan 107 (Codex code review round 10 #4): `run` alone among the account's folder-list writes: a change's or a sync
   * pass's stored list and the favorites that follow it, and a favorite's check of the list and its write. A favorite
   * read against the list before a rename or delete wrote its key back after the change had moved it.
   */
  async withFolderList<T>(accountId: number, run: () => Promise<T>): Promise<T> {
    const previous = this.folderLists.get(accountId);
    const mine = (async () => { await previous?.catch(() => {}); return run(); })();
    const settled = mine.catch(() => {});
    this.folderLists.set(accountId, settled);
    try {
      return await mine;
    } finally {
      if (this.folderLists.get(accountId) === settled) this.folderLists.delete(accountId);
    }
  }

  /**
   * Plan 107 (Codex code review round 11 #2): the favorites written one at a time, each write announced
   * (`favoriteFolders`) before the next: every window keeps the backend's list, a partial delete's or another
   * window's change included, and never an older one after a newer. `write` answers null when it changed nothing.
   * Each write is numbered, the number in its announcement and its answer (Codex code review round 12 #2): a window
   * applies only a list newer than the last it applied, so a call's answer arriving after a newer announcement is
   * dropped.
   */
  async writeFavorites(write: () => Promise<FavoriteFolder[] | null>): Promise<FavoriteFoldersSnapshot | null> {
    const mine = (async () => {
      await this.favoriteWrites;
      const next = await write();
      if (!next) return null;
      // never lower, after a restart too (a window outlives its backend): the clock's, or one past the last
      this.favoritesRevision = Math.max(this.favoritesRevision + 1, Date.now());
      const snapshot = { favorites: next, revision: this.favoritesRevision };
      this.server.emit("favoriteFolders", snapshot);
      return snapshot;
    })();
    this.favoriteWrites = mine.catch(() => {});
    return mine;
  }

  /** Plan 326: the spaces as they are now, numbered as the last write announced them (a window reconnecting asks). */
  async spacesSnapshot(): Promise<SpacesSnapshot> {
    await this.spaceWrites;
    return { spaces: await readSpaces(this.store), revision: this.spacesRevision };
  }

  /**
   * Plan 326: the spaces written one at a time, each write announced (`spaces`) before the next, numbered so a window
   * never applies an older list after a newer one (as `writeFavorites`). `write` answers null when nothing changed.
   */
  async writeSpaces<R extends { spaces: Space[] }>(write: () => Promise<R | { error: SpaceEditError } | null>): Promise<(R & { snapshot: SpacesSnapshot }) | { error: SpaceEditError } | null> {
    const mine = (async () => {
      await this.spaceWrites;
      const r = await write();
      if (!r || "error" in r) return r;
      this.spacesRevision = Math.max(this.spacesRevision + 1, Date.now());
      const snapshot = { spaces: r.spaces, revision: this.spacesRevision };
      this.server.emit("spaces", snapshot);
      return { ...r, snapshot };
    })();
    this.spaceWrites = mine.catch(() => {});
    return mine;
  }

  /**
   * Plan 107 (Codex R2): a change to an account's own folders, alone with its provider. It waits for the account's
   * running sync pass and op (and an earlier change); while it runs, a sync waits, the ops worker passes the account
   * by, and body reads and copy repairs wait. When it's done the worker is kicked.
   */
  changeFolders<T>(accountId: number, change: (provider: MailProvider, account: { write<W>(work: () => Promise<W>): Promise<W>; check(): void }) => Promise<T>): Promise<T> {
    return this.runForAccount(accountId, change);
  }

  /**
   * Plan 141: older mail asked for by a person: what the server finds and what it fetches, stored as a first sync's is
   * (no arrivals, no notices). In the account's own slot, so it holds sync and ops as a folder change does.
   */
  fetchHitsForAccount(accountId: number, hits: readonly import("@terno/mail").ProviderHit[], signal: AbortSignal, onInserted: (ids: number[]) => void): Promise<void> {
    return this.runForAccount(accountId, async (provider) => {
      const life = this.lifetime(accountId);
      const check = () => {
        this.assertCurrent(life);
        signal.throwIfAborted();
      };
      const pass = this.evictions.pass();
      const sink: SyncSink = {
        signal: AbortSignal.any([life.abort.signal, signal]),
        // nothing here is "too old": it was asked for
        windowStart: 0,
        ingest: async (messages) => {
          check();
          const { inserted } = await this.ingestSliced(messages, true, life, undefined, undefined, check, { accountId, pass }, false);
          if (messages.some((m) => m.ternoJoin)) this.joinMessagesSeen?.(accountId);
          onInserted(inserted);
        },
        setBody: async (messageId, text, html, attachments, capture) => {
          const checkBody = () => { check(); capture?.signal?.throwIfAborted(); };
          checkBody();
          const classifier = await this.classifier();
          checkBody();
          const filterSync = (await this.filings.filterSync()) ?? undefined;
          const r = await this.accountWrite(life, () => this.store.sync.setBody(messageId, text, html, { now: this.now(), classifier, attachments, bodyParts: capture?.bodyParts, preparedBodyTokens: capture?.preparedBodyTokens, captureUnavailable: capture?.captureUnavailable, repair: capture?.repair, check: checkBody, filterSync }));
          this.categorizer.apply(r.deltas);
          this.announceAuto(r.auto);
          // plan 282: something was put away: the windows ask for the Inbox's line again
          if (r.placed?.length) this.putAwayChanged();
          this.opsQueued(r.opIds);
          this.reconcileFlags(r.flagReconcileAccounts);
          // plan 419 (Astra's code review 1): a body that moved its conversation between the Inbox's parts changes lists that lack it
          // plan 547: background, as its message was
          this.notifyChanged(r.touched, r.newsletterChanged === true, [], true);
          this.bodyArrived(messageId, accountId);
        },
        updateFlags: async (updates, o) => {
          const touched = new Set<number>();
          await this.runSliced(updates, 200, async (chunk) => {
            check();
            const result = await this.accountWrite(life, () => this.store.sync.updateFlags(accountId, chunk, o?.authoritative === false ? undefined : undefined, check));
            for (const t of result.touched) touched.add(t);
            this.reconcileFlags(result.flagReconcileAccounts);
          });
          this.notifyChanged(touched);
        },
        // only the regular pass, which sees the whole folder, may say a message has gone
        removeMessages: async () => {},
        // plan 267: a hit the parser refuses is a repair, as in a pass (never the end of the other hits)
        blockCapture: async (locator, reason, revision) => {
          check();
          const write = () => this.accountWrite(life, () => this.store.captureRepairs.block(accountId, locator, reason, revision, check));
          if (locator.kind === "gmail") await this.evictions.capture(accountId, pass, locator.providerId, write);
          else await write();
        },
        pendingMessageIds: () => this.accountRead(life, () => this.store.sync.pendingMessageIds(accountId)),
        setSyncState: async () => {},
      };
      await provider.fetchHits?.(hits, sink);
      this.evictions.passDone(accountId, pass);
    });
  }

  /** A metadata read can overlap a send or body read. Windows opening together share the same lookup. */
  async refreshSendAs(id: number): Promise<void> {
    const life = this.lifetime(id);
    const credentials = this.credentialsOf(id);
    await this.afterFolderChange(id, async () => {
      const provider = await this.provider(id);
      this.assertCurrent(life);
      if (!provider?.sendAs) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAsRefresh"));
      const pending = this.identityReads.get(provider);
      if (pending) return pending;
      const signal = AbortSignal.any([life.abort.signal, AbortSignal.timeout(30_000)]);
      await this.updateSendAs(life, provider, credentials, provider.sendAs(signal), signal);
    });
  }

  private async updateSendAs(life: AccountLifetime, provider: MailProvider, credentials: number, list: Promise<SendAs[]>, signal?: AbortSignal): Promise<void> {
    const id = life.id;
    const read: Promise<void> = list.then(async (sendAs) => {
      const account = await this.accountRead(life, () => this.store.accounts.get(id));
      signal?.throwIfAborted();
      if (credentials !== this.credentialsOf(id) || account?.kind !== "gmail" || life.provider !== provider) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
      // A newer, definitive send refusal supersedes any Settings read already in flight.
      if (this.identityReads.get(provider) !== read || JSON.stringify(account.sendAs ?? []) === JSON.stringify(sendAs)) return;
      await this.accountWrite(life, () => this.store.accounts.update(id, { sendAs }));
      await this.emitAccounts();
    });
    this.identityReads.set(provider, read);
    try { await read; } finally { if (this.identityReads.get(provider) === read) this.identityReads.delete(provider); }
  }

  async runForAccount<T>(accountId: number, change: (provider: MailProvider, account: { write<W>(work: () => Promise<W>): Promise<W>; check(): void }) => Promise<T>): Promise<T> {
    await this.ready;
    const previous = this.folderChanges.get(accountId);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    this.folderChanges.set(accountId, gate);
    this.admissionChanged();
    try {
      await previous;
      await Promise.allSettled(this.providerWork.get(accountId) ?? []);
      const life = this.lifetime(accountId);
      this.assertCurrent(life);
      const provider = await this.provider(accountId);
      this.assertCurrent(life);
      if (!provider) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
      // a request the account's removal or reconnect interrupted fails as the lifetime's end, never as the server's
      // error: teardown waits for this and rethrows any other (Codex code review round 21 #2)
      return await this.accountWrite(life, () => change(provider, { write: (work) => this.accountWrite(life, work), check: () => this.assertCurrent(life) }).catch((error: unknown) => {
        this.assertCurrent(life);
        throw error;
      }));
    } finally {
      if (this.folderChanges.get(accountId) === gate) {
        this.folderChanges.delete(accountId);
        this.admissionChanged();
      }
      open();
      this.kickWorker();
    }
  }

  // ───────────────────────────── ops worker ─────────────────────────────

  /** The account's authorization works again (sync succeeded, reconnected): its ops waiting for it run now. */
  async resumeAuth(accountId: number): Promise<void> {
    if ((await this.accountStatus(accountId)).signInRequired) return;
    if ((await this.store.ops.resumeAuth(accountId, this.now())).length) this.kickWorker();
  }

  credentialsOf(accountId: number): number {
    return this.credentials.get(accountId) ?? 0;
  }

  assertSignIn(accountId: number, flow: AbortController): void {
    if (flow.signal.aborted && flow.signal.reason instanceof RpcError && flow.signal.reason.code === "NOT_FOUND") throw flow.signal.reason;
    if (this.stopped || this.abort.signal.aborted || flow.signal.aborted || this.signIns.get(accountId) !== flow) throw new RpcError("BAD_REQUEST", L("errors.google.cancelled"));
    if (this.lifetimes.get(accountId)?.removing) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
  }

  /** Serialize finalization, including recovery, so an admitted old write precedes the newer snapshot. */
  async credentialFlow<T>(accountId: number, flow: AbortController, run: () => Promise<T>): Promise<T> {
    const previous = this.credentialFlows.get(accountId);
    const pending = (async () => {
      await previous?.catch(() => {});
      this.assertSignIn(accountId, flow);
      const life = this.lifetime(accountId);
      try { return await run(); }
      catch (error) {
        await this.recoverDroppedSignIn(accountId, flow, life);
        throw error;
      }
    })();
    this.credentialFlows.set(accountId, pending);
    try { return await pending; }
    finally { if (this.credentialFlows.get(accountId) === pending) this.credentialFlows.delete(accountId); }
  }

  /** A failed newer intent can also inherit the previous intent's deliberate drop. */
  async recoverSignIn(accountId: number, flow: AbortController): Promise<void> {
    await this.credentialFlows.get(accountId)?.catch(() => {});
    await this.recoverDroppedSignIn(accountId, flow, this.lifetimes.get(accountId));
  }

  private async recoverDroppedSignIn(accountId: number, flow: AbortController, expected: AccountLifetime | undefined): Promise<void> {
    const active = () => !!expected && expected.abort.signal.aborted && !expected.removing && this.lifetimes.get(accountId) === expected && this.signIns.get(accountId) === flow && !flow.signal.aborted && !this.abort.signal.aborted && !this.stopped;
    if (!active()) return;
    const account = await this.store.accounts.get(accountId);
    if (!account || !active()) return;
    this.lifetimes.delete(accountId);
    this.lifetime(accountId);
    this.connectivity.track(accountId);
    await this.accountStatus(accountId);
    // Pending rotation recovery belongs to the next explicit demand, never a refresh of the spent old grant.
    if (!(await this.accountStatus(account.id)).signInRequired && !this.gmailRenewals.has(accountId)) this.startAccount(account);
  }

  /** Durable writes retire refusals independently of permission to publish RPC success. */
  credentialCommit(accountId: number, flow: AbortController, write: (active: () => boolean) => Promise<boolean>, confirm?: () => Promise<boolean>): Promise<boolean> {
    const life = this.lifetime(accountId);
    const active = () => !this.stopped && !this.abort.signal.aborted && !life.removing && this.lifetimes.get(accountId) === life;
    return this.credentialWrite(accountId, flow, async () => {
      let committed: boolean;
      try { committed = await write(active); }
      catch {
        if (active() && confirm) {
          try {
            if (await confirm() && active()) { this.credentials.set(accountId, this.credentialsOf(accountId) + 1); this.cooldownChanged(); }
          } catch { /* An unreadable result proves neither commit nor rollback. */ }
        }
        throw new RpcError("BAD_REQUEST", L("errors.secret.replaceFailed"));
      }
      if (committed && active()) {
        this.credentials.set(accountId, this.credentialsOf(accountId) + 1);
        this.cooldownChanged();
      }
      return committed;
    });
  }

  /** Explicit writes may follow a deliberate drop; deletion still drains every admitted command. */
  credentialWrite<T>(accountId: number, flow: AbortController, write: () => Promise<T>): Promise<T> {
    this.assertSignIn(accountId, flow);
    const life = this.lifetime(accountId);
    const pending = write();
    life.pending.add(pending);
    void pending.then(() => life.pending.delete(pending), () => life.pending.delete(pending));
    return pending;
  }

  /**
   * Plan 25: the account was just signed in again with new credentials (stored by the caller), proven by a live
   * login or Google's answer: it stops asking now, not after the sync. A refusal of the old credentials still in
   * flight no longer counts, and what waited for the sign-in goes. The caller syncs (or restarts the account).
   */
  async signedIn(accountId: number, installCredentials?: () => void, flow?: AbortController): Promise<void> {
    if (flow) this.assertSignIn(accountId, flow);
    if (this.stopped || this.lifetimes.get(accountId)?.removing) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
    const allocated = !this.lifetimes.has(accountId);
    const previous = this.lifetime(accountId);
    try {
      const account = await this.store.accounts.get(accountId);
      if (flow) this.assertSignIn(accountId, flow);
      if (this.stopped || previous.removing || this.lifetimes.get(accountId) !== previous || !account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
    } catch (error) {
      // A rejected late sign-in owns only its unused allocation, never a deletion fence or newer generation.
      if (allocated && this.lifetimes.get(accountId) === previous && !previous.removing && !previous.abort.signal.aborted && !this.providers.has(accountId) && !this.connectivity.tracked(accountId) && previous.pending.size === 0) this.lifetimes.delete(accountId);
      throw error;
    }
    // Explicit reconnect dropped its old provider first; token renewal can keep an active provider.
    if (previous.abort.signal.aborted) this.lifetimes.delete(accountId);
    const life = this.lifetime(accountId);
    if (flow) this.assertSignIn(accountId, flow);
    const status = await this.accountStatus(accountId);
    this.credentials.set(accountId, this.credentialsOf(accountId) + 1);
    this.admissionSync.delete(accountId);
    this.cooldownChanged();
    await this.accountWrite(life, async () => {
      if (flow) this.assertSignIn(accountId, flow);
      installCredentials?.();
      await status.verified(this.statusAuthority(life));
      if (flow) this.assertSignIn(accountId, flow);
      await this.emitAccounts();
      if (flow) this.assertSignIn(accountId, flow);
      await this.resumeAuth(accountId);
    });
  }

  kickWorker(): void {
    if (this.options.autoSync === false || this.stopped) return;
    this.workerKicked = true;
    if (this.workerRunning || this.draining) return;
    if (this.workerTimer) clearTimeout(this.workerTimer);
    this.workerTimer = setTimeout(() => void this.runWorker(), 0);
  }

  /** Processes ready ops until none remain; ops of one account run in sequence order. */
  async runWorker(): Promise<number> {
    await this.ready;
    if (this.workerRunning) return 0;
    this.workerRunning = true;
    let processed = 0;
    try {
      do {
        this.workerKicked = false;
        for (;;) {
          // quitting: nothing more is claimed (the rest stays queued, durably); offline: they'd only fail (plan 20)
          if (this.draining || this.stopped || !this.connectivity.online) break;
          const batch = await this.store.ops.claimReady(this.now(), 25, await this.operationAdmission());
          if (batch.length === 0) break;
          for (const op of batch) this.undispatched.add(op.id);
          const byAccount = new Map<number, OpRow[]>();
          for (const op of batch) byAccount.set(op.account_id, [...(byAccount.get(op.account_id) ?? []), op]);
          const reconciliations = new Set<number>();
          const reconcile = (accountId: number) => {
            if (reconciliations.delete(accountId)) this.reconcileFlags([accountId]);
          };
          try {
            await Promise.all(
              [...byAccount.values()].map(async (ops) => {
                try {
                  for (const op of ops) {
                    const recovery: { record?: () => Promise<void> } = {};
                    try {
                      // plan 107: a folder change waits for it (one claimed meanwhile goes back to the queue: hold())
                      await this.providerWorking(op.account_id, this.executeOp(op, recovery, reconciliations));
                    } catch (error) {
                      // never strand the rest of the batch in "running"
                      captureError(error, { code: "ops.crashed", fields: { opKind: opKindOf(op.kind) } });
                      this.log("error", `op ${op.id} crashed`, error instanceof Error ? error.stack : error);
                      try {
                        if (this.store.isOpen) {
                          if (recovery.record) await recovery.record();
                          else if ((await this.store.ops.get(op.id))?.state === "running") {
                            if (this.sendsInFlight.has(op.id)) await this.store.ops.markUnknown(op.id, String(error), this.now());
                            else await this.store.ops.fail(op.id, String(error), true, this.now());
                          }
                          const after = await this.store.ops.get(op.id);
                          if (after) this.announceOp(after, reconciliations);
                        }
                      } catch (recoveryError) {
                        // A running send stays noneligible until storage recovers or startup marks it unknown.
                        captureError(recoveryError, { code: "ops.crashed", fields: { opKind: opKindOf(op.kind) } });
                        this.log("error", `op ${op.id} recovery failed`, recoveryError instanceof Error ? recoveryError.stack : recoveryError);
                      }
                    } finally {
                      this.undispatched.delete(op.id);
                      if (this.sendsInFlight.delete(op.id) && this.sendsInFlight.size === 0) for (const settle of this.sendsSettled.splice(0)) settle();
                    }
                  }
                } finally { reconcile(ops[0]!.account_id); }
              }),
            );
          } finally { for (const id of reconciliations) reconcile(id); }
          processed += batch.length;
        }
      } while (this.workerKicked && !this.stopped && !this.draining && this.connectivity.online);
    } finally {
      this.workerRunning = false;
      for (const idle of this.workerIdle.splice(0)) idle();
    }
    await this.scheduleRetry();
    return processed;
  }

  private async scheduleRetry(): Promise<void> {
    // offline: the online event kicks the worker
    if (this.stopped || this.draining || this.options.autoSync === false || !this.connectivity.online) return;
    const next = await this.store.ops.nextAttemptAt(await this.operationAdmission());
    if (next === null || this.stopped) return;
    if (this.workerTimer) clearTimeout(this.workerTimer);
    this.workerTimer = setTimeout(() => void this.runWorker(), Math.max(0, next - this.now()));
  }

  private async parkClosedOp(op: OpRow): Promise<void> {
    this.undispatched.delete(op.id);
    await this.store.ops.awaitAuth(op.id, encodeText(L("errors.waitingForSignIn")), this.now());
    // Reconnect may have resumed before this late park. The new lifetime releases it again.
    const replacement = this.lifetimes.get(op.account_id);
    if (replacement && this.current(replacement)) await this.resumeAuth(op.account_id);
  }

  private async executeOp(claimed: OpRow, recovery: { record?: () => Promise<void> }, reconciliations: Set<number>): Promise<void> {
    // Re-read right before dispatch: while earlier ops of the batch ran, this one may have
    // been superseded (deleted), pruned (deleted messages) or narrowed.
    const stored = await this.store.ops.get(claimed.id);
    if (!stored || stored.state !== "running") return void this.undispatched.delete(claimed.id);
    let op = stored;
    // quitting (or offline, plan 20): an op that hasn't reached its server waits, as it was (the attempt given back)
    const hold = () => this.draining || this.stopped || !this.connectivity.online || this.folderChanges.has(op.account_id);
    if (hold()) return void (this.undispatched.delete(op.id), await this.store.ops.release(op.id, this.now()));
    // before the provider and the account: a sign-in after this point makes whatever they say stale (Codex code review #1)
    const credentials = this.credentialsOf(op.account_id);
    const life = this.lifetime(op.account_id);
    const sending = op.kind === "send";
    let target = JSON.parse(op.target_json) as { messageIds?: number[]; recoveryParentId?: string; smtpSender?: string };
    const route = sending ? target.smtpSender : undefined;
    const native = route !== undefined;
    const opening = native ? undefined : this.provider(op.account_id);
    const deliveryChanged = () => !native && (this.providers.get(op.account_id) !== opening || credentials !== this.credentialsOf(op.account_id));
    const provider: Pick<MailProvider, "execute" | "flagSnapshots"> | null = route !== undefined
      ? { execute: (request) => this.nativeSenders.deliver(op.account_id, route, request, () => this.current(life) && !hold()) }
      : await opening ?? null;
    const account = await this.store.accounts.get(op.account_id);
    if (hold()) return void (this.undispatched.delete(op.id), await this.store.ops.release(op.id, this.now()));
    if (!this.current(life)) return this.parkClosedOp(op);
    if (op.kind === "send") this.undispatched.delete(op.id);
    // plan 25: the account waits for a sign-in: so does the op, without knocking with the refused credentials
    if (!native && account && (await this.accountStatus(op.account_id)).holds(op.kind)) {
      await this.store.ops.awaitAuth(op.id, encodeText(L("errors.waitingForSignIn")), this.now());
      await this.parkedAcrossSignIn(op.account_id, credentials);
      const after = await this.store.ops.get(op.id);
      if (after) this.announceOp(after, reconciliations);
      return;
    }
    // A send owns its drain slot while its immutable attachments are prepared.
    if (sending) this.sendsInFlight.add(op.id);
    // plan 321 §5: a forward's send names its forward
    const forward = sending && forwardOfTarget(op.target_json) !== null;
    const started = performance.now();
    let accepted = false, transportStarted = false, remoteDispatched = false, submissionDispatched = false;
    let sendAccepted: import("@terno/store").AcceptedRecipientEvidence | undefined;
    try {
      if (native && (typeof route !== "string" || !isNativeRef(route))) throw new ProviderError(L("smtpSender.gone"), false);
      if (!provider) throw new ProviderError(L("errors.accountGone"), false);
      // plan 321 §5: a forward's send goes only from its account's home, within its hour
      if (forward && !(await this.forwardHomes.mayForward(op.account_id))) throw new HomeHeld();
      if (operationFlagFields(op.kind).length) {
        await this.accountWrite(life, () => this.store.sync.beginObservation(life.id, { authoritativeFlags: provider.flagSnapshots === true, signal: life.abort.signal }));
        if (!this.current(life)) return this.parkClosedOp(op);
        const current = await this.store.ops.get(op.id);
        if (!current || current.state !== "running") return void this.undispatched.delete(op.id);
        op = current;
        target = JSON.parse(op.target_json) as { messageIds?: number[]; recoveryParentId?: string };
        if (hold() || deliveryChanged()) {
          this.undispatched.delete(op.id);
          await this.store.ops.release(op.id, this.now());
          return;
        }
      }
      let payload: unknown;
      let recovery: import("@terno/mail").ProviderOp["recovery"];
      try {
        payload = JSON.parse(op.payload_json);
        if (sending && (payload as { smtpSender?: unknown })?.smtpSender !== route) throw new ProviderError(L("smtpSender.gone"), false);
        if (sending) delete (payload as { aliasDraft?: unknown }).aliasDraft;
        if (sending && target.recoveryParentId) {
          const parentId = target.recoveryParentId;
          const header = await this.store.recipientReceipts.get(parentId);
          const parent = await this.store.ops.get(parentId);
          if (!header || header.retired || header.childOpId !== op.id || header.accountId !== op.account_id || !parent || parent.account_id !== op.account_id || !(await this.store.ops.sendSubmission(parentId))?.accepted) throw new ProviderError(L("errors.recipientReceipt.unavailable"), false);
          const to = await rejectedRecipients(header, (kind, index) => this.store.recipientReceipts.readPart(parentId, kind, index), () => this.platform.yield());
          if (!to.length) throw new ProviderError(L("errors.recipientReceipt.unavailable"), false);
          const ownerId = header.wireOwnerId ?? parentId;
          const owner = ownerId === parentId ? parent : await this.store.ops.get(ownerId);
          if (!owner || owner.account_id !== op.account_id) throw new ProviderError(L("errors.recipientReceipt.unavailable"), false);
          const raw = await readCopyWire(this.store, ownerId, () => this.platform.yield(), () => this.assertCurrent(life));
          payload = JSON.parse(owner.payload_json);
          if ((payload as { smtpSender?: unknown })?.smtpSender !== route) throw new ProviderError(L("errors.recipientReceipt.unavailable"), false);
          const original = payload as SendPayload;
          if (!original || typeof original !== "object" || typeof original.from?.email !== "string" || !original.from.email || typeof original.messageId !== "string") throw new ProviderError(L("errors.recipientReceipt.unavailable"), false);
          recovery = { raw, envelope: { from: asciiEmail(original.from.email), to } };
        } else if (sending) {
          if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("text" in payload) || typeof payload.text !== "string" || ("html" in payload && payload.html !== undefined && typeof payload.html !== "string") || ("attachments" in payload && payload.attachments !== undefined && !Array.isArray(payload.attachments))) throw new ProviderError(L("attachments.unavailable"), false);
          payload = await hydrateSendAttachments(this.store, op.account_id, payload as SendPayload, () => this.platform.yield());
        }
      } catch (error) {
        if (sending && !(error instanceof ProviderError)) throw new ProviderError(L("attachments.unavailable"), false);
        throw error;
      }
      if (!this.current(life)) return this.parkClosedOp(op);
      if (sending && (hold() || deliveryChanged())) {
        await this.store.ops.release(op.id, this.now());
        return;
      }
      // SMTP repeats the durable submission fence after its yielding preparation.
      this.undispatched.delete(op.id);
      transportStarted = true;
      const receipt = sending ? await this.store.sendCopies.get(op.id) : null;
      const currentSend = sending ? await this.store.ops.sendSubmission(op.id) : null;
      if (receipt?.submission === "accepted" || currentSend?.accepted) throw new ProviderError(L("errors.send.alreadyAccepted"), false, true);
      if (native && !target.recoveryParentId && !receipt) throw new ProviderError(L("errors.sentCopy.unavailable"), false);
      if (sending && (!currentSend || currentSend.state !== "running")) return;
      if (!this.current(life) || hold() || deliveryChanged()) { await this.store.ops.release(op.id, this.now()); return; }
      if (!native && this.statuses.get(op.account_id)?.holds(op.kind)) throw new StatusHeld();
      if (forward && !(await this.forwardHomes.mayForward(op.account_id))) throw new HomeHeld();
      const execution = await provider.execute({ id: op.id, kind: op.kind, target, payload,
        requestRun: { markDispatched: () => { remoteDispatched = true; }, markSubmissionDispatched: () => { submissionDispatched = true; } },
        submissionAccepted: () => { accepted = true; sendAccepted ??= { warning: null }; },
        recipientOutcomes: (outcomes) => { if (sendAccepted) sendAccepted = { ...sendAccepted, outcomes }; },
        submissionWarning: (warning) => { if (sendAccepted) sendAccepted = { ...sendAccepted, warning: warning ? encodeText(warning) : null }; },
        ...(recovery && { recovery }),
        ...(sending && { beforeSubmission: async () => {
          // Receipt-first, then fresh op: retirement transfers proof atomically before deleting a receipt.
          const copy = await this.store.sendCopies.get(op.id);
          const current = await this.store.ops.sendSubmission(op.id);
          if (target.recoveryParentId) {
            const parent = await this.store.recipientReceipts.get(target.recoveryParentId);
            const source = parent ? await this.store.sendCopies.get(parent.wireOwnerId ?? target.recoveryParentId) : null;
            const proof = await this.store.ops.sendSubmission(target.recoveryParentId);
            if (!parent || parent.retired || parent.childOpId !== op.id || parent.accountId !== op.account_id || !source?.ready || source.retiring || !source.size || !proof?.accepted) throw new ProviderError(L("errors.recipientReceipt.unavailable"), false);
          }
          if (copy?.submission === "accepted" || current?.accepted) throw new ProviderError(L("errors.send.alreadyAccepted"), false, true);
          if (!current || current.state !== "running") throw new ProviderError(L("errors.sentCopy.unavailable"), false);
          this.assertCurrent(life);
          if (!native && this.statuses.get(op.account_id)?.holds(op.kind)) throw new StatusHeld();
          // plan 321 §5: the last moment, on every provider (another device may have taken the home meanwhile)
          if (forward && !(await this.forwardHomes.mayForward(op.account_id))) throw new HomeHeld();
          if (hold() || deliveryChanged()) throw new ProviderError(L("errors.sentCopy.unavailable"), true);
        } }),
        ...(receipt && { sentCopyRequested: receipt.copyRequested, sentCopy: {
          prepare: (raw) => this.accountWrite(life, () => prepareCopyWire(this.store, op.id, raw, () => this.platform.yield(), () => { this.assertCurrent(life); if (hold() || deliveryChanged()) throw new ProviderError(L("errors.sentCopy.unavailable"), true); })),
          accepted: (warning) => { sendAccepted = { ...sendAccepted, warning: warning ? encodeText(warning) : null }; return this.accountWrite(life, () => this.store.sendCopies.accepted(op.id, sendAccepted!.warning)); },
          record: (copy, identity) => this.accountWrite(life, () => this.recordSentCopy(op.id, op.account_id, copy, identity)),
        } }),
      });
      accepted = true;
      if (sending) sendAccepted ??= { warning: null };
      const { warning, ...result } = execution || {};
      if (op.kind === "send") log.info("send.done", { durationMs: performance.now() - started });
      if (this.stopped && !this.store.isOpen) return;
      // a warning in Terno's words stays a catalog message (see opInfo)
      // plan 320 §6: the person's Hand to… is recorded with what the confirmation closes, in its commit
      const handed = op.kind === "send" ? await this.aiActs.handedMaker(op.target_json).catch(() => null) : null;
      const done = await this.store.ops.complete(op.id, { ...result, ...(sendAccepted && { sendAccepted }), ...(warning !== undefined && { warning: encodeText(warning) }) }, this.now(), { followup: this.followups.isActive, since: this.followups.since, nudgeAfterDays: this.followups.nudgeAfterDays, handed });
      if (sending) {
        this.followups.wake();
        // plan 470: a request it may answer leaves What matters now, before its reading
        if (done.sentThread !== undefined) this.today.replySent(done.sentThread);
      }
      // plan 210 (iteration 4): a forward's hand-off closed its items in that commit: What matters and Follow-ups read again
      if (done.handed) {
        this.today.handed();
        // its records went in that commit: pushed shortly
        if (handed) this.devices.records()?.changed();
      } else if (sending && handoffOfTarget(op.target_json)) {
        // plan 568 (Codex round 2): even when the original item changed so nothing closed, confirmation still creates a handoff wait
        void this.followups.look().catch((error: unknown) => captureError(error, { code: "ai.failed" }));
      }
      if (sending && receipt) {
        try {
          const stored = await this.store.sendCopies.get(op.id);
          if (stored && !stored.copyRequested && !(await this.store.recipientReceipts.get(op.id))?.hasRejected) { while (!this.stopped && await this.store.sendCopies.forgetSlice(op.id)) await this.platform.yield(); }
          else if (stored?.copy === "saved") while (!this.stopped && await this.store.sendCopies.pruneSavedSlice(op.id)) await this.platform.yield();
        } catch { /* Saved wire remains charged for deliberate cleanup; submission is complete. */ }
      }
      for (const id of done.flagReconcileAccounts ?? []) reconciliations.add(id);
      this.categorizer.apply(done.deltas);
      if (done.touched.length) this.notifyChanged(done.touched);
    } catch (caught) {
      if (caught instanceof SenderPaused && !accepted) {
        recovery.record = () => this.store.ops.release(op.id, this.now());
        return recovery.record();
      }
      if (!sending && !transportStarted && !this.current(life)) return this.parkClosedOp(op);
      const error = caught instanceof FlagObservationError ? new FlagConnectionError() : caught;
      // a message in Terno's words is kept as a catalog message (see opInfo)
      const message = encodeText(messageOf(error));
      const pe = error instanceof ProviderError ? error : null;
      // a deleted account is gone on purpose: its ops just fail
      const expected = pe ? pe.expected || !provider : undefined;
      if (op.kind === "send") captureError(error, { code: "send.failed", fields: { retryable: pe?.retryable, ambiguous: pe?.ambiguous }, expected });
      else captureError(error, { code: "ops.failed", fields: { opKind: opKindOf(op.kind), retryable: pe?.retryable, ambiguous: pe?.ambiguous }, expected });
      // If persistence fails, the worker retries recording this outcome, never the provider call.
      recovery.record = async () => {
        let state: OpState | null = null;
        // plan 25: refused with credentials a sign-in replaced meanwhile: it goes again with the new ones
        if (sending && accepted) await this.store.ops.markUnknown(op.id, message, this.now(), sendAccepted);
        else if (error instanceof ProviderCooldownError && (!remoteDispatched || (sending && !submissionDispatched)) && this.current(life)) {
          await this.store.ops.release(op.id, this.now());
          this.cooldownChanged();
        }
        else if (error instanceof StatusHeld) {
          await this.store.ops.awaitAuth(op.id, message, this.now());
          if (!this.statuses.get(op.account_id)?.holds(op.kind)) await this.resumeAuth(op.account_id);
        }
        // plan 321 §5: parked for the home (no timer, the account's other sends going on); another device's is taken back
        else if (error instanceof HomeHeld) {
          await this.store.ops.awaitHome(op.id, message, this.now());
          await this.forwardHomes.parked(op.account_id);
        }
        else if (error instanceof RequestNotDispatchedError && !this.current(life)) await this.parkClosedOp(op);
        else if (error instanceof ProviderAuthError && credentials !== this.credentialsOf(op.account_id)) {
          await this.store.ops.release(op.id, this.now());
          this.kickWorker();
        } else if (error instanceof ProviderAuthError) {
          // the account already says so (the provider's boundary, plan 184): this only parks the action, and lets it go
          // at once if the account recovered meanwhile (a sign-in, or a recheck lifting it with the same credentials)
          await this.store.ops.awaitAuth(op.id, message, this.now());
          if (this.current(life) && !(await this.parkedAcrossSignIn(op.account_id, credentials)) && !this.statuses.get(op.account_id)?.holds(op.kind)) await this.resumeAuth(op.account_id);
        } else if (error instanceof ProviderError && error.ambiguous) {
          await this.store.ops.markUnknown(op.id, message, this.now());
          if (isFolderOp(op.kind)) this.notifyChanged([]);
        }
        // the server couldn't be reached: wait for the network (plan 20); an outage gives the attempt back
        else if (error instanceof ProviderIdentityError) state = await this.store.ops.fail(op.id, message, true, this.now(), { identity: true, keepAttempt: true });
        else if (error instanceof ProviderError && error.network) state = await this.store.ops.fail(op.id, message, true, this.now(), { network: true, keepAttempt: this.connectivity.inOutage(op.account_id) });
        else {
          const retryAt = pe?.retryable && pe.httpResponse?.status === 403 ? this.requests.get(op.account_id)?.retryAt() : undefined;
          state = await this.store.ops.fail(op.id, message, pe ? pe.retryable : true, this.now(), retryPark(pe, retryAt, this.connectivity.inOutage(op.account_id)));
        }
        // A permanently failed send answered nobody: recomputed lists and counts follow. So do a folder move's (plan 127).
        if (state === "failed" && (sending || isFolderOp(op.kind))) this.notifyChanged([]);
        if (state === "failed" && sending && (native || pe?.i18n?.key === "errors.gmail.sendAs")) this.server.emit("drafts", { reason: "sender" });
      };
      await recovery.record();
    }
    if (this.stopped && !this.store.isOpen) return;
    const after = await this.store.ops.get(op.id);
    if (after) this.announceOp(after, reconciliations); // a superseded op is simply gone
  }

  /**
   * Plans 25 and 184: a provider's sign-in was refused (by a sync, an action, a search, push…): the account says so
   * now, even if no sync has run into it yet. Fenced to the credentials the refused work ran on: a sign-in landing
   * meanwhile isn't undone. Once: an account that already says so isn't announced again.
   */
  private reportRefusal(error: ProviderAuthError, saving: Promise<void>): Promise<void> {
    // kept rejected for whoever awaits it (a sync), never an unhandled rejection when nobody does
    void saving.catch(() => {});
    this.refusals.set(error, saving);
    return saving;
  }

  private async refused(accountId: number, kind: AccountKind, life: AccountLifetime, generation: number, error: ProviderAuthError, send: boolean): Promise<void> {
    if (!this.store.isOpen || !this.current(life) || generation !== this.credentialsOf(accountId)) return;
    // an IMAP account's send goes through SMTP: refused there, it's only its sending (plan 25, Codex review #2);
    // anything else IMAP refused can be lifted by IMAP taking the password again (a recheck)
    const scope = kind === "imap" && send ? "send" : null;
    const status = await this.accountStatus(accountId);
    await status.refuse({ generation, live: () => this.current(life) }, error, scope, kind === "imap" && scope === null ? "incoming" : "account");
  }

  /**
   * Plan 25 (Codex code review #1): an op parked for a sign-in while one landed (its resume ran before this
   * park): it goes again now instead of waiting for a sign-in already done. True when that happened.
   */
  private async parkedAcrossSignIn(accountId: number, credentials: number): Promise<boolean> {
    if (credentials === this.credentialsOf(accountId) || (await this.accountStatus(accountId)).signInRequired) return false;
    await this.resumeAuth(accountId);
    return true;
  }

  private announceOp(op: OpRow, reconciliations: Set<number>): void {
    if (operationFlagFields(op.kind).length && ["succeeded", "failed", "unknown"].includes(op.state)) reconciliations.add(op.account_id);
    // plan 259 (exact undo, code review #7 and round 2 #6): an Outlook filing that didn't land asked where its messages
    // really are: read it now (IMAP's and Gmail's ask nothing)
    else if (op.kind === "moveToFolder" && (op.state === "failed" || op.state === "unknown")) {
      void this.store.accounts.get(op.account_id).then((a) => { if (oneFolderPerMessage(a?.kind)) this.reconcileFlags([op.account_id]); }, () => {});
    }
    this.server.emit("op", this.opInfo(op));
    // plan 116: a forward's send settled
    if (op.kind === "send") this.forwards.opSettled(op.id);
    // plan 371: a send queued under this Mac's claim reports what became of it
    if (op.kind === "send") this.scheduledSync.opSettled(op);
  }

  /** Plan 116: a body arrived (a sync's, or one the reader asked for): its filters and category may make it go; a forward waiting for its files goes now. */
  private bodyArrived(messageId: number, accountId: number): void {
    // plan 191: an agent's wait may hold it until a filter that reads bodies has seen it
    this.agentWaits.bodyArrived(messageId);
    // plan 304: a body may have brought the code (plan 261 stores it as the body comes); only its own account is asked
    this.codeWatch.changed(accountId);
    // plan 132: a summary may have waited for it (both ways a body arrives come here); plan 134: so may the AI's look
    this.summaries.wake();
    this.followups.wake();
    this.aiAssist.wake();
    // plan 540: What matters' readers too (IMAP brings the text after the headers): new mail waited here for the next to come
    this.dated.wake();
    this.words.worker.wake();
    if (!this.forwards.isActive) return;
    this.planForwards({ messageIds: [messageId] });
    void this.forwards.filesArrived({ messageIds: [messageId] }).catch(() => {});
  }

  /** Plan 116: new mail or a filing may make forwards; a failure is logged (the start's sweep looks again). */
  planForwards(p: { messageIds?: readonly number[]; threadIds?: readonly number[]; filed?: readonly ForwardFiling[] }): void {
    void this.forwards.plan(p).catch((error: unknown) => {
      captureError(error, { code: "forward.failed" });
      this.log("warn", "forwards couldn't be planned", error instanceof Error ? error.message : error);
    });
  }

  private readonly copyActions = new Set<string>();

  /**
   * Plan 392: before a send whose outcome is unknown is tried again, whether it went: the account's mail as last synced
   * (its copy taken over by the server's, or IMAP's own row), then the server where it can say (Gmail, IMAP's Sent).
   * true: it went (the caller marks it sent; it's never sent twice). false: no sign of it, so a resend is the person's
   * call, as before. A server that can't be asked now refuses the retry: a check that didn't run never sends it again.
   */
  async sentAlready(opId: string): Promise<boolean> {
    const op = await this.store.ops.get(opId);
    if (!op || op.kind !== "send" || op.state !== "unknown") return false;
    if (JSON.parse(op.target_json).smtpSender !== undefined) throw new RpcError("BAD_REQUEST", L("smtpSender.unknown"));
    // the store's own refusals come first (accepted, a recovery's send): the check never widens what may be retried
    if ((await this.store.ops.sendSubmission(opId))?.accepted || (await this.store.sendCopies.get(opId))?.submission === "accepted") return false;
    if (typeof (JSON.parse(op.target_json) as { recoveryParentId?: unknown }).recoveryParentId === "string") return false;
    const messageId = (JSON.parse(op.payload_json) as Partial<SendPayload> | null)?.messageId;
    // (Codex code review #4, round 2 #5) the whole check is bounded, well inside the caller's own wait, whether or not
    // the provider heeds the signal: a check the caller gave up on never goes on to send it again
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(this.options.sentCheckMs ?? SENT_CHECK_MS)]);
    const timedOut = new Promise<never>((_, reject) => { const stop = () => reject(signal.reason); if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true }); });
    timedOut.catch(() => {});
    const bounded = <T>(work: Promise<T>) => Promise.race([work, timedOut]);
    try {
      if (await bounded(this.store.ops.sentSeen(opId))) return true;
      const provider = await bounded(this.provider(op.account_id));
      if (!provider?.sentMessage || typeof messageId !== "string" || !messageId) return false;
      if (await bounded(provider.sentMessage(messageId, signal))) return true;
      // (Codex code review #3) a sync may have brought its copy while the server was asked
      if (await bounded(this.store.ops.sentSeen(opId))) return true;
    } catch (error) {
      this.log("warn", "a send couldn't be looked for before its retry", error instanceof Error ? error.message : error);
      throw new RpcError("UNAVAILABLE", L("errors.send.checkFailed"));
    }
    return false;
  }

  /**
   * Plan 392: a send's Sent copy as the provider found it. One the server filed itself (`server`) teaches the account
   * that its server files sent mail: later sends look for that copy longer before appending Terno's.
   */
  private async recordSentCopy(id: string, accountId: number, copy: import("@terno/core").SentCopyState, identity?: Parameters<SentCopyHooks["record"]>[1]): Promise<void> {
    const { server, ...place } = identity ?? { mailbox: "" };
    await this.store.sendCopies.record(id, copy, identity && place);
    if (!server) return;
    // (best effort: the copy is recorded; a later send learns it again)
    try {
      const config = (await this.store.accounts.config<Record<string, unknown>>(accountId))?.config;
      if (config && config.sentFiledByServer !== true) await this.store.accounts.setProviderConfig(accountId, { ...config, sentFiledByServer: true });
    } catch (error) {
      this.log("warn", "an account couldn't remember that its server files sent mail", error instanceof Error ? error.message : error);
    }
  }

  async repairSentCopy(id: string): Promise<import("@terno/core").SentCopyState> {
    if (this.copyActions.size >= 2 || this.copyActions.has(id) || this.sendsInFlight.has(id) || this.stopped || this.draining) throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
    this.copyActions.add(id);
    try {
      const row = await this.store.sendCopies.get(id);
      if (!row || !row.copyRequested || row.retiring || row.submission !== "accepted" || row.copy === "saved") throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
      const life = this.lifetime(row.accountId);
      return await this.accountWrite(life, async () => {
        this.sendsInFlight.add(id);
        try {
          const provider = await this.provider(row.accountId);
          this.assertCurrent(life);
          if (!provider?.repairSentCopy || this.stopped || this.draining) throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
          const op = await this.store.ops.get(id);
          if (!op) throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
          const { messageId } = JSON.parse(op.payload_json) as SendPayload;
          const raw = await readCopyWire(this.store, id, () => this.platform.yield(), () => this.assertCurrent(life));
          this.assertCurrent(life);
          await this.afterFolderChange(row.accountId, () => provider.repairSentCopy!({ raw, messageId, mailbox: row.mailbox }, {
            prepare: async () => raw,
            accepted: async () => { throw new Error("Copy repair cannot submit SMTP"); },
            record: (copy, identity) => { this.assertCurrent(life); return this.recordSentCopy(id, row.accountId, copy, identity); },
          }));
          this.assertCurrent(life);
          const after = await this.store.sendCopies.get(id);
          if (after?.copy === "saved") {
            if (op.state === "unknown") await this.store.ops.resolveUnknown(id, "markSent", this.now());
            try { while (!this.stopped && await this.store.sendCopies.pruneSavedSlice(id)) await this.platform.yield(); } catch { /* The saved copy is already durable. */ }
          }
          if (!after) throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
          return after.copy;
        } finally {
          if (this.sendsInFlight.delete(id) && this.sendsInFlight.size === 0) for (const settle of this.sendsSettled.splice(0)) settle();
        }
      });
    } finally { this.copyActions.delete(id); }
  }

  async recoverRejectedRecipients(id: string): Promise<string> {
    if (this.stopped || this.draining) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
    const op = await this.store.ops.get(id);
    if (!op || op.kind !== "send") throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
    const target = JSON.parse(op.target_json) as { recipientRecoveryChild?: unknown };
    if (typeof target.recipientRecoveryChild === "string") return target.recipientRecoveryChild;
    const header = await this.store.recipientReceipts.get(id);
    if (!header || header.accountId !== op.account_id) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
    const life = this.lifetime(op.account_id);
    return this.accountWrite(life, async () => {
      this.assertCurrent(life);
      const rejected = await rejectedRecipients(header, (kind, index) => this.store.recipientReceipts.readPart(id, kind, index), () => this.platform.yield());
      if (!rejected.length) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
      this.assertCurrent(life);
      const child = await this.store.recipientReceipts.claimRecovery(id, header, this.now(), () => this.assertCurrent(life));
      this.assertCurrent(life);
      this.kickWorker();
      return child;
    });
  }

  async forgetRecipientReceipt(id: string): Promise<void> {
    if (this.copyActions.size >= 2 || this.copyActions.has(id) || this.sendsInFlight.has(id) || this.stopped || this.draining) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
    this.copyActions.add(id);
    try {
      const row = await this.store.recipientReceipts.get(id);
      const op = await this.store.ops.get(id);
      if (!row || !op || !["succeeded", "failed", "unknown"].includes(op.state)) throw new RpcError("BAD_REQUEST", L("errors.recipientReceipt.unavailable"));
      const life = this.lifetime(row.accountId);
      await this.accountWrite(life, async () => {
        this.assertCurrent(life);
        let more: boolean;
        try { more = await this.store.recipientReceipts.retireSlice(id); }
        catch (error) { this.server.emit("recipientReceiptRetired", { opId: id }, { origins: ["renderer", "dev"] }); throw error; }
        this.server.emit("recipientReceiptRetired", { opId: id }, { origins: ["renderer", "dev"] });
        while (more) {
          await this.platform.yield();
          this.assertCurrent(life);
          more = await this.store.recipientReceipts.retireSlice(id);
        }
        const sourceId = row.wireOwnerId ?? id;
        const source = await this.store.sendCopies.get(sourceId);
        const retained = await this.store.sendCopies.pinned(sourceId);
        if (source && !retained && !source.copyRequested) while (await this.store.sendCopies.forgetSlice(sourceId)) { this.assertCurrent(life); await this.platform.yield(); }
        else if (source && !retained && source.copy === "saved") while (await this.store.sendCopies.pruneSavedSlice(sourceId)) { this.assertCurrent(life); await this.platform.yield(); }
        this.assertCurrent(life);
        await this.store.recipientReceipts.finishRetire(id);
      });
    } finally { this.copyActions.delete(id); }
  }

  async forgetSentCopy(id: string): Promise<void> {
    if (this.copyActions.size >= 2 || this.copyActions.has(id) || this.sendsInFlight.has(id) || this.stopped || this.draining) throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
    this.copyActions.add(id);
    try {
      const row = await this.store.sendCopies.get(id);
      const op = await this.store.ops.get(id);
      if (!row || !row.copyRequested || !op || !(["succeeded", "failed"].includes(op.state) || (op.state === "unknown" && row.submission === "accepted" && row.copy === "saved"))) throw new RpcError("BAD_REQUEST", L("errors.sentCopy.unavailable"));
      const life = this.lifetime(row.accountId);
      await this.accountWrite(life, async () => {
        while (true) {
          this.assertCurrent(life);
          if (!await this.store.sendCopies.forgetSlice(id)) break;
          await this.platform.yield();
        }
      });
    } finally { this.copyActions.delete(id); }
  }

  opInfo(op: OpRow): OpInfo {
    const payload: unknown = JSON.parse(op.payload_json);
    const subject = payload && typeof payload === "object" && "subject" in payload && typeof payload.subject === "string" ? payload.subject : "";
    const n = (JSON.parse(op.target_json) as { messageIds?: number[] }).messageIds?.length ?? 0;
    const stored = op.last_error === null ? null : decodeText(op.last_error);
    const lastError = { lastError: stored?.message ?? null, ...(stored?.i18n ? { lastErrorI18n: stored.i18n } : {}) };
    return {
      id: op.id,
      ...(op.kind === "send" && JSON.parse(op.target_json).smtpSender !== undefined && { nativeSmtp: true }),
      ...(op.sent_copy && { sentCopy: op.sent_copy }),
      ...(op.kind === "send" && { partialRecipients: op.send_partial ?? false, recipientOutcomeUnknown: op.send_recipient_unknown ?? false }),
      accountId: op.account_id,
      kind: op.kind,
      state: op.state,
      attempts: op.attempts,
      ...lastError,
      createdAt: op.created_at,
      // plan 25: queued until the account signs in again (a send says so)
      ...(op.state === "queued" && op.next_attempt_at === AWAITING_AUTH && { awaitingAuth: true as const }),
      ...opSummary(op.kind, subject, n),
    };
  }

  // ───────────────────────────── AI ─────────────────────────────

  /** What categorizes, ready to run tasks; throws AiError (not configured, blocked). */
  ai(): Promise<AiTasks> {
    return this.aiService.forTask("categorize");
  }

}

/**
 * What the console adds to a failed sync (never mail content): the HTTP status, Google's reason token and
 * the request's shape with ids replaced; a pause says why and for which service.
 */
export function syncFailureDetail(error: unknown): string {
  if (error instanceof ProviderCooldownError) return ` [paused: ${error.cooldown.service}, ${error.cooldown.kind}]`;
  if (!(error instanceof ProviderError)) return "";
  const e = error as ProviderError & { status?: unknown; googleReason?: unknown; resource?: unknown };
  const status = typeof e.status === "number" ? e.status : e.httpResponse?.status;
  const parts = [status !== undefined && `HTTP ${status}`, typeof e.googleReason === "string" && e.googleReason,
    typeof e.resource === "string" && requestShape(e.resource)].filter(Boolean);
  return parts.length ? ` [${parts.join(", ")}]` : "";
}

// the route words Google's mail, people and identity requests use; any other segment is an id
const ROUTE_WORDS = new Set(["messages", "threads", "attachments", "drafts", "labels", "history", "profile", "send", "import", "insert", "modify", "trash", "untrash", "batchModify", "batchDelete", "watch", "stop", "me", "userinfo", "v1", "v2", "v3", "oauth2", "gmail", "users", "token", "settings", "sendAs", "filters"]);

/** A request's path with its origin, query and every id-like segment removed (only route words stay). */
export function requestShape(resource: string): string {
  const path = resource.replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "");
  return path.split("/").map((part) => (part === "" || ROUTE_WORDS.has(part) ? part : ":id")).join("/");
}

/**
 * How a retryable op failure waits: a Google pause until its time; a server that said "later" (SMTP 4xx,
 * IMAP throttling) a day of retries; and during an outage (offline, the account's sync failing, a network
 * that just changed) whatever went wrong, a VPN or proxy breaking TLS, a 5xx, waits for the network with its
 * attempt given back, as a network error does. A day without a connection never uses up a send.
 */
export function retryPark(pe: ProviderError | null | undefined, retryAt: number | undefined, outage: boolean): OpPark | undefined {
  if (retryAt !== undefined) return { retryAt };
  if (pe?.deferred) return { deferred: true };
  if (pe?.retryable && outage) return { network: true, keepAttempt: true };
  return undefined;
}
