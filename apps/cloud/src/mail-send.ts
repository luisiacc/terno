/**
 * Plan 302: what sign-in mail needs that doesn't touch the Worker's bindings: who may get a code where, and sending
 * through Cloudflare Email Service. Plain TypeScript, so tests use it directly.
 */
/** plan 304: who a message really came from, so the app can find it in the inbox; null when none was mailed (the outbox) */
export interface Sent {
  from: string | null;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** The provider refused or failed to send; the request says the service is unavailable, never why in detail. */
export class MailError extends Error {
  constructor(readonly code: string) {
    super(`mail not sent: ${code}`);
    this.name = "MailError";
  }
}

/** the part of Email Service's `send_email` binding this uses (the Worker passes its `SendEmail`) */
export interface MailBinding {
  send(message: { from: { email: string; name: string }; to: string; subject: string; text: string }): Promise<unknown>;
}

/** Cloudflare Email Service: plain text from Terno's sender address. */
export function emailService(binding: MailBinding, from: { email: string; name: string }): { send(message: MailMessage): Promise<Sent> } {
  return {
    async send({ to, subject, text }) {
      try {
        await binding.send({ from, to, subject, text });
        return { from: from.email };
      } catch (error) {
        throw new MailError(typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : "E_UNKNOWN");
      }
    },
  };
}

/** a reserved domain: it receives no mail, so a test address there stays in the outbox */
export const TEST_DOMAIN = "example.com";
export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/** Staging's own list of addresses that get real mail (a secret, never in the repo): comma-separated. */
const allowedOf = (env: { SIGN_IN_ALLOW?: string }) =>
  new Set(
    (env.SIGN_IN_ALLOW ?? "")
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  );

/**
 * Whether a code may be made for this address here. Staging is public but isn't the product: only `@example.com` test
 * addresses (outbox) and the addresses on its list (real mail), so it can't be used to mail strangers. Plan 340: in
 * production, anyone but `@example.com`, where no mail exists (a bounce costs terno.app's sender reputation).
 */
export function mayMailCode(env: { ENVIRONMENT?: string; SIGN_IN_ALLOW?: string }, email: string): boolean {
  if (env.ENVIRONMENT === "production") return domainOf(email) !== TEST_DOMAIN;
  if (env.ENVIRONMENT !== "staging") return true;
  return domainOf(email) === TEST_DOMAIN || allowedOf(env).has(email);
}

