/**
 * Plan 320 §3: `AccountShare`, one SQLite Durable Object per Terno account (`idFromName(accountId)` from the session,
 * never the body). The constructor only brings the schema up to date. Each route is synchronous SQL in one turn after
 * its signature is checked; a held wait registers in memory before the turn yields and clears its timer whenever it
 * ends, so an idle object keeps nothing running and can hibernate. One alarm, armed only while something can expire.
 */
import { DurableObject } from "cloudflare:workers";
import { ANSWER_TTL_MS, fromBase64Url, isCalendarKind, SHARE_BOUNDS, SHARE_NEW_KEY_ROUTES, SHARE_SIGNED_ROUTES, verifySharedSignature, type AlertRequest, type ShareRoute, type ShareSigRoute } from "@terno/cloud-protocol";
import type { Env } from "../env";
import { Refusal } from "../http";
import * as calls from "./calls";
import { DAY, HOUR, epochOf, initialized, isMember, Meta, ok, requireEpoch, requireMember, requireStepUp, Waiters, Window, type Core, type ShareCall, type ShareReply } from "./core";
import * as devices from "./devices";
import { setHome } from "./homes";
import * as joins from "./joins";
import { Phones, type PhoneRequest } from "./phones";
import { LiveRecords } from "./live";
import * as pairing from "./pairing";
import { grantSession, grantStands, preCall, preJoin, sweepGrants, type PreJoinArgs } from "./presession";
import { pull, push } from "./records";
import { claimSend, reportSend, sendStatus, setSend, sweepSends } from "./sends";
import { migrate } from "./schema";

type Handler = (core: Core, call: ShareCall) => ShareReply | Promise<ShareReply>;

const ROUTES: Readonly<Record<ShareRoute, Handler>> = {
  "calls/lookup": calls.lookup,
  "calls/claim": calls.claim,
  "calls/wait": calls.wait,
  "calls/put": calls.put,
  "calls/release": calls.release,
  clear: calls.clear,
  "records/pull": pull,
  "records/push": push,
  "homes/set": setHome,
  "devices/list": devices.listDevices,
  "devices/remove": devices.removeDevice,
  "start-over": devices.startOver,
  "pair/open": pairing.open,
  "pair/join": pairing.join,
  "pair/msg": pairing.message,
  "pair/wait": pairing.wait,
  "pair/commit": pairing.commit,
  "pair/cancel": pairing.cancel,
  "pair/code": pairing.code,
  "join/ask": joins.ask,
  "join/pending": joins.pending,
  "join/wait": joins.wait,
  "join/answer": joins.answer,
  "join/decline": joins.decline,
  "join/done": joins.done,
  "join/cancel": joins.cancel,
  bootstrap: joins.bootstrap,
  "sends/set": setSend,
  "sends/claim": claimSend,
  "sends/report": reportSend,
  "sends/status": sendStatus,
  alert: async (core, call) => {
    const request = call.body as AlertRequest;
    requireEpoch(core, request.epoch);
    return ok(core, { state: await core.alert(call.installId, request) });
  },
};

const SIGNED: ReadonlySet<string> = new Set([...SHARE_SIGNED_ROUTES, ...SHARE_NEW_KEY_ROUTES]);

/** the sweep's page (§3.3) */
const PAGE = SHARE_BOUNDS.sweepPage;

export class AccountShare extends DurableObject<Env> implements Core {
  readonly sql: SqlStorage;
  readonly storage: DurableObjectStorage;
  readonly meta: Meta;
  readonly waiting = { n: 0 };
  readonly answers = new Waiters<{ ct: string }>(this.waiting);
  readonly pairs = new Waiters<true>(this.waiting);
  readonly joinWaiters = new Waiters<true>(this.waiting);
  readonly limits = { calls: new Window(SHARE_BOUNDS.callsPerHour, HOUR), puts: new Window(SHARE_BOUNDS.putsPerDay, DAY) };
  private readonly phones: Phones;
  private readonly live: LiveRecords;
  /** when the alarm is set for (null: none), read once on wake */
  private alarmAt: number | null = null;
  /** tests only (`debug`): moves the object's clock */
  private skew = 0;
  /** storage was deleted under this instance: the schema comes back only if something asks again */
  private wiped = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.meta = new Meta(this.sql);
    this.phones = new Phones(this, env, () => this.wiped);
    this.live = new LiveRecords(ctx, env.DB, this);
    void ctx.blockConcurrencyWhile(async () => {
      migrate(this.storage);
      this.alarmAt = await this.storage.getAlarm();
    });
  }

  /** The ticket request can report a change of epoch. A rejected WebSocket upgrade can't. */
  async nonMemberEpoch(installId: string): Promise<number | null> {
    this.ready();
    return isMember(this, installId) ? null : epochOf(this);
  }

  override fetch(request: Request): Response {
    this.ready();
    return this.live.accept(request);
  }

  override webSocketMessage(socket: WebSocket): void { socket.close(1008); }
  override webSocketClose(socket: WebSocket, code: number): void { if (code !== 1006) socket.close(); }
  override webSocketError(socket: WebSocket): void { socket.close(); }

  recordsChanged(writer: string, seq: number): void {
    this.live.changed(writer, seq);
    this.phones.changed(writer);
  }

  async alert(writer: string, request: AlertRequest): Promise<string> {
    const before = this.phones.count();
    const state = await this.phones.alert(writer, request);
    if (!this.wiped && this.phones.count() !== before) await this.retireOrphans();
    return state;
  }

  async mailbox(account: string, install: string, session: string, holds?: string[], ack?: string[], epoch?: number) {
    this.ready();
    const state = this.phones.mailbox(install, session, holds, ack, epoch);
    if (state?.holds.length) this.meta.set("mail_account", account);
    if (state?.removed.length) {
      // A new phone must see the retirement before claiming the same provider lease.
      await this.ctx.blockConcurrencyWhile(async () => {
        await this.env.DB.prepare(`UPDATE mail_leases SET renew=2,owner=?,busy_until=0,expires=CASE WHEN kind='gmail' THEN 0 ELSE expires END
          WHERE account_id=? AND epoch=? AND holds IN (SELECT value FROM json_each(?)) AND (expires>0 OR owner IS NOT NULL)`)
          .bind(install, account, state.epoch, JSON.stringify(state.removed)).run();
      });
    }
    if (state?.changed) this.mailChanged(install);
    return state;
  }

  membershipChanged() {
    // Reuse the foreground sequence. Never schedule a silent push to announce membership.
    this.mailChanged("");
  }

  private mailChanged(writer: string, renew = false) {
    const seq = this.meta.num("seq") + 1;
    this.meta.set("seq", seq);
    if (renew) this.meta.set("mail_renew", seq);
    this.live.changed(writer, seq);
  }

  private async retireOrphans() {
    if (this.wiped) return;
    const account = this.meta.get("mail_account");
    if (!account) return;
    const live = new Set(this.sql.exec<{ mail: string }>("SELECT mail FROM phones WHERE expires>? AND mail!='[]'", this.now())
      .toArray().flatMap((p) => JSON.parse(p.mail) as string[]));
    await this.ctx.blockConcurrencyWhile(async () => {
      await this.env.DB.prepare(`UPDATE mail_leases SET expires=0,renew=2,owner=NULL
        WHERE account_id=? AND (expires>0 OR owner IS NOT NULL) AND renew!=2 AND (epoch!=? OR holds NOT IN (SELECT value FROM json_each(?)))`)
        .bind(account, epochOf(this), JSON.stringify([...live])).run();
      if (!live.size) this.meta.del("mail_account");
      this.mailChanged("");
    });
  }

  async mail(epoch: number, holds: string, events: string[], writer?: string, renew = false) {
    this.ready();
    const accepted = this.phones.mail(writer ? epochOf(this) : epoch, holds, events, writer);
    // The screen can repair Graph even when iOS never grants a background wake.
    if (accepted && renew) this.mailChanged("", true);
    return accepted;
  }

  async phone(install: string, session: string, request: PhoneRequest) {
    this.ready();
    const result = this.phones.register(install, session, request);
    if (!result) return null;
    if (result.displaced || ("target" in request && request.target === null)) await this.retireOrphans();
    // the account's other devices hear which alerts it wants now, or that it wants none
    if (result.wants) this.mailChanged(install);
    return { registered: result.registered, delivered: result.delivered };
  }

  now(): number {
    return Date.now() + this.skew;
  }

  private alarmWrite?: Promise<void>;

  armAlarm(delay = DAY): void {
    const at = Date.now() + delay;
    if (this.alarmAt !== null && this.alarmAt <= at) return;
    this.alarmAt = at;
    this.alarmWrite = this.storage.setAlarm(this.alarmAt);
    this.ctx.waitUntil(this.alarmWrite);
  }

  private ready(): void {
    if (!this.wiped) return;
    this.wiped = false;
    migrate(this.storage);
  }

  /** a share route, for the Worker: who and the validated body come from it; refusals come back as answers */
  async call(call: ShareCall): Promise<ShareReply> {
    this.ready();
    try {
      // a device without a session: its own join's routes only, none of them signed (the Worker sends nothing else)
      if (call.pre) return await preCall(this, call as ShareCall & { pre: { joinId: string } });
      if (SIGNED.has(call.route)) await this.verify(call);
      const alone = !initialized(this);
      const reply = await ROUTES[call.route](this, call);
      if (reply.status === 200) {
        // plan 540: the first device was just set up: the phone that was alone starts over as a member, so its leases go first
        const paired = alone && initialized(this);
        if (paired || call.route === "start-over" || call.route === "devices/remove") await this.retireOrphans();
        if (call.route === "start-over") this.live.close();
        if (call.route === "devices/remove") {
          const body = call.body as { installId: string; lostOrStolen?: unknown };
          this.live.close(body.lostOrStolen ? undefined : body.installId);
        }
      }
      return reply;
    } catch (error) {
      if (error instanceof Refusal) return { status: error.status, body: error.body() };
      throw error;
    }
  }

  /**
   * §4.2: the signature over the exact body bytes, under the epoch's key, or under the key a call registers (the
   * bootstrap, Start over and a lost-or-stolen removal: proof the caller holds it, the post-quantum review's A4). Who may
   * ask is checked before the crypto (G4: verifying costs the object ~1 ms of pure JS) and again by the route after it.
   */
  private async verify(call: ShareCall): Promise<void> {
    const signer = this.signer(call);
    if (!signer) return;
    const raw = signer.key === null ? null : fromBase64Url(signer.key);
    if (!raw || !call.raw || !(await verifySharedSignature(raw, call.sig ?? null, call.route as ShareSigRoute, signer.epoch, call.installId, call.raw))) throw new Refusal("bad_signature", 403);
  }

  /** the key a call is signed under and the epoch it names, once the caller may make it; null: a call that isn't signed */
  private signer(call: ShareCall): { key: string | null; epoch: number } | null {
    const body = call.body as { epoch?: number; bootstrap?: true; verifyKey?: string; lostOrStolen?: { epoch: number; verifyKey: string }; pairingId?: string };
    switch (call.route) {
      case "pair/open":
        if (!body.bootstrap) break;
        // §4.7 item 4: a code-mode bootstrap sets up nothing before its commit, which needs N to type the code this device
        // shows, so it needs no step-up of its own (the code review, G2); an account set up already is refused
        if (initialized(this)) throw new Refusal("already_initialized", 409);
        return { key: body.verifyKey!, epoch: 1 };
      case "pair/commit": {
        // the bootstrap's commit is signed under the key it registers (the pairing kept it), not a member's; once it set
        // the account up, only its own repeat (a lost answer: that key, from the member it made) goes on (A14, G9)
        const boot = pairing.bootKeyOf(this, body.pairingId!);
        if (boot === null) break;
        if (initialized(this) && (this.meta.get("verify_key") !== boot || !isMember(this, call.installId))) throw new Refusal("already_initialized", 409);
        return { key: boot, epoch: 1 };
      }
      case "bootstrap":
        // no step-up of its own (G2): N's live join and the proof only its mailbox gives authorize it (joins.bootstrap)
        // set up already: only the same key from a member (a repeat whose answer was lost) goes on to be verified
        if (initialized(this) && (this.meta.get("verify_key") !== body.verifyKey || !isMember(this, call.installId))) throw new Refusal("already_initialized", 409);
        return { key: body.verifyKey!, epoch: 1 };
      case "join/done":
        // the joiner isn't a member yet: it signs under the epoch's key it was handed (proof it holds R)
        return { key: this.meta.get("verify_key"), epoch: body.epoch! };
      case "join/cancel":
        // the joiner cancels its own unsigned; a member's is signed (the design review, G6)
        if (joins.cancelIsOwn(this, call)) return null;
        break;
      case "join/decline":
        // before the account is set up the first device has no key to sign with (the code review, G10)
        if (!initialized(this) && body.epoch === undefined) return null;
        break;
      case "start-over":
        requireStepUp(call);
        return { key: body.verifyKey!, epoch: body.epoch! };
      case "devices/remove":
        // a plain removal starts nothing: step-up alone, checked by the route
        if (!body.lostOrStolen) return null;
        requireStepUp(call);
        return { key: body.lostOrStolen.verifyKey, epoch: body.lostOrStolen.epoch };
    }
    requireMember(this, call.installId);
    return { key: this.meta.get("verify_key"), epoch: body.epoch! };
  }

  /** the one-code design (A): a sign-in code with `device` went out for this account's address (`POST /v1/auth/code`) */
  async preJoin(a: PreJoinArgs): Promise<void> {
    this.ready();
    preJoin(this, a);
  }

  /** …and the device's exchange of its grant for a session (`POST /v1/auth/device`): the bound challenge, or a refusal */
  async grantSession(a: { installId: string; joinId: string; tokenHash: string }): Promise<{ challengeId: string } | { refused: string }> {
    this.ready();
    try {
      return grantSession(this, a);
    } catch (error) {
      if (error instanceof Refusal) return { refused: error.error };
      throw error;
    }
  }

  /** …and, once its session is inserted, whether the grant still stands (a removal meanwhile: the Worker revokes it) */
  async grantStands(a: { installId: string; joinId: string; tokenHash: string }): Promise<boolean> {
    this.ready();
    return grantStands(this, a);
  }

  /** `POST /v1/auth/signout { unpair }`: the device leaves and releases its homes */
  async unpair(installId: string): Promise<void> {
    this.ready();
    devices.unpair(this, installId);
    await this.retireOrphans();
    this.live.close(installId);
  }

  /** the cron (§3.3): Pro ended over 180 days ago; nothing is kept */
  async wipe(): Promise<void> {
    this.live.close();
    this.answers.wakeAll(null);
    this.pairs.wakeAll(null);
    this.joinWaiters.wakeAll(null);
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
    this.alarmAt = null;
    this.wiped = true;
  }

  /** §3.3: what's expired goes, in pages; re-armed while anything can still expire, a day later (at once while pages are full) */
  override async alarm(): Promise<void> {
    this.ready();
    this.alarmAt = null;
    const now = this.now();
    let full = false;
    let grantsLeft = false;
    this.storage.transactionSync(() => {
      const page = (sql: string, ...args: SqlStorageValue[]) => {
        const rows = this.sql.exec<{ n: number | null }>(sql, ...args, PAGE).toArray();
        if (rows.length === PAGE) full = true;
        return rows.reduce((sum, r) => sum + (r.n ?? 0), 0);
      };
      const answers = page("DELETE FROM calls WHERE rowid IN (SELECT rowid FROM calls WHERE state = 1 AND at <= ? ORDER BY at LIMIT ?) RETURNING length(ct) AS n", now - ANSWER_TTL_MS);
      if (answers) this.meta.set("answer_bytes", Math.max(0, this.meta.num("answer_bytes") - answers));
      page("DELETE FROM calls WHERE rowid IN (SELECT rowid FROM calls WHERE state = 0 AND until <= ? ORDER BY until LIMIT ?) RETURNING 0 AS n", now);
      const recordRows = this.sql.exec<{ n: number; kind: string }>("DELETE FROM records WHERE rowid IN (SELECT rowid FROM records WHERE expires IS NOT NULL AND expires <= ? ORDER BY expires LIMIT ?) RETURNING length(ct) AS n, kind", now, PAGE).toArray();
      if (recordRows.length === PAGE) full = true;
      // plan 475 stage 5: the Terno calendar's records are counted apart from the totals
      for (const [count, bytes, rows] of [["records", "record_bytes", recordRows.filter((r) => !isCalendarKind(r.kind))], ["cal_records", "cal_bytes", recordRows.filter((r) => isCalendarKind(r.kind))]] as const) {
        if (!rows.length) continue;
        this.meta.set(count, Math.max(0, this.meta.num(count) - rows.length));
        this.meta.set(bytes, Math.max(0, this.meta.num(bytes) - rows.reduce((s, r) => s + r.n, 0)));
      }
      pairing.sweepPairings(this, now);
      joins.sweepJoins(this, now);
      // plan 371: shared sends past their keeping
      if (sweepSends(this, now, PAGE) === PAGE) full = true;
      if (sweepGrants(this, now)) grantsLeft = true;
      this.phones.sweepNotices(now);
    });
    const count = this.phones.count();
    await this.phones.drain();
    if (!this.wiped && count !== this.phones.count()) await this.retireOrphans();
    if (this.wiped) return;
    if (full || grantsLeft || this.expiring()) this.armAlarm(full ? 1_000 : DAY);
    else if (this.alarmAt === null) await this.storage.deleteAlarm();
    await this.alarmWrite;
  }

  /** anything that can expire: stored answers, held leases, expiring records, pairings, shared sends (each an index probe) */
  private expiring(): boolean {
    return (
      this.sql.exec(
        `SELECT EXISTS (SELECT 1 FROM calls WHERE state = 1) OR EXISTS (SELECT 1 FROM calls WHERE state = 0)
           OR EXISTS (SELECT 1 FROM records WHERE expires IS NOT NULL) OR EXISTS (SELECT 1 FROM pairings) OR EXISTS (SELECT 1 FROM joins)
           OR EXISTS (SELECT 1 FROM sends) OR EXISTS (SELECT 1 FROM phones) OR EXISTS (SELECT 1 FROM notices) AS any`,
      ).one().any === 1
    );
  }

  /**
   * Tests only (Miniflare, `SHARE_TEST=1` on a dev Worker; refused anywhere else, and no route reaches it): move the
   * object's clock, read its storage, run the alarm, or see when it's set for.
   */
  async debug(op: { advance?: number; sql?: string; params?: SqlStorageValue[]; alarm?: true }): Promise<unknown> {
    if (this.env.ENVIRONMENT !== "dev" || this.env.SHARE_TEST !== "1") throw new Error("not available");
    this.ready();
    if (op.advance !== undefined) this.skew += op.advance;
    if (op.alarm) await this.alarm();
    if (op.sql !== undefined) return this.sql.exec(op.sql, ...(op.params ?? [])).toArray();
    return { alarmAt: await this.storage.getAlarm(), waiting: this.waiting.n };
  }
}
