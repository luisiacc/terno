import { fromBase64Url, PAIR_NONCE_BYTES, PAIR_STEP_SENDER, PAIR_STEPS, PAIR_TTL_MS, pairCancelResponse, pairCommitResponse, pairJoinResponse, pairMsgResponse, pairOpenResponse, pairWaitResponse, toBase64Url, type PairStep } from "@terno/cloud-protocol";
import { PAIR_CODE_DIGITS, type PairingFailure } from "@terno/core";
import { deriveShareKeys, PairingError, PairJoiner, PairOpener, type Committed, type Outgoing, type ShareKeys } from "@terno/sync";
import type { PairTransport, ShareFailure, ShareTransport } from "./transport";

/**
 * Plan 320 §4.3: adding a device with an 8-digit code, both sides, over the object's relay (`pair/*`). The CPace state
 * machines are `@terno/sync`'s; this drives them: one open pairing, one joiner, one attempt per code (a failed try
 * spends it on both devices), each side's own messages skipped in the relay's list, and nothing sent before the
 * transcript it belongs to is fixed.
 */

/**
 * The code's life as this Mac counts it (the post-quantum review, A3): fixed when the pairing starts, on a monotonic clock
 * (one short interval in one run, so a clock set while it runs can't stretch it). The server's `until` may shorten it,
 * never extend it, so a relay can't keep a code alive past the 5 minutes the person was shown. Checked after every held
 * request returns and before a confirmation or a commit is taken.
 */
export class PairingDeadline {
  private end: number;

  constructor(private readonly clock: () => number = () => performance.now()) {
    this.end = clock() + PAIR_TTL_MS;
  }

  /** the server's `until`, on its clock (`serverNow` is this Mac's reading of that clock) */
  shorten(until: number, serverNow: number): void {
    this.end = Math.min(this.end, this.clock() + (until - serverNow));
  }

  get passed(): boolean {
    return this.clock() >= this.end;
  }
}

/** how long a failed `pair/wait` (the network) waits before asking again, within the code's life */
const WAIT_RETRY_MS = 1_000;
/** a commit whose answer didn't come is sent again (the same signed request: the object takes it once) this many times */
const COMMIT_TRIES = 3;

export class PairingFailed extends Error {
  constructor(
    readonly failure: PairingFailure,
    /** the share refusal behind it, when there was one */
    readonly share?: ShareFailure,
  ) {
    super(`pairing failed: ${failure}`);
    this.name = "PairingFailed";
  }
}

const b64 = toBase64Url;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** eight digits (PAIR_CODE_DIGITS), uniform (no modulo bias) */
export function pairingCode(): string {
  for (;;) {
    const n = new DataView(random(4).buffer).getUint32(0);
    // 4,200,000,000 is the largest multiple of 100,000,000 below 2^32
    if (n < 4_200_000_000) return String(n % 100_000_000).padStart(PAIR_CODE_DIGITS, "0");
  }
}

/** a refusal while pairing, as the person reads it */
function failureOf(f: ShareFailure): PairingFailure {
  switch (f.kind) {
    case "pairingGone":
      return "expired";
    case "busy":
      return "busy";
    default:
      return "unreachable";
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });

/**
 * Cancel, on either side (`pair/cancel`): the pairing ends on the server at once, so the other device hears it rather
 * than waiting out the code's 5 minutes. Best effort: a pairing that can't be reached ends with its code anyway.
 */
export async function cancelPairing(transport: PairTransport, pairingId: string): Promise<void> {
  await transport.call("pair/cancel", { pairingId }, pairCancelResponse);
}

/**
 * `pair/commit` with the exact body kept for it (JSON text): the first send, a send again after a lost answer, or after
 * a quit (plan 320's substrate review, A12). The object answers a repeat of the same commit as a success.
 */
export function sendCommit(transport: ShareTransport, keys: ShareKeys, epoch: number, body: string, signal?: AbortSignal) {
  return transport.call("pair/commit", JSON.parse(body) as unknown, pairCommitResponse, { sign: { keys, epoch, route: "pair/commit" }, signal });
}

export interface OpenerSide {
  transport: ShareTransport;
  accountId: string;
  epoch: number;
  keys: ShareKeys;
  /** whether the account is being set up by this pairing (`pair/open { bootstrap }`, with step-up; set up at the commit) */
  bootstrap: boolean;
  /** §4.7 item 5: the code-mode join it serves; `takeOver`: "Show code here" ends another member's pairing for it */
  joinId?: string;
  takeOver?: boolean;
  /** `R`, for the commit */
  root(): Promise<Uint8Array>;
  /** N joined: the person on this Mac sees "A device is entering the code…" */
  joined(): void;
  /** N's confirmation checked out: the first upload (§5.4) before the commit; false stops before committing */
  beforeCommit(): Promise<boolean>;
  /** the commit's exact request, kept before it's sent (a lost answer or a quit sends it again) */
  committing?(installN: string, body: string): Promise<void>;
  /** the server's time (the pairing's `until` is on its clock) */
  now(): number;
  /** a monotonic clock for the code's own deadline (`performance.now()`; tests move theirs) */
  monotonic?(): number;
  signal: AbortSignal;
}

/**
 * O, the device with `R`. `open()` registers the pairing (never the code) and returns the code to show; `run()` then
 * waits for N and takes the steps, seeds, and commits; its result is N's install id.
 */
export class OpenerPairing {
  readonly code = pairingCode();
  readonly pairingId = b64(random(16));
  private readonly nO = random(PAIR_NONCE_BYTES);
  /** when the code stops working, on the server's clock (shown; it only ever comes sooner) */
  until = 0;
  /** the server said the pairing ended (nothing left to cancel) */
  private over = false;
  private readonly deadline: PairingDeadline;

  constructor(private readonly side: OpenerSide) {
    this.deadline = new PairingDeadline(side.monotonic ? () => side.monotonic!() : undefined);
  }

  /** the server's `until`: it may bring the code's end closer, never push it back */
  private heard(until: number): void {
    this.until = this.until ? Math.min(this.until, until) : until;
    this.deadline.shorten(until, this.side.now());
  }

  async open(): Promise<void> {
    const { transport, epoch, keys } = this.side;
    const join = this.side.joinId !== undefined ? { joinId: this.side.joinId } : {};
    const body = this.side.bootstrap
      ? { bootstrap: true, verifyKey: b64(keys.verifyKey), pairingId: this.pairingId, nO: b64(this.nO), ...join }
      : { epoch, pairingId: this.pairingId, nO: b64(this.nO), ...join, ...(this.side.takeOver ? { takeOver: true } : {}) };
    const res = await transport.call("pair/open", body, pairOpenResponse, { sign: { keys, epoch, route: "pair/open" }, signal: this.side.signal });
    if (!res.ok) throw new PairingFailed(failureOf(res.failure), res.failure);
    this.heard(res.value.until);
  }

  /** the person's Cancel: the joiner, if one is bound, hears it at once */
  cancel(): Promise<void> {
    return cancelPairing(this.side.transport, this.pairingId);
  }

  async run(): Promise<string> {
    try {
      return await this.steps();
    } catch (error) {
      // a try that failed ends on the server at once (and counts there), not when the code runs out
      if (error instanceof PairingFailed && !this.over && error.share?.kind !== "pairingGone" && !this.side.signal.aborted) await this.cancel().catch(() => {});
      throw error;
    }
  }

  private async steps(): Promise<string> {
    const { transport, signal } = this.side;
    let opener: PairOpener | null = null;
    let installN: string | null = null;
    let after = 0;
    let confirmed = false;
    const expired = () => new PairingFailed(opener ? "tryFailed" : "expired");
    while (!confirmed) {
      if (signal.aborted) throw new PairingFailed("expired");
      if (this.deadline.passed) throw expired();
      const res = await transport.call("pair/wait", { pairingId: this.pairingId, after }, pairWaitResponse, { signal });
      // the code's life as this Mac counts it, again now the held request is back (A3)
      if (this.deadline.passed) throw expired();
      if (!res.ok) {
        if (res.failure.kind !== "unreachable") throw new PairingFailed(opener ? "tryFailed" : failureOf(res.failure), res.failure);
        await sleep(WAIT_RETRY_MS, signal);
        continue;
      }
      const w = res.value;
      this.heard(w.until);
      if (this.deadline.passed) throw expired();
      if (!opener && w.installN && w.nN) {
        const nN = fromBase64Url(w.nN);
        if (!nN) throw new PairingFailed("tryFailed");
        installN = w.installN;
        opener = new PairOpener({ code: this.code, accountId: this.side.accountId, installO: transport.installId, installN, pairingId: this.pairingId, nO: this.nO, nN });
        this.side.joined();
      }
      for (const m of w.msgs) {
        after++;
        if (PAIR_STEP_SENDER[m.step] === "opener") continue;
        if (!opener) throw new PairingFailed("tryFailed");
        let out: Outgoing[];
        try {
          out = opener.receive(m.step, fromBase64Url(m.data) ?? new Uint8Array());
        } catch (error) {
          // §4.3 step 7: a try that failed spends the code; maybe someone else typed it
          if (error instanceof PairingError) throw new PairingFailed("tryFailed");
          throw error;
        }
        // N's confirmation checked out: O's own goes back, and then the commit
        for (const o of out) await this.send(o.step, o.data);
        if (m.step === "confirmN") confirmed = true;
      }
      if (w.state === "ended" || w.state === "committed") {
        this.over = true;
        if (!confirmed) throw new PairingFailed(opener ? "tryFailed" : "expired");
      }
    }
    // §5.4: the first time, this Mac's settings go up before N is committed, so N never waits on a lid that closed
    if (!(await this.side.beforeCommit())) throw new PairingFailed("unreachable");
    if (this.deadline.passed) throw new PairingFailed("tryFailed");
    const sealed = await opener!.sealCommit(this.side.epoch, await this.side.root());
    const body = JSON.stringify({ epoch: this.side.epoch, pairingId: this.pairingId, installN: installN!, sealed: b64(sealed) });
    await this.side.committing?.(installN!, body);
    let res = await sendCommit(transport, this.side.keys, this.side.epoch, body, signal);
    for (let tries = 1; !res.ok && res.failure.kind === "unreachable" && tries < COMMIT_TRIES && !signal.aborted; tries++) {
      await sleep(WAIT_RETRY_MS, signal);
      res = await sendCommit(transport, this.side.keys, this.side.epoch, body, signal);
    }
    if (!res.ok) throw new PairingFailed(res.failure.kind === "pairingGone" ? "expired" : "unreachable", res.failure);
    return installN!;
  }

  private async send(step: PairStep, data: Uint8Array): Promise<void> {
    const res = await this.side.transport.call("pair/msg", { pairingId: this.pairingId, step, data: b64(data) }, pairMsgResponse, { signal: this.side.signal });
    if (!res.ok) throw new PairingFailed(res.failure.kind === "pairingGone" ? "tryFailed" : failureOf(res.failure), res.failure);
  }
}

export interface JoinerSide {
  /** the session's routes, or (the one-code design, A) a device without a session's own (`DeviceTransport`) */
  transport: PairTransport;
  /** the account, for CPace's binding; none: the one the server names when the pairing is found (A: no session yet) */
  accountId?: string;
  /** §4.7 item 5: the code-mode join whose pairing this is */
  joinId?: string;
  /** the nonce the join was asked with (A: a pre-session join's pairing takes only that one); none: a new one */
  nN?: string;
  /** the code found its pairing: Cancel from now on ends it on the server too */
  bound?(cancel: () => Promise<void>): void;
  /** the server's time (the pairing's `until` is on its clock) */
  now(): number;
  /** a monotonic clock for the code's own deadline (`performance.now()`; tests move theirs) */
  monotonic?(): number;
  signal: AbortSignal;
}

/**
 * N, the device being added: joins the account's open pairing with the code typed here and returns the epoch and `R`
 * the opener sealed for it. N confirms first (the post-quantum review, A1/G1): a wrong code fails on the opener, which
 * ends the pairing on the server, so N hears it end right after its confirmation went and says the code didn't match.
 */
export async function joinPairing(code: string, side: JoinerSide): Promise<Committed & { accountId: string }> {
  const { transport, signal } = side;
  // fixed before anything is sent: the code's 5 minutes as this Mac counts them (A3)
  const deadline = new PairingDeadline(side.monotonic ? () => side.monotonic!() : undefined);
  const nN = side.nN !== undefined ? fromBase64Url(side.nN) : random(PAIR_NONCE_BYTES);
  if (!nN) throw new PairingFailed("expired");
  const joined = await transport.call("pair/join", { nN: b64(nN), ...(side.joinId !== undefined ? { joinId: side.joinId } : {}) }, pairJoinResponse, { signal });
  if (!joined.ok) throw new PairingFailed(joined.failure.kind === "refused" && joined.failure.code === "not_found" ? "expired" : failureOf(joined.failure), joined.failure);
  const { pairingId, installO } = joined.value;
  // A: the account the server names; with a session, the one this Mac is signed in to, and any other is refused
  const accountId = side.accountId ?? joined.value.accountId;
  if (!accountId || (side.accountId !== undefined && joined.value.accountId !== undefined && joined.value.accountId !== side.accountId)) {
    await cancelPairing(transport, pairingId).catch(() => {});
    throw new PairingFailed("expired");
  }
  side.bound?.(() => cancelPairing(transport, pairingId));
  deadline.shorten(joined.value.until, side.now());
  const nO = fromBase64Url(joined.value.nO);
  if (!nO) throw new PairingFailed("expired");
  const joiner = new PairJoiner({ code, accountId, installO, installN: transport.installId, pairingId, nO, nN });
  const send = async (step: PairStep, data: Uint8Array) => {
    const res = await transport.call("pair/msg", { pairingId, step, data: b64(data) }, pairMsgResponse, { signal });
    if (!res.ok) throw new PairingFailed(res.failure.kind === "pairingGone" ? "expired" : failureOf(res.failure), res.failure);
  };
  const ya = joiner.start();
  await send(ya.step, ya.data);
  let after = 0;
  /** N's confirmation went: an end before O's means O refused it */
  let confirmedOwn = false;
  for (;;) {
    if (signal.aborted) throw new PairingFailed("expired");
    if (deadline.passed) throw new PairingFailed("expired");
    const res = await transport.call("pair/wait", { pairingId, after }, pairWaitResponse, { signal });
    // again now the held request is back, before anything it carries (O's confirmation, the commit) is taken
    if (deadline.passed) throw new PairingFailed("expired");
    if (!res.ok) {
      if (res.failure.kind !== "unreachable") throw new PairingFailed(failureOf(res.failure), res.failure);
      await sleep(WAIT_RETRY_MS, signal);
      continue;
    }
    const w = res.value;
    deadline.shorten(w.until, side.now());
    if (deadline.passed) throw new PairingFailed("expired");
    for (const m of w.msgs) {
      after++;
      if (PAIR_STEP_SENDER[m.step] === "joiner") continue;
      let out: Outgoing | null;
      try {
        out = joiner.receive(m.step, fromBase64Url(m.data) ?? new Uint8Array());
      } catch (error) {
        if (!(error instanceof PairingError)) throw error;
        // the opener's try ends now too: the pairing ends on the server, and the opener's wait hears it
        await cancelPairing(transport, pairingId).catch(() => {});
        throw new PairingFailed("mismatch");
      }
      if (out) {
        await send(out.step, out.data);
        confirmedOwn = true;
      }
    }
    if (w.commit) {
      const sealed = fromBase64Url(w.commit.sealed);
      let committed: Committed | null = null;
      try {
        if (sealed) committed = await joiner.openCommit(w.commit.epoch, sealed);
      } catch (error) {
        if (!(error instanceof PairingError)) throw error;
      }
      if (!committed) throw new PairingFailed("mismatch");
      // the code review (A13, G9): R must give the verify key the object registered for that epoch, or this Mac would
      // keep a root that can't sign for it (an opener's inconsistent key, a lying server): nothing is kept
      if (toBase64Url((await deriveShareKeys(committed.root)).verifyKey) !== w.commit.verifyKey) {
        committed.root.fill(0);
        throw new PairingFailed("mismatch");
      }
      return { ...committed, accountId };
    }
    if (w.state === "ended") throw new PairingFailed(after >= PAIR_STEPS.length ? "notAdded" : confirmedOwn ? "mismatch" : "expired");
  }
}
