// Plan 387: a send and a sign-in check over the portable SMTP client, with Terno's rules around it: the wire bytes are
// built once (the same bytes go to the Sent copy), preparation's fences run before submission, acceptance latches at
// DATA's 250, recipients' outcomes are reported only when the report covers the envelope, and a failure is classified
// as it always was. The socket and the MIME builder are the caller's: the phone's native socket and portable builder,
// or the desktop's Node socket and nodemailer's MailComposer.
import { L } from "@terno/i18n";
import { bytesEqual } from "./imap-runtime";
import { smtpLogin } from "./login-log";
import type { MailSocketApi } from "./mail-socket";
import { SmtpSession, type SmtpTimeouts } from "./smtp-client";
import { classifySmtpError, smtpRecipientOutcomes, type SmtpConfig, type SmtpSendHooks, type SmtpSendResult } from "./smtp-outcomes";
import { checkSmtpWire, envelopeOf } from "./smtp-wire";
import { ProviderError, type SendPayload } from "./types";

export interface SmtpSocketDeps {
  sockets: MailSocketApi;
  timeouts?: Partial<SmtpTimeouts>;
}

export interface SmtpSendDeps extends SmtpSocketDeps {
  /** the message's SMTP wire bytes: CRLF throughout, no Bcc header (the envelope carries Bcc) */
  buildRaw(payload: SendPayload): Promise<Uint8Array>;
}

const session = (config: SmtpConfig, deps: SmtpSocketDeps, connectMs?: number) => new SmtpSession({
  sockets: deps.sockets,
  senderLive: config.senderLive,
  host: config.host,
  port: config.port,
  secure: config.secure,
  user: config.user,
  password: config.password,
  allowInsecure: config.allowInsecure,
  timeouts: { ...deps.timeouts, ...(config.socketTimeoutMs ? { socketMs: config.socketTimeoutMs } : {}), ...(connectMs ? { connectMs } : {}) },
});

/** plan 293 (CASA 6.5.1): AUTH's answer for the login's log line; nothing else is kept */
function logAuth(s: SmtpSession) {
  if (s.authAnswer === 235) smtpLogin("OK");
  else if (s.authAnswer !== null) smtpLogin("NO", s.authAnswer);
}

/** Sends a message; returns the bytes that went, for the Sent copy. */
export async function sendOverSmtp(config: SmtpConfig, payload: SendPayload, hooks: SmtpSendHooks | undefined, deps: SmtpSendDeps): Promise<SmtpSendResult> {
  let raw = hooks?.recovery ? hooks.recovery.raw : await deps.buildRaw(payload);
  await checkSmtpWire(raw);
  if (hooks?.prepare) {
    raw = await hooks.prepare(raw);
    await checkSmtpWire(raw);
    // Re-enter preparation's lifetime/credential fence after the yielding scan.
    const confirmed = await hooks.prepare(raw);
    if (!bytesEqual(confirmed, raw)) throw new ProviderError(L("errors.sentCopy.unavailable"), false);
    raw = confirmed;
  }
  await hooks?.beforeSubmission?.();
  const envelope = hooks?.recovery?.envelope ?? envelopeOf(payload);
  const s = session(config, deps);
  let accepted = false;
  try {
    let submission;
    try {
      await s.connect();
      submission = await s.submit(envelope, raw, () => {
        accepted = true;
        hooks?.accepted?.();
      });
    } finally {
      logAuth(s);
    }
    const outcomes = smtpRecipientOutcomes(envelope.to, submission.accepted, submission.rejected);
    if (outcomes.some((entry) => entry.outcome === "unknown")) return { raw, rejected: [], outcomes, recipientOutcomeUnknown: true };
    const rejected = [...new Set(outcomes.filter((entry) => entry.outcome === "rejected").map((entry) => entry.email))];
    return { raw, rejected, outcomes };
  } catch (error) {
    // the server took it: whatever failed after says nothing about delivery
    if (accepted) return { raw, rejected: [], recipientOutcomeUnknown: true };
    throw classifySmtpError(error, s.dataStarted);
  } finally {
    // QUIT's answer (or its absence) can't undo acceptance
    await s.quit();
  }
}

/** Signs in and leaves: the account's SMTP check. Throws the client's error (EAUTH with the reply's code, …). */
export async function verifyOverSmtp(config: SmtpConfig, deps: SmtpSocketDeps): Promise<void> {
  const s = session(config, deps, 15_000);
  try {
    await s.connect();
    smtpLogin("OK");
  } catch (error) {
    const e = error as { code?: unknown; responseCode?: unknown };
    smtpLogin(e?.code === "EAUTH" ? "NO" : "error", typeof e?.responseCode === "number" ? e.responseCode : undefined);
    throw error;
  } finally {
    await s.quit();
  }
}

/** Both IMAP and independent senders publish the same acceptance and per-recipient evidence. */
export async function submitSmtp(send: NonNullable<import("./types").ProviderRegistry["smtp"]>, config: SmtpConfig, payload: SendPayload, op: import("./types").ProviderOp) {
  const { raw, rejected, outcomes, recipientOutcomeUnknown } = await send(config, payload, { prepare: op.sentCopy?.prepare, accepted: op.submissionAccepted, beforeSubmission: op.beforeSubmission, recovery: op.recovery });
  if (outcomes) op.recipientOutcomes?.(outcomes);
  const warning = recipientOutcomeUnknown ? L("errors.smtp.recipientOutcomeUnknown") : rejected.length ? L("errors.smtp.notDeliveredTo", { recipients: rejected.join(", ") }) : undefined;
  op.submissionWarning?.(warning);
  return { raw, warning };
}
