import type { Env } from "./env";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Revision 4: where sign-in codes go. The local environment keeps them in a dev-only table (tests and
 * `pnpm --filter @terno/cloud last-code` read it); nothing reaches the console. Sending through Cloudflare Email Service
 * belongs to the plan that deploys this Worker, as another MailSink.
 */
export interface MailSink {
  send(message: MailMessage): Promise<void>;
}

/** the dev outbox keeps this many messages, none older than an hour (plan 302 revision 8: codes last 10 minutes) */
const OUTBOX_KEEP = 200;
const OUTBOX_MAX_AGE_MS = 60 * 60_000;

export function devOutbox(db: D1Database, now: () => number): MailSink {
  return {
    async send({ to, subject, text }) {
      const at = now();
      await db.batch([
        db.prepare("INSERT INTO dev_outbox (to_email, subject, body, created_at) VALUES (?, ?, ?, ?)").bind(to, subject, text, at),
        db.prepare("DELETE FROM dev_outbox WHERE id <= (SELECT MAX(id) FROM dev_outbox) - ? OR created_at < ?").bind(OUTBOX_KEEP, at - OUTBOX_MAX_AGE_MS),
      ]);
    },
  };
}

/** Plan 302: staging keeps codes in the outbox too, so only test addresses may ask for one there. */
const STAGING_DOMAINS = ["terno.app", "example.com"];

/** Whether a code may be made for this address in this environment. */
export function mayMailCode(env: Pick<Env, "ENVIRONMENT">, email: string): boolean {
  if (env.ENVIRONMENT !== "staging") return true;
  const domain = email.slice(email.lastIndexOf("@") + 1);
  return STAGING_DOMAINS.includes(domain);
}

/**
 * The sink for this environment. Dev and staging keep codes in the outbox (read back with `last-code`, staging's through
 * the developer's Cloudflare login); real sending is on plan 298's deploy checklist.
 */
export function mailSinkFor(env: Env, now: () => number): MailSink {
  if (env.ENVIRONMENT === "dev" || env.ENVIRONMENT === "staging") return devOutbox(env.DB, now);
  return {
    send: () => Promise.reject(new Error("No mail sink outside the local environment yet")),
  };
}
