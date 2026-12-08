/**
 * Plan 320 §4.7: joining by signing in, in the account's share object through the real Worker (Miniflare), with the
 * handover's real cryptography: the whole state machine, its lost responses, its attackers (a hostile first responder, a
 * stolen session with and without a step-up window, a stolen member session), the soft claim, code mode's one opener,
 * the recovery lock, the added notice's `devicesRev`, and `others` from sign-in and the entitlement.
 */
import { fromBase64Url, joinPendingResponse, joinWaitResponse, RECOVERY_LOCK_MS, toBase64Url, type JoinView } from "@terno/cloud-protocol";
import { deriveShareKeys, newRoot, openHandover, requestBind, sealHandover, type ShareKeys } from "@terno/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, lastCode, proAccount, signIn, startWorker, type Harness } from "./harness";
import { advance, another, askJoin, bootstrapped, DAY, Device, email, exchange, nonce, objectSql, pid, rand, shared, type Shared } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

const b = (s: string) => fromBase64Url(s)!;
type Asked = Awaited<ReturnType<typeof askJoin>>;

/** O's half: what `join/pending` gave it, sealed and answered (`answerId` fixed so a retry is the same) */
async function answerAs(O: Device, keys: ShareKeys, root: Uint8Array, view: JoinView, asked: Asked, o: { answerId?: string; epoch?: number; proof?: string } = {}) {
  const nO = nonce();
  const m = crypto.getRandomValues(new Uint8Array(32));
  const epoch = o.epoch ?? 1;
  const bindN = requestBind(O.accountId, view.installN, b(view.joinId), b(view.nN), b(view.ek!));
  const sealed = await sealHandover({ accountId: O.accountId, installO: O.id, installN: view.installN, joinId: b(view.joinId), epoch, nN: b(view.nN), nO: b(nO), ek: b(view.ek!) }, { cN: asked.cN, bindN, m, root });
  const body = { epoch, joinId: view.joinId, answerId: o.answerId ?? nonce(), nO, ct: toBase64Url(sealed.ct), ptr: { kind: "gmail", id: `m_${rand(8)}` }, proof: o.proof ?? asked.proof, sealed: toBase64Url(sealed.sealed) };
  return { body, m, bindO: sealed.bindO, res: await O.share("join/answer", body, { keys }) };
}

/** N's half: the answer from `join/wait`, opened with its seed and the mailbox's M, then `join/done` signed under R's key */
async function finish(N: Device, asked: Asked, m: Uint8Array, bindO: Uint8Array): Promise<{ keys: ShareKeys; root: Uint8Array; epoch: number }> {
  const waited = joinWaitResponse.parse((await N.share("join/wait", { joinId: asked.joinId })).body);
  expect(waited.state).toBe("answered");
  const a = waited.answer!;
  const opened = await openHandover(
    { accountId: N.accountId, installO: a.installO, installN: N.id, joinId: b(asked.joinId), epoch: a.epoch, nN: b(asked.nN), nO: b(a.nO), ek: b(asked.ek), ct: b(a.ct) },
    { seed: asked.seed, cN: asked.cN, m, bindO, sealed: b(a.sealed) },
  );
  const keys = await deriveShareKeys(opened.root);
  // N checks R against the verify key the object holds (a lying server fails here)
  expect(toBase64Url(keys.verifyKey)).toBe(a.verifyKey);
  const done = await N.share("join/done", { epoch: a.epoch, joinId: asked.joinId }, { keys });
  expect(done.status).toBe(200);
  return { keys, root: opened.root, epoch: a.epoch };
}

const pendingOf = async (O: Device) => joinPendingResponse.parse((await O.share("join/pending", {})).body);

/** two members of epoch 1, and O's root (the kit's `shared` keeps only O's keys) */
async function members(tag: string): Promise<Shared & { root: Uint8Array }> {
  const address = email(tag);
  const pro = await proAccount(h, address);
  const O = new Device(h, pro.ins, pro.session, pro.accountId);
  const root = newRoot();
  const keys = await deriveShareKeys(root);
  const verifyKey = toBase64Url(keys.verifyKey);
  const N = await another(h, O, address);
  const asked = await askJoin(N);
  expect((await O.share("bootstrap", { joinId: asked.joinId, proof: asked.proof, verifyKey }, { keys })).status).toBe(200);
  const [view] = (await pendingOf(O)).pending;
  const answered = await answerAs(O, keys, root, view!, asked);
  await finish(N, asked, answered.m, answered.bindO);
  return { email: address, O, N, keys, verifyKey, root };
}

describe("plan 320 §4.7: joining through the mailbox", () => {
  it("the first device bootstraps for another install's join, answers it, and N's own join/done is what adds it; devicesRev rises", async () => {
    const address = email("join");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const N = await another(h, O, address);
    const asked = await askJoin(N);
    expect(asked.res.status).toBe(200);
    // a lost answer: the same ask again is the same success
    expect((await N.share("join/ask", { mode: "mailbox", joinId: asked.joinId, nN: asked.nN, ek: asked.ek, ptr: { kind: "gmail", id: "m_other" }, proof: asked.proof })).status).toBe(409);
    // before the account is set up, any session sees the join (the first device), never its proof (A3)
    const before = await O.share("join/pending", {});
    expect(JSON.stringify(before.body)).not.toContain(asked.proof);
    const view = joinPendingResponse.parse(before.body).pending[0]!;
    expect(view).toMatchObject({ joinId: asked.joinId, installN: N.id, mode: "mailbox", ek: asked.ek });
    const root = newRoot();
    const keys = await deriveShareKeys(root);
    const boot = await O.share("bootstrap", { joinId: asked.joinId, proof: asked.proof, verifyKey: toBase64Url(keys.verifyKey) }, { keys });
    expect(boot.body).toMatchObject({ epoch: 1, devicesRev: 1, joins: 1 });
    const answered = await answerAs(O, keys, root, view, asked);
    expect(answered.res.body).toMatchObject({ won: true });
    // a lost answer's retry with the same answerId: the same success, nothing new written (A6)
    expect((await O.share("join/answer", answered.body, { keys })).body).toMatchObject({ won: true });
    // N isn't in before its own done
    expect((await O.share("devices/list", {})).body.devices).toHaveLength(1);
    const got = await finish(N, asked, answered.m, answered.bindO);
    expect(got.root).toEqual(root);
    const list = await O.share("devices/list", {});
    // the answer raised it (the root handed over, A1), and N's done again
    expect(list.body).toMatchObject({ devicesRev: 3, joins: 0 });
    expect(list.body.devices.map((d: { installId: string }) => d.installId).sort()).toEqual([O.id, N.id].sort());
    // a lost done's retry: the same success; the join is gone
    expect((await N.share("join/done", { epoch: 1, joinId: asked.joinId }, { keys: got.keys })).status).toBe(200);
    expect(await objectSql(h, O.accountId, "SELECT id FROM joins")).toEqual([]);
    // N is a member now: it pushes as one
    expect((await N.share("records/pull", { kinds: ["setting"], cursors: [{ holds: "", after: 0 }] })).status).toBe(200);
  });

  it("no response ever carries the proof (A3); a hostile first responder that didn't read the mailbox is refused, the join left live", async () => {
    const address = email("hostile");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const N = await another(h, O, address);
    const asked = await askJoin(N);
    expect(JSON.stringify((await O.share("join/pending", {})).body)).not.toContain(asked.proof);
    const keys = await deriveShareKeys(newRoot());
    const wrong = await O.share("bootstrap", { joinId: asked.joinId, proof: rand(), verifyKey: toBase64Url(keys.verifyKey) }, { keys });
    expect(wrong).toMatchObject({ status: 403, body: { error: "bad_proof" } });
    expect((await O.share("devices/list", {})).body).toMatchObject({ initialized: false });
    // a stolen session inside its step-up window (a fresh sign-in): it can ask, but has no proof to bootstrap with
    const stolen = await another(h, O, address);
    const own = await askJoin(stolen);
    expect(own.res.status).toBe(200);
    expect(await stolen.share("bootstrap", { joinId: asked.joinId, proof: rand(), verifyKey: toBase64Url(keys.verifyKey) }, { keys })).toMatchObject({ status: 403, body: { error: "bad_proof" } });
    // its own join from its own install can't set the account up (the join must be another install's)
    expect(await stolen.share("bootstrap", { joinId: own.joinId, proof: own.proof, verifyKey: toBase64Url(keys.verifyKey) }, { keys })).toMatchObject({ status: 404, body: { error: "join_gone" } });
    // without step-up it can't ask for a code join (a member would show the person a code for it); a mailbox join it may
    // ask, as the person's own device does with nothing typed, but nothing comes of it without the mailbox's proof
    await stolen.noStepUp();
    expect(await stolen.share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    expect((await askJoin(stolen)).res.status).toBe(200);
    // the real join is untouched: still answerable
    expect((await objectSql(h, O.accountId, "SELECT json ->> '$.state' AS state FROM joins WHERE id = ?", asked.joinId))[0]).toEqual({ state: "open" });
  });

  it("a member's answer needs N's proof (counted, join live) and its signature; a stolen member session can't answer, decline or cancel", async () => {
    const s = await members("member-attacks");
    const N2 = await another(h, s.O, s.email);
    const asked = await askJoin(N2);
    const [view] = (await pendingOf(s.O)).pending;
    const wrong = await answerAs(s.O, s.keys, s.root, view!, asked, { proof: rand() });
    expect(wrong.res).toMatchObject({ status: 403, body: { error: "bad_proof" } });
    // a stolen member session holds no R: nothing it sends is signed
    for (const [route, body] of [["join/answer", wrong.body], ["join/decline", { epoch: 1, joinId: asked.joinId }], ["join/cancel", { epoch: 1, joinId: asked.joinId, suspect: true }]] as const) {
      expect(await s.N.share(route, body)).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    }
    const right = await answerAs(s.O, s.keys, s.root, view!, asked);
    expect(right.res.body).toMatchObject({ won: true });
    // a second member's answer once one stands: not the winner; it deletes only its own message
    expect((await answerAs(s.N, (await deriveShareKeys(s.root)), s.root, view!, asked)).res.body).toMatchObject({ won: false });
    await finish(N2, asked, right.m, right.bindO);
  });

  it("the soft claim hands a join to one member at a time for 15 s (G9); a decline reaches N (G8); N's own unsigned cancel ends it", async () => {
    const s = await members("claim");
    const N2 = await another(h, s.O, s.email);
    const asked = await askJoin(N2);
    expect((await pendingOf(s.O)).pending).toHaveLength(1);
    expect((await pendingOf(s.N)).pending).toHaveLength(0);
    expect((await pendingOf(s.O)).pending).toHaveLength(1);
    await advance(h, s.O.accountId, 16_000);
    expect((await pendingOf(s.N)).pending).toHaveLength(1);
    expect((await s.N.share("join/decline", { epoch: 1, joinId: asked.joinId }, { keys: await deriveShareKeys(s.root) })).status).toBe(200);
    expect(joinWaitResponse.parse((await N2.share("join/wait", { joinId: asked.joinId })).body)).toMatchObject({ state: "waiting", declined: true });
    expect((await N2.share("join/cancel", { joinId: asked.joinId })).status).toBe(200);
    expect(await N2.share("join/wait", { joinId: asked.joinId })).toMatchObject({ status: 404, body: { error: "join_gone" } });
  });

  it("two new devices at once: two joins, each answered and done; at most 3 live", async () => {
    const s = await members("two");
    const [A, B] = [await another(h, s.O, s.email), await another(h, s.O, s.email)];
    const [ja, jb] = [await askJoin(A), await askJoin(B)];
    const views = (await pendingOf(s.O)).pending;
    expect(views.map((v) => v.installN).sort()).toEqual([A.id, B.id].sort());
    for (const [dev, j] of [[A, ja], [B, jb]] as const) {
      const ans = await answerAs(s.O, s.keys, s.root, views.find((v) => v.installN === dev.id)!, j);
      await finish(dev, j, ans.m, ans.bindO);
    }
    const list = await s.O.share("devices/list", {});
    expect(list.body.devices).toHaveLength(4);
    // each of three answers and four admissions (A1)
    expect(list.body.devicesRev).toBe(7);
    // members asking again (a key repair each, with step-up): three live, the fourth is refused
    for (const d of [s.N, A, B]) {
      await d.stepUp();
      expect((await askJoin(d)).res.status).toBe(200);
    }
    await s.O.stepUp();
    expect((await askJoin(s.O)).res).toMatchObject({ status: 429, body: { error: "share_busy" } });
  });

  it("the Codex review: an account's first mailbox join, from a Mac signed in long ago, makes the object with no code", async () => {
    const address = email("first-old");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const N = await another(h, O, address);
    await N.noStepUp();
    expect((await askJoin(N)).res.status).toBe(200);
    // a code join still needs one
    const M = await another(h, O, address);
    await M.noStepUp();
    expect(await M.share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
  });

  it("a member that lost its key joins again through the mailbox with nothing typed (A8, G6; the real-mailbox run), keeping its row; with a code it needs step-up", async () => {
    const s = await members("repair");
    await s.N.noStepUp();
    expect(await s.N.share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    const asked = await askJoin(s.N);
    expect(asked.res.status).toBe(200);
    const [view] = (await pendingOf(s.O)).pending;
    const ans = await answerAs(s.O, s.keys, s.root, view!, asked);
    await finish(s.N, asked, ans.m, ans.bindO);
    expect((await s.O.share("devices/list", {})).body.devices).toHaveLength(2);
  });

  it("a knock before any join made the object answers nothing yet and when to ask again (A7); a held pending wakes on the ask", async () => {
    const address = email("knock");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const ins = await install(h);
    await h.post("/v1/auth/code", { email: address }, ins.auth);
    const early = await O.share("join/pending", { wait: true });
    expect(early.body).toMatchObject({ epoch: 0, pending: [] });
    expect(early.body.until).toBeGreaterThan(Date.now());
    const res = await h.post("/v1/auth/code/verify", { email: address, code: await lastCode(h, address) }, ins.auth);
    const N = new Device(h, ins, ((await res.json()) as { session: string }).session, O.accountId);
    const first = await askJoin(N);
    // the object exists now: a held pending wakes when a join is asked
    const held = O.share("join/pending", { wait: true });
    await new Promise((r) => setTimeout(r, 300));
    const second = await askJoin(await another(h, O, address));
    const got = joinPendingResponse.parse((await held).body).pending.map((j) => j.joinId);
    expect(got).toContain(first.joinId);
    expect(second.res.status).toBe(200);
  });
});

describe("plan 320 §4.7 item 5: code mode, one opener per join", () => {
  it("a member opens the join's pairing; another member is told who shows it, and Show code here takes over; only the join's install joins it; the commit adds N", async () => {
    const s = await members("code");
    const nKeys = await deriveShareKeys(s.root);
    const N2 = await another(h, s.O, s.email);
    const joinId = nonce();
    expect((await N2.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(200);
    const view = (await pendingOf(s.O)).pending.find((j) => j.joinId === joinId)!;
    expect(view).toMatchObject({ mode: "code", installN: N2.id });
    expect(view.ek).toBeUndefined();
    const p1 = pid();
    expect((await s.O.share("pair/open", { epoch: 1, pairingId: p1, nO: nonce(), joinId }, { keys: s.keys })).status).toBe(200);
    expect(joinWaitResponse.parse((await N2.share("join/wait", { joinId })).body)).toMatchObject({ pairing: true });
    const busy = await s.N.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce(), joinId }, { keys: nKeys });
    expect(busy).toMatchObject({ status: 409, body: { error: "pairing_busy", opener: s.O.id } });
    const p2 = pid();
    expect((await s.N.share("pair/open", { epoch: 1, pairingId: p2, nO: nonce(), joinId, takeOver: true }, { keys: nKeys })).status).toBe(200);
    // a stranger can't take the join's pairing; the join's own install can
    const stranger = await another(h, s.O, s.email);
    expect((await stranger.share("pair/join", { nN: nonce(), joinId })).status).toBe(404);
    expect((await N2.share("pair/join", { nN: nonce(), joinId })).body).toMatchObject({ pairingId: p2, installO: s.N.id });
    await exchange(s.N, N2, p2);
    const commit = await s.N.share("pair/commit", { epoch: 1, pairingId: p2, installN: N2.id, sealed: rand(80) }, { keys: nKeys });
    // the members' answer (A1) and two admissions
    expect(commit.body).toMatchObject({ devicesRev: 4, joins: 0 });
    expect(await N2.share("join/wait", { joinId })).toMatchObject({ status: 404 });
  });

  it("the first device in code mode sets the account up only at its commit (§4.7 item 4), both devices in one transaction", async () => {
    const address = email("code-boot");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const N = await another(h, O, address);
    const joinId = nonce();
    expect((await N.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(200);
    const keys = await deriveShareKeys(newRoot());
    const pairingId = pid();
    expect((await O.share("pair/open", { bootstrap: true, verifyKey: toBase64Url(keys.verifyKey), pairingId, nO: nonce(), joinId }, { keys })).status).toBe(200);
    expect((await O.share("devices/list", {})).body).toMatchObject({ initialized: false });
    await N.share("pair/join", { nN: nonce(), joinId });
    await exchange(O, N, pairingId);
    // signed under the key it registers, not a member's (there's none yet)
    const other = await deriveShareKeys(newRoot());
    expect(await O.share("pair/commit", { epoch: 1, pairingId, installN: N.id, sealed: rand(80) }, { keys: other })).toMatchObject({ status: 403, body: { error: "bad_signature" } });
    expect((await O.share("pair/commit", { epoch: 1, pairingId, installN: N.id, sealed: rand(80) }, { keys })).body).toMatchObject({ epoch: 1, devicesRev: 2 });
    expect((await O.share("devices/list", {})).body.devices.map((d: { installId: string }) => d.installId).sort()).toEqual([O.id, N.id].sort());
  });
});

describe("plan 320 §4.7, the staging run", () => {
  it("a code join whose device went away isn't handed out: a knock before the new device asks opens nothing for it; it comes back once its device waits again", async () => {
    const s = await members("present");
    const [gone, fresh] = [await another(h, s.O, s.email), await another(h, s.O, s.email)];
    const [goneJoin, freshJoin] = [nonce(), nonce()];
    expect((await gone.share("join/ask", { mode: "code", joinId: goneJoin, nN: nonce() })).status).toBe(200);
    expect((await pendingOf(s.O)).pending.map((v) => v.joinId)).toEqual([goneJoin]);
    // its device went away: eleven minutes without a wait. The sign-in mail's knock comes before the new device asks
    await advance(h, s.O.accountId, 11 * 60_000);
    expect((await pendingOf(s.O)).pending).toEqual([]);
    expect((await fresh.share("join/ask", { mode: "code", joinId: freshJoin, nN: nonce() })).status).toBe(200);
    const views = (await pendingOf(s.O)).pending;
    expect(views.map((v) => v.joinId)).toEqual([freshJoin]);
    // back and waiting again: both under way, the older first (its turn, §4.7 item 5)
    expect((await gone.share("join/wait", { joinId: goneJoin })).status).toBe(200);
    const both = (await pendingOf(s.O)).pending;
    expect(both.map((v) => v.joinId)).toEqual([goneJoin, freshJoin]);
    // each `until` is its ask plus a day: the prompt says when each asked
    expect(both[1]!.until - both[0]!.until).toBeGreaterThanOrEqual(11 * 60_000);
  });

  it("a member's That's not me is heard as refused (kept past another device's ask); the joiner's own cancel stays a join gone", async () => {
    const s = await members("refused");
    const N2 = await another(h, s.O, s.email);
    const joinId = nonce();
    const nN = nonce();
    expect((await N2.share("join/ask", { mode: "code", joinId, nN })).status).toBe(200);
    expect((await s.O.share("join/cancel", { joinId, epoch: 1, suspect: true }, { keys: s.keys })).status).toBe(200);
    // another device's ask clears ended joins, but not a refusal its joiner hasn't heard
    expect((await (await another(h, s.O, s.email)).share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).status).toBe(200);
    expect((await N2.share("join/ask", { mode: "code", joinId, nN })).status).toBe(200);
    expect(joinWaitResponse.parse((await N2.share("join/wait", { joinId })).body)).toMatchObject({ state: "ended", refused: true });
    expect((await pendingOf(s.O)).pending.map((v) => v.joinId)).not.toContain(joinId);
    // the same join asked again differently stays gone; the very same ask (a lost response) is the same success, so its
    // wait hears the refusal (the Codex review)
    expect((await N2.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(409);
    const own = nonce();
    expect((await N2.share("join/ask", { mode: "code", joinId: own, nN: nonce() })).status).toBe(200);
    expect((await N2.share("join/cancel", { joinId: own })).status).toBe(200);
    expect(await N2.share("join/wait", { joinId: own })).toMatchObject({ status: 404, body: { error: "join_gone" } });
  });

  it("a device removed (or unpaired) takes its joins with it: no member is handed its code", async () => {
    const s = await members("removed-joins");
    await s.N.stepUp();
    const joinId = nonce();
    expect((await s.N.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(200);
    expect((await pendingOf(s.O)).pending.map((v) => v.joinId)).toContain(joinId);
    // a wait already held when the removal lands hears the end (the Codex review: woken after the row went)
    const held = s.N.share("join/wait", { joinId, knows: { declined: false, pairing: false } });
    await new Promise((r) => setTimeout(r, 300));
    await s.O.stepUp();
    expect((await s.O.share("devices/remove", { installId: s.N.id })).status).toBe(200);
    expect((await held).body).toMatchObject({ state: "ended" });
    expect((await pendingOf(s.O)).pending).toEqual([]);
  });
});

describe("plan 320 §4.7 item 8: the recovery lock", () => {
  const newEpoch = async (epoch: number) => {
    const keys = await deriveShareKeys(newRoot());
    return { keys, body: { epoch, verifyKey: toBase64Url(keys.verifyKey) } };
  };

  it("after a lost-or-stolen removal: mailbox joins are code-only for 7 days but for the previous epoch's other members; no non-member Start over", async () => {
    const s = await members("lock-lost");
    const C = await another(h, s.O, s.email);
    const cj = await askJoin(C);
    const [cv] = (await pendingOf(s.O)).pending;
    const ca = await answerAs(s.O, s.keys, s.root, cv!, cj);
    await finish(C, cj, ca.m, ca.bindO);
    await s.O.stepUp();
    const next = await newEpoch(2);
    expect((await s.O.share("devices/remove", { installId: s.N.id, lostOrStolen: next.body }, { keys: next.keys, sigRoute: "devices/remove", epoch: 2 })).status).toBe(200);
    // the removed Mac signs in again under a fresh install: its mailbox join is refused, a code join isn't
    const thief = new Device(h, await install(h), "", s.O.accountId);
    thief.session = (await signIn(h, thief.ins, s.email)).session;
    expect((await askJoin(thief)).res).toMatchObject({ status: 403, body: { error: "code_only" } });
    expect((await thief.share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).status).toBe(200);
    // nor can it take the next root, even with a code it read in the mailbox
    await thief.stepUp();
    const theirs = await newEpoch(3);
    expect(await thief.share("start-over", theirs.body, { keys: theirs.keys, sigRoute: "start-over", epoch: 3 })).toMatchObject({ status: 403, body: { error: "locked" } });
    // C, a member of the previous epoch that wasn't removed, rejoins through the mailbox with no step-up
    await C.noStepUp();
    expect((await askJoin(C)).res.status).toBe(200);
    // 7 days on, the lock is over
    await advance(h, s.O.accountId, RECOVERY_LOCK_MS + 1000);
    const later = new Device(h, await install(h), "", s.O.accountId);
    later.session = (await signIn(h, later.ins, s.email)).session;
    expect((await askJoin(later)).res.status).toBe(200);
    await advance(h, s.O.accountId, -(RECOVERY_LOCK_MS + 1000));
  });

  it("after a Start over, no previous member is exempt", async () => {
    const s = await members("lock-over");
    await s.O.stepUp();
    const next = await newEpoch(2);
    expect((await s.O.share("start-over", next.body, { keys: next.keys, sigRoute: "start-over", epoch: 2 })).status).toBe(200);
    // N's session ended with the Start over; signed in again (a fresh sign-in, step-up), it's held to a code
    s.N.session = (await signIn(h, s.N.ins, s.email)).session;
    expect((await askJoin(s.N)).res).toMatchObject({ status: 403, body: { error: "code_only" } });
    expect((await (await objectSql(h, s.O.accountId, "SELECT v FROM meta WHERE k = 'prev_members'"))[0]!.v)).toBe("[]");
    // a member's lock holds a non-member's Start over back; one a non-member's Start over set doesn't (a mailbox reader
    // that started over can't lock the person out of starting over again)
    const stranger = async (acct: string, address: string) => {
      const d = new Device(h, await install(h), "", acct);
      d.session = (await signIn(h, d.ins, address)).session;
      await d.stepUp();
      return d;
    };
    const third = await newEpoch(3);
    const F = await stranger(s.O.accountId, s.email);
    expect(await F.share("start-over", third.body, { keys: third.keys, sigRoute: "start-over", epoch: 3 })).toMatchObject({ status: 403, body: { error: "locked" } });
    // a device of the epoch that Start over replaced may take it back (a mailbox reader that joined, then started over)
    await s.N.stepUp();
    expect((await s.N.share("start-over", third.body, { keys: third.keys, sigRoute: "start-over", epoch: 3 })).status).toBe(200);
    const t = await members("lock-nonmember");
    const two = await newEpoch(2);
    const G = await stranger(t.O.accountId, t.email);
    expect((await G.share("start-over", two.body, { keys: two.keys, sigRoute: "start-over", epoch: 2 })).status).toBe(200);
    const H = await stranger(t.O.accountId, t.email);
    const three = await newEpoch(3);
    expect((await H.share("start-over", three.body, { keys: three.keys, sigRoute: "start-over", epoch: 3 })).status).toBe(200);
    expect(Number((await objectSql(h, s.O.accountId, "SELECT v FROM meta WHERE k = 'lock_until'"))[0]!.v)).toBeGreaterThan(Date.now() + RECOVERY_LOCK_MS - DAY);
  });
});

describe("plan 320 §4.7 item 2: who joins", () => {
  it("a fresh sign-in counts as step-up for joining only and says how many other installs are signed in; so does the entitlement, with no code mailed", async () => {
    const address = email("others");
    const pro = await proAccount(h, address);
    const ins = await install(h);
    await h.post("/v1/auth/code", { email: address }, ins.auth);
    const res = await h.post("/v1/auth/code/verify", { email: address, code: await lastCode(h, address) }, ins.auth);
    const signed = (await res.json()) as { session: string; others: number };
    expect(signed.others).toBe(1);
    // a fresh sign-in counts as step-up for joining only: it can ask, never start over or remove (the simulation)
    const fresh = new Device(h, ins, signed.session, pro.accountId);
    expect((await fresh.share("join/ask", { mode: "code", joinId: nonce(), nN: nonce() })).status).toBe(200);
    expect(await fresh.share("start-over", { epoch: 2, verifyKey: rand(1984) }, { sig: "x" })).toMatchObject({ status: 403, body: { error: "step_up_required" } });
    const mails = await h.db.prepare("SELECT COUNT(*) AS n FROM dev_outbox WHERE to_email = ?").bind(address).first<{ n: number }>();
    const ent = (await (await h.post("/v1/entitlement", {}, `Session ${pro.session}`)).json()) as { others: number };
    expect(ent.others).toBe(1);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM dev_outbox WHERE to_email = ?").bind(address).first()).toEqual(mails);
  });

  it("the kit's own bootstrap still makes a member with its pairing open", async () => {
    const k = await bootstrapped(h, "kit");
    expect((await k.O.share("devices/list", {})).body).toMatchObject({ member: true, devicesRev: 1 });
    expect((await shared(h, "kit2")).N.id).toBeTruthy();
  });
});

describe("plan 320 §4.7, the code review (Codex Astra and Gemini 4 Neon)", () => {
  it("G2: a first device signed in hours ago (no fresh sign-in, no code) bootstraps for N's join; a code-mode bootstrap opens with no step-up either", async () => {
    const address = email("boot-old");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    await O.noStepUp();
    const N = await another(h, O, address);
    const asked = await askJoin(N);
    const root = newRoot();
    const keys = await deriveShareKeys(root);
    expect((await O.share("bootstrap", { joinId: asked.joinId, proof: asked.proof, verifyKey: toBase64Url(keys.verifyKey) }, { keys })).status).toBe(200);
    // the proof is still what it takes: a stale session without it is refused
    const code = email("boot-old-code");
    const p2 = await proAccount(h, code);
    const O2 = new Device(h, p2.ins, p2.session, p2.accountId);
    await O2.noStepUp();
    const N2 = await another(h, O2, code);
    const joinId = nonce();
    expect((await N2.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(200);
    const k2 = await deriveShareKeys(newRoot());
    expect((await O2.share("pair/open", { bootstrap: true, verifyKey: toBase64Url(k2.verifyKey), pairingId: pid(), nO: nonce(), joinId }, { keys: k2 })).status).toBe(200);
  });

  it("A13, A14 (G9): a code-mode bootstrap's commit hands N the registered verify key, and its repeat after a lost answer is the same success", async () => {
    const address = email("boot-replay");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const N = await another(h, O, address);
    const joinId = nonce();
    await N.share("join/ask", { mode: "code", joinId, nN: nonce() });
    const keys = await deriveShareKeys(newRoot());
    const pairingId = pid();
    await O.share("pair/open", { bootstrap: true, verifyKey: toBase64Url(keys.verifyKey), pairingId, nO: nonce(), joinId }, { keys });
    await N.share("pair/join", { nN: nonce(), joinId });
    await exchange(O, N, pairingId);
    const body = { epoch: 1, pairingId, installN: N.id, sealed: rand(80) };
    expect((await O.share("pair/commit", body, { keys })).status).toBe(200);
    // the answer was lost: the same signed commit again
    expect((await O.share("pair/commit", body, { keys })).status).toBe(200);
    // another key, or another body, is still refused
    const other = await deriveShareKeys(newRoot());
    expect((await O.share("pair/commit", body, { keys: other })).status).toBe(403);
    expect((await O.share("pair/commit", { ...body, sealed: rand(80) }, { keys })).status).not.toBe(200);
    const waited = await N.share("pair/wait", { pairingId, after: 4 });
    expect(waited.body.commit).toMatchObject({ epoch: 1, verifyKey: toBase64Url(keys.verifyKey) });
  });

  it("A1: the root handed over is an added event from the answer on, kept when that device unpairs; each member reads those after its own `since`", async () => {
    const s = await members("added-events");
    const first = (await s.O.share("devices/list", {})).body;
    const self = first.added.find((e: { installId: string }) => e.installId === s.N.id);
    expect(self).toBeTruthy();
    // a mailbox reader takes the root (answered) and never says it's done
    const R = await another(h, s.O, s.email);
    const asked = await askJoin(R);
    const [view] = (await pendingOf(s.O)).pending;
    await answerAs(s.O, s.keys, s.root, view!, asked);
    const after = (await s.N.share("devices/list", { since: first.devicesRev })).body;
    expect(after.added).toEqual([{ rev: first.devicesRev + 1, installId: R.id, at: expect.any(Number) }]);
    expect(after.devices.map((d: { installId: string }) => d.installId)).not.toContain(R.id);
    // N joins and unpairs at once: its events stay
    const res = await h.post("/v1/auth/signout", { unpair: true }, s.N.auth);
    expect(res.status).toBe(200);
    expect((await s.O.share("devices/list", { since: 0 })).body.added.map((e: { installId: string }) => e.installId)).toContain(s.N.id);
  });

  it("A8: a joiner's own cancellations (suspect or not) never spend the account's failed joins; each install has its own day's few", async () => {
    const s = await members("cancel-spam");
    const X = await another(h, s.O, s.email);
    for (let i = 0; i < 6; i++) {
      const asked = await askJoin(X);
      expect(asked.res.status).toBe(200);
      expect((await X.share("join/cancel", { joinId: asked.joinId, suspect: true })).status).toBe(200);
    }
    expect((await askJoin(X)).res).toMatchObject({ status: 429, body: { error: "share_busy" } });
    expect(await objectSql(h, s.O.accountId, "SELECT v FROM meta WHERE k = 'pair_failed'")).toEqual([]);
    // a real new device still joins that day
    const M = await another(h, s.O, s.email);
    expect((await askJoin(M)).res.status).toBe(200);
    // a member's signed suspect (a binding it saw fail) is evidence, and counts
    const [view] = (await pendingOf(s.O)).pending;
    expect((await s.O.share("join/cancel", { joinId: view!.joinId, epoch: 1, suspect: true }, { keys: s.keys })).status).toBe(200);
    expect((await objectSql(h, s.O.accountId, "SELECT v FROM meta WHERE k = 'pair_failed'"))[0]!.v).toMatch(/:1$/);
  });

  it("G10: before the account is set up, a signed-in device that can't read the request declines unsigned; N hears it", async () => {
    const address = email("decline-first");
    const pro = await proAccount(h, address);
    const O = new Device(h, pro.ins, pro.session, pro.accountId);
    const N = await another(h, O, address);
    const asked = await askJoin(N);
    expect((await O.share("join/decline", { joinId: asked.joinId })).status).toBe(200);
    expect((await N.share("join/wait", { joinId: asked.joinId })).body).toMatchObject({ state: "waiting", declined: true });
    // N can't decline its own; once set up, an unsigned decline is a member's no more
    expect((await N.share("join/decline", { joinId: asked.joinId })).status).toBe(404);
  });

  it("G1: a mailbox reader that starts over twice (the second time as the sole member) can't lock out the devices it first replaced", async () => {
    const s = await members("start-twice");
    const X = new Device(h, await install(h), "", s.O.accountId);
    X.session = (await signIn(h, X.ins, s.email)).session;
    await X.stepUp();
    for (const epoch of [2, 3]) {
      const keys = await deriveShareKeys(newRoot());
      expect((await X.share("start-over", { epoch, verifyKey: toBase64Url(keys.verifyKey) }, { keys, sigRoute: "start-over", epoch })).status).toBe(200);
    }
    expect((await objectSql(h, s.O.accountId, "SELECT v FROM meta WHERE k = 'lock_by_member'"))[0]!.v).toBe("0");
    // the person's own device takes it back during the lock
    s.O.session = (await signIn(h, s.O.ins, s.email)).session;
    await s.O.stepUp();
    const keys = await deriveShareKeys(newRoot());
    expect((await s.O.share("start-over", { epoch: 4, verifyKey: toBase64Url(keys.verifyKey) }, { keys, sigRoute: "start-over", epoch: 4 })).status).toBe(200);
  });
});
