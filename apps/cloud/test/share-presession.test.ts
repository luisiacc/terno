/**
 * Plan 320, the one-code design (A): a device without the Pro mailbox types one code. It asks a code join with its sign-in
 * code, reaches only that join and its pairing with its install credential, and exchanges the grant a member's commit
 * leaves for a session, once. Through the real Worker (Miniflare).
 */
import { joinPendingResponse, joinWaitResponse, type JoinView } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, lastCode, signIn, startWorker, type Harness, type Install } from "./harness";
import { advance, another, Device, email, nonce, objectSql, pid, rand, shared, type Answer, type Shared } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

const pendingOf = async (O: Device) => joinPendingResponse.parse((await O.share("join/pending", {})).body).pending;

/** C, a new install: its sign-in code with `device`, and the pre-session join the Worker asks after answering */
async function ask(C: Install, address: string, o: { joinId?: string; nN?: string } = {}): Promise<{ joinId: string; nN: string; res: Response }> {
  const joinId = o.joinId ?? nonce();
  const nN = o.nN ?? nonce();
  const res = await h.post("/v1/auth/code", { email: address, device: { joinId, nN } }, C.auth);
  return { joinId, nN, res };
}

/** the members' pending list once the deferred ask landed */
async function heard(O: Device, joinId: string): Promise<JoinView> {
  for (let i = 0; i < 50; i++) {
    const v = (await pendingOf(O)).find((j) => j.joinId === joinId);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("the pre-session join never came");
}

/** a device route, by C's install credential */
async function dev(C: Install, address: string, joinId: string, route: string, body: unknown): Promise<Answer> {
  const res = await h.post(`/v1/auth/device/${route}`, { email: address, joinId, body }, C.auth);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

/** CPace's four messages, O as a member, C by its install credential */
async function exchangeWith(s: Shared, C: Install, joinId: string, pairingId: string): Promise<void> {
  for (const step of ["ya", "yb", "confirmN", "confirmO"] as const) {
    const res = step === "yb" || step === "confirmO" ? await s.O.share("pair/msg", { pairingId, step, data: rand(32) }) : await dev(C, s.email, joinId, "pair/msg", { pairingId, step, data: rand(32) });
    expect(res.status, step).toBe(200);
  }
}

/** a member shows C's code and C joins: the commit admits C and leaves its grant */
async function committed(s: Shared, C: Install, joinId: string, nN: string): Promise<string> {
  await heard(s.O, joinId);
  const pairingId = pid();
  expect((await s.O.share("pair/open", { epoch: 1, pairingId, nO: nonce(), joinId }, { keys: s.keys })).status).toBe(200);
  expect((await dev(C, s.email, joinId, "pair/join", { nN, joinId })).status).toBe(200);
  await exchangeWith(s, C, joinId, pairingId);
  expect((await s.O.share("pair/commit", { epoch: 1, pairingId, installN: C.id, sealed: rand(80) }, { keys: s.keys })).status).toBe(200);
  return pairingId;
}

const session = (C: Install, address: string, joinId: string, token: string) => h.post("/v1/auth/device", { email: address, joinId, token }, C.auth);

describe("plan 320, the one-code design (A)", () => {
  it("C asks with its code, joins with the code a member shows, and exchanges the commit's grant once for a session", async () => {
    const s = await shared(h, "pre");
    const C = await install(h);
    const { joinId, nN, res } = await ask(C, s.email);
    expect(res.status).toBe(200);
    const view = await heard(s.O, joinId);
    expect(view).toMatchObject({ mode: "code", installN: C.id, pre: true });
    expect(view.askedAt).toBeGreaterThan(Date.now() - 60_000);
    const pairingId = pid();
    expect((await s.O.share("pair/open", { epoch: 1, pairingId, nO: nonce(), joinId }, { keys: s.keys })).status).toBe(200);
    // the nonce it asked with, and only its own join (the critique of A, 6)
    expect(await dev(C, s.email, joinId, "pair/join", { nN: nonce(), joinId })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
    expect(await dev(C, s.email, nonce(), "pair/join", { nN, joinId })).toMatchObject({ status: 404 });
    const joined = await dev(C, s.email, joinId, "pair/join", { nN, joinId });
    // the account's id for CPace, and nothing else of the account (the critique of A, 7)
    expect(joined).toMatchObject({ status: 200, body: { pairingId, installO: s.O.id, accountId: s.O.accountId, gen: 0, seq: 0, epoch: 0 } });
    expect(joined.body.devicesRev).toBeUndefined();
    expect(joined.body.joins).toBeUndefined();
    await exchangeWith(s, C, joinId, pairingId);
    expect((await s.O.share("pair/commit", { epoch: 1, pairingId, installN: C.id, sealed: rand(80) }, { keys: s.keys })).status).toBe(200);
    // after the commit C still reads its pairing (the sealed root), and can change nothing
    expect(await dev(C, s.email, joinId, "pair/wait", { pairingId, after: 0 })).toMatchObject({ status: 200, body: { state: "committed", commit: { epoch: 1 } } });
    expect((await dev(C, s.email, joinId, "pair/msg", { pairingId, step: "ya", data: rand(32) })).status).toBe(409);
    // the exchange: once per token; the same token again is the same success; another is refused
    const token = rand(32);
    const first = await session(C, s.email, joinId, token);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ session: token, accountId: s.O.accountId, email: s.email, others: 3 });
    expect((await session(C, s.email, joinId, token)).status).toBe(200);
    expect(await (await session(C, s.email, joinId, rand(32))).json()).toEqual({ error: "code_invalid" });
    // it's a member and signed in; the email code it was mailed is spent (one winner)
    const asC = new Device(h, C, token, s.O.accountId);
    expect((await asC.share("devices/list", {})).body).toMatchObject({ member: true });
    const verify = await h.post("/v1/auth/code/verify", { email: s.email, code: await lastCode(h, s.email) }, C.auth);
    expect(await verify.json()).toEqual({ error: "code_invalid" });
  });

  it("the same answers for an address with no account, one not set up, and a cancel of nothing (the critique of A, 2)", async () => {
    const C = await install(h);
    const nobody = email("nobody");
    const asked = await ask(C, nobody);
    expect(asked.res.status).toBe(200);
    expect(Object.keys((await asked.res.json()) as object).sort()).toEqual(["expiresAt"]);
    expect(await dev(C, nobody, asked.joinId, "pair/join", { nN: asked.nN, joinId: asked.joinId })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
    const cancelled = await dev(C, nobody, asked.joinId, "join/cancel", { joinId: asked.joinId });
    expect(cancelled.status).toBe(200);
    expect(Object.keys(cancelled.body).sort()).toEqual(["epoch", "gen", "seq", "time"]);
    expect(await (await session(C, nobody, asked.joinId, rand(32))).json()).toEqual({ error: "code_invalid" });
    // set up for syncing: a live join cancelled, then again, answer exactly as nothing did
    const s = await shared(h, "pre-cancel");
    const D = await install(h);
    const live = await ask(D, s.email);
    await heard(s.O, live.joinId);
    for (let i = 0; i < 2; i++) expect(Object.keys((await dev(D, s.email, live.joinId, "join/cancel", { joinId: live.joinId })).body).sort()).toEqual(["epoch", "gen", "seq", "time"]);
    expect((await pendingOf(s.O)).find((j) => j.joinId === live.joinId)).toBeUndefined();
  });

  it("one per account: another install's isn't made while one lives; the same install's next send replaces its own; verified joins first and never held back (the critique of A, 3, 4)", async () => {
    const s = await shared(h, "pre-bounds");
    const C = await install(h);
    const D = await install(h);
    const c1 = await ask(C, s.email);
    await heard(s.O, c1.joinId);
    const d1 = await ask(D, s.email);
    const c2 = await ask(C, s.email);
    await heard(s.O, c2.joinId);
    const pre = (await pendingOf(s.O)).filter((j) => j.pre);
    expect(pre.map((j) => j.joinId)).toEqual([c2.joinId]);
    expect(pre.some((j) => j.joinId === d1.joinId || j.joinId === c1.joinId)).toBe(false);
    // three verified joins still go in, listed before it
    const Ns = [await another(h, s.O, s.email), await another(h, s.O, s.email), await another(h, s.O, s.email)];
    const verified: string[] = [];
    for (const N of Ns) {
      const joinId = nonce();
      expect((await N.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(200);
      verified.push(joinId);
    }
    expect((await pendingOf(s.O)).map((j) => j.joinId)).toEqual([...verified, c2.joinId]);
    // a verified join's open takes the pre-session pairing's place, uncounted
    const prePairing = pid();
    expect((await s.O.share("pair/open", { epoch: 1, pairingId: prePairing, nO: nonce(), joinId: c2.joinId }, { keys: s.keys })).status).toBe(200);
    expect((await dev(C, s.email, c2.joinId, "pair/join", { nN: c2.nN, joinId: c2.joinId })).status).toBe(200);
    expect((await s.O.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce(), joinId: verified[0] }, { keys: s.keys })).status).toBe(200);
    expect((await dev(C, s.email, c2.joinId, "pair/wait", { pairingId: prePairing, after: 0 })).body).toEqual({ error: "pairing_gone" });
    const meta = await objectSql(h, s.O.accountId, "SELECT k, v FROM meta WHERE k IN ('pair_failed', 'pre_failed')");
    expect(meta).toEqual([]);
    // …and a pre-session open waits behind a verified one
    expect(await s.O.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce(), joinId: c2.joinId }, { keys: s.keys })).toMatchObject({ status: 409, body: { error: "pairing_busy" } });
  });

  it("its failures are its own day's (5), never the account's; That's not me counts once (the critique of A, 4)", async () => {
    const s = await shared(h, "pre-fail");
    for (let i = 0; i < 5; i++) {
      const C = await install(h);
      const { joinId, nN } = await ask(C, s.email);
      await heard(s.O, joinId);
      const pairingId = pid();
      expect((await s.O.share("pair/open", { epoch: 1, pairingId, nO: nonce(), joinId }, { keys: s.keys })).status).toBe(200);
      expect((await dev(C, s.email, joinId, "pair/join", { nN, joinId })).status).toBe(200);
      // a member's That's not me on a bound pairing: one failure, not two
      expect((await s.O.share("join/cancel", { epoch: 1, joinId, suspect: true }, { keys: s.keys })).status).toBe(200);
      expect(await dev(C, s.email, joinId, "pair/msg", { pairingId, step: "ya", data: rand(32) })).toMatchObject({ status: 404 });
    }
    const meta = await objectSql(h, s.O.accountId, "SELECT k, v FROM meta WHERE k IN ('pair_failed', 'pre_failed')");
    expect(meta.map((r) => [r.k, String(r.v).split(":")[1]])).toEqual([["pre_failed", "5"]]);
    // spent: none is made today; the email code still works (the address's own hourly sends cleared for this one)
    await h.db.prepare("DELETE FROM email_challenges WHERE email = ?").bind(s.email).run();
    const C = await install(h);
    const late = await ask(C, s.email);
    expect(late.res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect((await pendingOf(s.O)).find((j) => j.joinId === late.joinId)).toBeUndefined();
    expect((await h.post("/v1/auth/code/verify", { email: s.email, code: await lastCode(h, s.email) }, C.auth)).status).toBe(200);
  });

  it("the email code after a pre-session join: the session's ask is the same join, verified from then, its pairing kept; the exchange is then refused (the critique of A, 9, 10)", async () => {
    const s = await shared(h, "pre-email");
    const C = await install(h);
    const { joinId, nN } = await ask(C, s.email);
    await heard(s.O, joinId);
    const pairingId = pid();
    expect((await s.O.share("pair/open", { epoch: 1, pairingId, nO: nonce(), joinId }, { keys: s.keys })).status).toBe(200);
    const verify = await h.post("/v1/auth/code/verify", { email: s.email, code: await lastCode(h, s.email) }, C.auth);
    const { session: token } = (await verify.json()) as { session: string };
    const asC = new Device(h, C, token, s.O.accountId);
    const asked = await asC.share("join/ask", { mode: "code", joinId, nN });
    expect(asked.status).toBe(200);
    expect(asked.body.until).toBeGreaterThan(Date.now() + 23 * 60 * 60_000);
    // the install routes are closed now; the session's own work as any code join's
    expect((await dev(C, s.email, joinId, "pair/join", { nN, joinId })).status).toBe(404);
    expect(joinWaitResponse.parse((await asC.share("join/wait", { joinId })).body)).toMatchObject({ state: "waiting", pairing: true });
    expect((await asC.share("pair/join", { nN, joinId })).body).toMatchObject({ pairingId });
    for (const step of ["ya", "yb", "confirmN", "confirmO"] as const) expect((await (step === "yb" || step === "confirmO" ? s.O : asC).share("pair/msg", { pairingId, step, data: rand(32) })).status).toBe(200);
    expect((await s.O.share("pair/commit", { epoch: 1, pairingId, installN: C.id, sealed: rand(80) }, { keys: s.keys })).status).toBe(200);
    // no grant was left: it has its session already
    expect(await (await session(C, s.email, joinId, rand(32))).json()).toEqual({ error: "code_invalid" });
  });

  it("a grant goes with a removal; after its 10 minutes it's refused; the code typed after its join expired is refused", async () => {
    const s = await shared(h, "pre-grant");
    const C = await install(h);
    const c = await ask(C, s.email);
    await committed(s, C, c.joinId, c.nN);
    await s.O.stepUp();
    expect((await s.O.share("devices/remove", { installId: C.id })).status).toBe(200);
    expect(await (await session(C, s.email, c.joinId, rand(32))).json()).toEqual({ error: "code_invalid" });
    const D = await install(h);
    const d = await ask(D, s.email);
    await committed(s, D, d.joinId, d.nN);
    await advance(h, s.O.accountId, 11 * 60_000);
    expect(await (await session(D, s.email, d.joinId, rand(32))).json()).toEqual({ error: "code_invalid" });
  });

  it("the Codex review, 3: an install that sent no code to the address gets the same answers before anything is looked up", async () => {
    const s = await shared(h, "pre-probe");
    const P = await install(h);
    const probe = nonce();
    const cancelled = await dev(P, s.email, probe, "join/cancel", { joinId: probe });
    expect(Object.keys(cancelled.body).sort()).toEqual(["epoch", "gen", "seq", "time"]);
    expect(await dev(P, s.email, probe, "pair/join", { nN: nonce(), joinId: probe })).toMatchObject({ status: 404, body: { error: "pairing_gone" } });
  });

  it("the Codex review, 4: a device without a session never binds a pairing opened for no join or another join", async () => {
    const s = await shared(h, "pre-bind");
    const C = await install(h);
    const c = await ask(C, s.email);
    await heard(s.O, c.joinId);
    // a member's plain pairing (Add a device, no join): C can't take it
    expect((await s.O.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce() }, { keys: s.keys })).status).toBe(200);
    expect(await dev(C, s.email, c.joinId, "pair/join", { nN: c.nN, joinId: c.joinId })).toMatchObject({ status: 404 });
  });

  it("the Codex review, 6, 8: promotion takes a verified join's place only when there's one, and its pairing becomes a verified one's", async () => {
    const s = await shared(h, "pre-promote");
    const C = await install(h);
    const c = await ask(C, s.email);
    await heard(s.O, c.joinId);
    const code = await lastCode(h, s.email);
    const pairingId = pid();
    expect((await s.O.share("pair/open", { epoch: 1, pairingId, nO: nonce(), joinId: c.joinId }, { keys: s.keys })).status).toBe(200);
    const Ns = [await another(h, s.O, s.email), await another(h, s.O, s.email), await another(h, s.O, s.email)];
    const verified: string[] = [];
    for (const N of Ns) {
      const joinId = nonce();
      expect((await N.share("join/ask", { mode: "code", joinId, nN: nonce() })).status).toBe(200);
      verified.push(joinId);
    }
    const { session: token } = (await (await h.post("/v1/auth/code/verify", { email: s.email, code }, C.auth)).json()) as { session: string };
    const asC = new Device(h, C, token, s.O.accountId);
    // full: it waits, still a pre-session join with its pairing
    expect(await asC.share("join/ask", { mode: "code", joinId: c.joinId, nN: c.nN })).toMatchObject({ status: 429, body: { error: "share_busy" } });
    expect((await pendingOf(s.O)).find((j) => j.joinId === c.joinId)).toMatchObject({ pre: true });
    // a place frees: promoted, and a verified open no longer takes its pairing's place
    await Ns[0]!.share("join/cancel", { joinId: verified[0] });
    expect((await asC.share("join/ask", { mode: "code", joinId: c.joinId, nN: c.nN })).status).toBe(200);
    expect((await pendingOf(s.O)).find((j) => j.joinId === c.joinId)?.pre).toBeUndefined();
    expect(await s.O.share("pair/open", { epoch: 1, pairingId: pid(), nO: nonce(), joinId: verified[1] }, { keys: s.keys })).toMatchObject({ status: 409, body: { error: "pairing_busy" } });
    expect((await asC.share("pair/join", { nN: c.nN, joinId: c.joinId })).body).toMatchObject({ pairingId });
  });

  it("the Codex review, 11, 12: a late older send doesn't come back once the newer join went; C's cancel leaves a member's refusal standing", async () => {
    const s = await shared(h, "pre-late");
    const C = await install(h);
    const c1 = await ask(C, s.email);
    await heard(s.O, c1.joinId);
    const [first] = await objectSql(h, s.O.accountId, "SELECT json ->> '$.pre.challengeId' AS id, json ->> '$.pre.challengeAt' AS at FROM joins WHERE id = ?", c1.joinId);
    const c2 = await ask(C, s.email);
    await heard(s.O, c2.joinId);
    // a member refuses the newer one; C's own cancel of it changes nothing
    expect((await s.O.share("join/cancel", { epoch: 1, joinId: c2.joinId, suspect: true }, { keys: s.keys })).status).toBe(200);
    expect((await dev(C, s.email, c2.joinId, "join/cancel", { joinId: c2.joinId })).status).toBe(200);
    expect(await objectSql(h, s.O.accountId, "SELECT json ->> '$.refused' AS refused FROM joins WHERE id = ?", c2.joinId)).toEqual([{ refused: 1 }]);
    // the first send's deferred call, arriving now: dropped
    const stub = (await h.shareObject(s.O.accountId)) as unknown as { preJoin(a: object): Promise<void> };
    await stub.preJoin({ installId: C.id, joinId: nonce(), nN: nonce(), challengeId: first!.id, challengeAt: Number(first!.at), until: Date.now() + 5 * 60_000 });
    expect((await pendingOf(s.O)).filter((j) => j.pre)).toEqual([]);
  });

  it("the Codex review, 2: a grant that a removal dropped after the exchange's check no longer stands, so the Worker revokes the session it made", async () => {
    const s = await shared(h, "pre-race");
    const C = await install(h);
    const c = await ask(C, s.email);
    await committed(s, C, c.joinId, c.nN);
    const token = rand(32);
    expect((await session(C, s.email, c.joinId, token)).status).toBe(200);
    const stub = (await h.shareObject(s.O.accountId)) as unknown as { grantStands(a: object): Promise<boolean> };
    const { sha256Hex } = await import("./share-kit");
    const args = { installId: C.id, joinId: c.joinId, tokenHash: await sha256Hex(token) };
    expect(await stub.grantStands(args)).toBe(true);
    await s.O.stepUp();
    expect((await s.O.share("devices/remove", { installId: C.id })).status).toBe(200);
    expect(await stub.grantStands(args)).toBe(false);
  });

  it("the Worker's own sign-in still works for C's address once it signs in by email first", async () => {
    const s = await shared(h, "pre-plain");
    const C = await install(h);
    expect((await signIn(h, C, s.email)).accountId).toBe(s.O.accountId);
  });
});
