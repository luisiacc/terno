import { fromBase64Url, PAIR_NONCE_BYTES, PAIR_STEP_SENDER, PAIR_STEPS, pairCancelResponse, pairCommitResponse, pairJoinResponse, pairMsgResponse, pairOpenResponse, pairWaitResponse, toBase64Url, type PairStep } from "@terno/cloud-protocol";
import type { PairingFailure } from "@terno/core";
import { PairingError, PairJoiner, PairOpener, type Committed, type Outgoing, type ShareKeys } from "@terno/sync";
import type { ShareFailure, ShareTransport } from "./transport";

/**
 * Plan 320 §4.3: adding a device with a 6-digit code, both sides, over the object's relay (`pair/*`). The CPace state
 * machines are `@terno/sync`'s; this drives them: one open pairing, one joiner, one attempt per code (a failed try
 * spends it on both devices), each side's own messages skipped in the relay's list, and nothing sent before the
 * transcript it belongs to is fixed.
 */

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

/** six digits, uniform (no modulo bias) */
export function pairingCode(): string {
  for (;;) {
    const n = new DataView(random(4).buffer).getUint32(0);
    // 4,294,000,000 is the largest multiple of 1,000,000 below 2^32
    if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, "0");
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
export async function cancelPairing(transport: ShareTransport, pairingId: string): Promise<void> {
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
  /** whether the account is being set up by this pairing (`pair/open { bootstrap }`, with step-up) */
  bootstrap: boolean;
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
  signal: AbortSignal;
}

/**
 * O, the device with `R`. `open()` registers the pairing (never the code) and returns the code to show; `run()` then
 * waits for N and takes the steps, seeds, and commits; its result is N's install id.
 */
export class OpenerPairing {
  readonly code = pairingCode();
  private readonly pairingId = b64(random(16));
  private readonly nO = random(PAIR_NONCE_BYTES);
  until = 0;
  /** the server said the pairing ended (nothing left to cancel) */
  private over = false;

  constructor(private readonly side: OpenerSide) {}

  async open(): Promise<void> {
    const { transport, epoch, keys } = this.side;
    const body = this.side.bootstrap ? { bootstrap: true, verifyKey: b64(keys.verifyKey), pairingId: this.pairingId, nO: b64(this.nO) } : { epoch, pairingId: this.pairingId, nO: b64(this.nO) };
    const res = await transport.call("pair/open", body, pairOpenResponse, { sign: { keys, epoch, route: "pair/open" }, signal: this.side.signal });
    if (!res.ok) throw new PairingFailed(failureOf(res.failure), res.failure);
    this.until = res.value.until;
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
    while (!confirmed) {
      if (signal.aborted) throw new PairingFailed("expired");
      if (this.side.now() >= this.until) throw new PairingFailed(opener ? "tryFailed" : "expired");
      const res = await transport.call("pair/wait", { pairingId: this.pairingId, after }, pairWaitResponse, { signal });
      if (!res.ok) {
        if (res.failure.kind !== "unreachable") throw new PairingFailed(opener ? "tryFailed" : failureOf(res.failure), res.failure);
        await sleep(WAIT_RETRY_MS, signal);
        continue;
      }
      const w = res.value;
      this.until = w.until;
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
  transport: ShareTransport;
  accountId: string;
  /** the code found its pairing: Cancel from now on ends it on the server too */
  bound?(cancel: () => Promise<void>): void;
  /** the server's time (the pairing's `until` is on its clock) */
  now(): number;
  signal: AbortSignal;
}

/**
 * N, the device being added: joins the account's open pairing with the code typed here and returns the epoch and `R`
 * the opener sealed for it. A wrong code fails here first (N checks O's confirmation before sending its own); N then
 * cancels the pairing, so the opener's try ends at once too rather than at the code's expiry.
 */
export async function joinPairing(code: string, side: JoinerSide): Promise<Committed> {
  const { transport, signal } = side;
  const nN = random(PAIR_NONCE_BYTES);
  const joined = await transport.call("pair/join", { nN: b64(nN) }, pairJoinResponse, { signal });
  if (!joined.ok) throw new PairingFailed(joined.failure.kind === "refused" && joined.failure.code === "not_found" ? "expired" : failureOf(joined.failure), joined.failure);
  const { pairingId, installO } = joined.value;
  side.bound?.(() => cancelPairing(transport, pairingId));
  let until = joined.value.until;
  const nO = fromBase64Url(joined.value.nO);
  if (!nO) throw new PairingFailed("expired");
  const joiner = new PairJoiner({ code, accountId: side.accountId, installO, installN: transport.installId, pairingId, nO, nN });
  const send = async (step: PairStep, data: Uint8Array) => {
    const res = await transport.call("pair/msg", { pairingId, step, data: b64(data) }, pairMsgResponse, { signal });
    if (!res.ok) throw new PairingFailed(res.failure.kind === "pairingGone" ? "expired" : failureOf(res.failure), res.failure);
  };
  const ya = joiner.start();
  await send(ya.step, ya.data);
  let after = 0;
  for (;;) {
    if (signal.aborted) throw new PairingFailed("expired");
    if (side.now() >= until) throw new PairingFailed("expired");
    const res = await transport.call("pair/wait", { pairingId, after }, pairWaitResponse, { signal });
    if (!res.ok) {
      if (res.failure.kind !== "unreachable") throw new PairingFailed(failureOf(res.failure), res.failure);
      await sleep(WAIT_RETRY_MS, signal);
      continue;
    }
    const w = res.value;
    until = w.until;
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
      if (out) await send(out.step, out.data);
    }
    if (w.commit) {
      const sealed = fromBase64Url(w.commit.sealed);
      try {
        if (sealed) return await joiner.openCommit(w.commit.epoch, sealed);
      } catch (error) {
        if (!(error instanceof PairingError)) throw error;
      }
      throw new PairingFailed("mismatch");
    }
    if (w.state === "ended") throw new PairingFailed(after >= PAIR_STEPS.length ? "notAdded" : "expired");
  }
}
