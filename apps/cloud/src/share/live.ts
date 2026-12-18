import { LIVE_PATH, LIVE_PROTOCOL, liveTicket } from "@terno/cloud-protocol";
import { unauthorized } from "../auth";
import type { Ctx } from "../context";
import { randomToken, sha256 } from "../crypto";
import { json, readCapped, Refusal } from "../http";
import { epochOf, isMember, type Core } from "./core";
import { shareObject, shareSession } from "./routes";

/** A socket has no session credential. Its one-use ticket travels only in the offered protocols, never the URL. */
export async function issueTicket(c: Ctx): Promise<Response> {
  const s = await shareSession(c);
  if (!s.pro) throw new Refusal("not_pro", 403);
  if (s.proSeenAt === null) throw new Refusal("share_gone", 410);
  await readCapped(c.req, 256);
  const epoch = await shareObject(c.env, s.accountId).nonMemberEpoch(s.installId);
  if (epoch !== null) throw new Refusal("not_member", 403, undefined, undefined, epoch);
  const ticket = randomToken();
  await c.env.DB.prepare("UPDATE sessions SET live_hash = ?, live_until = ? WHERE token_hash = ?")
    .bind(await sha256(ticket), c.now + 30_000, s.tokenHash).run();
  return json({ ticket });
}

export async function subscribe(c: Ctx): Promise<Response> {
  const [protocol, ticket, extra] = (c.req.headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim());
  if (c.req.headers.get("upgrade")?.toLowerCase() !== "websocket" || protocol !== LIVE_PROTOCOL || !ticket || extra !== undefined || !liveTicket.safeParse(ticket).success) throw unauthorized();
  const who = await c.env.DB.prepare(`UPDATE sessions SET live_hash = NULL, live_until = NULL
    WHERE live_hash = ?1 AND live_until > ?2 AND revoked_at IS NULL AND expires_at > ?2
    RETURNING account_id, install_id, token_hash`)
    .bind(await sha256(ticket), c.now).first<{ account_id: string; install_id: string; token_hash: string }>();
  if (!who) throw unauthorized();
  // Only the Worker can reach this object. Replace all caller headers with the redeemed session's identity.
  return shareObject(c.env, who.account_id).fetch(new URL(LIVE_PATH, c.url), {
    headers: { upgrade: "websocket", "sec-websocket-protocol": LIVE_PROTOCOL, "x-install": who.install_id, "x-session-hash": who.token_hash },
  });
}

interface Listener {
  install: string;
  hash: string;
  epoch: number;
}

/** The object can hibernate between writes. Only the sequence travels here, never a record or its identity. */
export class LiveRecords {
  constructor(private readonly ctx: DurableObjectState, private readonly db: D1Database, private readonly core: Core) {}

  accept(request: Request): Response {
    const install = request.headers.get("x-install");
    const hash = request.headers.get("x-session-hash");
    if (!install || !hash || !isMember(this.core, install)) return unauthorized().response();
    this.close(install);
    if (this.ctx.getWebSockets().length >= 64) return new Refusal("share_busy", 429).response();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [install]);
    server.serializeAttachment({ install, hash, epoch: epochOf(this.core) } satisfies Listener);
    server.send(String(this.core.meta.num("seq")));
    return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": LIVE_PROTOCOL } });
  }

  close(install?: string): void {
    for (const socket of this.ctx.getWebSockets(install)) close(socket);
  }

  /** After commit, off the push's critical path. A failed check disconnects the listener so it catches up on reconnect. */
  changed(writer: string, seq: number): void {
    const peers = this.ctx.getWebSockets().map((socket) => ({ socket, who: socket.deserializeAttachment() as Listener }))
      .filter(({ who }) => who.install !== writer);
    if (!peers.length) return;
    this.ctx.waitUntil(this.notify(peers, seq).catch(() => { for (const { socket } of peers) close(socket); }));
  }

  private async notify(peers: { socket: WebSocket; who: Listener }[], seq: number): Promise<void> {
    const hashes = JSON.stringify(peers.map(({ who }) => who.hash));
    const rows = await this.db.prepare(`SELECT token_hash FROM sessions
      WHERE token_hash IN (SELECT value FROM json_each(?)) AND revoked_at IS NULL AND expires_at > ?`)
      .bind(hashes, Date.now()).all<{ token_hash: string }>();
    const live = new Set(rows.results.map((r) => r.token_hash));
    for (const { socket, who } of peers) {
      if (!live.has(who.hash) || who.epoch !== epochOf(this.core) || !isMember(this.core, who.install)) close(socket);
      else {
        try { socket.send(String(seq)); } catch { close(socket); }
      }
    }
  }
}

function close(socket: WebSocket): void {
  // Some clients stay CLOSING until TCP teardown. End the subscription before the close handshake.
  try { socket.send(""); } catch { /* the peer already left */ }
  try { socket.close(1000); } catch { /* the peer already left */ }
}
