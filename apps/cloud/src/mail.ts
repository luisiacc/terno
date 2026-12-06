import type { Env } from "./env";
import { domainOf, emailService, MailError, TEST_DOMAIN, type MailMessage, type Sent } from "./mail-send";

export { MailError, mayMailCode, type MailMessage, type Sent } from "./mail-send";

/**
 * Revision 4: where sign-in codes go. Locally, a dev-only table (tests and `pnpm --filter @terno/cloud last-code` read
 * it). Plan 302: on staging, Cloudflare Email Service sends them (the `EMAIL` binding), except to `@example.com`, which
 * receives no mail and is kept in the outbox for automated runs. Plan 340: in production, Email Service sends every
 * code and nothing is ever kept readable (`mayMailCode` refuses `@example.com` there first). Nothing reaches the console
 * either way.
 */
export interface MailSink {
  /** plan 304: the sender it went out as, or null when it was only kept (the outbox) */
  send(message: MailMessage): Promise<Sent>;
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
      return { from: null };
    },
  };
}

/** The sink for this environment and address. */
export function mailSinkFor(env: Env, now: () => number): MailSink {
  const outbox = devOutbox(env.DB, now);
  const production = env.ENVIRONMENT === "production";
  if (env.ENVIRONMENT !== "staging" && !production) return outbox;
  const real = env.EMAIL && env.MAIL_FROM ? emailService(env.EMAIL, { email: env.MAIL_FROM, name: "Terno" }) : null;
  return {
    send: (message) => {
      // never the outbox in production: a code there would be readable from the database
      if (!production && domainOf(message.to) === TEST_DOMAIN) return outbox.send(message);
      if (!real) return Promise.reject(new MailError("E_NOT_CONFIGURED"));
      return real.send(message);
    },
  };
}
