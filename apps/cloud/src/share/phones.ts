import { phoneRequest, type PhoneTarget } from "@terno/cloud-protocol";
import { sandboxTaken } from "../apple/state";
import { configured, deliver } from "../apple/push";
import type { SubscriptionRow } from "../billing";
import type { Ctx } from "../context";
import { choosePro } from "../eligibility";
import type { Env } from "../env";
import { json, readJson, Refusal } from "../http";
import { DAY, epochOf, isMember, type Core } from "./core";
import { shareObject, shareSession } from "./routes";

export async function phone(c: Ctx) {
  const s = await shareSession(c);
  const body = await readJson(c.req, phoneRequest, 1024);
  if (s.proSeenAt === null) throw new Refusal("share_gone", 410);
  if ("target" in body && body.target) {
    if (!s.pro) throw new Refusal("not_pro", 403);
    if (!configured(c.env, body.target)) throw new Refusal("unavailable", 503);
  }
  const state = await shareObject(c.env, s.accountId).phone(s.installId, s.tokenHash, body);
  if (!state) throw new Refusal("not_member", 403);
  return json(state);
}

export type PhoneRequest = ReturnType<typeof phoneRequest.parse>;

interface Destination extends Record<string, SqlStorageValue> {
  install: string;
  session: string;
  token: string;
  generation: string;
  sandbox: number;
  attempts: number;
  epoch: number;
  expires: number;
}

const spacing = 20 * 60_000;

export class Phones {
  constructor(private readonly core: Core, private readonly env: Env) {}

  register(install: string, session: string, body: PhoneRequest) {
    const { sql } = this.core;
    if (!isMember(this.core, install) || ("epoch" in body && epochOf(this.core) !== body.epoch)) return null;
    if ("target" in body) {
      if (!body.target) sql.exec("DELETE FROM phones WHERE install = ? AND session = ?", install, session);
      else {
        const { token, sandbox } = body.target;
        sql.exec(`INSERT INTO phones(install,session,epoch,token,sandbox,expires,generation) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(install) DO UPDATE SET session=excluded.session,token=excluded.token,sandbox=excluded.sandbox,
          expires=excluded.expires,generation=excluded.generation,delivered=CASE WHEN phones.token=excluded.token THEN delivered ELSE 0 END
          ON CONFLICT(token) DO NOTHING`, install, session, body.epoch, token, Number(sandbox), this.core.now() + 30 * DAY, crypto.randomUUID());
        this.core.armAlarm();
      }
    }
    const row = sql.exec<{ delivered: number }>("SELECT delivered FROM phones WHERE install = ? AND session = ? AND expires > ?", install, session, this.core.now()).toArray()[0];
    return { registered: !!row, delivered: !!row?.delivered };
  }

  /** One trailing wake, persisted even when the object hibernates. Never wait on Apple on a record write. */
  changed(writer: string) {
    const now = this.core.now();
    const scheduled = this.core.sql.exec<{ due: number }>(
      "UPDATE phones SET due = max(?, next) WHERE install != ? AND expires > ? AND due IS NULL RETURNING due", now + 500, writer, now,
    ).toArray();
    for (const row of scheduled) this.core.armAlarm(row.due - now);
  }

  async drain() {
    const { sql } = this.core;
    const now = this.core.now();
    sql.exec("DELETE FROM phones WHERE expires <= ?", now);
    const rows = sql.exec<Destination>("UPDATE phones SET next = ?1, due = NULL, attempts = attempts + 1 WHERE due <= ?2 RETURNING *", now + spacing, now).toArray();
    await Promise.all(rows.map((row) => this.send(row)));
    const next = sql.exec<{ due: number | null }>("SELECT min(due) AS due FROM phones").one().due;
    if (next !== null) this.core.armAlarm(Math.max(1, next - this.core.now()));
  }

  private async send(row: Destination) {
    const { sql } = this.core;
    const current = () => row.epoch === epochOf(this.core) && isMember(this.core, row.install) && !!sql.exec(
      "SELECT 1 FROM phones WHERE install = ? AND generation = ? AND expires > ?", row.install, row.generation, this.core.now(),
    ).toArray().length;
    try {
      const now = Date.now();
      const { results } = await this.env.DB.prepare(`SELECT * FROM subscriptions WHERE account_id = (
        SELECT account_id FROM sessions WHERE token_hash = ? AND install_id = ? AND revoked_at IS NULL AND expires_at > ?)`)
        .bind(row.session, row.install, now).all<SubscriptionRow>();
      if (!current()) return;
      const target: PhoneTarget = { token: row.token, sandbox: !!row.sandbox };
      const result = choosePro(results, now, { sandbox: sandboxTaken(this.env) }) ? await deliver(this.env, target, current) : "expired";
      if (!current()) return;
      if (result === "expired") sql.exec("DELETE FROM phones WHERE install = ?", row.install);
      else if (result === "retry") this.retry(row);
      else sql.exec("UPDATE phones SET attempts = 0, delivered = ? WHERE install = ?", Number(result === "accepted"), row.install);
    } catch {
      if (current()) this.retry(row);
    }
  }

  private retry(row: Destination) {
    this.core.sql.exec(row.attempts >= 3 ? "UPDATE phones SET attempts = 0 WHERE install = ?" : "UPDATE phones SET due = next WHERE install = ?", row.install);
  }
}
