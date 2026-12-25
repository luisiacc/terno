import { GOOGLE_WAKE_PATH, mailWakeRequest, type MailWakeResponse } from "@terno/cloud-protocol";
import { z } from "zod";
import { sandboxTaken } from "../apple/state";
import type { SubscriptionRow } from "../billing";
import { choosePro } from "../eligibility";
import type { Ctx } from "../context";
import { randomToken, sha256 } from "../crypto";
import type { Env } from "../env";
import { json, readJson, Refusal } from "../http";
import { verifyPubSub } from "../provider";
import { DAY } from "../share/core";
import { shareObject, shareSession } from "../share/routes";
import { throttle } from "../throttle";
import { project, provision, resources } from "./pubsub";

interface Lease {
  route: string;
  account_id: string;
  epoch: number;
  holds: string;
  kind: string;
  expires: number;
  busy_until: number;
  owner: string | null;
  renew: number;
  subscription: string | null;
}

const denied = () => new Refusal("not_member", 403);
const ok = (reply: MailWakeResponse = {}) => json(reply);

export async function mailWakes(c: Ctx) {
  const s = await shareSession(c);
  if (s.proSeenAt === null) throw denied();
  const body = await readJson(c.req, mailWakeRequest, 4096);
  if (!s.pro && !(body.op === "listen" && !body.holds.length)) throw denied();
  const object = shareObject(c.env, s.accountId);
  const db = c.env.DB;
  if (body.op === "arrived") {
    await throttle(db, "arrive:" + s.installId, 120, 3600000, c.now);
    if (!await object.mail(0, body.holds, [], s.installId)) throw denied();
    return ok();
  }
  const state = await object.mailbox(s.accountId, s.installId, s.tokenHash, body.op === "listen" ? body.holds : undefined, body.op === "ack" ? body.ids : undefined, body.op === "listen" ? body.epoch : undefined);
  if (!state) throw denied();
  const { epoch, holds } = state;
  if (body.op === "ack") return ok();
  if (body.op === "hint") {
    const renew = await db.prepare("SELECT 1 FROM mail_leases WHERE account_id=? AND epoch=? AND renew=1 LIMIT 1")
      .bind(s.accountId, epoch).first();
    return ok({ ...(state.hints.length && { hints: state.hints }), ...(renew && { renew: true }) });
  }
  if (body.op === "listen") {
    // Short exclusive window for DELETE. Reoffer failed withdrawals on the next reconciliation.
    const rows = await db.prepare(`UPDATE mail_leases SET busy_until=? WHERE account_id=? AND epoch=? AND renew=2
      AND kind='outlook' AND subscription IS NOT NULL AND owner=? AND expires>? AND busy_until<=?
      AND holds NOT IN (SELECT value FROM json_each(?)) RETURNING holds,subscription`)
      .bind(c.now + 60000, s.accountId, epoch, s.installId, c.now, c.now, JSON.stringify(holds)).all<Lease>();
    return ok({ removed: rows.results.flatMap((r) => r.subscription ? [{ holds: r.holds, subscription: r.subscription }] : []) });
  }
  if (body.op === "retired") {
    await db.prepare(`DELETE FROM mail_leases WHERE account_id=? AND epoch=? AND holds=? AND owner=? AND subscription=? AND renew=2`)
      .bind(s.accountId, epoch, body.holds, s.installId, body.subscription).run();
    return ok();
  }
  if (body.op === "commit") {
    if (body.expires <= c.now || body.expires > c.now + 8 * DAY || !holds.length) throw denied();
    const committed = await db.prepare(`UPDATE mail_leases SET expires=?,subscription=?,busy_until=0,owner=NULL,renew=0
      WHERE account_id=? AND epoch=? AND route=? AND owner=? AND renew!=2 AND busy_until>? AND kind=?
      AND holds IN (${holds.map(() => "?").join(",")})`).bind(body.expires, body.subscription, s.accountId, epoch, body.route,
        s.installId, c.now, body.subscription ? "outlook" : "gmail", ...holds).run();
    if (!committed.meta.changes) throw denied();
    return ok();
  }
  if (!holds.includes(body.holds)) throw denied();
  if (body.kind === "gmail") project(c.env);
  const count = await db.prepare("SELECT count(*) AS n FROM mail_leases WHERE account_id=? AND (epoch!=? OR holds!=?)")
    .bind(s.accountId, epoch, body.holds).first<{ n: number }>();
  if ((count?.n ?? 0) >= 64) throw new Refusal("too_many_tries", 429);
  await throttle(db, "claim:" + s.accountId, 150, 3600000, c.now);
  const lease = await db.prepare(`INSERT INTO mail_leases(route,account_id,epoch,holds,kind,expires,busy_until,owner)
      VALUES(?,?,?,?,?,0,?,?) ON CONFLICT(account_id,epoch,holds) DO UPDATE SET owner=excluded.owner,busy_until=excluded.busy_until,renew=1
      WHERE mail_leases.busy_until<=? AND (mail_leases.expires<=? OR mail_leases.renew!=0) AND mail_leases.kind=excluded.kind RETURNING *`)
    .bind(randomToken(), s.accountId, epoch, body.holds, body.kind, c.now + 120000, s.installId, c.now, c.now + 2 * DAY).first<Lease>();
  const current = lease ?? await db.prepare("SELECT * FROM mail_leases WHERE account_id=? AND epoch=? AND holds=?")
    .bind(s.accountId, epoch, body.holds).first<Lease>();
  if (!current || current.kind !== body.kind) throw denied();
  if (lease) {
    // A peer can leave between the first membership check and D1 awarding this claim.
    const check = async () => {
      const live = await object.mailbox(s.accountId, s.installId, s.tokenHash);
      if (live?.epoch === epoch && live.holds.includes(body.holds)) return;
      // Another phone may still need the same lease. Only orphan cleanup retires it.
      await db.prepare("UPDATE mail_leases SET owner=NULL,busy_until=0 WHERE route=? AND owner=? AND busy_until=? AND renew!=2")
        .bind(lease.route, lease.owner, lease.busy_until).run();
      throw denied();
    };
    await check();
    if (body.kind === "gmail" && lease.expires <= c.now) {
      await provision(c.env, lease.route);
      await check();
    }
  }
  return ok({ lease: {
    route: current.route, claimed: !!lease, expires: !lease && current.renew ? 0 : current.expires,
    subscription: current.expires > c.now ? current.subscription : null,
    ...(body.kind === "gmail" && { topic: resources(c.env, current.route).topic }),
  } });
}

const LIVE_GMAIL_LEASE = "mail_leases WHERE route=?1 AND kind='gmail' AND renew!=2 AND expires>?2";
// Unary + keeps SQLite off mail_leases_expiry (which matches nearly every live lease) so route PK probes run.
const LIVE_OUTLOOK_LEASE = "mail_leases WHERE kind='outlook' AND renew!=2 AND +expires>?1 AND route IN (SELECT value FROM json_each(?2))";

/** Provider callbacks have no Terno session. Decide Pro from the batched subscription rows before waking any object. */
function activeAccounts(c: Ctx, subs: readonly SubscriptionRow[]): Set<string> {
  const byAccount = new Map<string, SubscriptionRow[]>();
  for (const sub of subs) {
    if (!sub.account_id) continue;
    const list = byAccount.get(sub.account_id) ?? [];
    list.push(sub);
    byAccount.set(sub.account_id, list);
  }
  const policy = { sandbox: sandboxTaken(c.env) };
  const active = new Set<string>();
  for (const [id, list] of byAccount) {
    if (choosePro(list, c.now, policy)) active.add(id);
  }
  return active;
}

const googleBody = z.object({
  subscription: z.string().max(512),
  message: z.object({ messageId: z.string().min(1).max(128) }),
});
export async function gmail(c: Ctx) {
  await verifyPubSub(c, c.env.PUBLIC_ORIGIN + GOOGLE_WAKE_PATH);
  // Drop message.data (address and history cursor) without decoding it.
  const body = await readJson(c.req, googleBody);
  const match = /\/subscriptions\/terno-([A-Za-z0-9_-]{43})$/.exec(body.subscription);
  if (!match || body.subscription !== resources(c.env, match[1]!).subscription) throw denied();
  const db = c.env.DB;
  // One D1 trip for the lease and its account's subscriptions (plan 555).
  const [leases, subs] = await db.batch([
    db.prepare(`SELECT * FROM ${LIVE_GMAIL_LEASE}`).bind(match[1], c.now),
    db.prepare(`SELECT * FROM subscriptions WHERE account_id = (SELECT account_id FROM ${LIVE_GMAIL_LEASE})`).bind(match[1], c.now),
  ]);
  const row = leases!.results[0] as Lease | undefined;
  if (row && choosePro(subs!.results as SubscriptionRow[], c.now, { sandbox: sandboxTaken(c.env) })) {
    await shareObject(c.env, row.account_id).mail(row.epoch, row.holds, [await sha256(row.route + ":" + body.message.messageId)]);
  }
  return new Response(null, { status: 204 });
}

const graphBody = z.object({ value: z.array(z.unknown()).max(100) });
const notice = z.object({
  clientState: z.string().regex(/^[A-Za-z0-9_-]{43}$/), subscriptionId: z.string().min(1).max(128),
  changeType: z.literal("created").optional(), lifecycleEvent: z.enum(["reauthorizationRequired", "missed", "subscriptionRemoved"]).optional(),
  resourceData: z.object({ id: z.string().min(1).max(2048) }).optional(),
});
export async function graph(c: Ctx) {
  const token = c.url.searchParams.get("validationToken");
  if (token !== null) {
    if (!token || token.length > 4096) throw new Refusal("bad_request", 400);
    return new Response(token, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  const body = await readJson(c.req, graphBody, 256 * 1024);
  const groups = new Map<string, z.infer<typeof notice>[]>();
  for (const item of body.value) {
    const parsed = notice.safeParse(item);
    if (!parsed.success) continue;
    const e = parsed.data;
    const group = groups.get(e.clientState) ?? [];
    group.push(e);
    groups.set(e.clientState, group);
  }
  if (groups.size) {
    const db = c.env.DB;
    const routes = JSON.stringify([...groups.keys()]);
    // One D1 trip for matched leases and their accounts' subscriptions (plan 555).
    const [leases, subs] = await db.batch([
      db.prepare(`SELECT * FROM ${LIVE_OUTLOOK_LEASE}`).bind(c.now, routes),
      db.prepare(`SELECT * FROM subscriptions WHERE account_id IN (SELECT account_id FROM ${LIVE_OUTLOOK_LEASE})`).bind(c.now, routes),
    ]);
    const rows = leases!.results as Lease[];
    const active = activeAccounts(c, subs!.results as SubscriptionRow[]);
    const renewUpdates: D1PreparedStatement[] = [];
    const wakes: { row: Lease; ids: string[]; renew: boolean }[] = [];
    for (const row of rows) {
      const events = groups.get(row.route)!.filter((e) => e.subscriptionId === row.subscription);
      const removed = events.some((e) => e.lifecycleEvent === "subscriptionRemoved");
      const renew = removed || events.some((e) => e.lifecycleEvent === "reauthorizationRequired");
      if (renew) {
        // Remember lifecycle renewals even during a Pro lapse (plan 493), before waking any phone.
        renewUpdates.push(
          db.prepare("UPDATE mail_leases SET renew=1,subscription=? WHERE route=? AND subscription=? AND renew!=2")
            .bind(removed ? null : row.subscription, row.route, row.subscription),
        );
      }
      if (!active.has(row.account_id)) continue;
      const ids = events.flatMap((e) => e.lifecycleEvent ? [e.lifecycleEvent + c.rid]
        : e.changeType && e.resourceData ? [e.resourceData.id] : []);
      if (ids.length) wakes.push({ row, ids, renew });
    }
    if (renewUpdates.length) await db.batch(renewUpdates);
    // Settle all chunks before rethrowing so a failed wake cannot strand later routes whose subscription was cleared.
    let firstError: { reason: unknown } | undefined;
    for (let i = 0; i < wakes.length; i += 6) {
      const settled = await Promise.allSettled(wakes.slice(i, i + 6).map(async ({ row, ids, renew }) => {
        await shareObject(c.env, row.account_id).mail(row.epoch, row.holds,
          await Promise.all(ids.map((id) => sha256(row.route + ":" + row.subscription + ":" + id))), undefined, renew);
      }));
      if (!firstError) {
        const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (rejected) firstError = { reason: rejected.reason };
      }
    }
    if (firstError) throw firstError.reason;
  }
  return new Response(null, { status: 202 });
}

export async function sweepMail(env: Env, now: number) {
  const db = env.DB;
  await db.prepare("DELETE FROM mail_leases WHERE kind!='gmail' AND expires<=? AND busy_until<=?").bind(now, now).run();
  // Google has a finite topic quota. Prioritize cleanup, without one failed delete blocking the batch.
  for (let page = 0; page < 10; page++) {
    const old = await db.prepare(`UPDATE mail_leases SET busy_until=?,owner=NULL WHERE route IN
      (SELECT route FROM mail_leases WHERE kind='gmail' AND expires<=? AND busy_until<=? ORDER BY expires LIMIT 10) RETURNING *`)
      .bind(now + 300000, now, now).all<Lease>();
    if (!old.results.length) break;
    for (const row of old.results) {
      try {
        await provision(env, row.route, true);
        await db.prepare("DELETE FROM mail_leases WHERE route=? AND busy_until=?").bind(row.route, now + 300000).run();
      } catch {
        await db.prepare("UPDATE mail_leases SET busy_until=? WHERE route=? AND busy_until=?")
          .bind(now + DAY, row.route, now + 300000).run();
      }
    }
  }
}
