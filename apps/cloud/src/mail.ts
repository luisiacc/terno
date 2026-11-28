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

/** the dev outbox keeps this many messages */
const OUTBOX_KEEP = 200;

export function devOutbox(db: D1Database, now: () => number): MailSink {
  return {
    async send({ to, subject, text }) {
      await db.batch([
        db.prepare("INSERT INTO dev_outbox (to_email, subject, body, created_at) VALUES (?, ?, ?, ?)").bind(to, subject, text, now()),
        db.prepare("DELETE FROM dev_outbox WHERE id <= (SELECT MAX(id) FROM dev_outbox) - ?").bind(OUTBOX_KEEP),
      ]);
    },
  };
}

/** The sink for this environment; only the local one exists until a deploy plan adds real sending. */
export function mailSinkFor(env: Env, now: () => number): MailSink {
  if (env.ENVIRONMENT === "dev") return devOutbox(env.DB, now);
  return {
    send: () => Promise.reject(new Error("No mail sink outside the local environment yet")),
  };
}
