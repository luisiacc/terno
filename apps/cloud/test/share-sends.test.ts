/**
 * Plan 371 §2: a shared scheduled send's at-most-once claim in the account's share object (Miniflare): when a claim is
 * granted, that it's granted once, a claim with no report reading as unknown and never granted again, who may report, a
 * cancel that wins over a late put, the rows surviving a new epoch, and the sweep. Astra's review: a first put long after
 * its id was minted is `expired` and kept nowhere (1); its scheduling device takes it back with `local`, which a cancel
 * made elsewhere wins over (4); a claim says when it was made (15).
 */
import { deriveShareKeys, newRoot } from "@terno/sync";
import { SEND_CLAIM_LAPSE_MS, SENDS_KEEP_MS, sendsClaimResponse, sendsSetResponse, sendsStatusResponse, toBase64Url } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorker, type Harness } from "./harness";
import { advance, alarmOf, another, objectSql, rand, shared } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

const sendId = () => rand(16);
const outcome = () => rand(92);

describe("plan 371: a shared send's claim", () => {
  it("is refused before its time and for another revision; granted at its time, once; the holder's own repeat is granted again", async () => {
    const { O, N, keys } = await shared(h, "claim");
    const id = sendId();
    const at = Date.now() + 60_000;
    const put = await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: at, mintedAt: Date.now() }, { keys });
    expect(sendsSetResponse.parse(put.body)).toMatchObject({ applied: true, send: { sendId: id, revision: 1, sendAt: at, state: "scheduled" } });
    // rescheduled: a newer revision moves it; the older one is no longer the send's
    expect((await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 2, sendAt: at, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: true, send: { revision: 2 } });
    expect((await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: at - 30_000, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: false, send: { revision: 2, sendAt: at } });
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 2, attempt: "attempt_n1" }, { keys })).body).toMatchObject({ result: "early", sendAt: at });
    await advance(h, O.accountId, 60_000);
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n1" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "scheduled", revision: 2 } });
    expect(sendsClaimResponse.parse((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 2, attempt: "attempt_n1" }, { keys })).body)).toMatchObject({ result: "granted" });
    // the answer was lost: the same attempt is granted again, never read as taken
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 2, attempt: "attempt_n1" }, { keys })).body).toMatchObject({ result: "granted" });
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 2, attempt: "attempt_n2" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "claimed", holder: N.id } });
    expect((await O.share("sends/claim", { epoch: 1, sendId: id, revision: 2, attempt: "attempt_o1" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "claimed", holder: N.id } });
    // a reschedule once it's claimed changes nothing
    expect((await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 3, sendAt: at + 60_000, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: false, send: { state: "claimed", revision: 2 } });
    expect((await O.share("sends/set", { op: "cancel", epoch: 1, sendId: id }, { keys })).body).toMatchObject({ applied: false, send: { state: "claimed" } });
    // a send the object never heard of: `gone`, never granted
    expect((await O.share("sends/claim", { epoch: 1, sendId: sendId(), revision: 1, attempt: "attempt_o2" }, { keys })).body).toMatchObject({ result: "gone" });
  });

  it("a claim with no report reads as unknown and is never granted again; the holder's late report still settles it", async () => {
    const { O, N, keys } = await shared(h, "lapse");
    const id = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys });
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n1" }, { keys })).body).toMatchObject({ result: "granted" });
    await advance(h, O.accountId, SEND_CLAIM_LAPSE_MS);
    const status = await O.share("sends/status", { epoch: 1, sendIds: [id] }, { keys });
    expect(sendsStatusResponse.parse(status.body).sends).toEqual([expect.objectContaining({ sendId: id, state: "unknown", holder: N.id })]);
    expect((await O.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_o1" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "unknown" } });
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n2" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "unknown" } });
    const sealed = outcome();
    expect((await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "sent", sealed }, { keys })).body).toMatchObject({ send: { state: "sent", sealed } });
    // repeated (a lost answer): the same success; another outcome is refused
    expect((await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "sent", sealed: outcome() }, { keys })).body).toMatchObject({ send: { state: "sent", sealed } });
    expect(await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "givenBack", sealed }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
  });

  it("only the holder's attempt reports; a report, a status and a cancel need no Pro, a put and a claim do", async () => {
    const { O, N, keys } = await shared(h, "report");
    const id = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys });
    expect(await O.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_o1", outcome: "sent", sealed: outcome() }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n1" }, { keys });
    expect(await O.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "sent", sealed: outcome() }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    expect(await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n9", outcome: "sent", sealed: outcome() }, { keys })).toMatchObject({ status: 409, body: { error: "stale" } });
    expect(await N.share("sends/report", { epoch: 1, sendId: sendId(), attempt: "attempt_n1", outcome: "sent", sealed: outcome() }, { keys })).toMatchObject({ status: 404 });
    // unsigned: refused
    expect(await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "sent", sealed: outcome() })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    // Pro lapses between the claim and the report
    await h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), O.accountId).run();
    expect((await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "givenBack", sealed: outcome() }, { keys })).body).toMatchObject({ send: { state: "givenBack" } });
    expect((await O.share("sends/status", { epoch: 1, sendIds: [id] }, { keys })).body).toMatchObject({ sends: [{ state: "givenBack" }] });
    const other = sendId();
    expect(await O.share("sends/set", { op: "put", epoch: 1, sendId: other, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys })).toMatchObject({ status: 403, body: { error: "not_pro" } });
    expect(await O.share("sends/claim", { epoch: 1, sendId: other, revision: 1, attempt: "attempt_o1" }, { keys })).toMatchObject({ status: 403, body: { error: "not_pro" } });
    expect((await O.share("sends/set", { op: "cancel", epoch: 1, sendId: other }, { keys })).body).toMatchObject({ applied: true, send: { state: "cancelled" } });
  });

  it("a cancel is final, even one that came before its put; a non-member is refused", async () => {
    const { O, N, keys, email } = await shared(h, "cancel");
    const id = sendId();
    expect((await N.share("sends/set", { op: "cancel", epoch: 1, sendId: id }, { keys })).body).toMatchObject({ applied: true, send: { state: "cancelled" } });
    expect((await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: false, send: { state: "cancelled" } });
    expect((await O.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_o1" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "cancelled" } });
    expect((await N.share("sends/set", { op: "cancel", epoch: 1, sendId: id }, { keys })).body).toMatchObject({ applied: true });
    const stranger = await another(h, O, email);
    expect(await stranger.share("sends/status", { epoch: 1, sendIds: [id] }, { keys })).toMatchObject({ status: 403 });
  });

  it("survives a new epoch: a send claimed in one is never claimed again in the next", async () => {
    const { O, keys } = await shared(h, "epoch");
    const id = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys });
    await O.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_o1" }, { keys });
    await O.stepUp();
    const next = await deriveShareKeys(newRoot());
    expect((await O.share("start-over", { epoch: 2, verifyKey: toBase64Url(next.verifyKey) }, { keys: next, sigRoute: "start-over" })).status).toBe(200);
    expect((await O.share("sends/claim", { epoch: 2, sendId: id, revision: 1, attempt: "attempt_o2" }, { keys: next })).body).toMatchObject({ result: "refused", send: { state: "claimed" } });
    expect((await O.share("sends/report", { epoch: 2, sendId: id, attempt: "attempt_o1", outcome: "sent", sealed: outcome() }, { keys: next })).body).toMatchObject({ send: { state: "sent" } });
  });

  it("the alarm sweeps rows past their keeping, and disarms once none is left", async () => {
    const { O, keys } = await shared(h, "sweep");
    const done = sendId();
    await O.share("sends/set", { op: "cancel", epoch: 1, sendId: done }, { keys });
    const later = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: later, revision: 1, sendAt: Date.now() + 2 * SENDS_KEEP_MS, mintedAt: Date.now() }, { keys });
    expect((await alarmOf(h, O.accountId)).alarmAt).not.toBeNull();
    await advance(h, O.accountId, SENDS_KEEP_MS);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect(await objectSql(h, O.accountId, "SELECT id FROM sends")).toEqual([{ id: later }]);
    await advance(h, O.accountId, 2 * SENDS_KEEP_MS);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect(await objectSql(h, O.accountId, "SELECT id FROM sends")).toEqual([]);
    expect((await alarmOf(h, O.accountId)).alarmAt).toBeNull();
  });

  it("Astra's review 1: a first put long after its id was minted is expired and kept nowhere, even once a send's row was swept", async () => {
    const { O, N, keys } = await shared(h, "expired");
    const id = sendId();
    const minted = Date.now();
    expect((await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: minted, mintedAt: minted }, { keys })).body).toMatchObject({ applied: true });
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n1" }, { keys })).body).toMatchObject({ result: "granted" });
    await N.share("sends/report", { epoch: 1, sendId: id, attempt: "attempt_n1", outcome: "sent", sealed: outcome() }, { keys });
    await advance(h, O.accountId, SENDS_KEEP_MS + 1);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
    expect(await objectSql(h, O.accountId, "SELECT id FROM sends WHERE id = ?", id)).toEqual([]);
    // the scheduling device, back after a month, puts it again: expired, never made a send to claim
    expect(sendsSetResponse.parse((await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: minted, mintedAt: minted }, { keys })).body)).toMatchObject({ applied: false, send: { sendId: id, state: "expired" } });
    expect((await O.share("sends/set", { op: "local", epoch: 1, sendId: id, mintedAt: minted }, { keys })).body).toMatchObject({ applied: false, send: { state: "expired" } });
    expect(await objectSql(h, O.accountId, "SELECT id FROM sends WHERE id = ?", id)).toEqual([]);
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n2" }, { keys })).body).toMatchObject({ result: "gone" });
  });

  it("Astra's review 4: local takes it back from scheduled alone, for its device; a cancel made elsewhere first wins over it", async () => {
    const { O, N, keys } = await shared(h, "local");
    const id = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys });
    expect((await O.share("sends/set", { op: "local", epoch: 1, sendId: id, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: true, send: { state: "local", holder: O.id } });
    // repeated (a lost answer): the same; another device's is refused, and so are a claim and a cancel
    expect((await O.share("sends/set", { op: "local", epoch: 1, sendId: id, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: true });
    expect((await N.share("sends/set", { op: "local", epoch: 1, sendId: id, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: false, send: { state: "local", holder: O.id } });
    expect((await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n1" }, { keys })).body).toMatchObject({ result: "refused", send: { state: "local" } });
    expect((await N.share("sends/set", { op: "cancel", epoch: 1, sendId: id }, { keys })).body).toMatchObject({ applied: false, send: { state: "local" } });
    // cancelled on another device first: never taken back to send alone
    const other = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: other, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys });
    await N.share("sends/set", { op: "cancel", epoch: 1, sendId: other }, { keys });
    expect((await O.share("sends/set", { op: "local", epoch: 1, sendId: other, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: false, send: { state: "cancelled" } });
    // never put: taken, and a later put or claim finds it so; no Pro needed
    const unput = sendId();
    await h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), O.accountId).run();
    expect((await O.share("sends/set", { op: "local", epoch: 1, sendId: unput, mintedAt: Date.now() }, { keys })).body).toMatchObject({ applied: true, send: { state: "local" } });
  });

  it("Astra's review 15: a claimed send says when it was claimed, so another device can look again at its lapse", async () => {
    const { O, N, keys } = await shared(h, "claimed-at");
    const id = sendId();
    await O.share("sends/set", { op: "put", epoch: 1, sendId: id, revision: 1, sendAt: Date.now(), mintedAt: Date.now() }, { keys });
    await N.share("sends/claim", { epoch: 1, sendId: id, revision: 1, attempt: "attempt_n1" }, { keys });
    const view = sendsStatusResponse.parse((await O.share("sends/status", { epoch: 1, sendIds: [id] }, { keys })).body).sends[0]!;
    expect(view).toMatchObject({ state: "claimed", holder: N.id, claimedAt: expect.any(Number) });
    expect(Math.abs(view.claimedAt! - Date.now())).toBeLessThan(60_000);
  });
});
