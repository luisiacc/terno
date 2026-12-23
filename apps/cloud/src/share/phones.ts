import { ALERTS_PER_HOUR, phoneRequest, type AlertRequest, type PhoneTarget } from "@terno/cloud-protocol";
import { sandboxTaken } from "../apple/state";
import { configured, deliver } from "../apple/push";
import type { SubscriptionRow } from "../billing";
import type { Ctx } from "../context";
import { choosePro } from "../eligibility";
import type { Env } from "../env";
import { json, readJson, Refusal } from "../http";
import { DAY, epochOf, HOUR, initialized, isMember, wakeable, type Core } from "./core";
import { shareObject, shareSession } from "./routes";

export async function phone(c: Ctx) {
  const s = await shareSession(c);
  const body = await readJson(c.req, phoneRequest, 8192);
  if ("target" in body && body.target) {
    if (!s.pro) throw new Refusal("not_pro", 403);
    if (!configured(c.env, body.target)) throw new Refusal("unavailable", 503);
    // plan 540: a phone alone has nothing set up. The row first: an object without one would never be cleaned up
    if (s.proSeenAt === null)
      await c.env.DB.prepare("INSERT INTO share_objects (account_id, created_at, pro_seen_at) VALUES (?1, ?2, ?2) ON CONFLICT(account_id) DO NOTHING").bind(s.accountId, c.now).run();
  } else if (s.proSeenAt === null) throw new Refusal("share_gone", 410);
  const state = await shareObject(c.env, s.accountId).phone(s.installId, s.tokenHash, body);
  if (!state) throw new Refusal("not_member", 403);
  return json(state);
}

export type PhoneRequest = ReturnType<typeof phoneRequest.parse>;

interface Destination extends Record<string, SqlStorageValue> {
  install: string;
  next: number;
  session: string;
  token: string;
  generation: string;
  sandbox: number;
  attempts: number;
  epoch: number;
  expires: number;
  hint: string | null;
  mail_due: number;
  sync_due: number;
}

interface Hint { holds: string; id: string }

/**
 * Plan 540: a bucket of three wakes, one back every 20 minutes (Apple's advice is two or three an hour). `next` is when
 * the bucket is full again, so a wake may go while it is under three away. Mail may take the last one; other devices'
 * decisions alone always leave it.
 */
const spacing = 20 * 60_000;
const mailFrom = (next: number) => next - 2 * spacing;
/** Apple was busy or away: not at once, whatever the bucket holds */
const again = 5 * 60_000;
/** notices kept by their ids at most, the newest */
const NOTICES_KEPT = 1000;

export class Phones {
  constructor(private readonly core: Core, private readonly env: Env, private readonly wiped: () => boolean) {}

  register(install: string, session: string, body: PhoneRequest) {
    const { sql } = this.core;
    if (!wakeable(this.core, install) || ("epoch" in body && epochOf(this.core) !== body.epoch)) return null;
    let displaced = false;
    const wanted = () => sql.exec<{ alerts: string }>("SELECT alerts FROM phones WHERE install=? AND expires>?", install, this.core.now()).toArray()[0]?.alerts ?? "[]";
    const before = wanted();
    if ("said" in body) this.said(install, body.said);
    if ("target" in body) {
      if (!body.target) sql.exec("DELETE FROM phones WHERE install = ?", install);
      else {
        const { token, sandbox } = body.target;
        const alerts = JSON.stringify([...new Set(body.alerts ?? [])].sort());
        const expires = this.core.now() + 30 * DAY;
        this.core.storage.transactionSync(() => {
          // An unchanged renewal must not invalidate a send which already claimed its wake.
          if (sql.exec("UPDATE phones SET expires=?, alerts=? WHERE install=? AND session=? AND token=? AND sandbox=?",
            expires, alerts, install, session, token, Number(sandbox)).rowsWritten) return;
          // before any device is set up nothing tells two phones apart: the newest one has the account (plan 540)
          const previous = sql.exec<{ due: number | null; next: number; attempts: number; mail: string; hint: string | null; install: string; mail_due: number; sync_due: number }>(
            "DELETE FROM phones WHERE token=? OR install=? OR ? RETURNING due,next,attempts,mail,hint,install,mail_due,sync_due", token, install, Number(!initialized(this.core)),
          ).toArray();
          displaced = previous.some((r) => r.install !== install && r.mail !== "[]");
          const same = previous.find((r) => r.install === install);
          const next = Math.max(0, ...previous.map((r) => r.next));
          const pending = previous.flatMap((r) => r.due !== null ? [r.due] : r.attempts ? [mailFrom(r.next)] : []);
          const due = pending.length ? Math.max(mailFrom(next), Math.min(...pending)) : null;
          sql.exec(`INSERT INTO phones(install,session,epoch,token,sandbox,expires,generation,next,due,mail,hint,mail_due,sync_due,alerts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            install, session, body.epoch, token, Number(sandbox), expires, crypto.randomUUID(), next, due, same?.mail ?? "[]", same?.hint ?? null, same?.mail_due ?? 0, Number(previous.some((r) => r.sync_due)), alerts);
          if (due !== null) this.core.armAlarm(due - this.core.now());
        });
        this.core.armAlarm();
      }
    }
    const row = sql.exec<{ delivered: number }>("SELECT delivered FROM phones WHERE install = ? AND session = ? AND expires > ?", install, session, this.core.now()).toArray()[0];
    return { registered: !!row, delivered: !!row?.delivered, displaced, wants: wanted() !== before };
  }

  count(): number {
    return this.core.sql.exec<{ n: number }>("SELECT count(*) AS n FROM phones").one().n;
  }

  /**
   * Plan 540 stage 3: another device's notice, sealed for one phone. Sent once whoever finds the mail, only while the phone
   * asks for that mailbox, and never stored: its id alone is kept, for a day.
   */
  async alert(writer: string, { to, epoch, holds, id, ct }: AlertRequest): Promise<"sent" | "said" | "unwanted" | "limited" | "failed"> {
    const { sql } = this.core;
    const now = this.core.now();
    const phone = to === writer || !isMember(this.core, to) ? undefined
      : sql.exec<Destination & { alerts: string }>("SELECT * FROM phones WHERE install=? AND epoch=? AND expires>?", to, epochOf(this.core), now).toArray()[0];
    if (!phone || !(JSON.parse(phone.alerts) as string[]).includes(holds)) return "unwanted";
    if (sql.exec("SELECT 1 FROM notices WHERE id=? AND at>?", id, now - DAY).toArray().length) return "said";
    if (sql.exec<{ n: number }>("SELECT count(*) AS n FROM notices WHERE install=? AND at>? AND sent>0", to, now - HOUR).one().n >= ALERTS_PER_HOUR) return "limited";
    // claimed before anything is awaited: two devices never send one notice
    sql.exec("INSERT OR REPLACE INTO notices(id,install,at,sent) VALUES(?,?,?,1)", id, to, now);
    this.core.armAlarm();
    const current = () => !this.wiped() && !!sql.exec("SELECT 1 FROM phones WHERE install=? AND generation=? AND epoch=? AND expires>? AND EXISTS (SELECT 1 FROM json_each(phones.alerts) WHERE value=?)",
      to, phone.generation, epochOf(this.core), this.core.now(), holds).toArray().length;
    try {
      const live = await this.env.DB.prepare("SELECT 1 FROM sessions WHERE token_hash=? AND install_id=? AND revoked_at IS NULL AND expires_at>?").bind(phone.session, to, Date.now()).first();
      const result = live ? await deliver(this.env, { token: phone.token, sandbox: !!phone.sandbox }, current, fetch, { id, epoch, ct }) : "expired";
      if (this.wiped()) return result === "accepted" ? "sent" : "failed";
      if (result === "accepted") {
        // it was shown: it counts for the hour, whatever the phone says of it later
        sql.exec("UPDATE notices SET sent=2 WHERE id=?", id);
        return "sent";
      }
      if (result === "expired") sql.exec("DELETE FROM phones WHERE install=? AND generation=?", to, phone.generation);
    } catch {
      if (this.wiped()) return "failed";
    }
    // nothing was shown: another device may still say it, unless the phone itself did meanwhile
    sql.exec("DELETE FROM notices WHERE id=? AND sent=1", id);
    return "failed";
  }

  /** what a phone said by itself: no other device's alert repeats it */
  private said(install: string, ids: string[]) {
    const { sql } = this.core;
    if (!isMember(this.core, install)) return;
    sql.exec("INSERT INTO notices(id,install,at,sent) SELECT value,?,?,0 FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET sent=0 WHERE sent=1", install, this.core.now(), JSON.stringify(ids));
    sql.exec("DELETE FROM notices WHERE id IN (SELECT id FROM notices ORDER BY at DESC LIMIT -1 OFFSET ?)", NOTICES_KEPT);
    this.core.armAlarm();
  }

  sweepNotices(now: number) {
    this.core.sql.exec("DELETE FROM notices WHERE at<=?", now - DAY);
  }

  /** One trailing wake, persisted even when the object hibernates. Never wait on Apple on a record write. */
  changed(writer: string) {
    const now = this.core.now();
    this.core.sql.exec("UPDATE phones SET sync_due=1 WHERE sync_due!=1 AND install!=? AND expires>?", writer, now);
    const scheduled = this.core.sql.exec<{ due: number }>(
      "UPDATE phones SET due = max(?, next - ?) WHERE install != ? AND expires > ? AND due IS NULL RETURNING due", now + 500, spacing, writer, now,
    ).toArray();
    for (const row of scheduled) this.core.armAlarm(row.due - now);
  }

  mailbox(install: string, session: string, holds?: string[], ack?: string[], epoch?: number) {
    const { sql } = this.core;
    if (!wakeable(this.core, install)) return null;
    const row = sql.exec<{ mail: string; hint: string | null; epoch: number }>(
      "SELECT mail,hint,epoch FROM phones WHERE install=? AND session=? AND expires>?", install, session, this.core.now(),
    ).toArray()[0];
    if (!row || row.epoch !== epochOf(this.core) || (epoch !== undefined && epoch !== row.epoch)) return null;
    const before = JSON.parse(row.mail) as string[];
    const current = holds ?? before;
    const hints = (JSON.parse(row.hint ?? "[]") as Hint[]).filter((item) => current.includes(item.holds) && !ack?.includes(item.id));
    const changed = !!holds && JSON.stringify(holds) !== row.mail;
    if (changed || ack) {
      sql.exec("UPDATE phones SET mail=?1,hint=?2,mail_due=CASE WHEN ?2 IS NULL THEN 0 ELSE mail_due END WHERE install=?3", JSON.stringify(current), hints.length ? JSON.stringify(hints) : null, install);
      if (ack && hints.length) this.mailDue(install);
      // nothing more to fetch: a wake due for mail alone would spend one on nothing; decisions keep their own time
      else if (!hints.length) sql.exec("UPDATE phones SET due=CASE WHEN sync_due=1 THEN max(due,next-?) END WHERE install=? AND due IS NOT NULL", spacing, install);
    }
    const removed = before.filter((h) => !current.includes(h));
    if (removed.length) {
      const others = new Set(sql.exec<{ mail: string }>("SELECT mail FROM phones WHERE expires>?", this.core.now()).toArray()
        .flatMap((r) => JSON.parse(r.mail) as string[]));
      return { changed, epoch: row.epoch, holds: current, removed: removed.filter((h) => !others.has(h)), hints: [] as Hint[] };
    }
    return { changed, epoch: row.epoch, holds: current, removed: [], hints };
  }

  mail(epoch: number, holds: string, events: string[], writer?: string) {
    const { sql } = this.core;
    if (epoch !== epochOf(this.core) || (writer && !isMember(this.core, writer))) return false;
    const now = this.core.now();
    if (!writer) {
      const fresh = sql.exec("INSERT OR IGNORE INTO mail_events SELECT value,? FROM json_each(?)", now, JSON.stringify(events));
      if (!fresh.rowsWritten) return true;
      sql.exec("DELETE FROM mail_events WHERE id IN (SELECT id FROM mail_events ORDER BY at DESC LIMIT -1 OFFSET 512)");
    }
    const rows = sql.exec<{install: string; hint: string | null}>(`SELECT install,hint FROM phones
      WHERE install!=? AND expires>? AND EXISTS (SELECT 1 FROM json_each(phones.mail) WHERE value=?)`, writer ?? "", now, holds).toArray();
    for (const row of rows) {
      const hints = (JSON.parse(row.hint ?? "[]") as Hint[]).filter((h) => h.holds !== holds);
      hints.push({ holds, id: crypto.randomUUID() });
      sql.exec("UPDATE phones SET hint=? WHERE install=?", JSON.stringify(hints), row.install);
      this.mailDue(row.install);
    }
    return true;
  }

  /** A wake for mail, sooner than one already due for decisions alone when the bucket allows it. */
  private mailDue(install: string) {
    const { sql } = this.core;
    const now = this.core.now();
    const row = sql.exec<{ due: number | null; next: number }>("SELECT due,next FROM phones WHERE install=?", install).one();
    const due = Math.min(row.due ?? Infinity, Math.max(now + 500, mailFrom(row.next)));
    sql.exec("UPDATE phones SET mail_due=1,due=? WHERE install=?", due, install);
    this.core.armAlarm(Math.max(1, due - now));
  }

  async drain() {
    const { sql } = this.core;
    const now = this.core.now();
    sql.exec("DELETE FROM phones WHERE expires <= ?", now);
    const rows = sql.exec<Destination>(`UPDATE phones SET next = max(next, ?1) + ?2, due = NULL, sync_due = min(sync_due, 1) * 2, attempts = attempts + 1
      WHERE install IN (SELECT install FROM phones WHERE due <= ?1 ORDER BY mail_due DESC, due LIMIT 6) RETURNING *`, now, spacing).toArray();
    if (rows.length) {
      const db = this.env.DB;
      const live = `SELECT token_hash, install_id, account_id FROM sessions WHERE token_hash IN (${rows.map(() => "?").join(",")})
        AND revoked_at IS NULL AND expires_at > ?`;
      const args = [...rows.map((r) => r.session), Date.now()];
      try {
        const [sessions, subs] = await db.batch([
          db.prepare(live).bind(...args),
          db.prepare(`SELECT * FROM subscriptions WHERE account_id IN (SELECT account_id FROM (${live}))`).bind(...args),
        ]);
        if (this.wiped()) return;
        const pro = choosePro(subs!.results as unknown as SubscriptionRow[], Date.now(), { sandbox: sandboxTaken(this.env) });
        await Promise.all(rows.map((r) => this.send(r, !!pro && (sessions!.results as { token_hash: string; install_id: string }[]).some((s) => s.token_hash === r.session && s.install_id === r.install))));
      } catch {
        if (this.wiped()) return;
        for (const row of rows) this.retry(row);
      }
    }
    if (this.wiped()) return;
    const next = sql.exec<{ due: number | null }>("SELECT min(due) AS due FROM phones").one().due;
    if (next !== null) this.core.armAlarm(Math.max(1, next - this.core.now()));
  }

  private async send(row: Destination, eligible: boolean) {
    const { sql } = this.core;
    const current = () => !this.wiped() && row.epoch === epochOf(this.core) && wakeable(this.core, row.install) && !!sql.exec(
      "SELECT 1 FROM phones WHERE install = ? AND generation = ? AND expires > ?", row.install, row.generation, this.core.now(),
    ).toArray().length;
    try {
      if (!current()) return;
      const target: PhoneTarget = { token: row.token, sandbox: !!row.sandbox };
      const result = eligible ? await deliver(this.env, target, current, fetch, row.mail_due ? "mail" : "sync") : "expired";
      if (!current()) return;
      if (result === "expired") sql.exec("DELETE FROM phones WHERE install = ?", row.install);
      else if (result === "retry") this.retry(row);
      else sql.exec(`UPDATE phones SET attempts=0, delivered=?, mail_due=CASE WHEN hint IS ? THEN 0 ELSE mail_due END, sync_due=sync_due % 2
        WHERE install=?`, Number(result === "accepted"), row.hint, row.install);
    } catch {
      if (current()) this.retry(row);
    }
  }

  private retry(row: Destination) {
    const { sql } = this.core;
    if (row.attempts >= 3) sql.exec("UPDATE phones SET attempts = 0, sync_due = sync_due % 2 WHERE generation = ?", row.generation);
    else sql.exec("UPDATE phones SET due = ?, sync_due = min(sync_due, 1) WHERE generation = ?", Math.max(this.core.now() + again, row.next - (row.mail_due ? 2 : 1) * spacing), row.generation);
  }
}
