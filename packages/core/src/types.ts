import type { TextKey } from "@terno/i18n";
import { isValidEmail } from "./address";

export type AccountId = number;
export type ThreadId = number;
export type MessageId = number;
export type CategoryId = number;
export type FilterId = number;

export type AccountKind = "imap" | "gmail" | "outlook";

/**
 * Plan 184: how an account of each kind signs in again (accounts.reconnect, the sign-in panel, Settings). A new
 * kind fails the type check until it names its way; a new way fails every `switch` on it until it's handled there.
 */
export type SignInMethod = "password" | "google" | "microsoft";
export const SIGN_IN = { imap: "password", gmail: "google", outlook: "microsoft" } as const satisfies Record<AccountKind, SignInMethod>;
export const signInMethod = (kind: AccountKind): SignInMethod => SIGN_IN[kind];
/** Plan 259: the kinds there are; the store checks a kind it writes (the database keeps no list since v81) */
export const ACCOUNT_KINDS = Object.keys(SIGN_IN) as readonly AccountKind[];
export const isAccountKind = (kind: unknown): kind is AccountKind => typeof kind === "string" && (ACCOUNT_KINDS as readonly string[]).includes(kind);
/**
 * Plan 259: the kinds that sign in with OAuth and speak a REST API (Gmail, Outlook over Microsoft Graph), and the key in
 * the account's config that holds the stable subject its grants belong to (Google's `sub`; Microsoft's tenant and object id).
 * The stores compare it atomically with every credential commit, whatever the provider.
 */
export const OAUTH_SUBJECT = { gmail: "googleSubject", outlook: "microsoftSubject" } as const satisfies Partial<Record<AccountKind, string>>;
export type OAuthKind = keyof typeof OAUTH_SUBJECT;
export const isOAuthKind = (kind: string | null | undefined): kind is OAuthKind => kind === "gmail" || kind === "outlook";
export const OAUTH_KINDS = Object.keys(OAUTH_SUBJECT) as readonly OAuthKind[];
/** an exhaustive switch's default: a value no case handles is a type error */
export function unhandled(value: never): never {
  throw new Error(`Unhandled: ${String(value)}`);
}

export function sameSender(a?: string | null, b?: string | null): boolean {
  return a?.toLowerCase() === b?.toLowerCase();
}

/** Gmail owns the verified addresses. Signature choices stay local to the account. */
export interface SendAs extends Address {
  replyTo?: string;
  isDefault: boolean;
}
export interface AliasSignature {
  email: string;
  mode: "new" | "reply";
  id: string | null;
}

export interface Account {
  nativeSenders?: NativeSender[];
  sendAs?: SendAs[];
  aliasSignatures?: AliasSignature[];
  defaultSender?: string;
  id: AccountId;
  kind: AccountKind;
  email: string;
  /** what Terno shows (sidebar, lists) */
  displayName: string;
  /** stored as written; read through categoryColor (plan 194) */
  color: CategoryColor;
  /** the name on mail sent from it (From:) */
  senderName: string;
  /** plan 351: the signature new messages from it get (an id in the signatures list); null: none */
  signatureNew: string | null;
  /** plan 351: the one its replies and forwards get; null: none */
  signatureReply: string | null;
  /** days of mail its first sync downloads; null: the general setting */
  syncWindowDays: number | null;
  /** plan 101: older mail is downloading back to this (ms); null: nothing pending */
  backfillSince?: number | null;
  /** plan 86 (Gmail): Promotions and Social live under the account, out of the Inbox; on unless turned off (absent: on) */
  separateTabs?: boolean;
  /** plan 142: absent: on */
  followups?: boolean;
  /** plan 211: "Use AI with this account": off, none of its mail reaches an AI provider; absent: on */
  ai?: boolean;
  /** plan 211: "Show in What matters": off, nothing of it is in the feed; absent: on */
  feed?: boolean;
  /** plan 238: in the all-accounts Inbox and its unread count; absent: on */
  unified?: boolean;
  syncState: AccountSyncState;
}

/** An account just added (plan 533): whether its calendar was connected with it; absent: it wasn't asked for. */
export interface ConnectedAccount extends Account {
  calendar?: boolean;
}

/** What the user can change about an account (accounts.update). */
export interface AccountPatch {
  /** Provider only. Never accepted by accounts.update. */
  sendAs?: SendAs[];
  aliasSignature?: AliasSignature;
  defaultSender?: string | null;
  displayName?: string;
  color?: CategoryColor;
  senderName?: string;
  /** plan 351: null: none */
  signatureNew?: string | null;
  signatureReply?: string | null;
  /** plan 351: backend only (never in the RPC schema): the old plain-text signature, now a signature of the list, goes */
  dropLegacySignature?: true;
  syncWindowDays?: number | null;
  separateTabs?: boolean;
  /** plan 142: absent: on */
  followups?: boolean;
  /** plan 211: absent: on */
  ai?: boolean;
  feed?: boolean;
  /** plan 238: absent: on */
  unified?: boolean;
  /** plan 211: backend only (never in the RPC schema): when a switch turned off is recorded as this moment (ms) */
  offAt?: number;
  /**
   * plan 101: backend only (never in the RPC schema), applied inside the store's update transaction so concurrent
   * changes never lose one another: `merge` a widening into the pending span (their union), `clearIf` it's done
   * (only that exact request: a wider one recorded meanwhile stays), null cancels.
   */
  backfill?: { merge: BackfillRequest } | { clearIf: BackfillRequest } | null;
}

/** Plan 101: the span of older mail to download (ms), recorded when an account's window widens. */
export interface BackfillRequest {
  since: number;
  until: number;
}

/** The account preferences kept in its provider config, beside what the provider stores there. */
export interface AccountPrefs {
  sendAs?: SendAs[];
  aliasSignatures?: AliasSignature[];
  defaultSender?: string;
  senderName?: string;
  /** before plan 351: the one plain-text signature; read once at start into the signatures list, then dropped */
  signature?: string;
  /** plan 351: absent: none */
  signatureNew?: string;
  signatureReply?: string;
  syncWindowDays?: number | null;
  /** plan 86: absent: on */
  separateTabs?: boolean;
  /** plan 142: false: this account's mail isn't read for follow-ups; absent: on */
  followups?: boolean;
  /** plan 211: false: none of this account's mail goes to an AI provider; absent: on */
  ai?: boolean;
  /** plan 211: false: nothing of this account is in What matters; absent: on */
  feed?: boolean;
  /** plan 238: false: out of the all-accounts Inbox and its unread count (its own Inbox keeps it); absent: on */
  unified?: boolean;
  /** plan 211: when `ai` last went from on to off (ms); kept when it's turned back on (the check of mail already here reads from it) */
  aiOffAt?: number;
  /** plan 211: when `feed` last went from on to off (ms), likewise */
  feedOffAt?: number;
  /** plan 101: older mail still to download */
  backfill?: BackfillRequest;
}

/** Whether a patch changes anything kept in the provider config (the stores' one test, so a new preference can't miss one). */
export function patchesAccountPrefs(patch: AccountPatch): boolean {
  return patch.defaultSender !== undefined || patch.sendAs !== undefined || patch.aliasSignature !== undefined || patch.senderName !== undefined || patch.signatureNew !== undefined || patch.signatureReply !== undefined || patch.dropLegacySignature !== undefined || patch.syncWindowDays !== undefined || patch.separateTabs !== undefined || patch.followups !== undefined || patch.ai !== undefined || patch.feed !== undefined || patch.unified !== undefined || patch.backfill !== undefined;
}

export const validSenderAddress = (v: unknown): v is string => typeof v === "string" && v.length <= 320 && !/[\s\p{Cc}]/u.test(v) && isValidEmail(v);

/** Stored provider JSON isn't a typed object. Reject the whole list if it can't identify one sender unambiguously. */
function cachedSendAs(list: AccountPrefs["sendAs"]): SendAs[] | undefined {
  if (!Array.isArray(list) || list.length > 100) return;
  const seen = new Set<string>();
  let hasDefault = false;
  for (const item of list) {
    if (!item || !validSenderAddress(item.email) || typeof item.name !== "string" || item.name.length > 200 || /[\p{Cc}\p{Cf}]/u.test(item.name) ||
      typeof item.isDefault !== "boolean" || (item.replyTo !== undefined && !validSenderAddress(item.replyTo))) return;
    const key = item.email.toLowerCase();
    if (seen.has(key) || (hasDefault && item.isDefault)) return;
    seen.add(key);
    hasDefault ||= item.isDefault;
  }
  return list;
}

function cachedSignatures(list: AccountPrefs["aliasSignatures"]): AliasSignature[] | undefined {
  if (!Array.isArray(list) || list.length > 200) return;
  return list.filter((s) => s && validSenderRef(s.email) && (s.mode === "new" || s.mode === "reply") && (s.id === null || typeof s.id === "string"));
}

/** An account's preferences as the renderer sees them, from its stored config. */
export function accountPrefs(config: AccountPrefs, displayName: string): Pick<Account, "defaultSender" | "sendAs" | "aliasSignatures" | "senderName" | "signatureNew" | "signatureReply" | "syncWindowDays" | "separateTabs" | "followups" | "ai" | "feed" | "unified" | "backfillSince"> {
  const sendAs = cachedSendAs(config.sendAs);
  const aliasSignatures = cachedSignatures(config.aliasSignatures);
  return { ...(validSenderRef(config.defaultSender) && { defaultSender: config.defaultSender }), ...(sendAs && { sendAs }), ...(aliasSignatures && { aliasSignatures }), senderName: config.senderName || displayName, signatureNew: config.signatureNew ?? null, signatureReply: config.signatureReply ?? null, syncWindowDays: config.syncWindowDays ?? null, separateTabs: config.separateTabs !== false, followups: config.followups !== false, ai: config.ai !== false, feed: config.feed !== false, unified: config.unified !== false, backfillSince: config.backfill?.since ?? null };
}

/** Plan 238: the account's mail is in the all-accounts Inbox and its unread count (unless the user took it out). */
export const inAllInbox = (account: { unified?: boolean }) => account.unified !== false;

/**
 * Plan 356: the accounts out of the all-accounts Inbox, which every all-accounts Sent, People and Follow-ups leave out too
 * (named, by its own place, a focus or a space, an account is there).
 */
export const outOfAllInbox = (accounts: readonly { id: number; unified?: boolean }[]): number[] => accounts.filter((a) => !inAllInbox(a)).map((a) => a.id);

/** Plan 238: the choice is offered with more than one account (with one, the Inbox is that account's), or while it's off. */
export const allInboxOffered = (account: { unified?: boolean }, accounts: number) => accounts > 1 || !inAllInbox(account);

/** The config with a patch's preferences applied (the rest of the patch lives in columns). */
export function withAccountPrefs<T extends AccountPrefs>(config: T, patch: AccountPatch): T {
  const next = { ...config };
  if (patch.sendAs) next.sendAs = patch.sendAs;
  if (patch.defaultSender === null) delete next.defaultSender;
  else if (patch.defaultSender !== undefined) next.defaultSender = patch.defaultSender;
  if (patch.aliasSignature) {
    const choice = patch.aliasSignature;
    const kept = (cachedSignatures(config.aliasSignatures) ?? []).filter((s) => !sameSender(s.email, choice.email) || s.mode !== choice.mode);
    if (choice.id) kept.push(choice);
    next.aliasSignatures = kept.slice(-200);
  }
  if (patch.senderName !== undefined) next.senderName = patch.senderName;
  for (const key of ["signatureNew", "signatureReply"] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    if (v === null) delete next[key];
    else next[key] = v;
  }
  if (patch.dropLegacySignature) delete next.signature;
  if (patch.syncWindowDays !== undefined) {
    if (patch.syncWindowDays === null) delete next.syncWindowDays;
    else next.syncWindowDays = patch.syncWindowDays;
  }
  if (patch.followups !== undefined) {
    if (patch.followups) delete next.followups;
    else next.followups = false;
  }
  if (patch.separateTabs !== undefined) {
    if (patch.separateTabs) delete next.separateTabs;
    else next.separateTabs = false;
  }
  if (patch.unified !== undefined) {
    if (patch.unified) delete next.unified;
    else next.unified = false;
  }
  // plan 211: absent is on; turning one off records when (only from on: off again keeps the first moment)
  if (patch.ai !== undefined) {
    if (patch.ai) delete next.ai;
    else {
      if (next.ai !== false && patch.offAt !== undefined) next.aiOffAt = patch.offAt;
      next.ai = false;
    }
  }
  if (patch.feed !== undefined) {
    if (patch.feed) delete next.feed;
    else {
      if (next.feed !== false && patch.offAt !== undefined) next.feedOffAt = patch.offAt;
      next.feed = false;
    }
  }
  if (patch.backfill === null) delete next.backfill;
  else if (patch.backfill && "merge" in patch.backfill) {
    const add = patch.backfill.merge, was = next.backfill;
    next.backfill = was ? { since: Math.min(was.since, add.since), until: Math.max(was.until, add.until) } : { since: add.since, until: add.until };
  } else if (patch.backfill && "clearIf" in patch.backfill) {
    if (next.backfill?.since === patch.backfill.clearIf.since && next.backfill.until === patch.backfill.clearIf.until) delete next.backfill;
  }
  return next;
}

export interface AccountSyncState {
  status: "idle" | "syncing" | "error" | "offline";
  /** Oldest message date we have synced (ms). Search completeness indicator. */
  syncedSince: number | null;
  bodiesPending: number;
  lastError: string | null;
  /** lastError as a catalog message (when it is one of Terno's): the renderer shows it in the user's language */
  lastErrorI18n?: { key: string; params?: Readonly<Record<string, string | number>> } | null;
  /**
   * Plan 293: the error is a saved secret that wouldn't open, and why: the keychain refused it (rechecked locally, plan
   * 264) or it is still sealed under Única's. Its message is the same for every cause; this is what tells them apart.
   */
  lastErrorSecret?: "keychain" | "legacy" | null;
  lastSyncAt: number | null;
  /**
   * Plan 20: the account can't reach its server (after two failures in a row, or at once while the
   * device is offline): "offline" until the next retry at `retryAt`, "reconnecting" while it runs.
   * Null (or absent, in rows written before) while the connection is fine or a blip is retried quietly.
   */
  connection?: { state: "offline" | "reconnecting"; retryAt: number | null } | null;
  /** the provider wants the user to sign in again (a revoked or expired grant); cleared by a success */
  authRequired?: boolean;
  /**
   * Plan 25: what the refused sign-in covers. "send": only sending (an IMAP account's SMTP refused it while IMAP
   * works: a sync doesn't prove it, so only signing in again clears it). Absent: the whole account.
   */
  authScope?: "send" | null;
  /**
   * plan 103: how far a first sync (or a backfill, plan 101) has got, for the sidebar's card: messages done of a
   * total when the provider can say (Gmail's estimate, IMAP's folders), and the oldest date it has reached
   * (newest first: what's left is the days between it and the window's start). null: nothing running.
   */
  progress?: SyncProgress | null;
}

/** Plan 103: a long sync's progress, as its provider can tell it. */
export interface SyncProgress {
  done?: number;
  total?: number;
  /** what done/total count */
  unit?: "messages" | "folders";
  /** the oldest received date downloaded so far (ms) */
  reachedAt?: number;
  /** all downloaded; the rest is checking what's here */
  finishing?: boolean;
  /** plan 104: where the listing stops (ms): what "days left" counts to (absent: the account's window) */
  since?: number;
}

export const VIEWS = ["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const;
export type View = (typeof VIEWS)[number];

export interface Address {
  name: string;
  email: string;
}

/** Minimal row payload for the thread list. Keep small: it crosses the RPC boundary per row. */
export interface ThreadSummary {
  id: ThreadId;
  accountId: AccountId;
  subject: string;
  snippet: string;
  lastDate: number;
  fromName: string;
  fromEmail: string;
  messageCount: number;
  unread: boolean;
  starred: boolean;
  hasAttachments: boolean;
  categoryIds: CategoryId[];
  /** plan 17: the newest inbound message is from a person (absent from an older backend) */
  person?: boolean;
  /** plan 17: the date of the message waiting for your reply, or null (the window is applied by whoever reads it) */
  waitingSince?: number | null;
  /** plan 64: where it lives (a search looks everywhere; absent from an older backend) */
  inInbox?: boolean;
  inSpam?: boolean;
  inTrash?: boolean;
  /** plan 86: the Gmail tab it's in (0 or absent: none; whether it's shown apart is the account's setting) */
  tab?: number;
  /** plan 256: in the Inbox with none of its Inbox mail someone else's (a note to yourself): no Gmail tab can take it */
  onlyYours?: true;
  /** plan 261: the verification code its newest message carries, found in that message's whole text (not its snippet) */
  code?: string;
  /** plan 391: with a code, when the row's date isn't its newest message's (Sent's rows: the last you sent), that message's date */
  codeDate?: number;
  /** a message of it is spam, wherever it is now (trashed spam too): never a sender icon (plan 22) */
  hasSpam?: boolean;
  /** renderer only: it was spam a moment ago (Not spam, not yet confirmed): still no sender icon */
  spamHeld?: boolean;
}

/** Complete normalized code units in bounded transport/preparation parts. */
export interface ExactBodyParts { text?: string[]; html?: string[] }
export interface BodyReadReference { version: string; textParts: number | null; htmlParts: number | null }

export interface MessageDetail {
  /** Complete durable body, negotiated on the wire and hydrated by RpcClient. */
  bodyReference?: BodyReadReference;
  id: MessageId;
  threadId: ThreadId;
  accountId: AccountId;
  from: Address;
  replyTo: Address[];
  to: Address[];
  cc: Address[];
  subject: string;
  date: number;
  snippet: string;
  bodyText: string | null;
  bodyHtml: string | null;
  bodyState: "none" | "partial" | "full";
  bodyUnavailable?: "size";
  /** Independent of body completeness; absent legacy projections are unknown. */
  attachmentState?: "pending" | "complete" | "unavailable";
  isRead: boolean;
  isStarred: boolean;
  isSent: boolean;
  hasAttachments: boolean;
  /** plan 185: where this message lives, which can differ from its conversation's place (absent from an older backend) */
  isSpam?: boolean;
  isTrash?: boolean;
  /** plan 279: a draft synced from elsewhere, which summaries leave out (absent from an older backend) */
  isDraft?: boolean;
  rfcMessageId: string | null;
  references: string[];
  listId: string | null;
  attachments: AttachmentInfo[];
}

export interface AttachmentInfo {
  id: number;
  assetId?: string;
  contentId?: string | null;
  filename: string;
  mime: string;
  size: number;
}

export interface ThreadDetail {
  thread: ThreadSummary & { inInbox: boolean; inTrash: boolean; inSpam: boolean };
  messages: MessageDetail[];
  /** plan 282: put away (and why) while that still holds; absent when it isn't */
  putAway?: import("./placement").PutAwayDetail | null;
  /** plan 440: one message that Newsletters would hold by what it is (where it is aside); absent from an older backend: not one */
  newsletter?: boolean;
  /** what the categorization engine did or suggests here, with its reasons */
  categorization?: {
    auto: { categoryId: CategoryId; reasons: Reason[] }[];
    suggestions: { categoryId: CategoryId; p: number; reasons: Reason[] }[];
  };
}

/**
 * Why the categorization engine filed or suggests a conversation. A catalog
 * descriptor (key + params) that the reader renders in the user's language;
 * a plain string is a reason persisted before reasons were localized, shown
 * as it is.
 */
export type Reason = string | { k: TextKey; p?: Record<string, string | number> };

export interface Category {
  id: CategoryId;
  name: string;
  color: CategoryColor;
  position: number;
  /** the engine may add new mail to it on its own (otherwise it only suggests) */
  autoApply: boolean;
  /** plan 83: its mail shows in the Inbox (off: the Inbox, its counts and notifications leave it out) */
  showInInbox: boolean;
  /** plan 116: where its new mail is forwarded (absent: nowhere) */
  forward?: import("./forwarding").CategoryForward;
  /** plan 319: what the user told the AI belongs here, trimmed (absent: nothing) */
  aiNote?: string;
  /** plan 321: its name on every device (a UUID; absent until the background fill reaches it) */
  syncId?: string;
}

/** Plan 319: the longest note about a category the AI is given. */
export const CATEGORY_AI_NOTE_MAX = 500;

/** What a category's update may change; `aiNote: null` clears the note (plan 319). */
export interface CategoryPatch {
  name?: string;
  color?: CategoryColor;
  position?: number;
  autoApply?: boolean;
  showInInbox?: boolean;
  aiNote?: string | null;
}

/**
 * Plan 68: a folder of the account's own: an IMAP mailbox that holds no role, a Gmail user label. Standard
 * folders (Inbox, Sent…) are views, never folders.
 */
export interface Folder {
  accountId: AccountId;
  /** IMAP: the mailbox path; Gmail: the label id */
  key: string;
  /** the names from the top, the last one shown ("Work", "Clients") */
  path: string[];
  /** false: it only groups the folders under it (an IMAP \Noselect parent) */
  selectable: boolean;
  /**
   * plan 107 (IMAP): UIDVALIDITYs cached under this path that are another folder's: a generation a rename or delete
   * made here took away, the path made again since (Codex code review round 8 #1). Their places make no membership
   * here, and a count or export of it leaves them out. Absent: none.
   */
  except?: number[];
  /**
   * plan 107 (IMAP): where this folder's mail is still cached while a rename made here waits for the pass that reads
   * it: the old path and the UIDVALIDITY the rename recorded (a generation, never the path alone). Their places make
   * membership here until the pass places the mail under this path and the rename's record is retired (Codex code
   * review round 16 #1: a thread's refresh dropped the carried row). Absent: none.
   */
  aliases?: { mailbox: string; uidvalidity: number }[];
}

/** Plan 107: an account's standard places a favorite can point at (the rows under an open account). */
export const FOLDER_VIEWS = ["inbox", "sent", "archive", "spam", "trash"] as const;
export type FolderView = (typeof FOLDER_VIEWS)[number];
/** Plan 107: a folder shown below Starred: one of an account's own (`folder`: its key) or a standard row (`view`) */
export interface FavoriteFolder {
  accountId: AccountId;
  folder: string | null;
  view: FolderView | null;
}
export const FAVORITES_MAX = 50;
/**
 * Plan 107: the favorites as the backend kept them, numbered (Codex code review round 12 #2): a window applies a list
 * only when its revision is newer than the last it applied, so an older answer never undoes a newer announcement.
 */
export interface FavoriteFoldersSnapshot {
  favorites: FavoriteFolder[];
  revision: number;
}
/** Plan 107: a folder an account's change renamed (IMAP: a new key; Gmail: the same key, a new name) */
export interface FolderRename {
  accountId: AccountId;
  from: string;
  to: string;
}

/** Folder names (Gmail's own limit) and how many an account lists (plan 68: a catalog is bounded) */
export const FOLDER_NAME_MAX = 225;
export const FOLDERS_PER_ACCOUNT_MAX = 10_000;
/** A folder's place in counts: "accountId:key" */
export const folderRef = (accountId: AccountId, key: string) => `${accountId}:${key}`;
/** A Gmail tab's place in counts: "accountId:promotions" (plan 86) */
export const tabRef = (accountId: AccountId, tab: import("./tabs").Tab) => `${accountId}:${tab}`;
/**
 * The standard folders whose unread threads the sidebar counts besides the Inbox: Sent's would only repeat it, and
 * Trash has none (a trashed message is never unread).
 */
export const COUNTED_VIEWS = ["archive", "spam"] as const;
export type CountedView = (typeof COUNTED_VIEWS)[number];
/** A counted folder's place in counts: "accountId:archive" */
export const viewRef = (accountId: AccountId, view: CountedView) => `${accountId}:${view}`;

/**
 * What a category or an account may be colored. Plan 194: none is blue, so no palette's unread mark (its own hue, a test
 * holds every palette to 30° from it) reads as a category or an account; brown took indigo's slot.
 */
export const CATEGORY_COLORS = [
  "rose",
  "amber",
  "lime",
  "emerald",
  "cyan",
  "brown",
  "violet",
  "slate",
] as const;
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

const KNOWN_COLORS: ReadonlySet<string> = new Set(CATEGORY_COLORS);
/** Colors that were offered once, and the slot that took their place (so a user's colors stay as distinct as they were) */
export const RETIRED_COLORS: Readonly<Record<string, CategoryColor>> = { indigo: "brown" };

/** A stored or imported color as one we draw: itself, a retired one's successor, slate for anything else. */
export function categoryColor(raw: unknown): CategoryColor {
  if (typeof raw !== "string") return "slate";
  return KNOWN_COLORS.has(raw) ? (raw as CategoryColor) : (RETIRED_COLORS[raw] ?? "slate");
}

/**
 * Plan 237: the color a new category (or account) takes, given those there now in sidebar order. New ones cycle
 * through the palette from the last one's color, so a new one never matches the one above it, even recolored;
 * a color nobody uses comes first while there is one.
 */
export function nextColor(taken: readonly string[]): CategoryColor {
  const n = CATEGORY_COLORS.length;
  const start = taken.length ? CATEGORY_COLORS.indexOf(categoryColor(taken.at(-1))) + 1 : 0;
  const used = new Set(taken.map(categoryColor));
  for (let i = 0; i < n; i++) {
    const c = CATEGORY_COLORS[(start + i) % n]!;
    if (!used.has(c)) return c;
  }
  return CATEGORY_COLORS[start % n]!;
}

export interface Counts {
  /** unread THREADS per view (only inbox is tracked as unread count) */
  inboxUnread: number;
  inboxUnreadByAccount: Record<AccountId, number>;
  categoryUnread: Record<CategoryId, number>;
  categoryTotal: Record<CategoryId, number>;
  /** suggestions waiting for an answer ("Revisar") */
  categorySuggestions: Record<CategoryId, number>;
  /** plan 17: inbox threads waiting for your reply (inside the window); null until the store's facts are complete, absent from an older backend */
  inboxWaiting?: number | null;
  inboxWaitingByAccount?: Record<AccountId, number>;
  /** plan 145: Today's number: threads, each once, under its own rules; null while plan 17's backfill runs */
  today?: number | null;
  /** plan 68: unread threads per folder, by folderRef (listed folders only; absent from an older backend) */
  folderUnread?: Record<string, number>;
  /** plan 86: unread threads per Gmail tab, by tabRef (accounts that separate them; absent from an older backend) */
  tabUnread?: Record<string, number>;
  /** unread threads in each account's Archive and Spam, by viewRef (absent from an older backend) */
  viewUnread?: Record<string, number>;
}

/** Plan 87: "always" comes back at its time; "noReply" only if nobody but you wrote in the thread since it was set. */
export const REMINDER_KINDS = ["always", "noReply"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/** Plan 87: a thread's reminder. Local: no provider keeps them (they don't sync, a backup doesn't carry them). */
export interface Reminder {
  threadId: ThreadId;
  dueAt: number;
  kind: ReminderKind;
  /** when it was set: a "noReply" one counts only answers after it */
  setAt: number;
}

/** Plan 87: how many reminders a mailbox holds at once (bounds every read of them) */
export const REMINDERS_MAX = 1000;

/** Plan 179: a conversation pinned to the Inbox's top. Local, as reminders are (no provider has pins). */
export interface Pin {
  threadId: ThreadId;
  pinnedAt: number;
}

/** Plan 179: how many conversations can be pinned at once (the section is for a few; bounds every read of it) */
export const PINS_MAX = 100;

/** Plan 94: how many sends can be scheduled at once, and how much their prepared messages may hold together (UTF-16 units) */
export const SCHEDULED_MAX = 100;
export const SCHEDULED_BYTES_MAX = 64 * 1024 * 1024;
/** Plan 188: how long Send can hold a message for its Undo (plan 158's five seconds the default), the user's choice (WCAG 2.2.1) */
export const UNDO_SEND_SECONDS = [5, 10, 20, 30] as const;
export type UndoSendSeconds = (typeof UNDO_SEND_SECONDS)[number];
export const UNDO_SEND_DEFAULT: UndoSendSeconds = 5;
/** Plan 94: the "Tomorrow" choice's hour */
export const SEND_LATER_MORNING = 8;

export type ThreadAction =
  | "archive"
  | "trash"
  | "spam"
  | "notSpam"
  | "moveToInbox"
  | "markRead"
  | "markUnread"
  | "star"
  | "unstar"
  // plan 86: a Gmail message's category (toPrimary moves it out of a tab; the others are undo's)
  | "toPrimary"
  | "toPromotions"
  | "toSocial"
  | "toUpdates"
  | "toForums"
  | "toNoCategory"
  // plan 275: an Outlook message to Focused Inbox's Other (toPrimary takes it back to Focused)
  | "toOther";

export type UserActionKind = "archive" | "trash" | "spam" | "star" | "reply" | "markImportant" | "read";

export type OpState = "queued" | "running" | "succeeded" | "failed" | "unknown";

export const SMTP_PRESETS = {
  smtp2go: { host: "mail.smtp2go.com", port: 465, secure: true },
  cloudflare: { host: "smtp.mx.cloudflare.net", port: 465, secure: true, user: "api_token" },
} as const;
export type SmtpPreset = keyof typeof SMTP_PRESETS;

/** A sender choice travels as one value through autosave, holds and schedules. A colon cannot occur in our email grammar. */
export interface NativeSender extends Address {
  id: string;
  /** The first sender owns the key name even after its address is removed. */
  connectionId?: string;
  preset?: SmtpPreset;
}
export const senderConnection = (s: NativeSender) => s.connectionId ?? s.id;
export function connectionMembers(account: Pick<Account, "nativeSenders">, connectionId: string) {
  return (account.nativeSenders ?? []).filter((s) => senderConnection(s) === connectionId);
}
export const sameNativeSender = (a: NativeSender, b: NativeSender) =>
  a.id === b.id && a.email === b.email && a.name === b.name && senderConnection(a) === senderConnection(b) && a.preset === b.preset;
export const nativeRef = (s: NativeSender) => "smtp:" + s.id + ":" + s.email;
export const isNativeRef = (ref?: string | null): boolean => !!ref?.startsWith("smtp:");
export const senderEmail = (ref: string): string => isNativeRef(ref) ? ref.slice(ref.indexOf(":", 5) + 1) : ref;
const senderId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validSenderRef(ref: unknown): ref is string {
  if (typeof ref === "string" && !isNativeRef(ref)) return validSenderAddress(ref);
  if (typeof ref !== "string" || !isNativeRef(ref)) return false;
  const [, id, email, ...rest] = ref.split(":");
  return !!id && (id === "missing" || senderId.test(id)) && !rest.length && validSenderAddress(email);
}

export const MAX_NATIVE_SENDERS = 20;
export function nativePrefs(json: unknown): Pick<Account, "nativeSenders"> {
  if (typeof json !== "string") return {};
  try {
    const list: NativeSender[] = JSON.parse(json);
    if (!Array.isArray(list) || !list.length || list.length > MAX_NATIVE_SENDERS ||
      list.some((s) => !s || typeof s.id !== "string" || !senderId.test(s.id) || !validSenderAddress(s.email) ||
        (s.connectionId !== undefined && (typeof s.connectionId !== "string" || !senderId.test(s.connectionId))) ||
        (s.preset !== undefined && (typeof s.preset !== "string" || !Object.hasOwn(SMTP_PRESETS, s.preset))) ||
        typeof s.name !== "string" || s.name.length > 200 || /[\p{Cc}\p{Cf}]/u.test(s.name)) ||
      new Set(list.map((s) => s.id)).size !== list.length || new Set(list.map((s) => s.email.toLowerCase())).size !== list.length) return {};
    const providers = new Map<string, SmtpPreset | undefined>();
    for (const sender of list) {
      const key = senderConnection(sender);
      if (providers.has(key) && providers.get(key) !== sender.preset) return {};
      providers.set(key, sender.preset);
    }
    if (list.some((s) => providers.has(s.id) && senderConnection(s) !== s.id)) return {};
    return { nativeSenders: list.map(({ email, name, id, connectionId, preset }) => ({
      email, name, id, ...(connectionId && { connectionId }), ...(preset && { preset }),
    })) };
  } catch { return {}; }
}

export function senderChoices(account: Pick<Account, "sendAs" | "nativeSenders">) {
  return [
    ...(account.sendAs ?? []).map((s) => ({ ...s, ref: s.email })),
    ...(account.nativeSenders ?? []).map((s) => ({ email: s.email, name: s.name, ref: nativeRef(s), isDefault: false })),
  ];
}
