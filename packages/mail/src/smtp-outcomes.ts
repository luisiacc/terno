// Plan 387: SMTP's meaning in Terno, apart from any one client: the account's SMTP settings, what a send hands back,
// how a failure maps to retry semantics, and which recipients a report covers. The desktop's nodemailer path and the
// portable client (smtp-client.ts) share it; nothing here reaches Node.
import { L } from "@terno/i18n";
import { asciiEmail, normalizeEmail } from "@terno/core";
import { isNetworkError } from "./net-errors";
import { ProviderAuthError, ProviderError } from "./types";

export interface SmtpConfig {
  /** Independently authenticated identity. A revoked session may send neither credentials nor content. */
  senderLive?: () => boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  /** tests use self-signed / plaintext servers */
  allowInsecure?: boolean;
  /** tests only: shorter socket timeout (a stall after DATA still reads as ambiguous) */
  socketTimeoutMs?: number;
}

interface SmtpLikeError extends Error {
  code?: string;
  command?: string;
  responseCode?: number;
}

/**
 * Maps an SMTP failure (nodemailer's shape, which the portable client keeps: `code`, `responseCode`) to retry semantics:
 *  - the login refused (535, or EAUTH without a temporary 4xx) → a sign-in to redo (plan 25): the send waits
 *  - rejected recipients / 5xx → permanent
 *  - failures before the message was handed over (connect, EHLO, a temporary AUTH 454, 4xx) → retry
 *  - connection lost during or after DATA → ambiguous: the server may have accepted it
 */
export function classifySmtpError(error: unknown, dataStarted = false): ProviderError {
  const e = error as SmtpLikeError;
  const message = e?.message ?? String(error);
  // the password was refused (EAUTH comes before DATA: never ambiguous); a 454 is "try again later"
  // plan 293 (Codex code review #5): the reply's code only; its text may echo what was sent
  if (e.code === "EAUTH" && !(e.responseCode && e.responseCode >= 400 && e.responseCode < 500)) return new ProviderAuthError(L("errors.smtp.authFailed", { detail: String(e.responseCode ?? "AUTH") }));
  // An explicit reply code is a definitive answer: 5xx permanent, 4xx temporary (retry),
  // whether it came for a recipient (450/550) or after the body (451/554).
  if (e.responseCode && e.responseCode >= 500) return new ProviderError(e.code === "EENVELOPE" ? L("errors.smtp.recipientRejected", { detail: message }) : message, false);
  if (e.responseCode && e.responseCode >= 400) return ProviderError.deferred(message);
  if (e.code === "EENVELOPE") return new ProviderError(L("errors.smtp.recipientRejected", { detail: message }), false);
  // No answer after the server said "354": it may have accepted the message.
  if (dataStarted) return new ProviderError(L("errors.smtp.connectionLost", { detail: message }), false, true);
  // before the body: the server couldn't be reached (the network, a VPN switch), nothing was handed over
  if (isNetworkError(error)) return ProviderError.network(message);
  return new ProviderError(message, true);
}

export type RecipientOutcome = { email: string; outcome: "accepted" | "rejected" | "unknown" };

/** A report grants retry authority only when it unambiguously covers the captured envelope. */
export function smtpRecipientOutcomes(envelope: readonly string[], accepted: unknown, rejected: unknown): RecipientOutcome[] {
  const unknown = () => envelope.map((email) => ({ email, outcome: "unknown" as const }));
  if (envelope.length > 3000 || !Array.isArray(accepted) || !Array.isArray(rejected) || accepted.length + rejected.length > 6000) return unknown();
  const captured = new Map<string, string>();
  for (const email of envelope) {
    if (typeof email !== "string" || email.length > 1024) return unknown();
    const key = normalizeEmail(asciiEmail(email));
    const prior = captured.get(key);
    if (prior !== undefined && prior !== email) return unknown();
    captured.set(key, email);
  }
  const report = new Map<string, "accepted" | "rejected">();
  for (const [entries, outcome] of [[accepted, "accepted"], [rejected, "rejected"]] as const) {
    for (const entry of entries) {
      const email = typeof entry === "string" ? entry : entry && typeof entry === "object" && Object.getPrototypeOf(entry) === Object.prototype ? entry.address : undefined;
      if (typeof email !== "string" || email.length > 1024) return unknown();
      const key = normalizeEmail(asciiEmail(email));
      if (!captured.has(key) || captured.get(key) !== email || (report.has(key) && report.get(key) !== outcome)) return unknown();
      report.set(key, outcome);
    }
  }
  if (report.size !== captured.size || ![...report.values()].includes("accepted")) return unknown();
  return envelope.map((email) => ({ email, outcome: report.get(normalizeEmail(asciiEmail(email)))! }));
}

/** What a send is given besides the message: its preparation fences, the acceptance latch, and a recovery's sealed bytes. */
export interface SmtpSendHooks {
  prepare?(raw: Uint8Array): Promise<Uint8Array>;
  accepted?(): void;
  beforeSubmission?(): Promise<void>;
  recovery?: { raw: Uint8Array; envelope: { from: string; to: string[] } };
}

/** A send's result: the bytes that went (the Sent copy's), and who the server refused or may have. */
export interface SmtpSendResult {
  raw: Uint8Array;
  rejected: string[];
  outcomes?: RecipientOutcome[];
  recipientOutcomeUnknown?: true;
}
