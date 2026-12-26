import {
  alertRequest,
  CLOCK_SKEW_MAX_MS,
  compareHlc,
  devicesRemoveRequest,
  fromBase64Url,
  toBase64Url,
  hlcTooFar,
  isCalendarKind,
  PAIR_STEP_SENDER,
  PAIR_STEPS,
  PAIR_TTL_MS,
  pairCancelRequest,
  pairCommitRequest,
  pairJoinRequest,
  pairMsgRequest,
  pairOpenRequest,
  pairWaitRequest,
  phoneRequest, PULL_PAGE_RECORDS,
  recordsPullRequest,
  recordsPushRequest,
  SEND_CLAIM_LAPSE_MS,
  SHARE_BOUNDS,
  SENDS_KEEP_MS,
  sendsClaimRequest,
  sendsReportRequest,
  sendsSetRequest,
  sendsStatusRequest,
  SHARE_NEW_KEY_ROUTES,
  SHARE_SIG_HEADER,
  SHARE_SIGNED_ROUTES,
  startOverRequest,
  STEP_UP_MS,
  stepUpVerifyRequest,
  verifySharedSignature,
  type AlertRequest,
  type PairStep,
  type ShareRoute,
  type ShareSigRoute,
  type ShareSignedRoute,
} from "@terno/cloud-protocol";

/**
 * An in-memory share object for tests: the wire contract's semantics (plan 320 §3–5) as `fetch`, so the real
 * `CloudClient`, transport, signatures and clocks run against it. One account; sessions name their install. Not the
 * Worker: no D1, no limits but the ones a test turns on, no expiry sweep.
 */

type Rec = { id: string; kind: string; holds: string; hlc: string; seq: number; ct: string; expires?: number; thread?: number };
type Pairing = { id: string; opener: string; nO: string; joiner: string | null; nN: string | null; msgs: { step: PairStep; data: string }[]; state: "open" | "joined" | "committed" | "ended"; commit: { epoch: number; sealed: string } | null; until: number; joinId?: string; boot?: string; sealedCode?: string };
/** plan 371: a shared send as the object keeps it (`state` as stored: a lapsed claim reads `unknown`) */
type Send = { id: string; revision: number; sendAt: number; state: "scheduled" | "claimed" | "sent" | "givenBack" | "cancelled" | "local"; holder: string | null; attempt: string | null; claimedAt: number | null; sealed: string | null };
/** plan 371: the sends routes' bodies, checked first as apps/cloud's routes do */
const SENDS_REQUESTS = { "sends/set": sendsSetRequest, "sends/claim": sendsClaimRequest, "sends/report": sendsReportRequest, "sends/status": sendsStatusRequest } as const;
/** §4.7: a join as the fake keeps it (code mode is what the backend's unit tests drive; the mailbox runs on the real Worker) */
type Join = { id: string; installN: string; mode: "mailbox" | "code"; nN: string; state: "open" | "ended"; until: number };

export interface FakeSession {
  installId: string;
  pro: boolean;
  stepUpUntil: number;
}

export class FakeShare {
  renewMail?: number;
  /** the server lets this account's phones be woken (off: as an account it stopped taking for Pro) */
  push = true;
  /** the phones registered, by install (plan 540: epoch 0 is one alone) */
  readonly phones = new Map<string, number>();
  /** plan 540 stage 3: the mailboxes each phone wants alerts for, the alerts sent, and the ids said */
  readonly wants = new Map<string, readonly string[]>();
  readonly alerts: AlertRequest[] = [];
  readonly said = new Set<string>();
  now = () => Date.now();
  epoch = 0;
  seq = 0;
  verifyKey: Uint8Array | null = null;
  readonly seeded = new Set<string>();
  readonly devices = new Map<string, { addedAt: number; seenAt: number | null }>();
  readonly records = new Map<string, Rec>();
  /** plan 371: the shared sends, by id (kept across epochs, as the object keeps them) */
  readonly sends = new Map<string, Send>();
  pairing: Pairing | null = null;
  readonly joins = new Map<string, Join>();
  devicesRev = 0;
  /** §4.7 item 7 (the code review, A1): each install the root was handed to, by `devicesRev`, kept when it leaves */
  readonly addedEvents: { rev: number; installId: string; at: number }[] = [];
  /** the cron deleted the account's object (Pro ended long ago): the list says so, everything else is 410 */
  deleted = false;
  readonly sessions = new Map<string, FakeSession>();
  /** every request: its path and install */
  /** `kinds`: what a pull asked for */
  readonly calls: { route: string; installId: string; kinds?: string[] }[] = [];
  /** plan 475 stage 5: the calendar's records' own bound, in bytes of ciphertext (a test lowers it to fill it) */
  calendarBytes: number = SHARE_BOUNDS.calendarBytes;
  /** a test's hook before a route answers (a delay, a refusal) */
  before: ((route: string, body: unknown, installId: string) => Promise<Response | void> | Response | void) | null = null;
  /** a test's hook once a route has done its work: another answer in its place (a lost response) */
  after: ((route: string, res: Response) => Response | void) | null = null;
  private waiters: (() => void)[] = [];
  readonly fetch: typeof fetch = (input, init) => this.handle(String(input), init ?? {});

  session(token: string, installId: string, pro = true): this {
    this.sessions.set(token, { installId, pro, stepUpUntil: 0 });
    return this;
  }

  private meta() {
    return { time: this.now(), gen: 0, seq: this.seq, epoch: this.epoch };
  }

  private ok(extra: object = {}): Response {
    return Response.json({ ...this.meta(), devicesRev: this.devicesRev, ...extra });
  }

  private err(status: number, error: string, extra: object = {}): Response {
    return Response.json({ error, ...extra }, { status });
  }

  /** with the account's epoch, as the object says it */
  private notMember(): Response {
    return this.err(403, "not_member", { epoch: this.epoch });
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  private async handle(url: string, init: RequestInit): Promise<Response> {
    // a body its route's schema refuses is a 400, as apps/cloud's routes answer it (a throw would read as unreachable)
    const res = await this.answer(url, init).catch((error: unknown) => {
      if (error instanceof Error && error.name === "ZodError") return this.err(400, "bad_request");
      throw error;
    });
    const route = new URL(url).pathname.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
    return this.after?.(route, res) ?? res;
  }

  private async answer(url: string, init: RequestInit): Promise<Response> {
    const path = new URL(url).pathname;
    const auth = new Headers(init.headers).get("authorization") ?? "";
    const s = this.sessions.get(auth.replace(/^Session /, ""));
    if (!s) return this.err(401, "unauthorized");
    const text = typeof init.body === "string" ? init.body : "";
    const body = JSON.parse(text || "{}") as Record<string, unknown>;
    const route = path.replace(/^\/v1\/share\//, "").replace(/^\/v1\//, "");
    this.calls.push({ route, installId: s.installId, ...(Array.isArray(body.kinds) ? { kinds: body.kinds as string[] } : {}) });
    const early = await this.before?.(route, body, s.installId);
    if (early) return early;
    if (route === "auth/step-up/verify") {
      if (!stepUpVerifyRequest.safeParse(body).success || body.code !== "123456") return this.err(400, "code_invalid");
      s.stepUpUntil = this.now() + STEP_UP_MS;
      return Response.json({ until: s.stepUpUntil });
    }
    if (route === "auth/signout-others") {
      if (s.stepUpUntil <= this.now()) return this.err(403, "step_up_required");
      let ended = 0;
      for (const [token, other] of this.sessions) {
        if (other === s) continue;
        this.sessions.delete(token);
        ended++;
      }
      return Response.json({ ended });
    }
    if (this.deleted) {
      if (route === "devices/list") return Response.json({ time: this.now(), gen: 0, seq: 0, epoch: 0, member: false, initialized: false, devices: [] });
      return this.err(410, "share_gone");
    }
    const member = this.devices.has(s.installId);
    // a joiner cancels its own join unsigned
    const ownCancel = route === "join/cancel" && this.joins.get(body.joinId as string)?.installN === s.installId;
    const signed = (SHARE_SIGNED_ROUTES as readonly string[]).includes(route) && !ownCancel;
    if (signed) {
      const epoch = typeof body.epoch === "number" ? body.epoch : 1;
      const bootCommit = route === "pair/commit" && this.pairing && this.pairing.id === body.pairingId ? this.pairing.boot : undefined;
      const key = body.bootstrap === true && typeof body.verifyKey === "string" ? fromBase64Url(body.verifyKey) : bootCommit ? fromBase64Url(bootCommit) : this.verifyKey;
      if (!key || !(await verifySharedSignature(key, new Headers(init.headers).get(SHARE_SIG_HEADER), route as ShareSignedRoute, epoch, s.installId, new TextEncoder().encode(text)))) return this.err(403, "bad_signature");
    }
    // an epoch's start, signed under the key it registers (the post-quantum review, A4)
    const starts = (SHARE_NEW_KEY_ROUTES as readonly string[]).includes(route) ? ((route === "start-over" ? body : body.lostOrStolen) as { epoch: number; verifyKey: string } | undefined) : undefined;
    if (starts) {
      const key = fromBase64Url(starts.verifyKey);
      if (!key || !(await verifySharedSignature(key, new Headers(init.headers).get(SHARE_SIG_HEADER), route as ShareSigRoute, starts.epoch, s.installId, new TextEncoder().encode(text)))) return this.err(403, "bad_signature");
    }
    const stepUp = s.stepUpUntil > this.now();
    if (route === "phone") {
      const p = phoneRequest.parse(body);
      if (this.epoch && !member) return this.notMember();
      if ("epoch" in p) {
        if (p.epoch !== this.epoch) return this.notMember();
        if (p.target) this.phones.set(s.installId, p.epoch);
        else this.phones.delete(s.installId);
        this.wants.set(s.installId, (p.target && p.alerts) || []);
      }
      if ("said" in p) for (const id of p.said) this.said.add(id);
      return Response.json({ registered: this.phones.has(s.installId), delivered: false });
    }
    switch (route as ShareRoute) {
      case "records/pull": {
        if (!member) return this.notMember();
        const p = recordsPullRequest.parse(body);
        const rows = [...this.records.values()].filter((r) => p.kinds.includes(r.kind)).sort((a, b) => a.seq - b.seq);
        const out: Rec[] = [];
        let more = false;
        const cursors = p.cursors.map((c) => {
          const mine = rows.filter((r) => r.holds === c.holds && r.seq > c.after);
          const room = PULL_PAGE_RECORDS - out.length;
          const take = mine.slice(0, Math.max(0, room));
          out.push(...take);
          if (mine.length > take.length) {
            more = true;
            return { holds: c.holds, after: take.at(-1)?.seq ?? c.after };
          }
          return { holds: c.holds, after: this.seq };
        });
        const pushEligible = s.pro && this.push;
        return this.ok({ records: out.map((r) => ({ id: r.id, kind: r.kind, holds: r.holds, hlc: r.hlc, ct: r.ct, ...(r.expires ? { expires: r.expires } : {}), ...(r.thread ? { thread: r.thread } : {}) })), cursors, more, homes: [], pushEligible, ...(pushEligible && { renewMail: this.renewMail, alerting: [...this.wants].filter(([install, holds]) => install !== s.installId && holds.length).map(([install, holds]) => ({ install, holds: [...holds] })) }) });
      }
      case "alert": {
        if (!member) return this.notMember();
        const a = alertRequest.parse(body);
        if (!this.wants.get(a.to)?.includes(a.holds)) return this.ok({ state: "unwanted" });
        if (this.said.has(a.id)) return this.ok({ state: "said" });
        this.said.add(a.id);
        this.alerts.push(a);
        return this.ok({ state: "sent" });
      }
      case "records/push": {
        if (!member) return this.notMember();
        if (!s.pro) return this.err(403, "not_pro");
        const p = recordsPushRequest.parse(body);
        if (p.epoch !== this.epoch) return this.notMember();
        if (p.records.some((r) => hlcTooFar(r.hlc, this.now()))) return this.err(409, "clock", { time: this.now() });
        if (p.seedFamily && this.seeded.has(p.seedFamily)) return this.err(409, "already_seeded");
        // plan 475 stage 5: the calendar's own bound, the whole push refused past it
        const calBytes = (rows: Iterable<{ kind: string; ct: string }>) => [...rows].reduce((n, r) => n + (isCalendarKind(r.kind) ? (fromBase64Url(r.ct)?.length ?? 0) : 0), 0);
        const after = new Map(this.records);
        for (const r of p.records) {
          const had = after.get(r.id);
          if (!had || compareHlc(had.hlc, r.hlc) < 0) after.set(r.id, { ...r, seq: 0 });
        }
        if (calBytes(after.values()) > this.calendarBytes) return this.err(413, "calendar_full");
        let written = 0;
        for (const r of p.records) {
          const had = this.records.get(r.id);
          if (had && compareHlc(had.hlc, r.hlc) >= 0) continue;
          this.records.set(r.id, { ...r, seq: ++this.seq });
          written++;
        }
        if (p.seedFamily) this.seeded.add(p.seedFamily);
        return this.ok({ written });
      }
      case "sends/set":
      case "sends/claim":
      case "sends/report":
      case "sends/status":
        // the body before anything the object decides (membership, Pro), as apps/cloud's routes check it
        if (!SENDS_REQUESTS[route as keyof typeof SENDS_REQUESTS].safeParse(body).success) return this.err(400, "bad_request");
        if (!member) return this.notMember();
        if (body.epoch !== this.epoch) return this.err(403, "bad_signature");
        return this.sendsRoute(route, body, s);
      case "devices/list": {
        if (!member && !stepUp) return this.notMember();
        const devices = [...this.devices].map(([id, d]) => ({ ...(member ? { installId: id } : {}), addedAt: d.addedAt, seenAt: d.seenAt }));
        const since = typeof body.since === "number" ? body.since : 0;
        return this.ok({ member, initialized: this.verifyKey !== null, devices, ...(member ? { added: this.addedEvents.filter((e) => e.rev > since) } : {}) });
      }
      case "devices/remove": {
        if (!member) return this.notMember();
        if (!stepUp) return this.err(403, "step_up_required");
        const p = devicesRemoveRequest.parse(body);
        this.devices.delete(p.installId);
        if (p.lostOrStolen) this.newEpoch(p.lostOrStolen.epoch, p.lostOrStolen.verifyKey, s.installId);
        return this.ok();
      }
      case "start-over": {
        if (!stepUp) return this.err(403, "step_up_required");
        const p = startOverRequest.parse(body);
        this.newEpoch(p.epoch, p.verifyKey, s.installId);
        return this.ok();
      }
      case "pair/open": {
        if (!s.pro) return this.err(403, "not_pro");
        const p = pairOpenRequest.parse(body);
        if ("bootstrap" in p) {
          // §4.7 item 4: set up only at the commit (no step-up of its own: the code review, G2)
          if (this.verifyKey) return this.err(409, "already_initialized");
        } else if (!member || p.epoch !== this.epoch) return this.notMember();
        const joinId = (p as { joinId?: string }).joinId;
        const live = this.live();
        if (live && joinId !== undefined && live.joinId === joinId && live.opener !== s.installId && !(p as { takeOver?: boolean }).takeOver) return this.err(409, "pairing_busy", { opener: live.opener });
        this.pairing = { id: p.pairingId, opener: s.installId, nO: p.nO, joiner: null, nN: null, msgs: [], state: "open", commit: null, until: this.now() + PAIR_TTL_MS, ...(joinId !== undefined ? { joinId } : {}), ...("bootstrap" in p ? { boot: p.verifyKey } : {}) };
        this.wake();
        return this.ok({ until: this.pairing.until });
      }
      case "join/ask": {
        if (!s.pro) return this.err(403, "not_pro");
        if (!stepUp) return this.err(403, "step_up_required");
        const j = body as { joinId: string; mode: "mailbox" | "code"; nN: string };
        const had = this.joins.get(j.joinId);
        const until = had?.until ?? this.now() + 24 * 60 * 60_000;
        if (!had) this.joins.set(j.joinId, { id: j.joinId, installN: s.installId, mode: j.mode, nN: j.nN, state: "open", until });
        this.wake();
        return this.ok({ until });
      }
      case "join/pending": {
        if (this.verifyKey && !member) return this.notMember();
        const pending = [...this.joins.values()].filter((j) => j.state === "open" && j.installN !== s.installId).map((j) => ({ joinId: j.id, installN: j.installN, mode: j.mode, nN: j.nN, until: j.until }));
        return this.ok({ pending });
      }
      case "join/wait": {
        const j = this.joins.get(body.joinId as string);
        if (!j || j.installN !== s.installId) return this.err(404, "join_gone");
        const pairing = this.live()?.joinId === j.id;
        const knows = body.knows as { pairing?: boolean } | undefined;
        if (j.state === "open" && pairing === (knows?.pairing ?? false))
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 2_000);
            this.waiters.push(() => (clearTimeout(timer), resolve()));
          });
        return this.ok({ state: j.state === "ended" ? "ended" : "waiting", pairing: this.live()?.joinId === j.id, until: j.until });
      }
      case "join/cancel": {
        const j = this.joins.get(body.joinId as string);
        if (!j) return this.err(404, "join_gone");
        if (j.installN !== s.installId && !member) return this.notMember();
        this.joins.delete(j.id);
        if (this.pairing?.joinId === j.id && (this.pairing.state === "open" || this.pairing.state === "joined")) this.pairing.state = "ended";
        this.wake();
        return this.ok();
      }
      case "pair/join": {
        if (!s.pro) return this.err(403, "not_pro");
        const p = pairJoinRequest.parse(body);
        const pr = this.live();
        if (!pr || pr.joiner || pr.opener === s.installId) return this.err(404, "pairing_gone");
        if (pr.joinId !== undefined && (pr.joinId !== p.joinId || this.joins.get(pr.joinId)?.installN !== s.installId)) return this.err(404, "pairing_gone");
        pr.joiner = s.installId;
        pr.nN = p.nN;
        pr.state = "joined";
        this.wake();
        return this.ok({ pairingId: pr.id, nO: pr.nO, installO: pr.opener, until: pr.until });
      }
      case "pair/msg": {
        const p = pairMsgRequest.parse(body);
        const pr = this.pairing;
        const role = pr?.id === p.pairingId ? (pr.opener === s.installId ? "opener" : pr.joiner === s.installId ? "joiner" : null) : null;
        if (!pr || !role || pr.state !== "joined") return this.err(404, "pairing_gone");
        if (PAIR_STEPS[pr.msgs.length] !== p.step || PAIR_STEP_SENDER[p.step] !== role) {
          pr.state = "ended";
          this.wake();
          return this.err(409, "pairing_gone");
        }
        pr.msgs.push({ step: p.step, data: p.data });
        this.wake();
        return this.ok();
      }
      case "pair/wait": {
        const p = pairWaitRequest.parse(body);
        const pr = this.pairing;
        if (!pr || pr.id !== p.pairingId || (pr.opener !== s.installId && pr.joiner !== s.installId)) return this.err(404, "pairing_gone");
        const ready = () => pr.msgs.length > p.after || pr.state === "ended" || pr.state === "committed" || (pr.state === "joined" && pr.opener === s.installId && p.after === 0 && !this.toldJoined.has(pr.id));
        if (!ready()) await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2_000);
          this.waiters.push(() => (clearTimeout(timer), resolve()));
        });
        if (pr.state === "joined" && pr.opener === s.installId) this.toldJoined.add(pr.id);
        if (this.now() > pr.until && pr.state !== "committed") pr.state = "ended";
        return this.ok({
          state: pr.state,
          ...(pr.opener === s.installId && pr.joiner ? { installN: pr.joiner, nN: pr.nN } : {}),
          msgs: pr.msgs.slice(p.after),
          ...(pr.joiner === s.installId && pr.commit ? { commit: { ...pr.commit, verifyKey: toBase64Url(this.verifyKey!) } } : {}),
          until: pr.until,
        });
      }
      case "pair/commit": {
        const p = pairCommitRequest.parse(body);
        const pr = this.pairing;
        if (!pr || pr.id !== p.pairingId || pr.opener !== s.installId || pr.joiner !== p.installN || pr.msgs.length < PAIR_STEPS.length) return this.err(404, "pairing_gone");
        // a resend whose answer was lost: the same success (the Worker's)
        if (pr.state === "committed" && pr.commit?.sealed === p.sealed) return this.ok();
        if (pr.boot) {
          if (this.verifyKey) return this.err(409, "already_initialized");
          this.verifyKey = fromBase64Url(pr.boot);
          this.epoch = 1;
          this.devices.set(s.installId, { addedAt: this.now(), seenAt: null });
          this.added(s.installId);
        }
        this.devices.set(p.installN, { addedAt: this.now(), seenAt: null });
        this.added(p.installN);
        if (pr.joinId !== undefined) this.joins.delete(pr.joinId);
        pr.state = "committed";
        pr.commit = { epoch: p.epoch, sealed: p.sealed };
        this.wake();
        return this.ok();
      }
      case "pair/cancel": {
        const p = pairCancelRequest.parse(body);
        const pr = this.pairing;
        if (!pr || pr.id !== p.pairingId || (pr.opener !== s.installId && pr.joiner !== s.installId)) return this.err(404, "pairing_gone");
        if (pr.state === "open" || pr.state === "joined") {
          pr.state = "ended";
          this.wake();
        }
        return this.ok();
      }
      // the owner, 2026-12-08: the opener's code, sealed, for every other member to show (the Worker's pairing.code)
      case "pair/code": {
        if (!this.devices.has(s.installId)) return this.err(403, "not_member", { epoch: this.epoch });
        const pr = this.live();
        if ("sealed" in body) {
          if (!pr || pr.id !== body.pairingId || pr.opener !== s.installId) return this.err(404, "pairing_gone");
          pr.sealedCode = String(body.sealed);
          return this.ok();
        }
        if (!pr || pr.joinId !== body.joinId || !pr.sealedCode || pr.opener === s.installId) return this.ok();
        return this.ok({ sealed: pr.sealedCode, pairingId: pr.id, opener: pr.opener, until: pr.until });
      }
      default:
        return this.err(404, "not_found");
    }
  }

  /** plan 371 §2: the object's claim, as apps/cloud's `share/sends.ts` keeps it */
  private sendsRoute(route: string, body: Record<string, unknown>, s: FakeSession): Response {
    const now = this.now();
    const view = (x: Send) => ({ sendId: x.id, revision: x.revision, sendAt: x.sendAt, state: x.state === "claimed" && now - (x.claimedAt ?? 0) >= SEND_CLAIM_LAPSE_MS ? "unknown" : x.state, holder: x.holder, ...(x.state === "claimed" && x.claimedAt !== null ? { claimedAt: x.claimedAt } : {}), ...(x.sealed ? { sealed: x.sealed } : {}) });
    const fresh = (id: string, revision: number, sendAt: number, state: Send["state"]): Send => ({ id, revision, sendAt, state, holder: null, attempt: null, claimedAt: null, sealed: null });
    if (route === "sends/status") {
      const p = sendsStatusRequest.parse(body);
      return this.ok({ sends: [...new Set(p.sendIds)].flatMap((id) => (this.sends.has(id) ? [view(this.sends.get(id)!)] : [])) });
    }
    if (route === "sends/report") {
      const p = sendsReportRequest.parse(body);
      const x = this.sends.get(p.sendId);
      if (!x) return this.err(404, "not_found");
      if (x.holder !== s.installId || x.attempt !== p.attempt) return this.err(409, "stale");
      if (x.state === "claimed") Object.assign(x, { state: p.outcome, sealed: p.sealed });
      else if (x.state !== p.outcome) return this.err(409, "stale");
      return this.ok({ send: view(x) });
    }
    if (!s.pro && !(route === "sends/set" && (body.op === "cancel" || body.op === "local"))) return this.err(403, "not_pro");
    if (route === "sends/claim") {
      const p = sendsClaimRequest.parse(body);
      const x = this.sends.get(p.sendId);
      if (!x) return this.ok({ result: "gone" });
      if (x.state === "claimed" && x.holder === s.installId && x.attempt === p.attempt) return this.ok({ result: "granted" });
      if (x.state !== "scheduled" || x.revision !== p.revision) return this.ok({ result: "refused", send: view(x) });
      if (now < x.sendAt) return this.ok({ result: "early", sendAt: x.sendAt });
      Object.assign(x, { state: "claimed", holder: s.installId, attempt: p.attempt, claimedAt: now });
      return this.ok({ result: "granted" });
    }
    const p = sendsSetRequest.parse(body);
    const x = this.sends.get(p.sendId);
    if (!x && p.op !== "cancel" && now - p.mintedAt >= SENDS_KEEP_MS) return this.ok({ send: { sendId: p.sendId, revision: p.op === "put" ? p.revision : 0, sendAt: p.op === "put" ? p.sendAt : now, state: "expired", holder: null }, applied: false });
    let applied: boolean;
    if (p.op === "local") {
      if (!x) this.sends.set(p.sendId, { ...fresh(p.sendId, 0, now, "local"), holder: s.installId });
      else if (x.state === "scheduled") Object.assign(x, { state: "local", holder: s.installId });
      applied = !x || this.sends.get(p.sendId)!.state === "local" && this.sends.get(p.sendId)!.holder === s.installId;
    } else if (p.op === "put") {
      if (!x) this.sends.set(p.sendId, fresh(p.sendId, p.revision, p.sendAt, "scheduled"));
      else if (x.state === "scheduled" && p.revision > x.revision) Object.assign(x, { revision: p.revision, sendAt: p.sendAt });
      applied = !x || (x.state === "scheduled" && p.revision >= x.revision && x.sendAt === p.sendAt);
    } else {
      if (!x) this.sends.set(p.sendId, fresh(p.sendId, 0, now, "cancelled"));
      else if (x.state === "scheduled") x.state = "cancelled";
      applied = !x || this.sends.get(p.sendId)!.state === "cancelled";
    }
    return this.ok({ send: view(this.sends.get(p.sendId)!), applied });
  }

  private readonly toldJoined = new Set<string>();

  /** the root handed to an install: `devicesRev` rises, the event kept */
  private added(installId: string): void {
    this.addedEvents.push({ rev: ++this.devicesRev, installId, at: this.now() });
  }

  private live(): Pairing | null {
    const pr = this.pairing;
    return pr && (pr.state === "open" || pr.state === "joined") && pr.until > this.now() ? pr : null;
  }

  private newEpoch(epoch: number, verifyKey: string, starter: string): void {
    this.epoch = epoch;
    this.verifyKey = fromBase64Url(verifyKey);
    this.records.clear();
    this.seeded.clear();
    this.devices.clear();
    this.devices.set(starter, { addedAt: this.now(), seenAt: null });
    this.added(starter);
    // every join ends with the epoch (the Worker's endAllJoins)
    this.joins.clear();
    this.wake();
  }

  /** the records of a kind as stored (sealed) */
  ofKind(kind: string): Rec[] {
    return [...this.records.values()].filter((r) => r.kind === kind);
  }
}

/** the skew the object allows, for tests that move a clock past it */
export const SKEW_MS = CLOCK_SKEW_MAX_MS;
