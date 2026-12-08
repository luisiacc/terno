import { PAIR_TTL_MS, toBase64Url } from "@terno/cloud-protocol";
import { newRoot, PairJoiner } from "@terno/sync";
import { describe, expect, it } from "vitest";
import { joinPairing, OpenerPairing, PairingFailed } from "./pairing";
import { FakeShare } from "./testing/fake-share";
import { access, ACCOUNT, shareKeys } from "./testing/fixtures";
import { ShareTransport, TimeSync } from "./transport";

const failureOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof PairingFailed ? e.failure : e));
const meta = (share: FakeShare) => ({ time: share.now(), gen: 0, seq: 0, epoch: 1 });
const transportOf = (share: FakeShare, installId: string) => new ShareTransport(access(share, installId), new TimeSync(), () => {});

/**
 * Plan 320 §4.3 (the post-quantum review, A3): the code's 5 minutes are counted on this Mac from when its pairing
 * started; a relay answering every held wait with a later `until` can't keep it alive past them, and nothing a wait
 * brings back after them is taken.
 */
describe("plan 320 §4.3: a pairing's deadline is this Mac's own", () => {
  it("the joiner gives up at 5 minutes, however far the relay pushes `until` back", async () => {
    const share = new FakeShare();
    share.pairing = { id: "pair_12345678", opener: "inst_oooooooo", nO: toBase64Url(new Uint8Array(16).fill(1)), joiner: null, nN: null, msgs: [], state: "open", commit: null, until: share.now() + PAIR_TTL_MS };
    let clock = 0;
    let waits = 0;
    share.before = (route) => {
      if (route !== "pair/wait") return;
      // each held wait takes a minute and comes back with the code's end pushed 5 minutes on
      clock += 60_000;
      if (++waits > 20) return Response.json({ error: "share_busy" }, { status: 429 });
      return Response.json({ ...meta(share), state: "joined", msgs: [], until: share.now() + PAIR_TTL_MS });
    };
    const failure = await failureOf(joinPairing("482913", { transport: transportOf(share, "inst_nnnnnnnn"), accountId: ACCOUNT, now: () => share.now(), monotonic: () => clock, signal: new AbortController().signal }));
    expect(failure).toBe("expired");
    expect(waits).toBe(5);
  });

  it("the opener takes nothing a wait brings back once its 5 minutes are up, and gives up there", async () => {
    const share = new FakeShare();
    const acc = access(share, "inst_oooooooo");
    share.sessions.get(acc.session)!.stepUpUntil = Number.MAX_SAFE_INTEGER;
    let clock = 0;
    const flow = new OpenerPairing({
      transport: new ShareTransport(acc, new TimeSync(), () => {}),
      accountId: ACCOUNT,
      epoch: 1,
      keys: await shareKeys(),
      bootstrap: true,
      // the first device opens only for a code-mode join (§4.7 item 4)
      joinId: toBase64Url(new Uint8Array(16).fill(3)),
      root: async () => newRoot(),
      joined: () => {},
      beforeCommit: async () => true,
      now: () => share.now(),
      monotonic: () => clock,
      signal: new AbortController().signal,
    });
    await flow.open();
    const shownUntil = flow.until;
    let waits = 0;
    share.before = (route) => {
      if (route !== "pair/wait") return;
      clock += 61_000;
      if (++waits > 20) return Response.json({ error: "share_busy" }, { status: 429 });
      // the fifth wait returns past the 5 minutes, carrying a joiner's real first message
      const ya = waits === 5 ? [{ step: "ya", data: toBase64Url(new PairJoiner({ code: flow.code, accountId: ACCOUNT, installO: "inst_oooooooo", installN: "inst_nnnnnnnn", pairingId: "x", nO: new Uint8Array(16), nN: new Uint8Array(16) }).start().data) }] : [];
      return Response.json({ ...meta(share), state: "joined", installN: "inst_nnnnnnnn", nN: toBase64Url(new Uint8Array(16).fill(2)), msgs: ya, until: share.now() + 10 * PAIR_TTL_MS });
    };
    expect(await failureOf(flow.run())).toBe("tryFailed");
    expect(waits).toBe(5);
    // nothing answered it, and the code shown never ran later than the server first said
    expect(share.calls.filter((c) => c.route === "pair/msg")).toEqual([]);
    expect(flow.until).toBe(shownUntil);
  });
});
