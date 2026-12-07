/** Plan 320 §3.3–3.4: the Worker's side of sharing: sessions, Pro from D1, step-up, sign-out, the cron and the logs. */
import { SHARE_ROUTES } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, lastCode, startWorker, type Harness } from "./harness";
import { another, DAY, nonce, objectSql, pid, rand, record, shared } from "./share-kit";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterAll(() => h.dispose());

const pullAll = { kinds: ["setting"], cursors: [{ holds: "", after: 0 }] };
const endPro = (accountId: string) => h.db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE account_id = ?2").bind(Date.now(), accountId).run();

describe("plan 320: the share routes in the Worker", () => {
  it("every share and auth route takes a session", async () => {
    for (const route of [...SHARE_ROUTES.map((r) => `/v1/share/${r}`), "/v1/auth/step-up/verify", "/v1/auth/signout-others"]) {
      expect((await h.post(route, {})).status, route).toBe(401);
      expect((await h.post(route, {}, "Session not-a-session-token")).status, route).toBe(401);
    }
  });

  it("the account and install come from the session: a body naming them is refused, and another account's records are never seen", async () => {
    const a = await shared(h, "mine");
    const b = await shared(h, "theirs");
    await b.O.share("records/push", { epoch: 1, records: [record()] }, { keys: b.keys });
    expect((await a.O.share("records/pull", { ...pullAll, accountId: b.O.accountId })).status).toBe(400);
    expect((await a.O.share("records/pull", pullAll)).body.records).toEqual([]);
    expect((await b.O.share("records/pull", pullAll)).body.records).toHaveLength(1);
  });

  it("Pro is read from D1 alone: without it, claims, puts, pushes, take-overs and pairing stop; reading, releasing and leaving don't", async () => {
    const s = await shared(h, "nopro");
    const token = rand();
    await s.O.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys });
    const key = rand();
    const { lease } = (await s.O.share("calls/claim", { key, attempt: "attempt_one" })).body;
    await endPro(s.O.accountId);
    const creemCalls = h.creem.calls.length;
    expect(await s.O.share("calls/claim", { key: rand(), attempt: "attempt_two" })).toMatchObject({ status: 403, body: { error: "not_pro" } });
    expect((await s.O.share("calls/put", { epoch: 1, key, lease, gen: 0, ct: rand(10) }, { keys: s.keys })).status).toBe(403);
    expect((await s.O.share("records/push", { epoch: 1, records: [record()] }, { keys: s.keys })).status).toBe(403);
    expect((await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: s.O.id }, { keys: s.keys })).status).toBe(403);
    expect((await s.N.share("pair/join", { nN: nonce() })).status).toBe(403);
    expect((await s.O.share("records/pull", pullAll)).status).toBe(200);
    expect((await s.O.share("calls/lookup", { key })).status).toBe(200);
    expect((await s.O.share("calls/release", { key, lease })).status).toBe(200);
    expect((await s.O.share("homes/set", { op: "release", epoch: 1, token }, { keys: s.keys })).status).toBe(200);
    expect(h.creem.calls.length).toBe(creemCalls);
  });

  it("step-up: a code this install asked for, for the account's address; the session isn't rotated", async () => {
    const s = await shared(h, "stepup");
    await s.O.stepUp(Date.now() - 11 * 60_000);
    const sessions = async () => (await h.db.prepare("SELECT count(*) AS n FROM sessions WHERE account_id = ?").bind(s.O.accountId).first<{ n: number }>())!.n;
    const before = await sessions();
    await h.post("/v1/auth/code", { email: s.email }, s.O.ins.auth);
    expect(await h.post("/v1/auth/step-up/verify", { code: "000000" === (await lastCode(h, s.email)) ? "111111" : "000000" }, s.O.auth)).toMatchObject({ status: 400 });
    // N's session can't use the code O's install asked for
    expect((await h.post("/v1/auth/step-up/verify", { code: await lastCode(h, s.email) }, s.N.auth)).status).toBe(400);
    const res = await h.post("/v1/auth/step-up/verify", { code: await lastCode(h, s.email) }, s.O.auth);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { until: number }).until).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect(await sessions()).toBe(before);
    // the same session, now stepped up
    expect((await s.O.share("devices/remove", { installId: s.N.id })).status).toBe(200);
    // a code is used once
    expect((await h.post("/v1/auth/step-up/verify", { code: await lastCode(h, s.email) }, s.O.auth)).status).toBe(400);
  });

  it("sign-out with unpair removes the device and releases its homes; sign out all other devices keeps the pairing", async () => {
    const s = await shared(h, "signout");
    const token = rand();
    await s.N.share("homes/set", { op: "take", epoch: 1, token, replaces: null }, { keys: s.keys });
    const third = await another(h, s.O, s.email);
    expect((await h.post("/v1/auth/signout", { unpair: true }, s.N.auth)).status).toBe(200);
    const list = await s.O.share("devices/list", {});
    expect(list.body.devices.map((d: { installId: string }) => d.installId)).toEqual([s.O.id]);
    const home = (await s.O.share("records/pull", { ...pullAll, addrs: [token] })).body.homes[0];
    expect(home).toMatchObject({ installId: s.N.id, released: true });
    // the home's own release: a new home sends at once (no Pro needed for the release itself)
    const taken = await s.O.share("homes/set", { op: "take", epoch: 1, token, replaces: s.N.id }, { keys: s.keys });
    expect(taken.body.activeAfter).toBeLessThanOrEqual(taken.body.time);

    // sign out all other devices: step-up, every other session ends, the pairing stays
    const P = await shared(h, "others");
    await P.O.stepUp(Date.now() - 11 * 60_000);
    expect(await h.post("/v1/auth/signout-others", {}, P.O.auth)).toMatchObject({ status: 403 });
    await P.O.stepUp();
    const ended = await h.post("/v1/auth/signout-others", {}, P.O.auth);
    expect(((await ended.json()) as { ended: number }).ended).toBeGreaterThanOrEqual(1);
    expect((await P.N.share("records/pull", pullAll)).status).toBe(401);
    expect((await P.O.share("devices/list", {})).body.devices).toHaveLength(2);
    void third;
  });

  it("the last use under Pro is refreshed at most daily; the cron deletes an object 180 days past it unless the account is Pro now", async () => {
    const lapsed = await shared(h, "lapsed");
    const kept = await shared(h, "kept");
    const recent = await shared(h, "recent");
    await lapsed.O.share("records/push", { epoch: 1, records: [record()] }, { keys: lapsed.keys });
    const seen = (id: string) => h.db.prepare("SELECT pro_seen_at FROM share_objects WHERE account_id = ?").bind(id).first<{ pro_seen_at: number }>();
    // refreshed on a request under Pro when a day old
    await h.db.prepare("UPDATE share_objects SET pro_seen_at = ? WHERE account_id = ?").bind(Date.now() - 2 * DAY, kept.O.accountId).run();
    await kept.O.share("records/pull", pullAll);
    await expect.poll(async () => (await seen(kept.O.accountId))!.pro_seen_at).toBeGreaterThan(Date.now() - DAY);
    const old = Date.now() - 181 * DAY;
    for (const s of [lapsed, kept]) await h.db.prepare("UPDATE share_objects SET pro_seen_at = ? WHERE account_id = ?").bind(old, s.O.accountId).run();
    await h.db.prepare("UPDATE share_objects SET pro_seen_at = ? WHERE account_id = ?").bind(Date.now() - 10 * DAY, recent.O.accountId).run();
    for (const s of [lapsed, recent]) await endPro(s.O.accountId);
    await h.scheduled();
    expect(await seen(lapsed.O.accountId)).toBeNull();
    expect(await objectSql(h, lapsed.O.accountId, "SELECT count(*) AS n FROM records")).toEqual([{ n: 0 }]);
    expect(await objectSql(h, lapsed.O.accountId, "SELECT v FROM meta WHERE k = 'initialized'")).toEqual([]);
    expect(await lapsed.O.share("records/pull", pullAll)).toMatchObject({ status: 410, body: { error: "share_gone" } });
    // Pro now: kept, its use counted from tonight
    expect((await seen(kept.O.accountId))!.pro_seen_at).toBeGreaterThan(old);
    expect((await kept.O.share("records/pull", pullAll)).status).toBe(200);
    // Pro ended, but within 180 days of its last use: kept
    expect((await recent.O.share("records/pull", pullAll)).status).toBe(200);
  });

  it("logs carry the route's pattern, status and duration: never a key, an install, a pairing, a code or an address", async () => {
    const from = h.logs.length;
    const s = await shared(h, "canary");
    const pairingId = pid();
    await s.O.share("pair/open", { epoch: 1, pairingId, nO: nonce() }, { keys: s.keys });
    await s.O.share("records/push", { epoch: 1, records: [record()] }, { keys: s.keys });
    await h.post("/v1/auth/code", { email: s.email }, s.O.ins.auth);
    const code = await lastCode(h, s.email);
    await h.post("/v1/auth/step-up/verify", { code }, s.O.auth);
    const lines = h.logs.slice(from);
    expect(lines.some((l) => l.includes('"route":"POST /v1/share/records/push"'))).toBe(true);
    const ins = await install(h);
    for (const secret of [s.O.id, s.N.id, s.verifyKey, pairingId, code, s.email, s.O.session, s.O.accountId, ins.secret]) {
      expect(lines.filter((l) => l.includes(secret)), secret).toEqual([]);
    }
    for (const l of lines) expect(Object.keys(JSON.parse(l) as object).every((k) => ["rid", "route", "status", "ms", "notes"].includes(k))).toBe(true);
  });
});
