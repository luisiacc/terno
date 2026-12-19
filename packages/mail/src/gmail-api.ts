import { retainedIncomingBytes } from "./incoming-size";
import { gmailSendBody } from "./outgoing-wire";
import { L } from "@terno/i18n";
import { RpcError } from "@terno/core/rpc";
import { LEAVE_FOLDER, MOVE_TO_FOLDER, type IncomingMessage, type LeaveFolderPayload, type MoveToFolderPayload, type ProviderFolder } from "@terno/store";
import { sameSender, validSenderAddress, type SendAs, CATEGORY_ACTIONS, CATEGORY_LABELS, FOLDER_NAME_MAX, FOLDERS_PER_ACCOUNT_MAX, JOIN_HEADER, decodeEncodedWords, isJoinEnvelope, isValidEmail, parseAddressHeader } from "@terno/core";
import { createGmailJoinMailbox } from "./gmail-join";
import { oneHeader, parseRaw, type ParsedMessage } from "./mime";
import { cancelResponse, readResponseText, ResponseBodyLimitError, untilAborted } from "./http-body";
import { readIncomingBody, type IncomingBody } from "./incoming-body";
import { decodeGmailRaw } from "./gmail-original";
import { captureHttpResponseEvidence } from "./http-response-evidence";
import { IncomingProcessingError, INCOMING_GMAIL_WIRE_BYTES } from "./incoming-processing";
import { deadlineSignal, download, inlineCandidate, IncomingCaptureRefusal, IncomingResourceError, MESSAGE_FAILURES, NEVER, processingError, READ_TIMEOUT_MS, SEND_TIMEOUT_MS, type Held, type RequestDeadline } from "./rest-provider";
import { failedBeforeRequest, isFetchNetworkFailure, ProviderCooldownError, RequestNotDispatchedError } from "./net-errors";
import { createQuotaPacer, gmailUnits, type QuotaPacer } from "./gmail-quota";
import { nameTaken, planLabelCreate, planLabelDelete, planLabelRename, refusedBy } from "./folder-changes";
import { BACKFILL_CHUNK_MS, ProviderAuthError, ProviderError, type ProviderHit, type ProviderQuery, type FlagUpdate, type HttpRequestContext, type HttpResponseEvidence, type RequestRun, type MailAdmission, type MailProvider, type ProviderContext, type ProviderOp, type ProviderSignature, type SendPayload, type SyncSink } from "./types";

export interface GmailEndpoints {
  auth: string;
  token: string;
  api: string;
  userinfo: string;
}

export const GOOGLE_ENDPOINTS: GmailEndpoints = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  api: "https://gmail.googleapis.com/gmail/v1/users/me",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
};

export const GMAIL_SCOPES = ["openid", "email", "profile", "https://www.googleapis.com/auth/gmail.modify"];
/**
 * Plan 475: what connecting a calendar adds to GMAIL_SCOPES (installed apps have no incremental consent, so it's one
 * consent for both). `calendar.events` can't list calendars; the list's read-only scope is narrower than `calendar`.
 */
/** Optional at consent. A declined schedule lookup must not disconnect existing calendar access. */
export const GOOGLE_AVAILABILITY_SCOPE = "https://www.googleapis.com/auth/calendar.events.freebusy";
export const GOOGLE_CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly"];

/** base64url without Buffer (the Gmail API's raw messages) */
export function toBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// ───────────────────────────── API client ─────────────────────────────

interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  historyId?: string;
  internalDate?: string;
  sizeEstimate?: number;
  raw?: string;
}

interface Cursor { historyId: string }
interface Reconciliation {
  version: 1;
  email: string;
  intent: string;
  after: number;
  baseline: string;
  stage: "enumerate" | "refresh" | "catchup";
  next?: string;
  pages: number;
  refreshAfter?: string;
  /** plan 102: how far new mail was read during this sync (history from `baseline`, then from here) */
  peek?: string;
  /** plan 102: when this sync began (ms): what the listing finds received after it is new mail, and notifies */
  startedAt?: number;
  /** plan 103: Google's estimate of the listing's size (its first page's), for progress */
  estimate?: number;
  /** plan 103: messages the listing's saved pages held (pages aren't always full) */
  listed?: number;
  /**
   * plan 104: where the catch-up starts: as the flags were read again, every stored message's state was read (a
   * deleted one answered 404), and the new mail before it was read by the look at history; so only what changed
   * after the refresh began is replayed (hours of history from `baseline` overflowed, restarting the whole sync)
   */
  refreshFrom?: string;
  /** plan 104: the look at new mail lost history once (it started again from now): the catch-up keeps `baseline` */
  gap?: boolean;
}
interface ReconcileCursor {
  historyId?: string;
  reconciliation: Reconciliation | { version: 1; stage: "restart" };
}
interface SyncPass extends SyncSink {
  check(): void;
  /** plan 265: a message failure held for the pass's end (fetchFull with `hold`); the pass throws it last */
  held?: Held;
}
const LIST_TOKEN_MAX = 4096;
const LIST_PAGES_MAX = 10_000;
const HISTORY_BYTES = 256 * 1024;
const HISTORY_PAGE_REFS = 2000;
const HISTORY_TOTAL_REFS = 10_000;
const HISTORY_PAGES = 100;

class HistoryOverflow extends ProviderError {
  constructor() { super(L("errors.gmail.invalidResponse"), false); }
}

function windowIntent(sink: SyncSink): string {
  return sink.windowDays === undefined ? `start:${sink.windowStart}` : `days:${sink.windowDays}`;
}

function readReconciliation(value: unknown, sink: SyncSink, email: string, completed?: string): Reconciliation | undefined {
  if (!isRecord(value) || value.version !== 1 || value.email !== email || value.intent !== windowIntent(sink)
    || !Number.isSafeInteger(value.after) || (value.after as number) < 0 || !historyId(value.baseline)
    || (completed !== undefined && earlierHistory(value.baseline, completed))
    || !Number.isSafeInteger(value.pages) || (value.pages as number) < 0 || (value.pages as number) > LIST_PAGES_MAX
    || !["enumerate", "refresh", "catchup"].includes(value.stage as string)
    || (value.refreshAfter !== undefined && (value.stage === "enumerate" || !nonempty(value.refreshAfter) || value.refreshAfter.length > LIST_TOKEN_MAX))
    || (value.next !== undefined && (!nonempty(value.next) || value.next.length > LIST_TOKEN_MAX))
    || (value.stage !== "enumerate" && (value.next !== undefined || value.pages === 0))
    || (value.stage === "enumerate" && ((value.pages === 0) !== (value.next === undefined)))
    || (value.peek !== undefined && (!historyId(value.peek) || earlierHistory(value.peek, value.baseline)))
    || (value.startedAt !== undefined && (!Number.isSafeInteger(value.startedAt) || (value.startedAt as number) < 0))
    || (value.estimate !== undefined && (!Number.isSafeInteger(value.estimate) || (value.estimate as number) < 0))
    || (value.listed !== undefined && (!Number.isSafeInteger(value.listed) || (value.listed as number) < 0))
    || (value.refreshFrom !== undefined && (!historyId(value.refreshFrom) || earlierHistory(value.refreshFrom, value.baseline)))
    || (value.gap !== undefined && value.gap !== true)) return;
  // Pick only bounded known fields; a malformed/foreign cursor is never rewritten wholesale.
  return { version: 1, email, intent: value.intent as string, after: value.after as number, baseline: value.baseline,
    stage: value.stage as Reconciliation["stage"], pages: value.pages as number, ...(value.refreshAfter !== undefined && { refreshAfter: value.refreshAfter as string }), ...(value.next !== undefined && { next: value.next as string }),
    ...(value.peek !== undefined && { peek: value.peek as string }), ...(value.startedAt !== undefined && { startedAt: value.startedAt as number }), ...(value.estimate !== undefined && { estimate: value.estimate as number }), ...(value.listed !== undefined && { listed: value.listed as number }),
    ...(value.refreshFrom !== undefined && { refreshFrom: value.refreshFrom as string }), ...(value.gap === true && { gap: true }) };
}

/** plan 104: a sync running longer than this catches up from its refresh, not its start (hours of history overflowed) */
export const LONG_SYNC_MS = 10 * 60_000;

/** plan 102: a pass's share of a first sync; then another pass, which reads new mail first */
export const FIRST_SYNC_CHUNK_MS = 60_000;

/** plan 265: a pass's share of the flag snapshot backlog (~125 reads at the quota) before its history; then another pass */
export const FLAG_SNAPSHOTS_MS = 30_000;

/** plan 265: a long incremental pass looks at history again this often, so new mail waits a step, never the pass */
export const ARRIVALS_EVERY_MS = 60_000;

/**
 * Plan 227: messages whose labels a look at new mail during a first sync reads again, at most: about a chunk of reads
 * (5,000 quota units); the refresh and the catch-up read the rest, as before.
 */
export const PEEK_RELABEL = 250;

/** Plan 68: /labels again at most this often when nothing new shows up (history doesn't report label changes). */
export const LABELS_EVERY_MS = 15 * 60_000;
/** a first-sync page with more new messages than this (minutes of downloads under the quota) reads the labels first */
export const EARLY_LABELS_AFTER = 100;

/**
 * Plan 103: a listing's progress: messages done (counted, not pages × 500) of a total. The listing's last page knows
 * it exactly (`pageEnd`); before it, Google's estimate, unless the pages already listed passed it (never "0 left"
 * with more to come): then only the oldest date reached is shown.
 */
function progressOf(done: number, pageEnd: number, estimate: number | undefined, more: boolean, oldest: number | undefined, since?: number): import("@terno/core").SyncProgress {
  const total = !more ? Math.max(estimate ?? 0, pageEnd) : estimate !== undefined && estimate > pageEnd ? estimate : undefined;
  return { done, ...(total !== undefined && { total }), unit: "messages", ...(oldest !== undefined && { reachedAt: oldest }), ...(since !== undefined && { since }) };
}

/** Plan 101: how far a backfill's listing got, for one request (its bounds, ms). */
interface BackfillProgress { since: number; until: number; pages: number; next?: string; listed?: number }

/** A saved backfill progress, field by field, only for this request; anything else starts the listing over. */
function readBackfill(value: unknown, request: { since: number; until: number }): BackfillProgress | undefined {
  if (!isRecord(value) || value.since !== request.since || value.until !== request.until) return;
  if (!Number.isSafeInteger(value.pages) || (value.pages as number) < 0 || (value.pages as number) > LIST_PAGES_MAX) return;
  if (value.next !== undefined && (typeof value.next !== "string" || value.next === "" || value.next.length > LIST_TOKEN_MAX)) return;
  const listed = Number.isSafeInteger(value.listed) && (value.listed as number) >= 0 ? value.listed as number : undefined;
  return { since: request.since, until: request.until, pages: value.pages as number, ...(value.next !== undefined && { next: value.next as string }), ...(listed !== undefined && { listed }) };
}
/**
 * /labels read bounded: Gmail's 10,000 labels (and a few system ones) of at most 225 characters, each up to six
 * bytes as JSON (a \uXXXX escape; UTF-8 is at most three a character), with room for its id and the rest
 * (Codex R15: 7,000 CJK names were over the 4 MiB this was)
 */
export const LABELS_BYTES = (FOLDERS_PER_ACCOUNT_MAX + 100) * (FOLDER_NAME_MAX * 6 + 512);

// Ask only for identity fields, never signatures or SMTP configuration (plan 487).
const IDENTITIES = "/settings/sendAs?fields=sendAs(sendAsEmail,displayName,isPrimary,isDefault,replyToAddress,verificationStatus)";

export function gmailAliases(raw: unknown, primary: string): SendAs[] {
  if (!isRecord(raw) || !Array.isArray(raw.sendAs) || raw.sendAs.length > 100) throw invalidResponse();
  const seen = new Set<string>();
  const aliases: SendAs[] = [];
  let owner = false;
  let defaults = 0;
  for (const item of raw.sendAs) {
    if (!isRecord(item) || !validSenderAddress(item.sendAsEmail)) throw invalidResponse();
    if (item.isPrimary !== undefined && typeof item.isPrimary !== "boolean") throw invalidResponse();
    if (item.isDefault !== undefined && typeof item.isDefault !== "boolean") throw invalidResponse();
    if (item.isDefault && ++defaults > 1) throw invalidResponse();
    const email = item.sendAsEmail;
    const key = email.toLowerCase();
    if (seen.has(key)) throw invalidResponse();
    seen.add(key);
    if (item.isPrimary === true) {
      if (key !== primary.toLowerCase()) throw invalidResponse();
      owner = true;
      continue;
    }
    if (item.verificationStatus === "pending" || item.verificationStatus === "verificationStatusUnspecified") {
      if (item.isDefault) throw invalidResponse();
      continue;
    }
    if (item.displayName !== undefined && typeof item.displayName !== "string") throw invalidResponse();
    if (item.verificationStatus !== "accepted") throw invalidResponse();
    const replyTo = item.replyToAddress;
    if (replyTo !== undefined && replyTo !== "" && !validSenderAddress(replyTo)) throw invalidResponse();
    const name = typeof item.displayName === "string" ? item.displayName.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 200) : "";
    aliases.push({ email, name, isDefault: item.isDefault === true, ...(replyTo && { replyTo }) });
  }
  if (!owner) throw invalidResponse();
  return aliases;
}

/** Plan 351: /settings/sendAs read bounded: a few hundred addresses, each signature 10,000 characters at most as JSON */
export const SEND_AS_BYTES = 8 * 1024 * 1024;

/** Plan 351: Gmail's sendAs list as the addresses and their signatures (anything else in it is ignored). */
export function readSendAs(raw: unknown): ProviderSignature[] {
  const list = (raw as { sendAs?: unknown } | null)?.sendAs;
  if (!Array.isArray(list)) return [];
  const out: ProviderSignature[] = [];
  for (const item of list as Record<string, unknown>[]) {
    if (!item || typeof item.sendAsEmail !== "string") continue;
    out.push({ email: item.sendAsEmail, html: typeof item.signature === "string" ? item.signature : "", primary: item.isPrimary === true });
  }
  return out;
}

interface GmailLabel {
  id: string;
  name: string;
  type?: string;
  labelListVisibility?: string;
}

/** A /labels answer, field by field; anything else is a malformed answer (a fixed message: names never in errors). */
function readLabels(value: unknown): GmailLabel[] {
  if (!isRecord(value)) throw invalidResponse();
  if (value.labels === undefined) return [];
  if (!Array.isArray(value.labels) || value.labels.length > FOLDERS_PER_ACCOUNT_MAX + 100) throw invalidResponse();
  return value.labels.map((l: unknown) => {
    if (!isRecord(l) || !nonempty(l.id) || l.id.length > 1000 || typeof l.name !== "string" || l.name.length > 4 * FOLDER_NAME_MAX) throw invalidResponse();
    if ((l.type !== undefined && typeof l.type !== "string") || (l.labelListVisibility !== undefined && typeof l.labelListVisibility !== "string")) throw invalidResponse();
    return { id: l.id, name: l.name, type: l.type as string | undefined, labelListVisibility: l.labelListVisibility as string | undefined };
  });
}

/** The user's own labels as folders: user labels shown in the label list, nested by "/". */
export function labelFolders(labels: readonly GmailLabel[]): ProviderFolder[] {
  return labels
    .filter((l) => l.type === "user" && l.id.startsWith("Label_") && l.labelListVisibility !== "labelHide" && l.name.trim() !== "")
    .map((l) => ({ key: l.id, path: l.name.split("/").map((p) => p.trim().slice(0, FOLDER_NAME_MAX)).filter((p) => p !== ""), selectable: true }))
    // in Gmail's order: the sidebar draws them by name, a step at a time (Codex R17: a sort here was 50 ms on the loop)
    .slice(0, FOLDERS_PER_ACCOUNT_MAX);
}

interface MessageRef { id: string }
interface MessagePage { messages?: MessageRef[]; nextPageToken?: string; resultSizeEstimate?: number }
interface HistoryEntry {
  messages?: MessageRef[];
  messagesAdded?: { message: MessageRef }[];
  messagesDeleted?: { message: MessageRef }[];
  labelsAdded?: { message: MessageRef }[];
  labelsRemoved?: { message: MessageRef }[];
}
interface HistoryPage { history?: HistoryEntry[]; historyId: string; nextPageToken?: string }

class ProofTokenExpired extends Error {}

class ExpiredHistory extends ProviderError {
  constructor() { super(L("errors.gmail.requestFailed", { status: 404 }), true); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function invalidResponse(sending = false): ProviderError {
  return new ProviderError(L("errors.gmail.invalidResponse"), !sending, sending);
}

function readMessage(value: unknown, id: string, raw = false): GmailMessage {
  if (!isRecord(value) || value.id !== id || (value.labelIds !== undefined && (!Array.isArray(value.labelIds) || !value.labelIds.every(nonempty)))) throw invalidResponse();
  if (raw && (!nonempty(value.threadId) || typeof value.raw !== "string" || !value.raw.length)) throw invalidResponse();
  if (raw && value.internalDate !== undefined && (typeof value.internalDate !== "string" || !/^-?\d+$/.test(value.internalDate) || !Number.isFinite(new Date(Number(value.internalDate)).getTime()))) throw invalidResponse();
  if (raw && value.sizeEstimate !== undefined && (typeof value.sizeEstimate !== "number" || !Number.isSafeInteger(value.sizeEstimate) || value.sizeEstimate < 0)) throw invalidResponse();
  return value as unknown as GmailMessage;
}

async function validateRaw(raw: string): Promise<void> {
  const chunkSize = 256 * 1024;
  const end = raw.length - (raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0);
  if (!end || end % 4 === 1 || (end !== raw.length && raw.length % 4 !== 0)) throw invalidResponse();
  for (let offset = 0; offset < end; offset += chunkSize) {
    if (offset) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (!/^[A-Za-z0-9_-]+$/.test(raw.slice(offset, Math.min(end, offset + chunkSize)))) throw invalidResponse();
  }
}

function historyId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 && /^\d+$/.test(value);
}

function earlierHistory(next: string, previous: string): boolean {
  const a = next.replace(/^0+/, ""), b = previous.replace(/^0+/, "");
  return a.length < b.length || (a.length === b.length && a < b);
}

function readBaseline(value: unknown): string {
  if (!isRecord(value) || !historyId(value.historyId)) throw invalidResponse();
  return value.historyId;
}

function optionalArray(value: unknown, valid: (item: unknown) => boolean): boolean {
  return value === undefined || (Array.isArray(value) && value.every(valid));
}

function messageRef(value: unknown): boolean {
  return isRecord(value) && nonempty(value.id) && value.id.length <= 1000;
}

function readList(value: unknown): MessagePage {
  if (isRecord(value) && Array.isArray(value.messages) && value.messages.length > 500) throw new ProviderError(L("errors.gmail.invalidResponse"), false);
  if (!isRecord(value) || !optionalArray(value.messages, messageRef)) throw invalidResponse();
  // plan 103: Google's estimate of the whole listing, for progress only (a bad one is just not shown)
  if (value.resultSizeEstimate !== undefined && (!Number.isSafeInteger(value.resultSizeEstimate) || (value.resultSizeEstimate as number) < 0)) delete value.resultSizeEstimate;
  return value as MessagePage;
}

function readHistory(value: unknown): HistoryPage {
  if (!isRecord(value) || !historyId(value.historyId) || (value.history !== undefined && !Array.isArray(value.history))) throw invalidResponse();
  const entries = (value.history ?? []) as unknown[];
  if (entries.length > 500) throw new HistoryOverflow();
  let refs = 0;
  for (const h of entries) {
    if (!isRecord(h)) throw invalidResponse();
    for (const key of ["messagesAdded", "messagesDeleted", "labelsAdded", "labelsRemoved"]) {
      const changes = h[key];
      if (changes === undefined) continue;
      if (!Array.isArray(changes)) throw invalidResponse();
      refs += changes.length;
      if (refs > HISTORY_PAGE_REFS) throw new HistoryOverflow();
      for (const change of changes) if (!isRecord(change) || !messageRef(change.message)) throw invalidResponse();
    }
    if (h.messages !== undefined) {
      if (!Array.isArray(h.messages)) throw invalidResponse();
      refs += h.messages.length;
      if (refs > HISTORY_PAGE_REFS) throw new HistoryOverflow();
      if (!h.messages.every(messageRef)) throw invalidResponse();
      // plan 260: a message named here without a typed change is read by ID (untyped()), not a reason to reconcile
    }
  }
  return value as unknown as HistoryPage;
}

/**
 * Plan 260: the messages a record names in `messages` with no typed change for them. Google's typed fields "may
 * duplicate" `messages`, so only these say nothing about how they changed (read by ID, never reconciled).
 */
function untyped(h: HistoryEntry): string[] {
  if (!h.messages?.length) return [];
  const typed = new Set<string>();
  for (const changes of [h.messagesAdded, h.messagesDeleted, h.labelsAdded, h.labelsRemoved]) for (const c of changes ?? []) typed.add(c.message.id);
  return h.messages.filter((m) => !typed.has(m.id)).map((m) => m.id);
}

function historyReferences(page: HistoryPage): number {
  let count = 0;
  for (const h of page.history ?? []) count += (h.messages?.length ?? 0) + (h.messagesAdded?.length ?? 0)
    + (h.messagesDeleted?.length ?? 0) + (h.labelsAdded?.length ?? 0) + (h.labelsRemoved?.length ?? 0);
  return count;
}

function continuation(value: unknown, seen: Set<string>): string | undefined {
  if (value === undefined) return;
  if (!nonempty(value) || seen.has(value)) throw invalidResponse();
  seen.add(value);
  return value;
}

type GmailFailureReason = "SERVICE_DISABLED" | "ACCESS_TOKEN_SCOPE_INSUFFICIENT" | "DOMAIN_POLICY";

/** Google's own reason for a refusal (e.g. "rateLimitExceeded"), for the console: a short token, never body text. */
export function googleReasonOf(text: string): string | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || !isRecord(value.error)) return;
    for (const detail of [value.error.errors, value.error.details].flatMap((items) => Array.isArray(items) ? items : [])) {
      if (isRecord(detail) && typeof detail.reason === "string" && /^[A-Za-z_.]{1,64}$/.test(detail.reason)) return detail.reason;
    }
    if (typeof value.error.status === "string" && /^[A-Z_]{1,64}$/.test(value.error.status)) return value.error.status;
  } catch { /* Invalid bodies carry only their HTTP status. */ }
}

class GmailApiError extends ProviderError {
  /** Google's reason token, for the console log (see googleReasonOf) */
  googleReason?: string;
  constructor(readonly resource: string, readonly status: number, retryable: boolean, ambiguous: boolean, readonly reason?: GmailFailureReason, httpResponse?: HttpResponseEvidence) {
    super(reason === "DOMAIN_POLICY" ? L("errors.gmail.adminPolicy") : reason === "SERVICE_DISABLED" ? L("errors.gmail.serviceDisabled") : reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" ? L("errors.gmail.permissionRequired") : L("errors.gmail.requestFailed", { status }), retryable, ambiguous, false, httpResponse);
  }
}

/**
 * Plan 107: why Gmail refused a label change, for the person: a name taken (409), or Google's reason as it gave it
 * (a token, never body text); anything else (offline, a sign-in, a policy) stays as it was.
 */
function labelRefusal(error: unknown, name?: string): ProviderError {
  if (error instanceof GmailApiError && !error.retryable && error.status !== 401 && !error.reason) {
    if (error.status === 409 && name !== undefined) return nameTaken(name);
    if (error.status >= 400 && error.status < 500) return refusedBy("Gmail", error.googleReason ?? `HTTP ${error.status}`);
  }
  return error instanceof ProviderError ? error : new ProviderError(L("errors.gmail.requestOffline"), true);
}

/** Plan 107: what a step that failed midway says after "couldn't be:" (Google's reason token, or the failure's own message). */
function labelReason(error: unknown): string {
  if (error instanceof GmailApiError) return error.googleReason ?? `HTTP ${error.status}`;
  return error instanceof Error ? error.message : String(error);
}

function googleFailureReason(text: string): GmailFailureReason | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || !isRecord(value.error)) return;
    const details = [value.error.details, value.error.errors].flatMap((items) => Array.isArray(items) ? items : []);
    if (details.some((detail) => isRecord(detail) && detail.reason === "domainPolicy")) return "DOMAIN_POLICY";
    if (details.some((detail) => isRecord(detail) && (detail.reason === "SERVICE_DISABLED" || detail.reason === "accessNotConfigured"))) return "SERVICE_DISABLED";
    if (details.some((detail) => isRecord(detail) && (detail.reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" || detail.reason === "insufficientPermissions" || detail.reason === "SCOPE_INSUFFICIENT"))) return "ACCESS_TOKEN_SCOPE_INSUFFICIENT";
  } catch { /* Invalid bodies carry only their HTTP status. */ }
}

export function isRateLimit(text: string): boolean {
  try {
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || !("error" in body)) return false;
    const error = body.error;
    if (!error || typeof error !== "object" || !("errors" in error) || !Array.isArray(error.errors)) return false;
    return error.errors.some((detail: unknown) => detail !== null && typeof detail === "object" && "reason" in detail && (detail.reason === "userRateLimitExceeded" || detail.reason === "rateLimitExceeded"));
  } catch {
    return false;
  }
}

function labelState(labels: string[]): FlagUpdate["flags"] {
  const has = (l: string) => labels.includes(l);
  return {
    inInbox: has("INBOX") && !has("TRASH") && !has("SPAM"),
    isRead: !has("UNREAD"),
    isStarred: has("STARRED"),
    isSent: has("SENT"),
    isDraft: has("DRAFT"),
    isTrash: has("TRASH"),
    isSpam: has("SPAM"),
  };
}

const LABEL_OPS: Record<string, { add?: string[]; remove?: string[] }> = {
  moveToInbox: { add: ["INBOX"], remove: ["SPAM", "TRASH"] },
  archive: { remove: ["INBOX"] },
  spam: { add: ["SPAM"], remove: ["INBOX"] },
  notSpam: { add: ["INBOX"], remove: ["SPAM"] },
  markRead: { remove: ["UNREAD"] },
  markUnread: { add: ["UNREAD"] },
  star: { add: ["STARRED"] },
  unstar: { remove: ["STARRED"] },
  // plan 86: a message's category (its inbox tab): the one asked for, none of the others
  // only the categories that are Gmail labels (plan 275: Outlook's Other has none, and never reaches Gmail)
  ...Object.fromEntries(Object.entries(CATEGORY_ACTIONS).filter(([, c]) => c === 0 || CATEGORY_LABELS[c]).map(([kind, c]) => [kind, { add: c ? [CATEGORY_LABELS[c]] : [], remove: CATEGORY_LABELS.filter((l, i) => l && i !== c) }])),
};

const folderLabels = ({ folder, from }: MoveToFolderPayload) => ({ add: [folder], remove: from === null ? [] : [from] });
const leaveLabels = ({ folder, back, stays }: LeaveFolderPayload) => ({ add: back === null ? [] : [back], remove: stays ? [] : [folder] });

/** Where the provider gets access tokens: a refresh token on desktop, Google's token model (memory only) on the web. */
export interface GmailTokenSource {
  /** a valid access token, renewed as the platform can (throws ProviderError when the user must reconnect) */
  get(run?: RequestRun, admission?: MailAdmission): Promise<string>;
  /**
   * the API refused `token` (401): forget it so the next get() renews. Only that one (plan 25, Codex review #5):
   * a request that left before a renew mustn't drop the token the renew just brought.
   */
  invalidate(token: string): void;
}

export interface GmailApiOptions {
  endpoints?: Partial<GmailEndpoints>;
  tokens: GmailTokenSource;
  /** the RFC 5322 source of a message to send (Bcc kept: the Gmail API reads recipients from headers) */
  buildRaw(payload: SendPayload): Promise<Uint8Array>;
  /** Gmail quota units a second (gmail-quota.ts). The adapter alone doesn't pace: the Gmail providers pass Google's limit */
  unitsPerSecond?: number;
  /** tests only: the pacer itself (to observe what is spent) */
  quota?: QuotaPacer;
  /** tests only: a read's and a send's deadlines */
  readTimeoutMs?: number;
  sendTimeoutMs?: number;
}


interface IncomingResource {
  metadata: GmailMessage;
  parsed: ParsedMessage;
  promoted: boolean;
  release(): void;
}


/** The Gmail REST client (sync, history, labels, send) over any token source: no Node APIs. */
/** A search box query from validated values: a quote in a value can't end its phrase. */
export function gmailQuery(query: ProviderQuery, before: number): string {
  const quoted = (value: string) => `"${value.replace(/"/g, " ").trim()}"`;
  const parts = query.terms.map(quoted);
  for (const group of query.anyOf ?? []) parts.push(`{${group.map(quoted).join(" ")}}`);
  if (query.from) parts.push(`from:${quoted(query.from)}`);
  if (query.to) parts.push(`to:${quoted(query.to)}`);
  if (query.subject) parts.push(`subject:${quoted(query.subject)}`);
  if (query.hasAttachment) parts.push("has:attachment");
  if (query.after !== undefined) parts.push(`after:${Math.floor(query.after / 1000)}`);
  parts.push(`before:${Math.ceil(Math.min(before, query.before ?? before) / 1000)}`);
  return parts.join(" ");
}

export function createGmailApiProvider(ctx: ProviderContext, options: GmailApiOptions): MailProvider {
  const ep = { ...GOOGLE_ENDPOINTS, ...options.endpoints };
  const netFetch = ctx.fetch;
  const store = ctx.store;
  const accountId = ctx.account.id;
  const yieldPage = () => ctx.yield?.() ?? new Promise<void>((resolve) => setTimeout(resolve, 0));
  const tokens = options.tokens;
  // one budget per account: Google's quota is the user's, shared by every call of every sync
  const quota = options.quota ?? createQuotaPacer({ perSecond: options.unitsPerSecond ?? Infinity });

  /** reads in flight listen here: reset() aborts them all at once (a send never does) */
  let reads = new AbortController();
  let envelopeDecoder: InstanceType<typeof TextDecoder> | undefined;

  async function incomingResponse(response: Response, expectedId: string, deadline: RequestDeadline, preparation?: AbortSignal, admission?: MailAdmission): Promise<IncomingResource> {
    let body: IncomingBody | undefined;
    try {
      body = await readIncomingBody(response, {
        signal: deadline.signal, limit: INCOMING_GMAIL_WIRE_BYTES,
        async promote(signal) {
          const resume = deadline.pause();
          try {
            if (!ctx.incoming?.promote) throw new IncomingProcessingError("worker-unavailable");
            return await ctx.incoming.promote(accountId, signal, undefined, admission);
          } finally { resume(); }
        },
      });
      deadline.stopClock();
      preparation?.throwIfAborted();
      if (body.bytes <= 65536) {
        const m = readMessage(JSON.parse((envelopeDecoder ??= new TextDecoder("utf-8", { fatal: true })).decode(body.chunks[0])) as unknown, expectedId, true);
        await validateRaw(m.raw!);
        const bytes = fromBase64url(m.raw!);
        if (inlineCandidate(bytes)) {
          deadline.signal.throwIfAborted();
          const parsed = await parseRaw(bytes);
          return { metadata: m, parsed, promoted: false, release: body.release };
        }
      }
      await body.promote();
      preparation?.throwIfAborted();
      if (!ctx.incomingProcessor) throw new IncomingProcessingError("worker-unavailable");
      const result = await ctx.incomingProcessor.run({ kind: "gmail", expectedId, bodyFormat: "parts", chunks: body.chunks }, deadline.signal);
      if (result.kind !== "gmail") throw new IncomingProcessingError("worker-fault");
      return { metadata: result.metadata, parsed: result.message, promoted: true, release: body.release };
    } catch (error) { body?.release(); throw error; }
  }

  /**
   * Plan 272: a message's source, read bounded as incoming mail is (its large-read permit past the first 256 KB) and
   * decoded a slice at a time on this loop: nothing is parsed, so nothing goes to the worker.
   */
  async function originalResponse(response: Response, expectedId: string, deadline: RequestDeadline, preparation?: AbortSignal, admission?: MailAdmission): Promise<Uint8Array> {
    const body = await readIncomingBody(response, {
      signal: deadline.signal, limit: INCOMING_GMAIL_WIRE_BYTES,
      async promote(signal) {
        const resume = deadline.pause();
        try {
          if (!ctx.incoming?.promote) return () => {};
          return await ctx.incoming.promote(accountId, signal, undefined, admission);
        } finally { resume(); }
      },
    });
    try {
      deadline.stopClock();
      preparation?.throwIfAborted();
      return await decodeGmailRaw(body.chunks, expectedId, async () => { await yieldPage(); deadline.signal.throwIfAborted(); preparation?.throwIfAborted(); });
    } finally { body.release(); }
  }

  function discard(response: Response) {
    if (!ctx.requests) { cancelResponse(response); return; }
    const deadline = deadlineSignal(reads.signal, undefined, options.readTimeoutMs ?? READ_TIMEOUT_MS);
    void readResponseText(response, 65_536, deadline.signal).catch(() => "").finally(() => deadline.done());
  }

  async function api<T>(path: string, init: RequestInit & { ambiguousOnFailure?: boolean; responseMode?: "json" | "void" | "incoming" | "original"; incomingId?: string; readReset?: AbortSignal; preparationSignal?: AbortSignal; httpContext?: HttpRequestContext; requestRun?: RequestRun; proofToken?: string; requestGeneration?: number; admission?: MailAdmission; prepaid?: boolean; checkSender?: () => Promise<void>; beforeSubmission?: () => Promise<void> } = {}, retried = false): Promise<T> {
    const { ambiguousOnFailure, responseMode = "json", incomingId, readReset, preparationSignal, httpContext, requestRun, proofToken, requestGeneration, admission, prepaid, checkSender, beforeSubmission, ...request } = init;
    // a path under the Gmail API (plan 258: nothing else goes through here since Photos from Google left)
    const context = httpContext ?? { endpoint: "gmail-api", purpose: "mail" } as const;
    ctx.requests?.check(context, admission);
    const generation = requestGeneration ?? ctx.requests?.generation();
    preparationSignal?.throwIfAborted();
    // The lookup can renew the grant. Take the POST's token afterwards, including on its one retry.
    if (checkSender) await checkSender();
    const token = proofToken ?? (preparationSignal ? await untilAborted(tokens.get(requestRun, admission), preparationSignal) : await tokens.get(requestRun, admission));
    let profile: unknown;
    if (ctx.requests && !proofToken) {
      try {
        await ctx.requests.prove(async () => {
          profile = await api<unknown>("/profile", { proofToken: token, requestRun, requestGeneration: generation, signal: request.signal, readReset, preparationSignal, admission, httpContext: { endpoint: "gmail-api", purpose: "identity-proof" } }, retried);
          readBaseline(profile);
          if (!isRecord(profile) || typeof profile.emailAddress !== "string" || profile.emailAddress.length > 254 || !isValidEmail(profile.emailAddress) || /[\s\p{Cc}]/u.test(profile.emailAddress)) throw invalidResponse();
          return profile.emailAddress;
        }, admission);
      } catch (error) {
        if (error instanceof ProofTokenExpired && !retried) return api<T>(path, init, true);
        throw error;
      }
      if (profile !== undefined && path === "/profile") return profile as T;
    }
    preparationSignal?.throwIfAborted();
    // plan 321 §5: the last moment's check, right before this very request leaves (a 401's retry asks again: the fresh
    // token may come after this Mac stopped being a forward's home). A refusal is the caller's, never a network failure.
    await beforeSubmission?.();
    const sending = Boolean(ambiguousOnFailure);
    // Plan 20: a read on a socket a network change killed fails fast, by its deadline or by reset(), and
    // the sync goes again on a fresh one. A send isn't reset and has a long deadline; its failure is ambiguous.
    const deadline = deadlineSignal(sending ? NEVER : (readReset ?? reads.signal), request.signal ?? undefined, sending ? (options.sendTimeoutMs ?? SEND_TIMEOUT_MS) : (options.readTimeoutMs ?? READ_TIMEOUT_MS));
    const failed = (e: unknown) => {
      if (e instanceof RequestNotDispatchedError) return e;
      const detail = L("errors.gmail.requestOffline");
      // a send that never connected (offline, DNS, refused) never left: it waits for the network like a read
      if (sending) return failedBeforeRequest(e) ? ProviderError.network(detail) : new ProviderError(detail, false, true);
      return isFetchNetworkFailure(e) ? ProviderError.network(detail) : new ProviderError(detail, true);
    };
    try {
      let res: Response;
      let httpResponse: HttpResponseEvidence | undefined;
      let nativeStatus: number | undefined;
      let settleForbidden: ((kind: "quota" | "policy" | "none", policyError?: ProviderError) => Promise<void>) | undefined;
      try {
        deadline.signal.throwIfAborted();
        // Gmail's per-user quota, paced just before the request leaves; a send the user asked for
        // counts but never waits, a full download paid before taking its read slot (fetchFull)
        const units = context.endpoint === "gmail-api" && !prepaid && !quota.unpaced ? gmailUnits(path, request.method) : 0;
        if (units && sending) quota.charge(units);
        else if (units) {
          // a pass that gave up (a sibling failed, the caller left) doesn't send its paced siblings
          await quota.spend(units, preparationSignal ? AbortSignal.any([deadline.signal, preparationSignal]) : deadline.signal);
          preparationSignal?.throwIfAborted();
        }
        const url = `${ep.api}${path}`;
        const wire = { ...request, signal: deadline.signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...request.headers } };
        const responsePromise = ctx.requests ? ctx.requests.request({ request: context, admission, run: sending && requestRun ? { markDispatched() { requestRun.markDispatched(); requestRun.markSubmissionDispatched?.(); } } : requestRun, generation, onForbidden: (settle) => {
          if (deadline.signal.aborted) void settle("none");
          else settleForbidden = settle;
        }, onHeaders: (status, evidence) => { nativeStatus = status; httpResponse = evidence; } }, url, wire) : netFetch(url, wire);
        res = await untilAborted(responsePromise.then((response) => {
          if (deadline.signal.aborted) { cancelResponse(response); throw deadline.signal.reason; }
          if (!response.ok && !httpResponse) httpResponse = captureHttpResponseEvidence(response, context, Date.now());
          return response;
        }), deadline.signal);
      } catch (e) {
        if (nativeStatus === 429) throw new GmailApiError(path, 429, true, false, undefined, httpResponse);
        await settleForbidden?.("none");
        throw failed(e);
      }
      if (res.status === 401) {
        discard(res);
        deadline.done();
        tokens.invalidate(token);
        if (proofToken) {
          if (retried) {
            const error = new ProviderAuthError(L("errors.gmail.revoked"), httpResponse);
            await ctx.tokenResult?.(generation ?? 0, error);
            throw error;
          }
          throw new ProofTokenExpired();
        }
        // a fresh token refused as well: the grant is gone, the user signs in again (ops wait for it)
        if (retried) {
            const error = new ProviderAuthError(L("errors.gmail.revoked"), httpResponse);
            await ctx.tokenResult?.(generation ?? 0, error);
            throw error;
          }
        return await api<T>(path, { ...init, prepaid: false }, true);
      }
      if (!res.ok) {
        const text = await readResponseText(res, 65_536, deadline.signal).catch(() => "");
        const quota = res.status === 403 && isRateLimit(text);
        const reason = res.status === 403 ? googleFailureReason(text) : undefined;
        // plan 184: a token without mail's scope is a grant to renew (Google: the token lacks the scope): a sign-in,
        // never a policy pause. Mail only, and quota keeps precedence. The
        // refusal holds the account before the forbidden ticket admits another request.
        if (reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" && !quota && context.endpoint === "gmail-api") {
          const error = new ProviderAuthError(L("errors.gmail.permissionRequired"), httpResponse);
          await ctx.tokenResult?.(generation ?? 0, error);
          await settleForbidden?.("none");
          throw error;
        }
        const retryable = res.status === 429 || res.status >= 500 || quota;
        const failure = new GmailApiError(path, res.status, retryable, Boolean(sending && res.status >= 500), reason, httpResponse);
        failure.googleReason = googleReasonOf(text);
        await settleForbidden?.(deadline.signal.aborted ? "none" : quota ? "quota" : reason ? "policy" : "none", reason && !quota ? failure : undefined);
        throw failure;
      }
      if (responseMode === "void") {
        discard(res);
        return undefined as T;
      }
      try {
        if (responseMode === "incoming") return await incomingResponse(res, incomingId!, deadline, preparationSignal, admission) as T;
        if (responseMode === "original") return await originalResponse(res, incomingId!, deadline, preparationSignal, admission) as T;
        if (path === "/profile" || path === "/messages/send") return JSON.parse(await readResponseText(res, 65_536, deadline.signal, yieldPage)) as T;
        if (path === "/labels") return JSON.parse(await readResponseText(res, LABELS_BYTES, deadline.signal, yieldPage)) as T;
        // plan 351: every address's signature, each at most 10,000 characters by Gmail's own limit
        if (path === IDENTITIES) return JSON.parse(await readResponseText(res, 256 * 1024, deadline.signal, yieldPage)) as T;
        if (path === "/settings/sendAs") return JSON.parse(await readResponseText(res, SEND_AS_BYTES, deadline.signal, yieldPage)) as T;
        if (path.startsWith("/history?") || path.startsWith("/messages?")) return JSON.parse(await readResponseText(res, HISTORY_BYTES, deadline.signal, yieldPage)) as T;
        if (path.startsWith("/messages/") && path.endsWith("?format=minimal")) return JSON.parse(await readResponseText(res, 65_536, deadline.signal, yieldPage)) as T;
        // plan 267: a few named headers, read within a bound (a message refused for its huge headers is the reason to ask)
        if (path.startsWith("/messages/") && path.includes("?format=metadata&")) return JSON.parse(await readResponseText(res, 65_536, deadline.signal, yieldPage)) as T;
        return await untilAborted(res.json(), deadline.signal) as T;
      } catch (e) {
        if (path.startsWith("/history?") && e instanceof ResponseBodyLimitError) throw new HistoryOverflow();
        if (!sending && responseMode === "json" && e instanceof ResponseBodyLimitError && path.startsWith("/messages")) throw new ProviderError(L("errors.gmail.invalidResponse"), false);
        if ((responseMode === "incoming" || responseMode === "original") && (e instanceof IncomingProcessingError || e instanceof ResponseBodyLimitError)) throw processingError(e, invalidResponse);
        // The request was accepted; a send whose answer can't be read has an unknown outcome (no resend).
        if (sending) throw invalidResponse(true);
        if (!deadline.signal.aborted && !isFetchNetworkFailure(e)) throw invalidResponse();
        // a read whose body stopped coming (the deadline, a reset, a dead socket) is safe to repeat
        await settleForbidden?.("none");
        throw failed(e);
      }
    } finally {
      deadline.done();
    }
  }

  /** plan 102: Gmail's own receive time of what fetchFull reads, while a first sync's listing asks (never a fallback date) */
  let received: Map<string, number> | null = null;

  /**
   * Messages downloaded whole and stored, 50 at a time; those Gmail no longer has are returned. `hold` (plan 265): a
   * message only its own content fails (or whose repair couldn't be recorded) is left unstored and held in
   * `sink.held` while its siblings go on; the caller saves no progress past it and the pass throws it at its end.
   */
  async function fetchFull(ids: string[], sink: SyncPass, hold = false): Promise<Set<string>> {
    ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" });
    const held = hold ? sink.held : undefined;
    const gone = new Set<string>();
    let batch: { message: IncomingMessage; release?: () => void }[] = [];
    let batchBytes = 0;
    let admission = Promise.resolve();
    let admissionBusy = false;
    const flush = async () => {
      if (!batch.length) return;
      sink.check();
      const ready = batch;
      batch = [];
      batchBytes = 0;
      try {
        await sink.ingest(ready.map((entry) => entry.message));
      } finally { for (const entry of ready) entry.release?.(); }
    };
    const enqueue = (message: IncomingMessage, force = false) => {
      sink.check();
      const bytes = retainedIncomingBytes(message);
      let credit = !force ? ctx.incoming?.retainCompleted?.(bytes) : undefined;
      // Credit refusal flushes this producer instead of waiting on another account's partial batch.
      force ||= Boolean(ctx.incoming?.retainCompleted && !credit);
      if (!force && !admissionBusy && batch.length < 49 && batchBytes + bytes < 4 * 1024 * 1024) {
        batch.push({ message, release: credit });
        batchBytes += bytes;
        return;
      }
      // Admission serializes staging without making six producers await an unfilled 50-item batch.
      admissionBusy = true;
      admission = admission.then(async () => {
        sink.check();
        if (force || batchBytes + bytes > 4 * 1024 * 1024) await flush();
        batch.push({ message, release: credit });
        credit = undefined;
        batchBytes += bytes;
        if (force || batch.length >= 50 || batchBytes >= 4 * 1024 * 1024) await flush();
      }).finally(() => { credit?.(); });
      const queued = admission;
      void queued.then(() => { if (admission === queued) admissionBusy = false; }, () => {});
      return admission;
    };
    let failure: { error: unknown } | undefined;
    const pass = new AbortController();
    const reset = reads.signal;
    const resetCanceled = () => pass.abort(reset.reason);
    if (reset.aborted) resetCanceled();
    else reset.addEventListener("abort", resetCanceled, { once: true });
    const canceled = () => pass.abort(sink.signal.reason);
    if (sink.signal.aborted) canceled();
    else sink.signal.addEventListener("abort", canceled, { once: true });
    try {
      await download(ids, async (id) => {
        const check = () => {
          sink.check();
          if (reset.aborted) throw new ProviderError(L("errors.gmail.requestOffline"), true);
          if (failure) throw failure.error;
        };
        let release: (() => void) | undefined;
        let resource: IncomingResource | undefined;
        const locator = { kind: "gmail" as const, providerId: id };
        const repair = await store.repairs?.get(accountId, locator);
        if (repair?.state === "blocked") return;
        try {
          // its quota first, so no shared read slot waits on this account's pace
          if (!quota.unpaced) await quota.spend(gmailUnits(`/messages/${id}?format=raw`), pass.signal);
          release = ctx.incoming ? await ctx.incoming.acquire(accountId, pass.signal, reset) : undefined;
          check();
          let m: GmailMessage;
          try {
            resource = await api<IncomingResource>(`/messages/${id}?format=raw`, { signal: sink.signal, readReset: reset, preparationSignal: pass.signal, responseMode: "incoming", incomingId: id, prepaid: true });
            m = resource.metadata;
          } catch (error) {
            // Enumeration isn't a snapshot: a message may disappear before its download.
            if (error instanceof GmailApiError && error.resource === `/messages/${id}?format=raw` && error.status === 404) { await sink.retireCapture?.(locator); gone.add(id); return; }
            if (error instanceof IncomingCaptureRefusal && sink.blockCapture) {
              check();
              try { await sink.blockCapture(locator, error.reason, repair?.revision ?? 0); }
              catch (refused) {
                // plan 265: a repair the store has no room for (its journal full) holds this message, not its siblings;
                // a conflict, a fence or a store failure is the pass's
                if (!held || !(refused instanceof RpcError && refused.code === "UNAVAILABLE" && refused.i18n?.key === "capture.capacity")) throw refused;
                check(); held.error ??= refused; held.count++; return;
              }
              check(); return;
            }
            if (held && (error instanceof IncomingCaptureRefusal || (error instanceof IncomingResourceError && MESSAGE_FAILURES.has(error.code)))) {
              check(); held.error ??= error; held.count++; return;
            }
            throw error;
          }
          check();
          const parsed = resource.parsed;
          check();
          const labels = m.labelIds ?? [];
          const st = labelState(labels);
          // plan 102: Gmail's receive time, only when it says one (never the fallback above)
          if (received && m.internalDate !== undefined && Number.isSafeInteger(Number(m.internalDate))) received.set(m.id, Number(m.internalDate));
          const admitted = enqueue({
            ...(repair && { repair: { key: repair.key, revision: repair.revision } }),
            accountId,
            providerMsgId: m.id,
            providerThreadId: m.threadId,
            rfcMessageId: parsed.rfcMessageId,
            inReplyTo: parsed.inReplyTo,
            references: parsed.references,
            from: parsed.from,
            replyTo: parsed.replyTo,
            to: parsed.to,
            cc: parsed.cc,
            bcc: parsed.bcc,
            subject: parsed.subject,
            date: Number(m.internalDate ?? parsed.date ?? Date.now()),
            // plan 321 §5: Gmail's receive time, only when it says one (a forward's take-over splits by it)
            ...(m.internalDate !== undefined && Number.isSafeInteger(Number(m.internalDate)) && { receivedAt: Number(m.internalDate) }),
            snippet: "",
            bodyParts: parsed.bodyParts,
            preparedBodyTokens: parsed.preparedBodyTokens,
            bodyText: parsed.text,
            bodyHtml: parsed.html,
            bodyState: parsed.captureUnavailable ? "partial" : "full",
            captureUnavailable: parsed.captureUnavailable,
            listId: parsed.listId,
            bulk: parsed.bulk,
            unsubscribe: parsed.unsubscribe,
            isRead: st.isRead!,
            isStarred: st.isStarred!,
            inInbox: st.inInbox!,
            isSent: st.isSent!,
            isDraft: st.isDraft!,
            isTrash: st.isTrash!,
            isSpam: st.isSpam!,
            hasAttachments: parsed.attachments.length > 0,
            gmailLabels: labels,
            size: m.sizeEstimate ?? 0,
            attachments: parsed.captureUnavailable ? undefined : parsed.attachments,
            // plan 320 §4.7 item 6: a hidden join message, which the stores drop
            ...(parsed.joinHeader !== null && isJoinEnvelope(parsed, ctx.account.email) && { ternoJoin: true as const }),
          }, resource.promoted);
          if (admitted) await admitted;
        } catch (error) {
          failure ??= { error: sink.signal.aborted ? sink.signal.reason : reset.aborted ? new ProviderError(L("errors.gmail.requestOffline"), true) : error };
          pass.abort();
          throw failure.error;
        } finally { resource?.release(); release?.(); }
      });
    } catch (error) {
      failure ??= { error };
    } finally {
      sink.signal.removeEventListener("abort", canceled);
      reset.removeEventListener("abort", resetCanceled);
    }
    let stored = true;
    try { await admission; }
    catch (error) { failure ??= { error }; stored = false; }
    // plan 265: what was downloaded before a sibling failed is stored too (the next pass doesn't read it again), unless
    // storing is what failed, or the pass was cancelled or reset (the checks below throw, the first failure stays)
    try {
      if (stored) {
        sink.check();
        if (reset.aborted) throw new ProviderError(L("errors.gmail.requestOffline"), true);
        await flush();
        sink.check();
        if (reset.aborted) throw new ProviderError(L("errors.gmail.requestOffline"), true);
      }
    } catch (error) {
      failure ??= { error };
    }
    for (const entry of batch) entry.release?.();
    if (failure) throw failure.error;
    return gone;
  }

  /** plan 265: where the flag snapshots' traversal stopped for time, for the next pass (in memory: a launch starts over) */
  let flagPlace: { after: number; through: number } | undefined;

  /**
   * Durable flag snapshots read again (plan 38). Plan 265: at most FLAG_SNAPSHOTS_MS of them before the pass's history
   * (10,000 of them were ~40 minutes at the quota, new mail waiting), then another pass soon (`again()`), which goes
   * on from where this one stopped.
   */
  async function reconcileFlags(sink: SyncPass): Promise<ProviderError | undefined> {
    if (!ctx.flagObservation) return;
    const reset = reads.signal;
    const pass = new AbortController();
    const preparation = AbortSignal.any([sink.signal, reset, pass.signal]);
    let failure: { error: unknown } | undefined, malformed: ProviderError | undefined;
    let after = flagPlace?.after, through = flagPlace?.through;
    const started = Date.now();
    const check = () => {
      sink.check();
      if (reset.aborted) throw new ProviderError(L("errors.gmail.requestOffline"), true);
      if (failure) throw failure.error;
    };
    for (;;) {
      check();
      const page = await store.pendingFlagSnapshots({ limit: 50, ...(after !== undefined && { afterMessageId: after }), ...(through !== undefined && { throughMessageId: through }) });
      through ??= page.throughMessageId;
      if (!page.items.length) { flagPlace = undefined; break; }
      const updates: FlagUpdate[] = [], gone: number[] = [];
      try {
        await download(page.items, async (target) => {
          try {
            check();
            const message = readMessage(await api<unknown>(`/messages/${target.providerMsgId}?format=minimal`, { signal: sink.signal, readReset: reset, preparationSignal: preparation }), target.providerMsgId);
            updates.push({ messageId: target.id, expectedProviderMsgId: target.providerMsgId, flags: labelState(message.labelIds ?? []), gmailLabels: message.labelIds ?? [] });
          } catch (error) {
            if (error instanceof GmailApiError && error.resource === `/messages/${target.providerMsgId}?format=minimal` && error.status === 404) { gone.push(target.id); return; }
            if (error instanceof ProviderError && error.i18n?.key === "errors.gmail.invalidResponse") { malformed ??= error; return; }
            failure ??= { error: sink.signal.aborted ? sink.signal.reason : reset.aborted ? new ProviderError(L("errors.gmail.requestOffline"), true) : error };
            pass.abort(failure.error);
            throw failure.error;
          }
        });
      } catch (error) { failure ??= { error }; }
      sink.check();
      if (reset.aborted) throw new ProviderError(L("errors.gmail.requestOffline"), true);
      if (updates.length) await sink.updateFlags(updates);
      if (gone.length) await sink.removeMessages(gone);
      if (failure) throw failure.error;
      if (!updates.length) await yieldPage();
      if (!page.hasMore) { flagPlace = undefined; break; }
      after = page.items[page.items.length - 1]!.id;
      // out of this pass's share: new mail is read before the rest (10,000 snapshots are ~40 minutes at the quota)
      if (Date.now() - started > FLAG_SNAPSHOTS_MS) { flagPlace = { after, through }; sink.again?.(); break; }
    }
    return malformed;
  }

  async function syncRead(path: string, sink: SyncPass): Promise<unknown> {
    sink.check();
    const value = await api<unknown>(path, { signal: sink.signal, preparationSignal: sink.signal });
    sink.check();
    return value;
  }

  /** plan 101: this pass's backfill progress: every cursor saved carries it (a history or reconciliation save never drops it) */
  let backfillProgress: BackfillProgress | undefined;

  async function saveProgress(sink: SyncPass, value: Cursor | ReconcileCursor) {
    sink.check();
    await ctx.saveCursor(backfillProgress ? { ...value, backfill: backfillProgress } : value, sink.check);
    sink.check();
  }

  /**
   * Plan 101: older mail a widened window asks for, after the pass's own work: the request's span listed newest
   * first (`after:`/`before:`), what isn't stored downloaded (paced like any read, no notices), progress saved a page
   * at a time, at most BACKFILL_CHUNK_MS a pass. During a first sync it waits: that sync already reads the new window.
   */
  async function backfill(sink: SyncPass) {
    const request = sink.backfill;
    if (!request) return;
    const saved = await ctx.loadCursor<unknown>();
    sink.check();
    if (!isRecord(saved) || !historyId(saved.historyId) || Object.hasOwn(saved, "reconciliation")) return;
    const base: Cursor = { historyId: saved.historyId };
    const started = Date.now();
    let progress: BackfillProgress = backfillProgress ?? { since: request.since, until: request.until, pages: 0 };
    const tokens = new Set<string>();
    if (progress.next) tokens.add(progress.next);
    const query = `after:${Math.floor(request.since / 1000)} before:${Math.ceil(request.until / 1000)}`;
    let estimate: number | undefined, oldest: number | undefined;
    for (;;) {
      sink.check();
      // a listing this long starts over rather than claim the span is done (Codex review); what's stored is skipped
      if (progress.pages >= LIST_PAGES_MAX) {
        backfillProgress = { since: request.since, until: request.until, pages: 0 };
        await saveProgress(sink, base);
        sink.backfillMore?.();
        return;
      }
      const q = new URLSearchParams({ q: query, maxResults: "500", includeSpamTrash: "true" });
      if (progress.next) q.set("pageToken", progress.next);
      let page: MessagePage;
      try {
        page = readList(await syncRead(`/messages?${q}`, sink));
      } catch (error) {
        // a continuation Google no longer takes: the listing starts over (what's stored is skipped)
        if (progress.next && error instanceof GmailApiError && error.resource === `/messages?${q}` && (error.status === 400 || error.status === 404)) {
          backfillProgress = { since: request.since, until: request.until, pages: 0 };
          await saveProgress(sink, base);
          sink.backfillMore?.();
          return;
        }
        throw error;
      }
      if (page.nextPageToken !== undefined && (typeof page.nextPageToken !== "string" || page.nextPageToken.length > LIST_TOKEN_MAX)) throw invalidResponse();
      const next = continuation(page.nextPageToken, tokens);
      const ids: string[] = [];
      for (const m of page.messages ?? []) {
        sink.check();
        if (!(await store.messageByProviderId(m.id))) ids.push(m.id);
      }
      // plan 103: where the backfill is (Google's estimate of the span; the oldest date reached)
      if (estimate === undefined && page.resultSizeEstimate !== undefined) estimate = page.resultSizeEstimate;
      const listed = page.messages?.length ?? 0;
      const report = (downloaded: number) => sink.progress?.(progressOf((progress.listed ?? 0) + (listed - ids.length) + downloaded, (progress.listed ?? 0) + listed, estimate, next !== undefined, oldest, request.since));
      const counting: SyncPass = { ...sink, ingest: (messages, o) => { for (const m of messages) if (oldest === undefined || m.date < oldest) oldest = m.date; return sink.ingest(messages, o); } };
      for (let i = 0; i < ids.length; i += 50) {
        // out of this pass's time: this page again next pass (its stored messages skipped then)
        if (Date.now() - started > BACKFILL_CHUNK_MS) { sink.backfillMore?.(); return; }
        sink.check();
        await fetchFull(ids.slice(i, i + 50), counting);
        report(Math.min(i + 50, ids.length));
      }
      if (!ids.length) report(0);
      progress = { since: request.since, until: request.until, pages: progress.pages + 1, listed: (progress.listed ?? 0) + listed, ...(next !== undefined && { next }) };
      if (next === undefined) break;
      backfillProgress = progress;
      await saveProgress(sink, base);
      if (Date.now() - started > BACKFILL_CHUNK_MS) { sink.backfillMore?.(); return; }
      if (!ids.length) await yieldPage();
    }
    // all here: the cursor forgets it, and the request is cleared (unless a wider one came meanwhile)
    backfillProgress = undefined;
    await saveProgress(sink, base);
    await sink.backfillDone?.(request);
  }

  async function restart(sink: SyncPass, completed?: string) {
    await saveProgress(sink, { ...(completed !== undefined && { historyId: completed }), reconciliation: { version: 1, stage: "restart" } });
  }

  /**
   * Plan 102: new mail while a first sync (or any reconciliation) runs, before its next chunk: what history added
   * since it began (or since the last look) and isn't stored yet, downloaded as live mail (it notifies). Plan 227: and
   * what changed on stored messages (your own send, which Gmail may also put in your Inbox; a label changed
   * elsewhere), its labels read again. Deletions and the rest stay the catch-up's at the end, which skips what this
   * stored. History gone, or more than a look reads: new mail is read from now on, the gap is the catch-up's.
   */
  async function peekArrivals(sink: SyncPass, state: Reconciliation, save: (value: Reconciliation) => Promise<void>) {
    const holds = sink.held?.count ?? 0;
    const from = state.peek ?? state.baseline;
    const added = new Set<string>();
    const deleted = new Set<string>();
    // in the order last changed (an id changed again moves to the end)
    const changed = new Set<string>();
    const pages = new Set<string>();
    let pageToken: string | undefined, latest = from, count = 0, references = 0, unplaced = false;
    // (Codex review: never the same dead cursor every chunk; plan 227: nor the same too-long history)
    const lost = async () => {
      const now = readBaseline(await syncRead("/profile", sink));
      if (!earlierHistory(now, from)) await save({ ...state, peek: now, gap: true });
    };
    do {
      if (++count > HISTORY_PAGES) return lost();
      const q = new URLSearchParams({ startHistoryId: from, maxResults: "500" });
      for (const t of ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"]) q.append("historyTypes", t);
      if (pageToken) q.set("pageToken", pageToken);
      let page: HistoryPage;
      try { page = readHistory(await syncRead(`/history?${q}`, sink)); }
      catch (error) {
        if ((error instanceof GmailApiError && error.resource === `/history?${q}` && error.status === 404) || error instanceof HistoryOverflow) return lost();
        throw error;
      }
      references += historyReferences(page);
      if (references > HISTORY_TOTAL_REFS) return lost();
      if (page.nextPageToken !== undefined && !nonempty(page.nextPageToken)) throw invalidResponse();
      if (page.nextPageToken !== undefined && (page.nextPageToken.length > LIST_TOKEN_MAX || pages.has(page.nextPageToken))) return lost();
      pageToken = continuation(page.nextPageToken, pages);
      if (earlierHistory(page.historyId, latest)) throw invalidResponse();
      // plan 260 (Codex critique): a message named without a change type may be an arrival this look can't place; the
      // catch-up then starts from the baseline (and reads it by ID) rather than after it. The look still does the rest.
      if (page.history?.some((h) => untyped(h).length)) unplaced = true;
      for (const h of page.history ?? []) {
        for (const a of h.messagesAdded ?? []) added.add(a.message.id);
        for (const d of h.messagesDeleted ?? []) deleted.add(d.message.id);
        for (const l of [...(h.labelsAdded ?? []), ...(h.labelsRemoved ?? [])]) { changed.delete(l.message.id); changed.add(l.message.id); }
      }
      latest = page.historyId;
      if (pageToken) { await yieldPage(); sink.check(); }
    } while (pageToken);
    const lookup = storedMessage(sink);
    const fresh: string[] = [];
    // plan 227: the labels of stored messages history names, up to the look's share (what's past it is the refresh's
    // and the catch-up's, as before), the latest first. Yours first, before the downloads: what you sent (stored under
    // Gmail's id at once), added now or relabeled later (Gmail put it in your Inbox: Codex review). One deleted in this
    // look is the catch-up's (as is a 404 here), one about to download comes with its labels.
    const yours = new Map<string, number>();
    const others: [string, number][] = [];
    for (const id of [...added].reverse()) {
      if (deleted.has(id)) continue;
      const stored = await lookup(id);
      if (!stored) fresh.push(id);
      else if (yours.size < PEEK_RELABEL) yours.set(id, stored.id);
    }
    const downloading = new Set(fresh);
    const me = ctx.account.email.toLowerCase();
    for (const id of [...changed].reverse()) {
      if (yours.size >= PEEK_RELABEL) break;
      if (yours.has(id) || deleted.has(id) || downloading.has(id)) continue;
      const stored = await lookup(id);
      if (!stored) continue;
      if (stored.fromEmail.toLowerCase() === me) yours.set(id, stored.id);
      else if (others.length < PEEK_RELABEL) others.push([id, stored.id]);
    }
    await relabel([...yours.keys()], sink, async (id) => yours.get(id), () => {});
    fresh.reverse();
    const live: SyncPass = { ...sink, ingest: (messages) => sink.ingest(messages, { live: true }) };
    for (let i = 0; i < fresh.length; i += 50) await fetchFull(fresh.slice(i, i + 50), live, true);
    const rest = new Map(others.slice(0, PEEK_RELABEL - yours.size));
    await relabel([...rest.keys()], sink, async (id) => rest.get(id), () => {});
    // plan 265: a message held back stays the next look's (the first sync goes on; the pass says why at its end)
    if ((sink.held?.count ?? 0) !== holds) return;
    if (latest !== from || (unplaced && !state.gap)) await save({ ...state, peek: latest, ...(unplaced && { gap: true }) });
  }

  /** The stored message a Gmail id names, yielding every 50 lookups. */
  function storedMessage(sink: SyncPass): (id: string) => Promise<{ id: number; fromEmail: string } | null> {
    let examined = 0;
    return async (id) => {
      if (++examined % 50 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sink.check();
      return store.messageByProviderId(id);
    };
  }

  /**
   * Stored messages' labels read again (`format=minimal`), 50 at a time, and applied as an observation. `known` finds
   * each one's local id (none: skipped); `gone` hears of one Gmail no longer has (404).
   */
  async function relabel(gids: readonly string[], sink: SyncPass, known: (gid: string) => Promise<number | undefined>, gone: (gid: string) => void) {
    for (let i = 0; i < gids.length; i += 50) {
      const updates: FlagUpdate[] = [];
      await download(gids.slice(i, i + 50), async (gid) => {
        const local = await known(gid);
        if (!local) return;
        try {
          const m = readMessage(await syncRead(`/messages/${gid}?format=minimal`, sink), gid);
          updates.push({ messageId: local, expectedProviderMsgId: gid, flags: labelState(m.labelIds ?? []), gmailLabels: m.labelIds ?? [] });
        } catch (e) {
          if (e instanceof GmailApiError && e.resource === `/messages/${gid}?format=minimal` && e.status === 404) gone(gid);
          else throw e;
        }
      });
      sink.check();
      if (updates.length) await sink.updateFlags(updates);
    }
  }

  /** the reconciliation a catch-up follows, as it ended (plan 104: an overflowing catch-up reads its flags again) */
  let lastReconciliation: Reconciliation | undefined;

  /** A first sync (or another reconciliation) a chunk at a time; undefined: more remains (another pass soon). */
  async function fullSync(sink: SyncPass, completed?: string, resume?: Reconciliation): Promise<Cursor | undefined> {
    let state: Reconciliation;
    const save = async (value: Reconciliation) => {
      await saveProgress(sink, { ...(completed !== undefined && { historyId: completed }), reconciliation: value });
      state = value;
    };
    const started = Date.now();
    let oldest: number | undefined;
    // out of this pass's time: the next pass (a second later) reads new mail, then goes on from here
    const pause = () => { sink.again?.(); return undefined; };
    if (resume) {
      state = resume;
      // plan 102: new mail first, then the next chunk
      await peekArrivals(sink, state, save);
    } else {
      const baseline = readBaseline(await syncRead("/profile", sink));
      if (completed && earlierHistory(baseline, completed)) throw invalidResponse();
      // plan 104: always the account's window, a recovery too (all mail took days under the quota, and overflowed again)
      state = { version: 1, email: ctx.account.email, intent: windowIntent(sink), after: Math.floor(sink.windowStart / 1000), baseline, stage: "enumerate", pages: 0, startedAt: Date.now() };
      await save(state);
    }
    const pages = new Set<string>();
    if (state.next) pages.add(state.next);
    while (state.stage === "enumerate") {
      const current = state;
      if (current.pages >= LIST_PAGES_MAX) { await restart(sink, completed); throw invalidResponse(); }
      const q = new URLSearchParams({ ...(current.after > 0 && { q: `after:${current.after}` }), maxResults: "500", includeSpamTrash: "true" });
      if (current.next) q.set("pageToken", current.next);
      let page: MessagePage;
      try {
        page = readList(await syncRead(`/messages?${q}`, sink));
      } catch (error) {
        // Only this list resource can invalidate its continuation, never a message GET or token exchange.
        if (current.next && error instanceof GmailApiError && error.resource === `/messages?${q}` && (error.status === 400 || error.status === 404)) {
          await restart(sink, completed);
          throw invalidResponse();
        }
        throw error;
      }
      let next: string | undefined;
      try {
        if (page.nextPageToken !== undefined && (typeof page.nextPageToken !== "string" || page.nextPageToken.length > LIST_TOKEN_MAX)) throw invalidResponse();
        next = continuation(page.nextPageToken, pages);
      } catch (error) { await restart(sink, completed); throw error; }
      const ids: string[] = [];
      for (const m of page.messages ?? []) {
        sink.check();
        if (!(await store.messageByProviderId(m.id))) ids.push(m.id);
      }
      // a long download ahead (a first sync of a large mailbox takes hours under Gmail's quota): the labels first,
      // so the account's folders show now rather than after the pass (the core reads them after it as usual)
      if (catalog === null && !earlyTried && ids.length > EARLY_LABELS_AFTER) await earlyLabels(sink);
      // plan 102 (Codex review): a message the listing finds that was received after this sync began is new mail (it
      // notifies), as the look at history would have said had it come a moment earlier
      // plan 103: the listing's size, once (Google's estimate); the oldest date reached, for "days left"
      if (state.estimate === undefined && page.resultSizeEstimate !== undefined) state = { ...state, estimate: page.resultSizeEstimate };
      const listed = page.messages?.length ?? 0;
      const report = (downloaded: number) => sink.progress?.(progressOf((current.listed ?? 0) + (listed - ids.length) + downloaded, (current.listed ?? 0) + listed, state.estimate, next !== undefined, oldest, current.after > 0 ? current.after * 1000 : undefined));
      const since = state.startedAt;
      const isNew = (m: IncomingMessage) => since !== undefined && (received?.get(m.providerMsgId!) ?? -1) >= since;
      const listing: SyncPass = { ...sink, ingest: async (messages, o) => {
        for (const m of messages) if (oldest === undefined || m.date < oldest) oldest = m.date;
        if (since === undefined) return sink.ingest(messages, o);
        const fresh = messages.filter(isNew), old = messages.filter((m) => !isNew(m));
        for (const m of messages) received?.delete(m.providerMsgId!);
        if (old.length) await sink.ingest(old, o);
        if (fresh.length) await sink.ingest(fresh, { live: true });
      } };
      for (let i = 0; i < ids.length; i += 50) {
        sink.check();
        received = since === undefined ? null : new Map();
        try { await fetchFull(ids.slice(i, i + 50), listing); } finally { received = null; }
        report(Math.min(i + 50, ids.length));
        // out of this pass's time (Codex review: a page is minutes under the quota): this page again next pass,
        // its stored messages skipped then
        if (i + 50 < ids.length && Date.now() - started > FIRST_SYNC_CHUNK_MS) return pause();
      }
      if (!ids.length) report(0);
      // All effects precede this independent durable command. A rejected write is resolved by reopening.
      await save({ ...current, ...(state.estimate !== undefined && { estimate: state.estimate }), listed: (current.listed ?? 0) + listed, stage: next ? "enumerate" : "refresh", next, pages: current.pages + 1 });
      if (Date.now() - started > FIRST_SYNC_CHUNK_MS) return pause();
      if (!ids.length) await yieldPage();
    }
    if (state.stage === "refresh") {
      sink.check();
      // plan 104: as the refresh begins, the new mail so far is read, and the catch-up will start from there
      // only a long one (minutes of history to replay from its baseline); a short one keeps its baseline as before
      if (state.refreshAfter === undefined && state.refreshFrom === undefined && !state.gap && state.startedAt !== undefined && Date.now() - state.startedAt > LONG_SYNC_MS) {
        await peekArrivals(sink, state, save);
        if (!state.gap) await save({ ...state, refreshFrom: state.peek ?? state.baseline });
      }
      // plan 103: everything is here; what's left is reading the flags again
      sink.progress?.({ finishing: true, unit: "messages", ...(state.estimate !== undefined && { done: state.estimate, total: state.estimate }) });
      while (state.stage === "refresh") {
        sink.check();
        const page = await store.syncedMessagePage(state.refreshAfter);
        sink.check();
        if (page.next === undefined) break;
        if (!nonempty(page.next) || page.next.length > LIST_TOKEN_MAX || page.next <= (state.refreshAfter ?? "") || page.items.length > 50) throw invalidResponse();
        // every stored message's flags read again: a full page means more follow (minutes under Gmail's quota), so the labels first
        if (catalog === null && !earlyTried && page.items.length >= 50) await earlyLabels(sink);
        const updates: FlagUpdate[] = [], gone: number[] = [];
        await download(page.items, async (m) => {
          try {
            const full = readMessage(await syncRead(`/messages/${m.providerMsgId}?format=minimal`, sink), m.providerMsgId);
            updates.push({ messageId: m.id, expectedProviderMsgId: m.providerMsgId, flags: labelState(full.labelIds ?? []), gmailLabels: full.labelIds ?? [] });
          } catch (e) {
            if (e instanceof GmailApiError && e.resource === `/messages/${m.providerMsgId}?format=minimal` && e.status === 404) gone.push(m.id);
            else throw e;
          }
        });
        sink.check();
        if (updates.length) await sink.updateFlags(updates);
        sink.check();
        if (gone.length) await sink.removeMessages(gone);
        await save({ ...state, refreshAfter: page.next });
        if (Date.now() - started > FIRST_SYNC_CHUNK_MS) return pause();
        if (!updates.length) await yieldPage();
      }
      await save({ ...state, stage: "catchup" });
    }
    lastReconciliation = state;
    return { historyId: state.refreshFrom ?? state.baseline };
  }

  /**
   * Plan 176: a quick check: history since the cursor and nothing else (one /history read when nothing is new). A
   * first sync or catch-up under way, or history that expired or overflowed, is the ordinary pass's: asked for, then left.
   */
  async function quickPass(sink: SyncPass) {
    const cursor = await ctx.loadCursor<unknown>();
    sink.check();
    // the cursor's backfill progress rides along on the save, as in every pass (never dropped)
    backfillProgress = sink.backfill && isRecord(cursor) ? readBackfill(cursor.backfill, sink.backfill) : undefined;
    const completed = isRecord(cursor) && historyId(cursor.historyId) ? cursor.historyId : undefined;
    if (completed === undefined || Object.hasOwn(cursor as object, "reconciliation")) return void sink.again?.();
    try { await incremental(sink, { historyId: completed }); }
    catch (error) {
      if (error instanceof ExpiredHistory || error instanceof HistoryOverflow) return void sink.again?.();
      throw error;
    }
    if (sink.held?.error !== undefined) throw sink.held.error;
  }

  /** What history says changed after a position: each kind in history's order, and the position it reaches. */
  interface HistoryChanges { added: string[]; changed: string[]; deleted: string[]; untyped: string[]; latest: string; references: number }

  /**
   * History after `from`, every page: gone (404) is ExpiredHistory, longer than a pass reads (pages, references, a
   * repeated continuation) is HistoryOverflow.
   */
  async function historySince(from: string, sink: SyncPass): Promise<HistoryChanges> {
    const changes: HistoryChanges = { added: [], changed: [], deleted: [], untyped: [], latest: from, references: 0 };
    let pageToken: string | undefined;
    const pages = new Set<string>();
    let pageCount = 0;
    do {
      if (++pageCount > HISTORY_PAGES) throw new HistoryOverflow();
      const q = new URLSearchParams({ startHistoryId: from, maxResults: "500" });
      for (const t of ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"]) q.append("historyTypes", t);
      if (pageToken) q.set("pageToken", pageToken);
      const page = readHistory(await syncRead(`/history?${q}`, sink).catch((error: unknown) => {
        if (error instanceof GmailApiError && error.resource === `/history?${q}` && error.status === 404) throw new ExpiredHistory();
        throw error;
      }));
      changes.references += historyReferences(page);
      if (changes.references > HISTORY_TOTAL_REFS) throw new HistoryOverflow();
      if (page.nextPageToken !== undefined && !nonempty(page.nextPageToken)) throw invalidResponse();
      if (page.nextPageToken !== undefined && (page.nextPageToken.length > LIST_TOKEN_MAX || pages.has(page.nextPageToken))) throw new HistoryOverflow();
      pageToken = continuation(page.nextPageToken, pages);
      if (earlierHistory(page.historyId, changes.latest)) throw invalidResponse();
      for (const h of page.history ?? []) {
        for (const a of h.messagesAdded ?? []) changes.added.push(a.message.id);
        for (const d of h.messagesDeleted ?? []) changes.deleted.push(d.message.id);
        for (const l of h.labelsAdded ?? []) changes.changed.push(l.message.id);
        for (const l of h.labelsRemoved ?? []) changes.changed.push(l.message.id);
        // plan 260: messages a record names without saying how they changed; read by ID (Google's sync guide: only
        // the labels might change, so labels and existence are all there is to read), never a reason to reconcile
        changes.untyped.push(...untyped(h));
      }
      changes.latest = page.historyId;
      if (pageToken) { await new Promise<void>((resolve) => setTimeout(resolve, 0)); sink.check(); }
    } while (pageToken);
    return changes;
  }

  /**
   * History since the cursor applied: additions (live mail, the newest first), summary-only messages, labels read
   * again, then deletions; the cursor saved once all of it is. Plan 265: in steps of at most 50, and every
   * ARRIVALS_EVERY_MS between steps history is read again from where the pass got to and merged (new mail is taken
   * next), so a long catch-up never keeps what arrives during it waiting for the whole pass.
   */
  async function incremental(sink: SyncPass, cursor: Cursor) {
    const holds = sink.held?.count ?? 0;
    const first = await historySince(cursor.historyId, sink);
    let latest = first.latest, merged = first.references, looking = true, lookedAt = Date.now();
    const lookup = storedMessage(sink);
    const known = async (id: string) => (await lookup(id))?.id;
    const deleted = new Set<string>();
    // additions in history's order, taken from the end (the newest first); every one ever queued, never queued twice
    const arrivals: string[] = [], added = new Set<string>();
    // summary-only ids and labels to read, in order; an id waits once (a look that names it again after it was read
    // queues it again: it changed since)
    const summary: string[] = [], summaryWaiting = new Set<string>();
    const rereads: string[] = [], rereadWaiting = new Set<string>();
    let summaryAt = 0, rereadAt = 0;
    const reread = (id: string) => { if (!rereadWaiting.has(id)) { rereadWaiting.add(id); rereads.push(id); } };
    // Authoritative deletions release bounded repair capacity before new capture admissions (each once: a reread's 404
    // joins `deleted` without retiring, a look's deletion of it then still frees its row: Codex code review)
    const retiredIds = new Set<string>();
    let retired = 0;
    const merge = async (changes: HistoryChanges) => {
      for (const gid of changes.deleted) {
        deleted.add(gid);
        if (retiredIds.has(gid)) continue;
        retiredIds.add(gid);
        if (++retired % 50 === 0) { await new Promise<void>((resolve) => setTimeout(resolve, 0)); sink.check(); }
        const locator = { kind: "gmail" as const, providerId: gid };
        if (await store.repairs?.get(accountId, locator)) await sink.retireCapture?.(locator);
      }
      for (const id of changes.added) if (!added.has(id)) { added.add(id); arrivals.push(id); }
      for (const id of changes.untyped) if (!summaryWaiting.has(id)) { summaryWaiting.add(id); summary.push(id); }
      for (const id of changes.changed) reread(id);
    };
    await merge(first);
    // plan 265: new history merged between steps; gone or too long, the pass stops looking (its cursor then is the
    // position merged last, what the look named is the next pass's); a look past twice a pass's references is left
    // whole for the next pass, and looking stops
    const look = async () => {
      if (!looking || Date.now() - lookedAt < ARRIVALS_EVERY_MS) return;
      let more: HistoryChanges;
      try { more = await historySince(latest, sink); }
      catch (error) {
        if (error instanceof ExpiredHistory || error instanceof HistoryOverflow) { looking = false; return; }
        throw error;
      }
      lookedAt = Date.now();
      if (merged + more.references > 2 * HISTORY_TOTAL_REFS) { looking = false; return; }
      merged += more.references;
      await merge(more);
      latest = more.latest;
    };
    // plan 41: what history added since the cursor is live mail (a full sync and the attachment re-fetch aren't)
    const live: SyncPass = { ...sink, ingest: (messages) => sink.ingest(messages, { live: true }) };
    // a step looks at most 500 candidates (already stored ones too), so a replay of stored mail still looks between steps
    const nextArrivals = async () => {
      const ids: string[] = [];
      let visited = 0;
      while (ids.length < 50 && visited < 500 && arrivals.length) {
        visited++;
        const id = arrivals.pop()!;
        if (!deleted.has(id) && !(await known(id))) ids.push(id);
      }
      return { ids, visited };
    };
    // plan 260: a summary-only message held here is relabelled (a 404 removes it); one not held comes in whole as a
    // reconciliation would have brought it: within the account's window, and not live (only a typed addition says new)
    const summaryStep = async () => {
      let unheld: string[] = [];
      for (const id of summary.slice(summaryAt, summaryAt + 50)) {
        summaryAt++;
        summaryWaiting.delete(id);
        if (deleted.has(id)) continue;
        if (await known(id)) reread(id);
        else if (!added.has(id)) unheld.push(id);
      }
      // (Codex code review) the window by Gmail's own date, read before any download: old mail is never captured, nor
      // left a capture repair; no date said, it's taken (as a listing that can't place it would have)
      if (sink.windowStart > 0 && unheld.length) {
        const old = new Set<string>();
        await download(unheld, async (gid) => {
          try {
            const m = await syncRead(`/messages/${gid}?format=minimal`, sink);
            const at = isRecord(m) && typeof m.internalDate === "string" && /^\d+$/.test(m.internalDate) ? Number(m.internalDate) : undefined;
            if (at !== undefined && at < sink.windowStart) old.add(gid);
          } catch (e) {
            if (e instanceof GmailApiError && e.resource === `/messages/${gid}?format=minimal` && e.status === 404) old.add(gid);
            else throw e;
          }
        });
        sink.check();
        unheld = unheld.filter((gid) => !old.has(gid));
      }
      if (unheld.length) await fetchFull(unheld, sink, true);
    };
    const rereadStep = async () => {
      const gids: string[] = [];
      for (const id of rereads.slice(rereadAt, rereadAt + 50)) {
        rereadAt++;
        rereadWaiting.delete(id);
        if (!deleted.has(id)) gids.push(id);
      }
      await relabel(gids, sink, known, (gid) => deleted.add(gid));
      sink.check();
    };
    for (;;) {
      const { ids, visited } = await nextArrivals();
      if (ids.length) await fetchFull(ids, live, true);
      // (a step that met only stored additions is a step too: a look next)
      else if (!visited) {
        if (summaryAt < summary.length) await summaryStep();
        else if (rereadAt < rereads.length) await rereadStep();
        else break;
      }
      await look();
    }
    let removals: number[] = [];
    for (const gid of deleted) {
      const locator = { kind: "gmail" as const, providerId: gid };
      if (await store.repairs?.get(accountId, locator)) await sink.retireCapture?.(locator);
      const id = await known(gid);
      if (id !== undefined) removals.push(id);
      if (removals.length === 50) { sink.check(); await sink.removeMessages(removals); removals = []; }
    }
    sink.check();
    if (removals.length) await sink.removeMessages(removals);
    // plan 265: a message held back (left unstored) keeps the cursor before it; the pass says why at its end
    if ((sink.held?.count ?? 0) !== holds) return;
    await saveProgress(sink, { historyId: latest });
  }

  /** plan 68: what /labels said last (in memory: once a launch, then only when it may have changed); a label met that it lacks */
  let catalog: { at: number; known: Set<string> } | null = null;
  let unknownLabel = false;
  /** the early read is tried once per provider: a failure waits for the core's read after the pass (Codex review) */
  let earlyTried = false;

  async function readFolders(sink: Pick<SyncSink, "setFolders" | "signal">) {
    const labels = readLabels(await api<unknown>("/labels", { signal: sink.signal, preparationSignal: sink.signal }));
    // the cache moves only once the list is stored: a failed write is tried again on the next pass (Codex R4)
    await sink.setFolders?.(labelFolders(labels));
    catalog = { at: Date.now(), known: new Set(labels.map((l) => l.id)) };
    unknownLabel = false;
  }

  /**
   * Plan 107: a label change on the raw catalog: every user label's exact name (hidden ones too), checked before the
   * first request. Each request in turn; one that fails midway stops the rest, and /labels is read again so what's
   * stored is what's true, with what didn't happen said.
   */
  async function labelChange<T extends { id: string }>(name: string | undefined, plan: (labels: GmailLabel[]) => T[], run: (step: T) => Promise<void>, partial: (done: number, total: number, failed: T, reason: string) => ProviderError): Promise<{ folders: ProviderFolder[]; done: T[]; partial?: ProviderError }> {
    // whatever happens, the next pass reads /labels: what this change reads last isn't stored yet, and a failed
    // write of it must not leave the stored list taken for fresh (Codex code review round 23 #3)
    catalog = null;
    const steps = plan(readLabels(await api<unknown>("/labels")));
    const done: T[] = [];
    let failure: ProviderError | undefined;
    for (const step of steps) {
      try {
        await run(step);
      } catch (error) {
        if (!done.length) throw labelRefusal(error, name);
        // what's true is read below (if that fails too, the next pass reads it)
        failure = partial(done.length, steps.length, step, labelReason(error));
        break;
      }
      done.push(step);
    }
    const labels = readLabels(await api<unknown>("/labels"));
    return { folders: labelFolders(labels), done, ...(failure && { partial: failure }) };
  }

  /** The labels early, during a long pass; only a pause or a sign-in matters now, any other failure waits for the core's read after it. */
  async function earlyLabels(sink: SyncPass) {
    earlyTried = true;
    try { await readFolders(sink); }
    catch (error) {
      if (error instanceof ProviderAuthError || error instanceof ProviderCooldownError || sink.signal.aborted || !(error instanceof ProviderError) || (error instanceof GmailApiError && (error.status === 429 || (error.status === 403 && error.retryable)))) throw error;
    }
  }

  async function captureAttachments(sink: SyncPass) {
    if (sink.signal.aborted) return;
    const pending = await store.pendingAttachmentBodies(50);
    if (!pending.length || sink.signal.aborted) return;
    const missing = await fetchFull(pending.map((m) => m.providerMsgId), sink);
    if (sink.signal.aborted) return;
    const gone = pending.filter((m) => missing.has(m.providerMsgId)).map((m) => m.id);
    if (gone.length) await sink.removeMessages(gone);
  }

  return {
    flagSnapshots: true,
    mailPush: {
      async renew({ topic, signal }) {
        if (!topic || !/^projects\/[a-z0-9-]+\/topics\/terno-[a-zA-Z0-9_-]{43}$/.test(topic)) throw new Error("Invalid push topic");
        const result = await api<{ expiration?: string }>("/watch", {
          method: "POST", signal, preparationSignal: signal,
          body: JSON.stringify({ topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "include" }),
        });
        const expires = Number(result.expiration);
        if (!Number.isSafeInteger(expires) || expires <= Date.now()) throw new Error("Invalid watch expiration");
        return { expires, subscription: null };
      },
    },
    // plan 176: a quick pass is one /history read when nothing is new
    quickChecks: true,
    /**
     * Plan 141: Google documents `q` as the search box's own format and that `includeSpamTrash` defaults to false. The
     * list isn't documented to have an order, so each new id's date is read from its metadata (no body).
     */
    async sendAs(signal) {
      return gmailAliases(await api(IDENTITIES, { signal, preparationSignal: signal }), ctx.account.email);
    },
    /** Plan 351: Gmail's sendAs list (gmail.modify reads it): each address and its HTML signature. */
    async signatures({ signal }) {
      ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" });
      return readSendAs(await api<unknown>("/settings/sendAs", { signal, preparationSignal: signal }));
    },
    // plan 392: Gmail's documented rfc822msgid: operator, every label (a sent message the person trashed still went)
    async sentMessage(messageId, signal) {
      ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" });
      const q = new URLSearchParams({ q: `rfc822msgid:${messageId}`, includeSpamTrash: "true", maxResults: "1" });
      return (readList(await api<unknown>(`/messages?${q}`, { signal, preparationSignal: signal })).messages ?? []).length > 0;
    },
    async search({ queries, before, limit, signal }) {
      ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" });
      const ids = new Set<string>();
      for (const query of queries) {
        signal.throwIfAborted();
        const q = new URLSearchParams({ q: gmailQuery(query, before), maxResults: String(limit) });
        const page = readList(await api<unknown>(`/messages?${q}`, { signal, preparationSignal: signal }));
        for (const m of page.messages ?? []) if (!(await store.messageByProviderId(m.id))) ids.add(m.id);
      }
      const hits: ProviderHit[] = [];
      for (const id of ids) {
        signal.throwIfAborted();
        const m = await api<{ internalDate?: unknown; payload?: { headers?: { name?: unknown; value?: unknown }[] } }>(`/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Date`, { signal, preparationSignal: signal });
        const header = m.payload?.headers?.find((h) => typeof h.name === "string" && h.name.toLowerCase() === "date")?.value;
        const date = Number(m.internalDate) || (typeof header === "string" ? Date.parse(header) : NaN);
        hits.push({ id, date: Number.isFinite(date) ? date : 0 });
      }
      return { hits, partial: false };
    },
    async fetchHits(hits, sink) {
      const pass: SyncPass = { ...sink, check: () => sink.signal.throwIfAborted() };
      for (let i = 0; i < hits.length; i += 50) {
        pass.check();
        await fetchFull(hits.slice(i, i + 50).map((h) => h.id), pass);
      }
    },
    async describe(providerId, signal) {
      // the same lane it's admitted on and sent in (background: never a slot a message the user opens or a send needs)
      ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" }, "background");
      const q = new URLSearchParams({ format: "metadata", fields: "id,internalDate,payload/headers" });
      q.append("metadataHeaders", "Subject");
      q.append("metadataHeaders", "From");
      // plan 320 §4.7 item 6: enough to tell a hidden join message, which isn't mail to describe
      q.append("metadataHeaders", "To");
      q.append("metadataHeaders", "X-Terno-Join");
      try {
        const m = await api<{ id?: unknown; internalDate?: unknown; payload?: { headers?: { name?: unknown; value?: unknown }[] } }>(`/messages/${encodeURIComponent(providerId)}?${q}`, { signal, preparationSignal: signal, admission: "background" });
        if (!isRecord(m) || m.id !== providerId) return;
        const values = (name: string) => (Array.isArray(m.payload?.headers) ? m.payload.headers : []).flatMap((h) => isRecord(h) && typeof h.name === "string" && h.name.toLowerCase() === name && typeof h.value === "string" ? [h.value] : []);
        const header = (name: string) => values(name)[0];
        const joinHeader = oneHeader(values(JOIN_HEADER));
        if (joinHeader !== null && isJoinEnvelope({ joinHeader, from: parseAddressHeader(header("from") ?? "", { single: true })[0], to: parseAddressHeader(values("to").join(", ")) }, ctx.account.email)) return;
        // the sender parsed as written, then its name decoded (an encoded "Doe, Jane" is one name, never two addresses)
        const sender = parseAddressHeader(header("from") ?? "", { single: true })[0];
        const name = sender?.name ? decodeEncodedWords(sender.name).trim() : "";
        const subject = decodeEncodedWords(header("subject") ?? "").trim();
        const date = typeof m.internalDate === "string" && /^\d+$/.test(m.internalDate) ? Number(m.internalDate) : NaN;
        return { ...(subject && { subject }), ...((name || sender?.email) && { from: name || sender!.email }), ...(Number.isSafeInteger(date) && date > 0 && { date }) };
      } catch (error) {
        // gone, unreadable, over its bound: the row stays as it is (a cancelled read is the caller's)
        if (signal.aborted) throw error;
        return;
      }
    },
    async readBody(target, signal) {
      const path = `/messages/${encodeURIComponent(target.providerMsgId)}?format=raw`;
      const release = await ctx.incoming?.acquire(accountId, signal, reads.signal, "reader");
      try {
        const resource = await api<IncomingResource>(path, { signal, preparationSignal: signal, responseMode: "incoming", incomingId: target.providerMsgId, admission: "reader" });
        let released = false;
        return { parsed: resource.parsed, release() { if (released) return; released = true; resource.release(); release?.(); } };
      } catch (error) {
        release?.();
        if (error instanceof GmailApiError && error.status === 404 && error.resource === path) return null;
        throw error;
      }
    },
    // plan 320 §4.7 item 6: the hidden join messages, in the background lane (never a slot the reader or a send needs)
    joinMailbox: createGmailJoinMailbox({
      email: ctx.account.email,
      toBase64url,
      json: (path, init) => {
        ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" }, "background");
        return api<unknown>(path, { ...(init.method && { method: init.method }), ...(init.body !== undefined && { body: init.body }), signal: init.signal, preparationSignal: init.signal, admission: "background" });
      },
      async raw(id, signal) {
        ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" }, "background");
        const path = `/messages/${id}?format=raw&fields=id,raw`;
        const release = await ctx.incoming?.acquire(accountId, signal, reads.signal, "background");
        try { return await api<Uint8Array>(path, { signal, preparationSignal: signal, responseMode: "original", incomingId: id, admission: "background" }); }
        catch (error) {
          if (error instanceof GmailApiError && error.status === 404 && error.resource === path) return null;
          throw error;
        } finally { release?.(); }
      },
      gone: (error, path) => error instanceof GmailApiError && error.status === 404 && error.resource === path,
    }),
    async readOriginal(target, signal) {
      const path = `/messages/${encodeURIComponent(target.providerMsgId)}?format=raw&fields=id,raw`;
      const release = await ctx.incoming?.acquire(accountId, signal, reads.signal, "reader");
      try {
        return await api<Uint8Array>(path, { signal, preparationSignal: signal, responseMode: "original", incomingId: target.providerMsgId, admission: "reader" });
      } catch (error) {
        if (error instanceof GmailApiError && error.status === 404 && error.resource === path) return null;
        throw error;
      } finally { release?.(); }
    },
    async verify() {
      readBaseline(await api<unknown>("/profile"));
    },

    async sync(outer) {
      // plan 68: the user labels this pass meets; one /labels didn't have (made since) asks for it after the pass
      const meet = (labels: readonly string[] | null | undefined) => {
        for (const l of labels ?? []) if (l.startsWith("Label_") && !catalog?.known.has(l)) unknownLabel = true;
      };
      const generation = ctx.requests?.generation();
      const check = () => {
        outer.signal.throwIfAborted();
        if (generation !== ctx.requests?.generation()) throw new RequestNotDispatchedError(L("errors.gmail.requestOffline"));
      };
      const effect = async (run: () => Promise<void>) => { check(); await run(); check(); };
      const sink: SyncPass = {
        ...outer, check, held: { count: 0 },
        ingest: (messages, o) => effect(() => { messages.forEach((m) => meet(m.gmailLabels)); return outer.ingest(messages, o); }),
        updateFlags: (updates) => effect(() => { updates.forEach((u) => meet(u.gmailLabels)); return outer.updateFlags(updates); }),
        removeMessages: (ids) => effect(() => outer.removeMessages(ids)),
        setBody: (...args) => effect(() => outer.setBody(...args)),
      };
      sink.check();
      if (outer.quick) return quickPass(sink);
      // Explicit source admission must not wait behind an expired/full reconciliation.
      const requested = sink.captureRetry;
      // plan 265: a retried repair its own content fails again stays pending and doesn't keep new mail out (held)
      if (requested?.locator.kind === "gmail") {
        const repair = await store.repairs?.get(accountId, requested.locator);
        if (repair?.state === "pending" && repair.revision === requested.revision) await fetchFull([requested.locator.providerId], sink, true);
      }
      sink.check();
      // plan 265: a share of the flag backlog, then new mail (the rest a pass at a time). Before history: a snapshot
      // acknowledged during this pass would be read under its old epoch and refused (plan 38), a wasted read each
      const malformed = await reconcileFlags(sink);
      sink.check();
      const cursor = await ctx.loadCursor<unknown>();
      sink.check();
      backfillProgress = sink.backfill && isRecord(cursor) ? readBackfill(cursor.backfill, sink.backfill) : undefined;
      const completed = isRecord(cursor) && historyId(cursor.historyId) ? cursor.historyId : undefined;
      const pending = isRecord(cursor) && Object.hasOwn(cursor, "reconciliation");
      let resume = pending ? readReconciliation(cursor.reconciliation, sink, ctx.account.email, completed) : undefined;
      // plan 104: a listing of all mail (an older recovery's, `after: 0`) goes on within the window instead (from its
      // start: its page tokens are another query's; what's stored is skipped)
      const windowAfter = Math.floor(sink.windowStart / 1000);
      // only those (Codex review: a first sync legitimately running for days keeps its own window and place)
      if (resume?.stage === "enumerate" && resume.after === 0 && windowAfter > 0) {
        const { next: _next, listed: _listed, ...rest } = resume;
        resume = { ...rest, after: windowAfter, pages: 0 };
      }
      let reconciled: Cursor | undefined;
      if (pending || completed === undefined) {
        reconciled = await fullSync(sink, completed, resume);
      } else {
        try {
          await incremental(sink, { historyId: completed });
        } catch (e) {
          if (e instanceof ExpiredHistory || e instanceof HistoryOverflow) reconciled = await fullSync(sink, completed, undefined);
          else throw e;
        }
      }
      // No recursive reset: a catch-up expiry records a fresh-enumeration obligation for a later invocation.
      if (reconciled) {
        try { await incremental(sink, reconciled); }
        catch (error) {
          // plan 104 (Codex review): a catch-up from a refresh that overflowed reads the flags again (a new cut), the
          // cheap part, rather than listing the whole window again; anything else restarts as before
          if (error instanceof HistoryOverflow && lastReconciliation?.refreshFrom !== undefined) {
            const { refreshFrom: _from, refreshAfter: _after, ...again } = lastReconciliation;
            await saveProgress(sink, { ...(completed !== undefined && { historyId: completed }), reconciliation: { ...again, stage: "refresh" } });
          } else if (error instanceof ExpiredHistory || error instanceof HistoryOverflow) await restart(sink, completed);
          throw error;
        }
      }
      sink.check();
      // plan 265: retries asked for earlier (a page of them) after new mail; the one asked for now went first
      if (requested?.locator.kind !== "gmail") {
        const retry = await store.repairs?.list(accountId, "", "pending");
        if (retry?.items.length) await fetchFull(retry.items.flatMap((r) => r.locator.kind === "gmail" ? [r.locator.providerId] : []), sink, true);
      }
      sink.check();
      await captureAttachments(sink);
      sink.check();
      // a held message keeps the cursor back: its error, and what to do about it, comes first (Codex code review)
      if (sink.held?.error !== undefined) throw sink.held.error;
      if (malformed) throw malformed;
      // plan 101: older mail, after everything new
      await backfill(sink);
    },

    async createFolder({ parent, name }) {
      let id: string | undefined;
      const r = await labelChange(name, (labels) => [{ id: "", name: planLabelCreate(labels, parent, name) }], async (step) => {
        const created = await api<unknown>("/labels", { method: "POST", body: JSON.stringify({ name: step.name, labelListVisibility: "labelShow", messageListVisibility: "show" }) });
        if (!isRecord(created) || !nonempty(created.id) || created.id.length > 1000) throw invalidResponse();
        id = created.id;
      }, () => invalidResponse());
      return { folders: r.folders, key: id! };
    },

    async renameFolder({ key, name }) {
      const r = await labelChange(name, (labels) => planLabelRename(labels, key, name), async (step) => {
        await api(`/labels/${encodeURIComponent(step.id)}`, { method: "PATCH", body: JSON.stringify({ name: step.to }) });
      }, (done, total, failed, reason) => new ProviderError(L("errors.folder.partialRename", { done, total, name: failed.from.split("/").at(-1)!, reason }), false));
      // keys don't change on Gmail: a favorite or the view stays where it is, with the new name
      return { folders: r.folders, renamed: r.done.map((s) => ({ from: s.id, to: s.id })), ...(r.partial && { partial: r.partial }) };
    },

    async deleteFolder({ key }) {
      const r = await labelChange(undefined, (labels) => planLabelDelete(labels, key), async (step) => {
        await api(`/labels/${encodeURIComponent(step.id)}`, { method: "DELETE", responseMode: "void" }).catch((error: unknown) => {
          // gone already (deleted elsewhere): that's what was asked
          if (!(error instanceof GmailApiError && error.status === 404)) throw error;
        });
      }, (done, total, failed, reason) => new ProviderError(L("errors.folder.partialDelete", { done, total, name: failed.name.split("/").at(-1)!, reason }), false));
      return { folders: r.folders, deleted: r.done.map((s) => s.id), ...(r.partial && { partial: r.partial }) };
    },

    async folders(sink) {
      // never read, stale (history doesn't report label changes), or a label met that it didn't have
      if (catalog && !unknownLabel && Date.now() - catalog.at < LABELS_EVERY_MS) return;
      await readFolders(sink);
    },

    async execute(op: ProviderOp) {
      ctx.requests?.check({ endpoint: "gmail-api", purpose: "mail" }, op.kind === "send" ? "send" : "background");
      if (op.kind === "send") {
        const payload = op.payload as SendPayload;
        const raw = await options.buildRaw(payload);
        const body = await gmailSendBody(raw, payload.providerThreadId);
        const res = await api<unknown>("/messages/send", {
          method: "POST",
          body,
          ambiguousOnFailure: true,
          // the last moment's check, as SMTP's and Graph's sends make it (plan 321 §5: a forward's home, a sign-in), made
          // right before each POST: after the token, and again before a 401's retry
          beforeSubmission: op.beforeSubmission,
          checkSender: payload.from && ctx.account.email && !sameSender(payload.from.email, ctx.account.email) ? async () => {
            const list = gmailAliases(await api(IDENTITIES, { admission: "send", requestRun: op.requestRun }), ctx.account.email);
            const alias = list.find((a) => sameSender(a.email, payload.from.email));
            if (!alias || !sameSender(alias.replyTo, payload.replyTo)) {
              // The definitive refusal stands even if this device can't persist the new list.
              await ctx.sendAsChanged?.(list).catch(() => {});
              throw new ProviderError(L("errors.gmail.sendAs"), false);
            }
          } : undefined,
          admission: "send",
          requestRun: op.requestRun,
        });
        if (!isRecord(res) || !nonempty(res.id) || (res.threadId !== undefined && !nonempty(res.threadId))) throw invalidResponse(true);
        return { providerMsgId: res.id, providerThreadId: res.threadId };
      }
      const ids = op.target.messageIds ?? [];
      if (!ids.length) return;
      const gmailIds = [...(await store.providerIds(ids))]
        .sort(([a], [b]) => a - b)
        .flatMap(([, p]) => (p && !p.startsWith("local:") ? [p] : []));
      if (!gmailIds.length) return;
      if (op.kind === "trash") {
        // each message its own request, and trashing one twice is harmless: a failure stops the ones not yet begun
        await download(gmailIds, async (id) => { await api(`/messages/${id}/trash`, { method: "POST", requestRun: op.requestRun }); });
        return;
      }
      // plan 127: into and out of an account's folders; the Inbox's own label goes with the archive op that follows
      const labels = op.kind === MOVE_TO_FOLDER ? folderLabels(op.payload as MoveToFolderPayload) : op.kind === LEAVE_FOLDER ? leaveLabels(op.payload as LeaveFolderPayload) : LABEL_OPS[op.kind];
      if (!labels) throw new ProviderError(`Unsupported operation ${op.kind}`, false);
      for (let i = 0; i < gmailIds.length; i += 1000) {
        await api("/messages/batchModify", { method: "POST", requestRun: op.requestRun, responseMode: "void", body: JSON.stringify({ ids: gmailIds.slice(i, i + 1000), addLabelIds: labels.add ?? [], removeLabelIds: labels.remove ?? [] }) });
      }
    },

    reset() {
      // reads in flight fail now (retryable) and the sync goes again on fresh sockets; sends aren't listening
      const stale = reads;
      reads = new AbortController();
      stale.abort(new DOMException("the network changed", "AbortError"));
    },

    async close() {
      reads.abort(new DOMException("closed", "AbortError"));
    },
  };
}
