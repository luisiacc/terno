import { GOOGLE_WAKE_PATH, mailWakeRequest, type MailWakeResponse } from "@terno/cloud-protocol";
import { z } from "zod";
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
    if (!await object.mail(0, body.holds, "", s.installId)) throw denied();
    return ok();
  }
  const state = await object.mailbox(s.installId, s.tokenHash, body.op === "listen" ? body.holds : undefined, body.op === "hint");
  if (!state) throw denied();
  const { epoch, holds } = state;
  if (body.op === "hint") return ok({ hint: state.hint });
  if (body.op === "listen") {
    if (!state.removed.length) return ok();
    // Retire with the daily sweep. Another phone can reclaim the same lease before that.
    const rows = await db.prepare(`UPDATE mail_leases SET expires=0, busy_until=0, owner=NULL
      WHERE account_id=? AND epoch=? AND holds IN (${state.removed.map(() => "?").join(",")}) RETURNING holds,subscription`)
      .bind(s.accountId, epoch, ...state.removed).all<Lease>();
    return ok({ removed: rows.results.flatMap((r) => r.subscription ? [{ holds: r.holds, subscription: r.subscription }] : []) });
  }
  if (body.op === "commit") {
    if (body.expires <= c.now || body.expires > c.now + 8 * DAY || !holds.length) throw denied();
    const committed = await db.prepare(`UPDATE mail_leases SET expires=?,subscription=?,busy_until=0,owner=NULL
      WHERE account_id=? AND epoch=? AND route=? AND owner=? AND busy_until>? AND kind=?
      AND holds IN (${holds.map(() => "?").join(",")})`).bind(body.expires, body.subscription, s.accountId, epoch, body.route,
        s.installId, c.now, body.subscription ? "outlook" : "gmail", ...holds).run();
    if (!committed.meta.changes) throw denied();
    return ok();
  }
  if (!holds.includes(body.holds)) throw denied();
  if (body.kind === "gmail") project(c.env);
  await throttle(db, "claim:" + s.accountId, 150, 3600000, c.now);
  const lease = await db.prepare(`INSERT INTO mail_leases(route,account_id,epoch,holds,kind,expires,busy_until,owner)
      VALUES(?,?,?,?,?,0,?,?) ON CONFLICT(account_id,epoch,holds) DO UPDATE SET owner=excluded.owner,busy_until=excluded.busy_until
      WHERE mail_leases.busy_until<=? AND mail_leases.expires<=? AND mail_leases.kind=excluded.kind RETURNING *`)
    .bind(randomToken(), s.accountId, epoch, body.holds, body.kind, c.now + 120000, s.installId, c.now, c.now + 2 * DAY).first<Lease>();
  const current = lease ?? await db.prepare("SELECT * FROM mail_leases WHERE account_id=? AND epoch=? AND holds=?")
    .bind(s.accountId, epoch, body.holds).first<Lease>();
  if (!current || current.kind !== body.kind) throw denied();
  if (lease && body.kind === "gmail" && lease.expires <= c.now) await provision(c.env, lease.route);
  return ok({ lease: {
    route: current.route, claimed: !!lease, expires: current.expires,
    subscription: current.expires > c.now ? current.subscription : null,
    ...(body.kind === "gmail" && { topic: resources(c.env, current.route).topic }),
  } });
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
  await dispatch(c, match[1]!, "gmail", body.message.messageId);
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
  const seen = new Set<string>();
  for (const item of body.value) {
    const parsed = notice.safeParse(item);
    if (!parsed.success) continue;
    const e = parsed.data;
    const id = e.lifecycleEvent ?? (e.changeType && e.resourceData?.id);
    if (!id || (!e.lifecycleEvent && seen.has(e.clientState))) continue;
    seen.add(e.clientState);
    await dispatch(c, e.clientState, "outlook", id, e.subscriptionId, e.lifecycleEvent);
  }
  return new Response(null, { status: 202 });
}

async function dispatch(c: Ctx, route: string, kind: string, id: string, subscription?: string, lifecycle?: string) {
  const row = await c.env.DB.prepare("SELECT * FROM mail_leases WHERE route=? AND kind=? AND expires>?")
    .bind(route, kind, c.now).first<Lease>();
  if (!row || (subscription && subscription !== row.subscription)) return;
  const event = await sha256(route + ":" + id);
  await shareObject(c.env, row.account_id).mail(row.epoch, row.holds, event);
  if (lifecycle && lifecycle !== "missed") {
    await c.env.DB.prepare("UPDATE mail_leases SET expires=?,subscription=? WHERE route=? AND subscription=?")
      .bind(c.now + 60000, lifecycle === "subscriptionRemoved" ? null : subscription, route, subscription).run();
  }
}

export async function sweepMail(env: Env, now: number) {
  const db = env.DB;
  const old = await db.prepare(`UPDATE mail_leases SET busy_until=? WHERE route IN
    (SELECT route FROM mail_leases WHERE expires<=? AND busy_until<=? ORDER BY expires LIMIT 20) RETURNING *`)
    .bind(now + 300000, now, now).all<Lease>();
  for (const row of old.results) {
    if (row.kind === "gmail") await provision(env, row.route, true);
    await db.prepare("DELETE FROM mail_leases WHERE route=? AND busy_until=?").bind(row.route, now + 300000).run();
  }
}
