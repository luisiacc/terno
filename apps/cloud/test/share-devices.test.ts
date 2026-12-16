/** Plan 320 §4.3–4.4 and plan 321 §5: pairing, devices, epochs and forward homes in the account's share object (Miniflare). */
import { devicesRemoveResponse, pairCancelResponse, pairCommitResponse, pairMsgResponse, startOverResponse, toBase64Url } from "@terno/cloud-protocol";
import { deriveShareKeys, newRoot } from "@terno/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signIn, startWorker, type Harness } from "./harness";
import { advance, alarmOf, another, askJoin, bootstrapped, DAY, exchange, HOUR, nonce, objectSql, pid, rand, record, shared } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

const pullAll = { kinds: ["setting", "thread"], cursors: [{ holds: "", after: 0 }] };

describe("plan 320: pairing", () => {
  it("the bootstrap needs step-up; a repeat with the same key succeeds, another key is refused", async () => {
    const b = await bootstrapped(h, "boot");
    expect((await b.O.share("devices/list", {})).body).toMatchObject({ member: true, initialized: true, epoch: 1, devices: [{ installId: b.O.id }] });
    const join = await askJoin(await another(h, b.O, b.email));
    // the same key again (a lost answer): success
    expect((await b.O.share("bootstrap", { joinId: join.joinId, proof: join.proof, verifyKey: b.verifyKey }, { keys: b.keys })).status).toBe(200);
    const other = await deriveShareKeys(newRoot());
    const refused = await b.O.share("bootstrap", { joinId: join.joinId, proof: join.proof, verifyKey: toBase64Url(other.verifyKey) }, { keys: other });
    expect(refused).toMatchObject({ status: 409, body: { error: "already_initialized" } });
    // signed by another key than the one it registers
    const forged = await b.O.share("bootstrap", { joinId: join.joinId, proof: join.proof, verifyKey: b.verifyKey }, { keys: other });
    expect(forged).toMatchObject({ status: 403, body: { error: "bad_signature" } });
  });

  it("the post-quantum review, G4: a bootstrap is refused for an account already set up before its signature is checked (no step-up of its own since the code review's G2)", async () => {
    const s = await shared(h, "boot-order");
    const stranger = await another(h, s.O, s.email);
    const other = await deriveShareKeys(newRoot());
    const body = { joinId: nonce(), proof: rand(), verifyKey: toBase64Url(other.verifyKey) };
    // a stolen session (no step-up), its signature not even looked at
    await stranger.noStepUp();
    expect(await stranger.share("bootstrap", body, { sig: "x" })).toMatchObject({ status: 409, body: { error: "already_initialized" } });
    await stranger.stepUp();
    expect(await stranger.share("bootstrap", body, { sig: "x" })).toMatchObject({ status: 409, body: { error: "already_initialized" } });
    // the account's own key from a non-member isn't the repeat either
    expect(await stranger.share("bootstrap", { ...body, verifyKey: s.verifyKey }, { sig: "x" })).toMatchObject({ status: 409, body: { error: "already_initialized" } });
    // nor is a code-mode bootstrap's open
    expect(await stranger.share("pair/open", { bootstrap: true, verifyKey: toBase64Url(other.verifyKey), pairingId: pid(), nO: nonce(), joinId: nonce() }, { sig: "x" })).toMatchObject({ status: 409, body: { error: "already_initialized" } });
  });

  it("no step-up, no bootstrap; with no object yet, Devices says so and every other route is gone (410)", async () => {
    const { proAccount } = await import("./harness");
    const { Device, email } = await import("./share-kit");
    const address = email("noboot");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    await O.noStepUp();
    const keys = await deriveShareKeys(newRoot());
    const body = { joinId: nonce(), proof: rand(), verifyKey: toBase64Url(keys.verifyKey) };
    expect(await O.share("bootstrap", body, { keys })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    expect(await O.share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    expect(await O.share("devices/list", {})).toMatchObject({ status: 200, body: { member: false, initialized: false, devices: [] } });
    expect(await O.share("records/pull", pullAll)).toMatchObject({ status: 410, body: { error: "share_gone" } });
    expect(await O.share("pair/join", { nN: nonce() })).toMatchObject({ status: 410, body: { error: "share_gone" } });
    expect(await h.db.prepare("SELECT 1 FROM share_objects WHERE account_id = ?").bind(O.accountId).first()).toBeNull();
  });

  it("N is added only on the opener's signed commit; messages pass in order between the two installs only", async () => {
    const b = await bootstrapped(h, "pair");
    const N = await another(h, b.O, b.email);
    const stranger = await another(h, b.O, b.email);
    // the opener waits; N's join wakes it
    const opener = b.O.share("pair/wait", { pairingId: b.pairingId, after: 0 });
    await new Promise((r) => setTimeout(r, 100));
    const nN = nonce();
    const joined = await N.share("pair/join", { nN });
    expect(joined.body).toMatchObject({ pairingId: b.pairingId, nO: b.nO, installO: b.O.id });
    expect((await opener).body).toMatchObject({ state: "joined", installN: N.id, nN, msgs: [] });
    expect((await alarmOf(h, b.O.accountId)).waiting).toBe(0);
    // one joiner per code
    expect(await stranger.share("pair/join", { nN: nonce() })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
    // anyone else: 404
    expect((await stranger.share("pair/msg", { pairingId: b.pairingId, step: "ya", data: rand(32) })).status).toBe(404);
    expect((await stranger.share("pair/wait", { pairingId: b.pairingId, after: 0 })).status).toBe(404);
    await exchange(b.O, N, b.pairingId);
    // N isn't a member before the commit
    expect(await N.share("records/pull", pullAll)).toMatchObject({ status: 403, body: { error: "not_member" } });
    // a member's unsigned commit, and N's own, are refused
    const commit = { epoch: 1, pairingId: b.pairingId, installN: N.id, sealed: rand(80) };
    expect(await b.O.share("pair/commit", commit)).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect((await N.share("pair/commit", commit, { keys: b.keys })).status).toBe(403);
    // O seeds the family inside the pairing, before its commit (§5.4)
    expect((await b.O.share("records/push", { epoch: 1, seedFamily: "settings", records: [record()] }, { keys: b.keys })).status).toBe(200);
    const waiting = N.share("pair/wait", { pairingId: b.pairingId, after: 4 });
    await new Promise((r) => setTimeout(r, 100));
    expect(pairCommitResponse.safeParse((await b.O.share("pair/commit", commit, { keys: b.keys })).body).success).toBe(true);
    expect((await waiting).body).toMatchObject({ state: "committed", commit: { epoch: 1, sealed: commit.sealed } });
    expect((await N.share("records/pull", pullAll)).status).toBe(200);
    // N, once added, finds the family seeded and merges instead
    expect(await N.share("records/push", { epoch: 1, seedFamily: "settings", records: [record()] }, { keys: b.keys })).toMatchObject({ status: 409, body: { error: "already_seeded" } });
    // the commit again (a lost answer) succeeds
    expect((await b.O.share("pair/commit", commit, { keys: b.keys })).status).toBe(200);
  });

  it("a message out of order ends the pairing for both, and counts as a failed try; ten a day, then share_busy", async () => {
    const b = await bootstrapped(h, "order");
    const N = await another(h, b.O, b.email);
    await N.share("pair/join", { nN: nonce() });
    // O can't send N's first message
    expect(await b.O.share("pair/msg", { pairingId: b.pairingId, step: "ya", data: rand(32) })).toMatchObject({ status: 409, body: { error: "pairing_gone" } });
    expect((await N.share("pair/wait", { pairingId: b.pairingId, after: 0 })).body.state).toBe("ended");
    expect(await N.share("pair/msg", { pairingId: b.pairingId, step: "ya", data: rand(32) })).toMatchObject({ status: 409 });
    // nine more failed tries, then the tenth day's open is refused
    for (let i = 0; i < 9; i++) {
      const pairingId = pid();
      expect((await b.O.share("pair/open", { epoch: 1, pairingId, nO: nonce() }, { keys: b.keys })).status).toBe(200);
      await N.share("pair/join", { nN: nonce() });
      await N.share("pair/msg", { pairingId, step: "yb", data: rand(32) });
    }
    const busy = await b.O.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce() }, { keys: b.keys });
    expect(busy).toMatchObject({ status: 429, body: { error: "share_busy" } });
    expect(busy.body.until).toBeGreaterThan(Date.now());
    await advance(h, b.O.accountId, DAY);
    expect((await b.O.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce() }, { keys: b.keys })).status).toBe(200);
  });

  it("Cancel: the opener or the bound joiner ends the pairing at once and the other side's wait hears it; a failed try only once a joiner was bound", async () => {
    const b = await bootstrapped(h, "cancel");
    const N = await another(h, b.O, b.email);
    const stranger = await another(h, b.O, b.email);
    const failed = async () => (await objectSql(h, b.O.accountId, "SELECT v FROM meta WHERE k = 'pair_failed'"))[0]?.v ?? "0:0";
    // the opener, before anyone joined: not a failed try; nobody else can
    expect(await stranger.share("pair/cancel", { pairingId: b.pairingId })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
    const cancelled = await b.O.share("pair/cancel", { pairingId: b.pairingId });
    expect(pairCancelResponse.safeParse(cancelled.body).success).toBe(true);
    expect((await b.O.share("pair/wait", { pairingId: b.pairingId, after: 0 })).body.state).toBe("ended");
    expect(await N.share("pair/join", { nN: nonce() })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
    expect(await failed()).toMatch(/:0$/);
    // the joiner, once bound: the opener's held wait wakes with `ended`, and it counts; a repeat answers the same
    const pairingId = pid();
    await b.O.share("pair/open", { epoch: 1, pairingId, nO: nonce() }, { keys: b.keys });
    await N.share("pair/join", { nN: nonce() });
    const msg = await N.share("pair/msg", { pairingId, step: "ya", data: rand(32) });
    expect(pairMsgResponse.safeParse(msg.body).success).toBe(true);
    const opener = b.O.share("pair/wait", { pairingId, after: 1 });
    await new Promise((r) => setTimeout(r, 100));
    expect((await N.share("pair/cancel", { pairingId })).status).toBe(200);
    expect((await opener).body.state).toBe("ended");
    expect(await failed()).toMatch(/:1$/);
    expect((await N.share("pair/cancel", { pairingId })).status).toBe(200);
    expect(await failed()).toMatch(/:1$/);
    expect((await alarmOf(h, b.O.accountId)).waiting).toBe(0);
    // no Pro needed to stop
    const third = pid();
    await b.O.share("pair/open", { epoch: 1, pairingId: third, nO: nonce() }, { keys: b.keys });
    await h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), b.O.accountId).run();
    expect((await b.O.share("pair/cancel", { pairingId: third })).status).toBe(200);
  });

  it("one open pairing per account, for 5 minutes", async () => {
    const b = await bootstrapped(h, "ttl");
    const N = await another(h, b.O, b.email);
    const second = pid();
    expect((await b.O.share("pair/open", { epoch: 1, pairingId: second, nO: nonce() }, { keys: b.keys })).status).toBe(200);
    // the first ended with the second's opening
    expect((await b.O.share("pair/wait", { pairingId: b.pairingId, after: 0 })).status).toBe(404);
    await advance(h, b.O.accountId, 5 * 60_000 + 1);
    expect(await N.share("pair/join", { nN: nonce() })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
  });
});

describe("plan 320: devices and epochs", () => {
  it("a member sees every device; a non-member with step-up only when each was added and last seen; without, nothing", async () => {
    const s = await shared(h, "list");
    const stranger = await another(h, s.O, s.email);
    await stranger.noStepUp();
    const list = await s.O.share("devices/list", {});
    expect(list.body.devices.map((d: { installId: string }) => d.installId).sort()).toEqual([s.O.id, s.N.id].sort());
    expect(await stranger.share("devices/list", {})).toMatchObject({ status: 403, body: { error: "not_member" } });
    await stranger.stepUp();
    const seen = await stranger.share("devices/list", {});
    expect(seen.body).toMatchObject({ member: false, initialized: true });
    expect(seen.body.devices).toHaveLength(2);
    expect(seen.body.devices.every((d: object) => !("installId" in d) && "addedAt" in d && "seenAt" in d)).toBe(true);
  });

  it("Remove another device needs step-up, keeps the epoch, and ends that install's sessions and AI credentials", async () => {
    const s = await shared(h, "remove");
    await s.N.share("records/pull", pullAll);
    const cred = await h.post("/v1/ai/credential", {}, s.N.auth);
    expect(cred.status).toBe(200);
    // the bootstrap's step-up has run out
    await s.O.stepUp(Date.now() - 11 * 60_000);
    expect(await s.O.share("devices/remove", { installId: s.N.id })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    await s.O.stepUp();
    const removed = await s.O.share("devices/remove", { installId: s.N.id });
    expect(devicesRemoveResponse.parse(removed.body).epoch).toBe(1);
    expect((await s.N.share("records/pull", pullAll)).status).toBe(401);
    // signed in again, it's refused in the epoch it was in: removed, not set up again elsewhere
    s.N.session = (await signIn(h, s.N.ins, s.email)).session;
    expect(await s.N.share("records/pull", pullAll)).toMatchObject({ status: 403, body: { error: "not_member", epoch: 1 } });
    expect(await h.db.prepare("SELECT count(*) AS n FROM ai_credentials WHERE session_hash IN (SELECT token_hash FROM sessions WHERE install_id = ?)").bind(s.N.id).first()).toEqual({ n: 0 });
    // O's own session and key are untouched
    expect((await s.O.share("records/push", { epoch: 1, records: [record()] }, { keys: s.keys })).status).toBe(200);
    // removing itself isn't Remove (that's signing out)
    expect((await s.O.share("devices/remove", { installId: s.O.id })).status).toBe(400);
  });

  it("“It was lost or stolen”: a new epoch and key, every record and seeded mark gone, homes re-keyed; idempotent on its key", async () => {
    const s = await shared(h, "stolen");
    const mapped = rand();
    const unmapped = rand();
    for (const token of [mapped, unmapped]) expect((await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys })).status).toBe(200);
    await s.O.share("records/push", { epoch: 1, seedFamily: "settings", records: [record(), record({ holds: rand(), kind: "thread" })] }, { keys: s.keys });
    await s.O.stepUp();
    const next = await deriveShareKeys(newRoot());
    const mappedNew = rand();
    const lostOrStolen = { epoch: 2, verifyKey: toBase64Url(next.verifyKey), homes: [{ from: mapped, to: mappedNew }] };
    // signed by the key it registers, for the epoch it starts (A4)
    const signed = (epoch: number) => ({ keys: next, sigRoute: "devices/remove" as const, epoch });
    // the epoch it starts must be the next one
    expect(await s.O.share("devices/remove", { installId: s.N.id, lostOrStolen: { ...lostOrStolen, epoch: 3 } }, signed(3))).toMatchObject({ status: 409, body: { error: "stale" } });
    const removed = await s.O.share("devices/remove", { installId: s.N.id, lostOrStolen }, signed(2));
    expect(removed.body).toMatchObject({ epoch: 2 });
    expect(await objectSql(h, s.O.accountId, "SELECT count(*) AS n FROM records")).toEqual([{ n: 0 }]);
    expect(await objectSql(h, s.O.accountId, "SELECT k FROM meta WHERE k LIKE 'seeded:%'")).toEqual([]);
    // a repeat (a lost answer) succeeds and changes nothing
    expect((await s.O.share("devices/remove", { installId: s.N.id, lostOrStolen }, signed(2))).status).toBe(200);
    // the old key no longer writes; the new one does, and seeds again
    expect(await s.O.share("records/push", { epoch: 1, records: [record()] }, { keys: s.keys })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect((await s.O.share("records/push", { epoch: 2, seedFamily: "settings", records: [record()] }, { keys: next })).status).toBe(200);
    // the mapped home moved to its new token, still N's; the unmapped one is gone and a new home there holds an hour
    const pulled = await s.O.share("records/pull", { ...pullAll, addrs: [mappedNew, mapped, unmapped] });
    expect(pulled.body.homes).toMatchObject([{ token: mappedNew, installId: s.N.id, released: false }]);
    const unmappedNew = rand();
    const taken = await s.O.share("homes/set", { op: "take", epoch: 2, token: unmappedNew, replaces: null }, { keys: next });
    expect(taken.body.activeAfter).toBeGreaterThan(taken.body.time + HOUR - 60_000);
    // the removed N is out of the epoch and signed out; signed in again, it's told the account is on a newer epoch
    expect((await s.N.share("records/pull", pullAll)).status).toBe(401);
    s.N.session = (await signIn(h, s.N.ins, s.email)).session;
    expect(await s.N.share("records/pull", pullAll)).toMatchObject({ status: 403, body: { error: "not_member", epoch: 2 } });
  });

  it("Start over: a non-member with step-up starts a new epoch alone; without step-up it can't", async () => {
    const s = await shared(h, "over");
    // plan 475 stage 5: the calendar's own count starts over with the epoch's records
    await s.O.share("records/push", { epoch: 1, records: [record({ kind: "calEvent" })] }, { keys: s.keys });
    const fresh = await another(h, s.O, s.email);
    await fresh.noStepUp();
    const next = await deriveShareKeys(newRoot());
    const body = { epoch: 2, verifyKey: toBase64Url(next.verifyKey) };
    const signed = { keys: next, sigRoute: "start-over" as const };
    expect(await fresh.share("start-over", body, signed)).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    await fresh.stepUp();
    expect(startOverResponse.parse((await fresh.share("start-over", body, signed)).body)).toMatchObject({ epoch: 2 });
    expect((await fresh.share("start-over", body, signed)).status).toBe(200);
    expect((await fresh.share("devices/list", {})).body.devices.map((d: { installId: string }) => d.installId)).toEqual([fresh.id]);
    expect(await objectSql(h, s.O.accountId, "SELECT k, v FROM meta WHERE k IN ('cal_records', 'cal_bytes') ORDER BY k")).toEqual([{ k: "cal_bytes", v: "0" }, { k: "cal_records", v: "0" }]);
    // §4.7 item 8 (the design review, G2): every other session ended; signed in again, O is told it was set up elsewhere
    expect((await s.O.share("records/pull", pullAll)).status).toBe(401);
    s.O.session = (await signIn(h, s.O.ins, s.email)).session;
    expect(await s.O.share("records/pull", pullAll)).toMatchObject({ status: 403, body: { error: "not_member", epoch: 2 } });
  });
});

describe("the post-quantum review, A4: an epoch's start proves it holds the key it registers", () => {
  it("Start over or a lost-or-stolen removal unsigned, signed by another key, for another epoch or install, is refused with nothing deleted", async () => {
    const s = await shared(h, "proof");
    await s.O.share("records/push", { epoch: 1, seedFamily: "settings", records: [record()] }, { keys: s.keys });
    await s.O.stepUp();
    const next = await deriveShareKeys(newRoot());
    const other = await deriveShareKeys(newRoot());
    const newEpoch = { epoch: 2, verifyKey: toBase64Url(next.verifyKey) };
    const remove = { installId: s.N.id, lostOrStolen: newEpoch };
    const refusals = [
      ["start-over", newEpoch, {}],
      ["start-over", newEpoch, { keys: other, sigRoute: "start-over" }],
      ["start-over", newEpoch, { keys: next, sigRoute: "start-over", epoch: 1 }],
      ["start-over", newEpoch, { keys: next, sigRoute: "devices/remove" }],
      ["start-over", newEpoch, { keys: next, sigRoute: "start-over", installId: s.N.id }],
      ["devices/remove", remove, {}],
      ["devices/remove", remove, { keys: other, sigRoute: "devices/remove", epoch: 2 }],
      // the epoch's own key (a stolen Mac's) doesn't prove the new one
      ["devices/remove", remove, { keys: s.keys, sigRoute: "devices/remove", epoch: 2 }],
      ["devices/remove", remove, { keys: next, sigRoute: "start-over", epoch: 2 }],
    ] as const;
    for (const [route, body, o] of refusals) expect(await s.O.share(route, body, o), `${route} ${JSON.stringify(o)}`).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    // nothing changed: the epoch, its key, both members, the record and the seeded mark
    expect(await objectSql(h, s.O.accountId, "SELECT count(*) AS n FROM records")).toEqual([{ n: 1 }]);
    expect(await objectSql(h, s.O.accountId, "SELECT k FROM meta WHERE k LIKE 'seeded:%'")).toEqual([{ k: "seeded:settings" }]);
    expect((await s.N.share("devices/list", {})).body).toMatchObject({ member: true, epoch: 1 });
    expect((await s.O.share("records/push", { epoch: 1, records: [record()] }, { keys: s.keys })).status).toBe(200);
    // a plain removal starts nothing and isn't signed
    expect((await s.O.share("devices/remove", { installId: s.N.id })).status).toBe(200);
  });
});

describe("plan 321 §5: forward homes", () => {
  it("a take-over is refused while the home confirms, accepted after a day, and waits for the old home's hour", async () => {
    const s = await shared(h, "homes");
    const token = rand();
    const first = await s.O.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys });
    expect(first.body).toMatchObject({ home: { token, installId: s.O.id, released: false }, previous: null });
    expect(first.body.activeAfter).toBeLessThanOrEqual(first.body.time);
    expect((await s.O.share("homes/set", { op: "confirm", epoch: 1, token, sentThrough: 1234 }, { keys: s.keys })).body.home.sentThrough).toBe(1234);
    // unsigned, refused; with Pro, take needs to name the home it replaces
    expect((await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: s.O.id })).status).toBe(403);
    const early = await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: s.O.id }, { keys: s.keys });
    expect(early).toMatchObject({ status: 409, body: { error: "home_active" } });
    expect(early.body.until).toBeGreaterThan(Date.now() + DAY - 60_000);
    expect((await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys })).status).toBe(409);
    // a confirm from a device that isn't the home changes nothing
    const notHome = await s.N.share("homes/set", { op: "confirm", epoch: 1, token, sentThrough: 9999 }, { keys: s.keys });
    expect(notHome.body.home).toMatchObject({ installId: s.O.id, sentThrough: 1234 });
    await advance(h, s.O.accountId, DAY + 1);
    const taken = await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: s.O.id }, { keys: s.keys });
    expect(taken.body).toMatchObject({ home: { installId: s.N.id }, previous: { installId: s.O.id, sentThrough: 1234 } });
    expect(taken.body.activeAfter).toBeLessThanOrEqual(taken.body.time);
    // the old home's pull shows it isn't the home
    expect((await s.O.share("records/pull", { ...pullAll, addrs: [token] })).body.homes[0].installId).toBe(s.N.id);
  });

  it("only the home's own release lets the next send at once; a removed home's hour holds it", async () => {
    const s = await shared(h, "release");
    const a = rand();
    const b = rand();
    for (const token of [a, b]) await s.O.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys });
    await s.O.share("homes/set", { op: "confirm", epoch: 1, token: a, sentThrough: 50 }, { keys: s.keys });
    expect((await s.O.share("homes/set", { op: "release", epoch: 1, token: a }, { keys: s.keys })).body.home.released).toBe(true);
    const afterRelease = await s.N.share("homes/set", { op: "take", epoch: 1, token: a, replaces: s.O.id }, { keys: s.keys });
    expect(afterRelease.body.activeAfter).toBeLessThanOrEqual(afterRelease.body.time);
    expect(afterRelease.body.previous).toMatchObject({ installId: s.O.id, sentThrough: 50 });
    // O removed by N: the take-over is offered at once, its sends held until O's hour has run out
    await s.N.stepUp();
    await s.N.share("devices/remove", { installId: s.O.id });
    const afterRemoval = await s.N.share("homes/set", { op: "take", epoch: 1, token: b, replaces: s.O.id }, { keys: s.keys });
    expect(afterRemoval.status).toBe(200);
    expect(afterRemoval.body.activeAfter).toBeGreaterThan(afterRemoval.body.time + HOUR - 60_000);
    // its answer lost, the take is resent: the same deadline and the same home replaced, never "at once" (the review's
    // A4); a confirmation and a pull say the same deadline
    const resent = await s.N.share("homes/set", { op: "take", epoch: 1, token: b, replaces: s.O.id }, { keys: s.keys });
    expect(resent.body).toMatchObject({ activeAfter: afterRemoval.body.activeAfter, previous: afterRemoval.body.previous, home: { installId: s.N.id, activeAfter: afterRemoval.body.activeAfter } });
    expect(afterRemoval.body.previous).toMatchObject({ installId: s.O.id });
    const confirmed = await s.N.share("homes/set", { op: "confirm", epoch: 1, token: b, sentThrough: 7 }, { keys: s.keys });
    expect(confirmed.body.activeAfter).toBe(afterRemoval.body.activeAfter);
    const pulled = await s.N.share("records/pull", { ...pullAll, addrs: [b] });
    expect(pulled.body.homes[0]).toMatchObject({ installId: s.N.id, activeAfter: afterRemoval.body.activeAfter });
  });

  it("move: the home hands itself to another member, which sends at once", async () => {
    const s = await shared(h, "move");
    const token = rand();
    await s.O.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys });
    expect((await s.O.share("homes/set", { op: "move", epoch: 1, token, to: "ins_notamember00" }, { keys: s.keys })).status).toBe(400);
    const moved = await s.O.share("homes/set", { op: "move", epoch: 1, token, to: s.N.id }, { keys: s.keys });
    expect(moved.body).toMatchObject({ home: { installId: s.N.id, released: false }, previous: { installId: s.O.id } });
    expect(moved.body.activeAfter).toBeLessThanOrEqual(moved.body.time);
  });

  it("a Pro lapse changes nothing for forwards (review G1): the home still confirms and releases; take and move stay Pro's", async () => {
    const s = await shared(h, "lapse");
    const token = rand();
    await s.O.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys });
    await h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), s.O.accountId).run();
    const confirmed = await s.O.share("homes/set", { op: "confirm", epoch: 1, token, sentThrough: 77 }, { keys: s.keys });
    expect(confirmed).toMatchObject({ status: 200, body: { home: { installId: s.O.id, sentThrough: 77 } } });
    expect(await s.O.share("homes/set", { op: "move", epoch: 1, token, to: s.N.id }, { keys: s.keys })).toMatchObject({ status: 403, body: { error: "not_pro" } });
    expect(await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: s.O.id }, { keys: s.keys })).toMatchObject({ status: 403, body: { error: "not_pro" } });
    expect((await s.O.share("homes/set", { op: "release", epoch: 1, token }, { keys: s.keys })).body.home.released).toBe(true);
  });
});
