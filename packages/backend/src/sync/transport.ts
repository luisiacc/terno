import { SHARE_SIG_HEADER, sharePath, WAIT_MS, type ShareMeta, type ShareRoute, type ShareSigRoute } from "@terno/cloud-protocol";
import { serverOffset, signRequest, type ShareKeys } from "@terno/sync";
import { CLOUD_TIMEOUT_MS, CloudRequestError } from "../cloud/client";
import type { ShareAccess } from "../cloud/pro";

/**
 * Plan 320 §3.4, §4.2, §5.2: the share routes over `CloudClient`, as this Mac's Terno account. A signed route's body is
 * serialized once and signed over those exact bytes (`x-terno-sig`); every answer's server time moves the clock's
 * offset, and its `seq`, generation and epoch go to whoever listens. A refusal comes back as a typed failure the engine
 * and Devices act on, never as server text.
 */

export type ShareFailure =
  /** 410: the account's sharing was deleted (Pro ended long ago): stop, keep what's here */
  | { kind: "gone" }
  /** 409: a record's clock is past the server's time: restamp at `time` and send again */
  | { kind: "clock"; time: number }
  | { kind: "alreadySeeded" }
  | { kind: "alreadyInitialized" }
  /**
   * this install isn't a device of the current epoch: removed (`epoch` is still this Mac's), or another device started
   * over or removed one as lost or stolen (a newer `epoch`); null from a server that doesn't say
   */
  | { kind: "notMember"; epoch: number | null }
  /** 429: a limit of the account's: try again at `until` */
  | { kind: "busy"; until: number | null }
  | { kind: "stepUp" }
  | { kind: "notPro" }
  /** the session was refused: signed out */
  | { kind: "signedOut" }
  | { kind: "pairingGone" }
  | { kind: "stale" }
  | { kind: "badSignature" }
  | { kind: "homeActive"; until: number | null }
  /** §4.7: the join ended, expired or isn't this install's */
  | { kind: "joinGone" }
  /** §4.7 item 8: the recovery lock holds until `until` (a mailbox join: use a code; a Start over: a member's only) */
  | { kind: "codeOnly"; until: number | null }
  | { kind: "locked"; until: number | null }
  /** §4.7 item 5: another device shows this join's code (`opener`), or another join's pairing is live */
  | { kind: "pairingBusy"; opener: string | null; until: number | null }
  /** offline, timed out, or an answer that wasn't the server's own */
  | { kind: "unreachable" }
  /** anything else the server said no to (a bad request, too large) */
  | { kind: "refused"; code: string };

export type ShareResult<T> = { ok: true; value: T } | { ok: false; failure: ShareFailure };

/** what pairing needs of a transport: a session's (`ShareTransport`), or a device's without one (`DeviceTransport`) */
export interface PairTransport {
  readonly installId: string;
  call<T>(route: ShareRoute, body: unknown, schema: Schema<T>, o?: CallOptions): Promise<ShareResult<T>>;
}

/**
 * What every share answer says, heard by the engine (a newer `seq`) and Devices (another epoch, a device added, joins
 * waiting), with the route that answered (a join's own answers knock nothing: the code review, A5).
 */
export type MetaListener = (meta: ShareMeta, route: ShareRoute | null) => void;

/** The server-time offset, shared by every transport of the backend (a request's round trip halved, §5.2). */
export class TimeSync {
  offset = 0;
  /** whether any answer has set it since start */
  known = false;

  note(serverTime: number, sentAt: number, receivedAt: number): void {
    this.offset = serverOffset(serverTime, sentAt, receivedAt);
    this.known = true;
  }
}

/** Per route, how long a call may take before it counts as the server not answering (`pair/wait` holds up to 10 s). */
const BUDGET_MS: Partial<Record<ShareRoute, number>> = { "pair/wait": WAIT_MS + 4_000 };

export interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface CallOptions {
  /**
   * signs the body under the epoch's key (`SHARE_SIGNED_ROUTES`; the body's own `epoch` must be the same), or under the
   * key of the epoch a call starts (`SHARE_NEW_KEY_ROUTES`, that new epoch)
   */
  sign?: { keys: ShareKeys; epoch: number; route: ShareSigRoute };
  /** stops waiting sooner than the route's budget (a pull before ingest: 1 s) */
  budgetMs?: number;
  signal?: AbortSignal;
}

export class ShareTransport {
  constructor(
    readonly access: ShareAccess,
    private readonly time: TimeSync,
    private readonly listen: MetaListener,
    private readonly now: () => number = Date.now,
  ) {}

  get installId(): string {
    return this.access.installId;
  }

  async call<T>(route: ShareRoute, body: unknown, schema: Schema<T>, o: CallOptions = {}): Promise<ShareResult<T>> {
    const text = JSON.stringify(body ?? {});
    const headers: Record<string, string> = {};
    if (o.sign) headers[SHARE_SIG_HEADER] = await signRequest(o.sign.keys.signingKey, o.sign.route, o.sign.epoch, this.access.installId, new TextEncoder().encode(text));
    return this.send(sharePath(route), text, schema, headers, o.budgetMs ?? BUDGET_MS[route] ?? CLOUD_TIMEOUT_MS, o.signal, route);
  }

  /** The auth routes the substrate adds (step-up, sign out others): the session, no signature. */
  auth<T>(path: "/v1/auth/step-up/verify" | "/v1/auth/signout-others", body: unknown, schema: Schema<T>, signal?: AbortSignal): Promise<ShareResult<T>> {
    return this.send(path, JSON.stringify(body ?? {}), schema, {}, CLOUD_TIMEOUT_MS, signal, null);
  }

  private async send<T>(path: `/v1/${string}`, text: string, schema: Schema<T>, headers: Record<string, string>, budgetMs: number, signal: AbortSignal | undefined, route: ShareRoute | null): Promise<ShareResult<T>> {
    const budget = AbortSignal.timeout(budgetMs);
    const sentAt = this.now();
    try {
      const value = await this.access.client.postText(path, text, schema, { session: this.access.session }, { signal: signal ? AbortSignal.any([signal, budget]) : budget, headers });
      const meta = metaOf(value);
      if (meta) {
        this.time.note(meta.time, sentAt, this.now());
        this.listen(meta, route);
      }
      return { ok: true, value };
    } catch (error) {
      if (signal?.aborted) throw error;
      return { ok: false, failure: this.failure(error, sentAt) };
    }
  }

  private failure(error: unknown, sentAt: number): ShareFailure {
    if (error instanceof CloudRequestError && error.code === "clock" && error.time !== undefined) {
      this.time.note(error.time, sentAt, this.now());
      return { kind: "clock", time: error.time };
    }
    return shareFailureOf(error);
  }
}

/** a refusal as a typed failure (a `clock` one's time is the session transport's to note) */
export function shareFailureOf(error: unknown): ShareFailure {
  if (!(error instanceof CloudRequestError)) return { kind: "unreachable" };
  switch (error.code) {
    case "share_gone":
      return { kind: "gone" };
    case "clock":
      return error.time === undefined ? { kind: "refused", code: error.code } : { kind: "clock", time: error.time };
    case "already_seeded":
      return { kind: "alreadySeeded" };
    case "already_initialized":
      return { kind: "alreadyInitialized" };
    case "not_member":
      return { kind: "notMember", epoch: error.epoch ?? null };
    case "share_busy":
    case "too_many_tries":
      return { kind: "busy", until: error.until ?? null };
    case "step_up_required":
      return { kind: "stepUp" };
    case "not_pro":
      return { kind: "notPro" };
    case "unauthorized":
      return { kind: "signedOut" };
    case "pairing_gone":
      return { kind: "pairingGone" };
    case "stale":
      return { kind: "stale" };
    case "bad_signature":
      return { kind: "badSignature" };
    case "home_active":
      return { kind: "homeActive", until: error.until ?? null };
    case "join_gone":
      return { kind: "joinGone" };
    case "code_only":
      return { kind: "codeOnly", until: error.until ?? null };
    case "locked":
      return { kind: "locked", until: error.until ?? null };
    case "pairing_busy":
      return { kind: "pairingBusy", opener: error.opener ?? null, until: error.until ?? null };
    case "network":
    case "unavailable":
    case "upstream":
      return { kind: "unreachable" };
    default:
      return { kind: "refused", code: error.code };
  }
}

/** a share answer's object fields (every one but the auth routes' carries them), `devicesRev` and `joins` kept (A5) */
function metaOf(value: unknown): ShareMeta | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ShareMeta>;
  if (typeof v.time !== "number" || typeof v.seq !== "number" || typeof v.epoch !== "number" || typeof v.gen !== "number") return null;
  return { time: v.time, seq: v.seq, epoch: v.epoch, gen: v.gen, ...(typeof v.devicesRev === "number" ? { devicesRev: v.devicesRev } : {}), ...(typeof v.joins === "number" ? { joins: v.joins } : {}) };
}
