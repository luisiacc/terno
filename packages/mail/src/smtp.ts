// Plan 387: the desktop's SMTP is the portable client's (smtp-client.ts, through smtp-send.ts), the phone's too: one
// sender. Here it runs on Node's sockets (node-mail-socket.ts: TLS on the system's trust, the host name checked) with
// nodemailer's MIME builder in SMTP mode (no Bcc header). nodemailer builds; it no longer talks SMTP.
import { buildRaw } from "./compose";
import type { MailSocketApi } from "./mail-socket";
import { nodeMailSockets } from "./node-mail-socket";
import type { SmtpConfig, SmtpSendHooks, SmtpSendResult } from "./smtp-outcomes";
import { sendOverSmtp, verifyOverSmtp } from "./smtp-send";
import type { SendPayload } from "./types";

export * from "./smtp-outcomes";

/**
 * The sockets a send or a check opens for an account: Node's, verified, unless the account allows a local bridge's
 * certificate. The transport boundary: a test hands its own (a fixture's CA, a connection that drops).
 */
export type SmtpSockets = (config: SmtpConfig) => MailSocketApi;

export const nodeSmtpSockets: SmtpSockets = (config) => nodeMailSockets({ allowInsecure: config.allowInsecure });

/** Sends a message; returns the bytes that went, for the Sent copy. */
export function sendViaSmtp(config: SmtpConfig, payload: SendPayload, hooks?: SmtpSendHooks, sockets: SmtpSockets = nodeSmtpSockets): Promise<SmtpSendResult> {
  return sendOverSmtp(config, payload, hooks, { sockets: sockets(config), buildRaw: (p) => buildRaw(p, { smtp: true }) });
}

/** Signs in and leaves: the account's SMTP check. */
export function verifySmtp(config: SmtpConfig, sockets: SmtpSockets = nodeSmtpSockets): Promise<void> {
  return verifyOverSmtp(config, { sockets: sockets(config) });
}
