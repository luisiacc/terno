import { inAllInbox, unhandled, type Account, type AccountKind } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { isLocalized, localeTag, t, translate } from "@terno/i18n";

/** An account whose sign-in expired or was refused: it asks, calmly (plan 25), rather than showing an error. */
export const needsSignIn = (a: Account): boolean => Boolean(a.syncState.authRequired);

/**
 * Text the backend sent with its catalog reference (an op's error, an account's last error): the reference in the
 * active language when this build knows it, else the text as sent.
 */
export function localized<T extends string | null | undefined>(text: T, ref: { key: string; params?: Readonly<Record<string, string | number>> } | null | undefined): T | string {
  if (!ref || !isLocalized(ref)) return text;
  return translate({ ...ref, message: text ?? undefined });
}

/** "25 sec", "3 min" in the user's language (Spanish: "25 s", "3 min") */
export function retryIn(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  // 62 s is "1 min", not "2 min"
  const [n, unit] = seconds < 60 ? [seconds, "second"] : [Math.round(seconds / 60), "minute"];
  return new Intl.NumberFormat(localeTag(), { style: "unit", unit, unitDisplay: "short" }).format(n);
}

/** How an account is doing, in a line (Settings → Accounts): a sign-in it needs first, then an error, its connection, syncing. */
export function accountStatus(a: Account, now: number): string {
  if (needsSignIn(a)) return t("account.status.signIn");
  const error = localized(a.syncState.lastError, a.syncState.lastErrorI18n);
  if (a.syncState.status === "error") return error ? t("account.status.error", { error }) : t("account.status.errorUnknown");
  // plan 20: can't reach its server; when it tries again (a snapshot: the desktop's pill counts down)
  const connection = a.syncState.connection;
  if (connection?.state === "reconnecting") return t("account.status.reconnecting");
  if (connection?.retryAt) {
    const time = retryIn(connection.retryAt - now);
    return error ? t("account.status.offlineRetryError", { time, error }) : t("account.status.offlineRetry", { time });
  }
  if (a.syncState.status === "offline") return error ? t("account.status.offlineError", { error }) : t("account.status.offline");
  if (a.syncState.status === "syncing") return t("account.status.syncing");
  return t("account.status.upToDate");
}

/** Whether an account's line is a problem to show in the danger ink: an error or no connection, never a sign-in it asks for */
export const accountTroubled = (a: Account): boolean => !needsSignIn(a) && (a.syncState.status === "error" || a.syncState.status === "offline");

/** The account's service, by name (brands, not translated). */
export function serviceLabel(kind: AccountKind): string {
  switch (kind) {
  case "gmail": return "Gmail";
  case "outlook": return "Outlook";
  case "imap": return "IMAP/SMTP";
  default: return unhandled(kind);
  }
}

/**
 * Plan 79: an account's first pass is running (it never finished one). Not while it can't reach its server, needs a
 * sign-in or failed: the connection pill and the sign-in notice speak then, and this comes back with the retry.
 */
export function firstSyncing(a: Account): boolean {
  const s = a.syncState;
  return s.status === "syncing" && s.lastSyncAt === null && !s.connection && !s.authRequired;
}

/** An Inbox still waiting on a first download: one account's, or All Inboxes' accounts only (Astra's plan 379 review) */
export const inboxArriving = (accounts: readonly Account[], accountId: number | null): boolean =>
  accounts.some((a) => (accountId === null ? inAllInbox(a) : a.id === accountId) && firstSyncing(a));

/**
 * Plan 498: what an empty mailbox over these accounts still waits for, so it never says "all caught up" for mail that
 * hasn't come: `arriving`, one hasn't finished its first download and nothing stops it (just connected, or downloading);
 * `stuck`, none ever finished one and each is offline, refused or failed. Null once there's mail it could have shown.
 */
export function firstMail(accounts: readonly Account[]): "arriving" | "stuck" | null {
  const waiting = accounts.filter((a) => a.syncState.lastSyncAt === null);
  if (waiting.some((a) => !stopped(a))) return "arriving";
  return waiting.length > 0 && waiting.length === accounts.length ? "stuck" : null;
}

/** it won't download until something changes: no connection, a sign-in to give, or an error */
const stopped = (a: Account): boolean => needsSignIn(a) || a.syncState.connection != null || a.syncState.status === "offline" || a.syncState.status === "error";

/** What a sign-in or connection attempt's failure says: `detail` is the server's own words (a refused password) */
export interface AttemptError {
  message: string;
  detail?: string;
}

/** What failed, plainly: a refused password says so (the server's words below it), anything else as it came. */
export function attemptError(error: unknown): AttemptError {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof RpcError && error.i18n?.key === "errors.imap.loginFailed") return { message: t("signIn.passwordRefused"), detail: message };
  return { message };
}
