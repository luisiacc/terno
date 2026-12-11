import { smtpLogin } from "./login-log";
import { L } from "@terno/i18n";
import nodemailer from "nodemailer";
import { buildRaw } from "./compose";
import { checkSmtpWire, envelopeOf } from "./smtp-wire";
import { classifySmtpError, smtpRecipientOutcomes, type SmtpConfig, type SmtpSendHooks, type SmtpSendResult } from "./smtp-outcomes";
import { ProviderError, type SendPayload } from "./types";

export * from "./smtp-outcomes";


/** Sends a message; returns the raw source so the caller can APPEND it to Sent. */
export async function sendViaSmtp(config: SmtpConfig, payload: SendPayload, hooks?: SmtpSendHooks): Promise<SmtpSendResult & { raw: Buffer }> {
  let raw = hooks?.recovery ? Buffer.from(hooks.recovery.raw) : await buildRaw(payload, { smtp: true });
  if (hooks?.recovery) await checkSmtpWire(raw);
  if (hooks?.prepare) {
    const prepared = await hooks.prepare(raw);
    raw = Buffer.from(prepared.buffer, prepared.byteOffset, prepared.byteLength);
  }
  if (hooks?.prepare) {
    await checkSmtpWire(raw);
    // Re-enter preparation's lifetime/credential fence after the yielding scan.
    const confirmed = await hooks.prepare(raw);
    const snapshot = Buffer.from(confirmed.buffer, confirmed.byteOffset, confirmed.byteLength);
    if (!snapshot.equals(raw)) throw new ProviderError(L("errors.sentCopy.unavailable"), false);
    raw = snapshot;
  }
  await hooks?.beforeSubmission?.();
  let accepted = false;
  // nodemailer reports a dropped connection as "CONN" no matter the stage, so we
  // follow the SMTP transcript to know whether the body was already handed over.
  let dataStarted = false;
  // plan 293 (CASA 6.5.1): AUTH's answer (235 accepted, 5xx refused), for the login's log line; nothing else is kept
  let authAnswer: number | null = null;
  const watch = (entry: { tnx?: string } | undefined, message: string) => {
    // server replies arrive as their own log lines, e.g. "354 Go ahead"
    if (!(entry?.tnx === "server" || entry?.tnx === undefined)) return;
    const reply = String(message);
    if (/^354\b/.test(reply)) dataStarted = true;
    if (/^235\b/.test(reply)) authAnswer = 235;
    else if (authAnswer === null && /^5(35|34|38)\b/.test(reply)) authAnswer = Number(reply.slice(0, 3));
  };
  const noop = () => {};
  const logger = { level: noop, trace: noop, debug: watch, info: noop, warn: noop, error: noop, fatal: noop };
  const transport = nodemailer.createTransport({
    logger: logger as never,
    debug: true,
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure && !config.allowInsecure,
    ignoreTLS: config.allowInsecure,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: config.socketTimeoutMs ?? 60_000,
    tls: config.allowInsecure ? { rejectUnauthorized: false } : undefined,
  });
  try {
    const envelope = hooks?.recovery?.envelope ?? envelopeOf(payload);
    const info = (await transport.sendMail({ envelope, raw }).finally(() => {
      if (authAnswer === 235) smtpLogin("OK");
      else if (authAnswer !== null) smtpLogin("NO", authAnswer);
    })) as { accepted?: unknown; rejected?: unknown };
    accepted = true;
    hooks?.accepted?.();
    const outcomes = smtpRecipientOutcomes(envelope.to, info.accepted, info.rejected);
    if (outcomes.some((entry) => entry.outcome === "unknown")) return { raw, rejected: [], outcomes, recipientOutcomeUnknown: true };
    const rejected = [...new Set(outcomes.filter((entry) => entry.outcome === "rejected").map((entry) => entry.email))];
    return { raw, rejected, outcomes };
  } catch (error) {
    if (accepted) return { raw, rejected: [], recipientOutcomeUnknown: true };
    throw classifySmtpError(error, dataStarted);
  } finally {
    try { transport.close(); } catch { /* Closing a transport cannot undo acceptance. */ }
  }
}

export async function verifySmtp(config: SmtpConfig): Promise<void> {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure && !config.allowInsecure,
    ignoreTLS: config.allowInsecure,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 15_000,
    tls: config.allowInsecure ? { rejectUnauthorized: false } : undefined,
  });
  try {
    await transport.verify();
    smtpLogin("OK");
  } catch (error) {
    const e = error as { code?: unknown; responseCode?: unknown };
    smtpLogin(e?.code === "EAUTH" ? "NO" : "error", typeof e?.responseCode === "number" ? e.responseCode : undefined);
    throw error;
  } finally {
    transport.close();
  }
}
