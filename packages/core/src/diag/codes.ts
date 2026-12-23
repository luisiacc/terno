/**
 * Every diagnostic code, with the fields it may carry. A code is a dotted
 * constant (`area.event`); a field not declared for its code is a type error,
 * and dropped at runtime. Add codes here, never ad hoc at a call site.
 */
import type { FieldName, FieldValueOf } from "./fields";

const c = <const F extends readonly FieldName[]>(...fields: F) => ({ fields, local: false as const });
/**
 * Plan 293: a credential or sign-in line. Written to this process's local log like any other, but never a breadcrumb,
 * so it's never in an error record or a report, whatever the consent.
 */
const local = <const F extends readonly FieldName[]>(...fields: F) => ({ fields, local: true as const });

export const CODES = {
  // lifecycle (any process)
  "app.start": c("packaged"),
  "app.quit": c(),
  // plan 366: Windows ended the session (sign-out, shutdown) and ends the process without a quit
  "app.session_end": c(),
  "app.unclean_exit": c(),
  "process.uncaught": c("errorClass", "source"),
  "process.unhandled_rejection": c("errorClass", "source"),
  "diag.ipc_dropped": c("count", "reason", "source"),
  "diag.selftest": c("source"),

  // main: the backend utility process, renderers, child processes
  "backend.started": c("attempt"),
  "backend.ready": c("attempt", "durationMs"),
  "backend.code_cache": c("codeCache"),
  "backend.exited": c("exitCode", "attempt", "deliberate"),
  "backend.restart_scheduled": c("attempt", "delayMs"),
  "backend.stopped": c("attempt"),
  "backend.fatal": c("errorClass"),
  "backend.init_failed": c("errorClass"),
  "renderer.gone": c("reason", "exitCode"),
  "renderer.unresponsive": c(),
  "child.gone": c("childType", "reason", "exitCode"),
  // plan 20: main's network watcher (scutil) stopped or gave up
  "net.watch_failed": c("errno", "exitCode", "attempt"),
  // plan 293 (CASA 4.1.4): main's safeStorage refused; its category only, never what Electron said
  "keychain.secret_failed": local("op", "errorCategory"),
  "appearance.save_failed": c("errno"),
  "legacy.storage_failed": c("errorClass"),
  // plan 226: the launch offer to move Terno into Applications (no path, folder or error text)
  "install.offer": c("installStep", "installFrom"),
  "export.done": c("count", "durationMs"),
  "export.failed": c("errno", "errorClass"),
  "report.sent": c("count"),
  "report.dropped": c("reason", "count"),
  // plan 332: the user's feedback from About (never its words)
  "feedback.sent": c(),
  "feedback.dropped": c("reason"),

  // main: quitting (drafts, then the backend) and updates
  "shutdown.done": c("outcome", "durationMs", "trigger"),
  "shutdown.drafts_timeout": c("count"),
  "update.check": c("updateChannel", "trigger"),
  "update.available": c("updateChannel", "toVersion"),
  "update.not_available": c("updateChannel"),
  "update.downloaded": c("toVersion", "durationMs"),
  "update.ready": c("toVersion"),
  "update.failed": c("stage", "errorClass", "errno", "status"),
  "update.blocked": c("reason"),
  "update.unsupported": c("unsupported"),
  "update.install": c("toVersion", "trigger"),
  "update.deferred": c("reason"),
  "update.applied": c("fromVersion", "toVersion"),
  "update.not_applied": c("fromVersion", "toVersion"),
  // plan 95: an update whose mailbox didn't open (the binary is installed; its health isn't)
  "update.installed": c("fromVersion", "toVersion"),
  "update.mailbox_failed": c("fromVersion", "toVersion", "openFailure", "step"),

  // plan 95: a mailbox that didn't open (plan 255: there is no backup before a migration)
  "mailbox.open_failed": c("openFailure", "schema", "step", "errorClass", "errno"),

  // a free-form line from code that predates codes (the store, the search engine): kept locally, scrubbed
  "log.message": c("source"),

  // backend
  "rpc.handler_threw": c("method", "rpcCode", "errorClass"),
  "rpc.call": c("method", "durationMs", "ok", "rpcCode"),
  "sync.done": c("accountKind", "durationMs"),
  "sync.failed": c("accountKind", "errorClass", "retryable", "expected"),
  // plan 20: networks and reconnects (why and when only: never a host, an address or an interface)
  "sync.retry": c("accountKind", "attempt", "delayMs"),
  "net.changed": c("netReason", "online"),
  "push.lost": c("accountKind"),
  "push.restored": c("accountKind", "durationMs"),
  "ops.failed": c("opKind", "errorClass", "retryable", "ambiguous", "expected"),
  "ops.crashed": c("opKind", "errorClass"),
  "ops.recovered": c("count"),
  "send.failed": c("errorClass", "retryable", "ambiguous", "expected"),
  "send.done": c("durationMs"),
  "categorize.rebuild_failed": c("errorClass"),
  "categorize.recheck_failed": c("errorClass"),
  "categorize.persist_failed": c("errorClass"),
  "ai.assist_failed": c("aiKind", "errorClass"),
  "ai.unexpected": c("op", "errorClass"),
  "ai.failed": c("aiKind", "op"),
  // plan 362: Terno AI (Pro) failed every request on one upstream for 10 minutes: once an outage, never the provider's error
  "ai.outage": c("aiKind", "durationMs"),
  "keychain.migration_failed": c("errorClass"),
  // plan 99: recording which Google client older accounts were connected with
  "google.own_client_cleanup_failed": c("errorClass"),
  "move.resume_failed": c("errorClass"),
  // plan 17: the thread facts' backfill (a slice failed; three in a row stop it for the session)
  "facts.backfill_failed": c("errorClass", "count"),
  "facts.backfilled": c("count", "durationMs"),
  "tabs.backfill_failed": c("errorClass"),
  "tabs.backfilled": c("durationMs"),
  // plan 484: the addresses that reach you, read from mail stored before them
  "routes.backfill_failed": c("errorClass"),
  "routes.backfilled": c("durationMs"),
  "import.restore_failed": c("errorClass"),
  // plan 293 (CASA 6.7.1, 4.1.4): every access to a stored secret, and a failure as its category only
  "secret.access": local("secretOp", "secretKind", "component", "accountId", "secretOutcome", "errorCategory", "count"),
  "secret.failures_repeated": local("secretKind", "component", "accountId", "count"),
  "keychain.legacy_read_failed": local("count", "errorCategory"),
  // plan 293 (CASA 6.5.1): the sign-in's steps and the mail logins, every secret value "[redacted]"
  "signin.authorize": local("provider", "pkce", "port", "redirectHost"),
  "signin.callback": local("provider", "callback", "oauthState", "authCode"),
  "signin.token_exchange": local("provider", "httpMethod", "endpoint", "grantType", "authCode", "codeVerifier", "status", "accessToken", "refreshToken", "idToken", "expiresIn", "scope", "tokenType"),
  "signin.stored": local("provider", "encrypted", "accountId"),
  "token.refresh": local("provider", "httpMethod", "endpoint", "grantType", "refreshToken", "status", "accessToken", "expiresIn", "scope", "tokenType"),
  "imap.login": local("user", "loginResult", "responseCode"),
  "smtp.login": local("user", "loginResult", "responseCode"),
  "keychain.migrated": local("count", "secretOutcome"),
  "agents.socket_failed": c("errno"),
  "search.failed": c("errorClass"),
  // autocomplete (plan 18): counts, sizes and durations only
  "autocomplete.built": c("model", "count", "durationMs"),
  "autocomplete.restored": c("model", "count", "durationMs", "bytes"),
  "autocomplete.snapshot": c("model", "durationMs", "bytes"),
  "autocomplete.evicted": c("model", "count"),
  "autocomplete.rebuild": c("model", "errorClass"),
  "autocomplete.disabled": c("model", "errorClass"),
  // notifications (plan 41): how many messages a notice stood for, never a name or a subject
  "notify.shown": c("count"),
  // plan 540: another of the person's devices was asked to say it: the server's word (sent, said, unwanted…)
  "notify.alerted": c("alert"),
  "notify.failed": c("errorClass"),
  // plan 335: a code's notification: copied from it, and its read that failed (never the code)
  "notify.code_copied": c(),
  "notify.code_read_failed": c("errorClass"),
  // reminders (plan 87): a failed read, never a thread or a time
  "reminders.failed": c("errorClass"),
  // pins (plan 179): a failed read, never a thread
  "pins.failed": c("errorClass"),
  // scheduled sends (plan 94): a failed read, a send that will be tried again or given back; never a subject or an address
  "scheduled.failed": c("errorClass"),
  "scheduled.send_failed": c("errorClass"),
  // plan 116: forwards (reading them, sending one); only the error's class, never an address or a subject
  "forward.failed": c("errorClass"),
  // plan 475: the Terno calendars couldn't be made for an account change
  "calendar.accounts_failed": c("errorClass"),
  "forward.send_failed": c("errorClass"),
  "scheduled.given_back": c("errorClass"),
  // sender icons (plan 22): counts, sizes and durations only, never a domain, an address or a URL
  "icons.batch": c("count", "durationMs"),
  "icons.trimmed": c("count", "bytes"),
  // plan 328: a listing of the contacts' photos failed (what's shown stays), or landed: how long it took, never how many
  "icons.contacts_failed": c(),
  "icons.contacts": c("durationMs"),
  // plan 328: main's Contacts helper exited unexpectedly while watching
  "contacts.helper_failed": c("exitCode"),

  // renderer
  "ui.boundary": c("area", "errorClass"),
  "ui.dialog": c("dialog"),
  "ui.settings_tab": c("tab"),
  "nav.view": c("view"),
  "nav.thread": c("threadId"),
  "action.thread": c("action", "count"),
  "action.folder_move": c("moveStep", "count"),
  "action.send": c(),
  "action.failed": c("action", "count", "rpcCode", "errorClass"),
  "compose.send_failed": c("errorClass", "rpcCode", "expected"),
  "print.failed": c("action", "errorClass", "reason"),
  "print.load_timeout": c("action"),
  "attachment.open_failed": c("openStep", "errno"),
  "attachment.quarantine_failed": c("errno"),
  "settings.update_failed": c("rpcCode", "errorClass"),
  "boot.failed": c("errorClass", "rpcCode"),
  "engine.stopped": c("attempt"),
  "engine.restarted": c(),
  "worker.failed": c("fatalCode", "errorClass"),

  // web worker and MCP
  "worker.open_failed": c("fatalCode", "engine"),
  "mcp.tool_failed": c("tool", "rpcCode", "errorClass"),
  "mcp.start_failed": c("errorClass"),
} as const;

export type DiagCode = keyof typeof CODES;
type FieldsOfCode<C extends DiagCode> = (typeof CODES)[C]["fields"][number];
/** The fields one code may carry, each with its own type. */
export type FieldsFor<C extends DiagCode> = { [K in FieldsOfCode<C>]?: FieldValueOf<K> };

/** Plan 293: kept out of the breadcrumbs (credential and sign-in lines). */
export function isLocalCode(code: DiagCode): boolean {
  return CODES[code].local;
}

export function isDiagCode(code: unknown): code is DiagCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(CODES, code);
}

export function fieldsOf(code: DiagCode): readonly FieldName[] {
  return CODES[code].fields;
}
