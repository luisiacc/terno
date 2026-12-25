import { afterAll, beforeAll, expect, it } from "vitest";
import { GRAPH_WAKE_PATH, GOOGLE_WAKE_PATH, MAIL_WAKE_PATH, toBase64Url } from "@terno/cloud-protocol";
import { startWorker, type Harness } from "./harness";
import { advance, DAY, objectSql, rand, shared, type Device } from "./share-kit";

let h: Harness;
let keys: CryptoKeyPair;
const calls: string[] = [];
let failDelete = "";
let provisioning: (() => Promise<void>) | undefined;
const email = "test-push@example.com";
const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
beforeAll(async () => {
  keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const pub = { ...await crypto.subtle.exportKey("jwk", keys.publicKey), kid: "test", use: "sig" };
  h = await startWorker({ countTrips: true, vars: {
    PUBSUB_PROJECT: "terno-test", PUBSUB_IDENTITY: "server@example.com", PUBSUB_PUSH_IDENTITY: email,
    PUBSUB_KEY: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64"),
    PROVIDER_TEST_JWKS: JSON.stringify({ google: { keys: [pub] } }),
  }, pubsub: async (req) => {
    const url = new URL(req.url);
    if (req.method === "PUT" && url.pathname.includes("/subscriptions/")) await provisioning?.();
    calls.push(req.method + " " + url.pathname);
    if (failDelete && url.pathname.endsWith(failDelete)) return new Response(null, { status: 503 });
    if (url.pathname === "/token") return Response.json({ access_token: "fake", expires_in: 3600 });
    return Response.json({});
  } });
});
afterAll(() => h.dispose());

const call = async (who: Device, input: object) => {
  const response = await h.post(MAIL_WAKE_PATH, input, who.auth);
  if (!response.ok) throw new Error("mail request: " + response.status);
  return await response.json() as { lease: { route: string; claimed: boolean; topic: string }; hints?: {id: string; holds: string}[]; renew?: boolean; removed?: unknown[] };
};
async function listen(N: Device, holds: string[]) {
  await N.share("phone", { epoch: 1, target: { token: "0".repeat(64), sandbox: true } });
  await call(N, { op: "listen", holds });
}

it("validates Graph handshakes and binds callbacks to a live lease and opted-in destination", async () => {
  const { O, N } = await shared(h, "graph-wake");
  const holds = rand();
  const claim = { op: "claim", holds, kind: "outlook" };
  expect((await h.post(MAIL_WAKE_PATH, claim, O.auth)).status).toBe(403);
  await listen(N, [holds]);
  const { lease } = await call(N, claim);
  const token = await h.post(GRAPH_WAKE_PATH + "?validationToken=a%26b", {});
  expect(await token.text()).toBe("a&b");
  expect(token.headers.get("content-type")).toContain("text/plain");
  await call(N, { op: "commit", route: lease.route, subscription: "sub1", expires: Date.now() + 5 * DAY });
  expect((await call(N, claim)).lease.claimed).toBe(false);
  const send = (change = {}) => h.post(GRAPH_WAKE_PATH, { value: [{ clientState: lease.route, subscriptionId: "sub1",
    changeType: "created", resourceData: { id: "private-message" }, ...change }] });
  const hint = async () => {
    const first = (await call(N, { op: "hint" })).hints?.[0];
    if (first) await call(N, { op: "ack", ids: [first.id] });
    return first?.holds;
  };
  await send({ clientState: rand() });
  await send({ subscriptionId: "other" });
  expect(await hint()).toBeUndefined();
  expect((await send()).status).toBe(202);
  expect(await hint()).toBe(holds);
  await send();
  expect(await hint()).toBeUndefined();
  const notification = { clientState: lease.route, subscriptionId: "sub1", changeType: "created" };
  await h.post(GRAPH_WAKE_PATH, { value: [
    { ...notification, resourceData: { id: "private-message" } },
    { ...notification, resourceData: { id: "new" } },
  ] });
  expect(await hint()).toBe(holds);
  await send({ lifecycleEvent: "missed" });
  expect(await hint()).toBe(holds);
  await send({ lifecycleEvent: "missed" });
  expect(await hint()).toBe(holds);
  const revision = async (device: Device) =>
    (await device.share("records/pull", { kinds: ["act"], cursors: [{ holds, after: 0 }] })).body.renewMail;
  expect(await revision(N)).toBeUndefined();
  await send({ lifecycleEvent: "reauthorizationRequired" });
  const reauth = await revision(N);
  expect(reauth).toBeGreaterThan(0);
  expect(await revision(O)).toBeUndefined();
  expect((await call(N, { op: "hint" })).renew).toBe(true);
  const renewal = (await call(N, claim)).lease;
  expect(renewal).toMatchObject({ claimed: true, subscription: "sub1" });
  await call(N, { op: "commit", route: lease.route, subscription: "sub1", expires: Date.now() + 5 * DAY });
  await send({ lifecycleEvent: "subscriptionRemoved" });
  expect(await revision(N)).toBeGreaterThan(reauth);
  expect((await call(N, claim)).lease.claimed).toBe(true);
  await call(N, { op: "listen", holds: [] });
  await send({ resourceData: { id: "again" } });
  expect(await hint()).toBeUndefined();
  expect(h.logs.join(" ")).not.toContain("private-message");
});

it("provisions Gmail in the configured project, verifies push identity and ignores replay without reading the address", async () => {
  const { N } = await shared(h, "gmail-wake");
  const holds = rand();
  await listen(N, [holds]);
  const { lease } = await call(N, { op: "claim", kind: "gmail", holds });
  expect(lease.topic).toBe("projects/terno-test/topics/terno-" + lease.route);
  expect(calls).toContain("PUT /v1/" + lease.topic);
  const subscription = lease.topic.replace("/topics/", "/subscriptions/");
  expect(calls).toContain("PUT /v1/" + subscription);
  await call(N, { op: "commit", route: lease.route, subscription: null, expires: Date.now() + 6 * DAY });
  const body = { subscription, message: { messageId: "id1", data: enc({ emailAddress: "private@example.com" }) } };
  const deliver = async (change = {}) => {
    const iat = Math.floor(Date.now() / 1000);
    const text = enc({ kid: "test", alg: "RS256" }) + "." + enc({ iss: "https://accounts.google.com", aud: "http://localhost:8789" + GOOGLE_WAKE_PATH, email, email_verified: true, iat, exp: iat + 3600, ...change });
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(text));
    return h.post(GOOGLE_WAKE_PATH, body, "Bearer " + text + "." + toBase64Url(new Uint8Array(sig)));
  };
  expect((await deliver({ email: "other@example.com" })).status).toBe(400);
  expect((await deliver({ aud: "other" })).status).toBe(400);
  expect((await deliver({ exp: 1 })).status).toBe(400);
  await h.db.prepare("UPDATE subscriptions SET suspended_at = 1 WHERE account_id=?").bind(N.accountId).run();
  expect((await deliver()).status).toBe(204);
  expect(await objectSql(h, N.accountId, "SELECT id FROM mail_events")).toEqual([]);
  const page = await N.share("records/pull", { kinds: ["act"], cursors: [{ holds, after: 0 }] });
  expect(page.body.pushEligible).toBe(false);
  await h.db.prepare("UPDATE subscriptions SET suspended_at = NULL WHERE account_id=?").bind(N.accountId).run();
  expect((await deliver()).status).toBe(204);
  const queued = (await call(N, { op: "hint" })).hints!;
  expect(queued[0]?.holds).toBe(holds);
  expect((await call(N, { op: "hint" })).hints).toEqual(queued);
  await call(N, { op: "ack", ids: [queued[0]!.id] });
  await deliver();
  expect((await call(N, { op: "hint" })).hints?.[0]?.holds).toBeUndefined();
  expect(h.logs.join(" ")).not.toContain(body.message.data);
});

it("routes desktop IMAP hints only to another listening install with the same opaque handle", async () => {
  const { O, N } = await shared(h, "imap-wake");
  const holds = rand();
  await listen(N, [holds]);
  const pulls = async () => (await O.share("records/pull", { kinds: ["act"], cursors: [{ holds, after: 0 }] })).body.listening;
  expect(await pulls()).toEqual([holds]);
  await call(O, { op: "arrived", holds: rand() });
  await call(N, { op: "arrived", holds });
  expect((await call(N, { op: "hint" })).hints?.[0]?.holds).toBeUndefined();
  await call(O, { op: "arrived", holds });
  expect((await call(N, { op: "hint" })).hints?.[0]?.holds).toBe(holds);
  await advance(h, O.accountId, 1000);
  await (await h.shareObject(O.accountId)).debug({ alarm: true });
  expect(await objectSql(h, O.accountId, "SELECT mail_due,delivered FROM phones")).toEqual([{ mail_due: 0, delivered: 1 }]);
  const saved = (await call(N, { op: "hint" })).hints![0]!;
  const extra = Array.from({ length: 4 }, () => rand());
  await call(N, { op: "listen", holds: [holds, ...extra] });
  for (const h of [...extra, holds]) await call(O, { op: "arrived", holds: h });
  await call(N, { op: "ack", ids: [saved.id] });
  expect((await call(N, { op: "hint" })).hints).toHaveLength(5);
  await call(N, { op: "listen", holds: [] });
  expect(await pulls()).toBeUndefined();
  expect(await objectSql(h, O.accountId, "SELECT count(*) AS n FROM mail_events")).toEqual([{ n: 0 }]);
});

it("isolates cleanup failures while retiring more than twenty leases", async () => {
  const { O } = await shared(h, "sweep");
  const routes = Array.from({ length: 23 }, () => rand());
  for (const [index, route] of routes.entries()) {
    await h.db.prepare("INSERT INTO mail_leases(route,account_id,epoch,holds,kind,expires,busy_until) VALUES(?,?,1,?,?,0,0)")
      .bind(route, O.accountId, rand(), index === 22 ? "outlook" : "gmail").run();
  }
  failDelete = routes[0]!;
  await h.scheduled();
  const remaining = await h.db.prepare("SELECT route FROM mail_leases WHERE account_id=?").bind(O.accountId).all();
  expect(remaining.results).toEqual([{ route: failDelete }]);
  failDelete = "";
});

it("retires a shared route only after the last listening phone leaves", async () => {
  const { O, N } = await shared(h, "shared-lease");
  const holds = rand();
  await listen(N, [holds]);
  await O.share("phone", { epoch: 1, target: { token: "0".repeat(64), sandbox: true } });
  await objectSql(h, O.accountId, "UPDATE phones SET token=? WHERE install=?", "b".repeat(64), O.id);
  await listen(N, [holds]);
  await call(O, { op: "listen", holds: [holds] });
  const claim = { op: "claim", kind: "outlook", holds };
  const { lease } = await call(N, claim);
  await call(N, { op: "commit", route: lease.route, subscription: "s2", expires: Date.now() + 5 * DAY });
  expect((await call(O, claim)).lease.claimed).toBe(false);
  expect((await call(N, { op: "listen", holds: [] })).removed).toEqual([]);
  expect((await call(O, claim)).lease.claimed).toBe(false);
  expect((await call(O, { op: "listen", holds: [] })).removed).toEqual([{ holds, subscription: "s2" }]);
  await h.db.prepare("UPDATE mail_leases SET busy_until=0 WHERE route=?").bind(lease.route).run();
  expect((await call(O, { op: "listen", holds: [] })).removed).toEqual([{ holds, subscription: "s2" }]);
  await call(O, { op: "retired", holds, subscription: "s2" });
  expect((await call(O, { op: "listen", holds: [] })).removed).toEqual([]);
});

it("retires an orphaned lease when a reinstall takes over the same Apple token", async () => {
  const { O, N } = await shared(h, "token-moved");
  const holds = rand();
  await listen(N, [holds]);
  const { lease } = await call(N, { op: "claim", kind: "outlook", holds });
  await call(N, { op: "commit", route: lease.route, subscription: "old", expires: Date.now() + 5 * DAY });
  await O.share("phone", { epoch: 1, target: { token: "0".repeat(64), sandbox: true } });
  expect(await h.db.prepare("SELECT expires,renew FROM mail_leases WHERE route=?").bind(lease.route).first()).toEqual({ expires: 0, renew: 2 });
  expect((await call(O, { op: "hint" })).hints).toBeUndefined();
});

it("retires a removed phone's pending claims", async () => {
  const { O, N } = await shared(h, "removed-phone");
  const holds = rand();
  await listen(N, [holds]);
  const claim = { op: "claim", holds, kind: "outlook" };
  const { lease } = await call(N, claim);
  await O.stepUp();
  expect((await O.share("devices/remove", { installId: N.id })).status).toBe(200);
  expect(await objectSql(h, O.accountId, "SELECT due FROM phones")).toEqual([]);
  // its session ended with it
  expect((await h.post(MAIL_WAKE_PATH, claim, N.auth)).status).toBe(401);
  expect(await h.db.prepare("SELECT renew,expires,owner FROM mail_leases WHERE route=?").bind(lease.route).first()).toEqual({ renew: 2, expires: 0, owner: null });
});

it("remembers a removed Graph subscription during a Pro lapse without waking the phone", async () => {
  const { N } = await shared(h, "graph-lapse");
  const holds = rand();
  const claim = { op: "claim", kind: "outlook", holds };
  await listen(N, [holds]);
  const { lease } = await call(N, claim);
  await call(N, { op: "commit", route: lease.route, subscription: "old", expires: Date.now() + 5 * DAY });
  await h.db.prepare("UPDATE subscriptions SET suspended_at=1 WHERE account_id=?").bind(N.accountId).run();
  const event = { clientState: lease.route, subscriptionId: "old", lifecycleEvent: "subscriptionRemoved" };
  expect((await h.post(GRAPH_WAKE_PATH, { value: [event] })).status).toBe(202);
  expect(await objectSql(h, N.accountId, "SELECT id FROM mail_events")).toEqual([]);
  await h.db.prepare("UPDATE subscriptions SET suspended_at=NULL WHERE account_id=?").bind(N.accountId).run();
  expect((await call(N, claim)).lease).toMatchObject({ claimed: true, subscription: null });
});

it("releases a claim immediately if the claimant opts out during provisioning while a peer still listens", async () => {
  const { O, N } = await shared(h, "claim-race");
  const holds = rand();
  await listen(O, [holds]);
  await objectSql(h, O.accountId, "UPDATE phones SET token=? WHERE install=?", "b".repeat(64), O.id);
  await listen(N, [holds]);
  const claim = { op: "claim", kind: "gmail", holds };
  provisioning = async () => { await call(N, { op: "listen", holds: [] }); };
  try {
    expect((await h.post(MAIL_WAKE_PATH, claim, N.auth)).status).toBe(403);
  } finally {
    provisioning = undefined;
  }
  expect((await call(O, claim)).lease.claimed).toBe(true);
});

const tripsOf = (res: Response) => {
  const raw = res.headers.get("x-d1-trips");
  expect(raw).not.toBeNull();
  return Number(raw);
};
const traceOf = (res: Response) => {
  const raw = res.headers.get("x-call-trace");
  expect(raw).not.toBeNull();
  return raw!.split(",").filter(Boolean);
};
const queriesOf = (res: Response) => {
  const raw = res.headers.get("x-d1-queries");
  expect(raw).not.toBeNull();
  return JSON.parse(raw!) as { sql: string; params: unknown[] }[];
};

async function signGoogle(subscription: string, messageId: string) {
  const iat = Math.floor(Date.now() / 1000);
  const text = enc({ kid: "test", alg: "RS256" }) + "." + enc({
    iss: "https://accounts.google.com", aud: "http://localhost:8789" + GOOGLE_WAKE_PATH,
    email, email_verified: true, iat, exp: iat + 3600,
  });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(text));
  return h.post(GOOGLE_WAKE_PATH, { subscription, message: { messageId } }, "Bearer " + text + "." + toBase64Url(new Uint8Array(sig)));
}

it("handles Gmail push callbacks in one D1 trip for live, lapsed and unknown leases", async () => {
  const { N } = await shared(h, "gmail-trips");
  const holds = rand();
  await listen(N, [holds]);
  const { lease } = await call(N, { op: "claim", kind: "gmail", holds });
  const subscription = lease.topic.replace("/topics/", "/subscriptions/");
  await call(N, { op: "commit", route: lease.route, subscription: null, expires: Date.now() + 6 * DAY });

  const liveRes = await signGoogle(subscription, "m-live");
  expect(liveRes.status).toBe(204);
  expect((await call(N, { op: "hint" })).hints?.[0]?.holds).toBe(holds);

  await h.db.prepare("UPDATE subscriptions SET suspended_at = 1 WHERE account_id=?").bind(N.accountId).run();
  const lapsedRes = await signGoogle(subscription, "m-lapsed");
  expect(lapsedRes.status).toBe(204);
  expect(traceOf(lapsedRes)).not.toContain("do:mail");

  const unknownSub = `projects/terno-test/subscriptions/terno-${"A".repeat(43)}`;
  const unknownRes = await signGoogle(unknownSub, "m-unknown");
  expect(unknownRes.status).toBe(204);
  expect(traceOf(unknownRes)).not.toContain("do:mail");

  expect([tripsOf(liveRes), tripsOf(lapsedRes), tripsOf(unknownRes)]).toEqual([1, 1, 1]);
});

it("handles Graph push callbacks in one D1 trip when no renewals are needed", async () => {
  // 3 routes across 2 accounts (2 leases share one account)
  const a1 = await shared(h, "graph-batch-1");
  const a2 = await shared(h, "graph-batch-2");
  const h1a = rand(), h1b = rand(), h2 = rand();
  await listen(a1.N, [h1a, h1b]);
  await listen(a2.N, [h2]);
  const r1a = (await call(a1.N, { op: "claim", kind: "outlook", holds: h1a })).lease.route;
  const r1b = (await call(a1.N, { op: "claim", kind: "outlook", holds: h1b })).lease.route;
  const r2 = (await call(a2.N, { op: "claim", kind: "outlook", holds: h2 })).lease.route;
  const exp = Date.now() + 5 * DAY;
  await call(a1.N, { op: "commit", route: r1a, subscription: "s1a", expires: exp });
  await call(a1.N, { op: "commit", route: r1b, subscription: "s1b", expires: exp });
  await call(a2.N, { op: "commit", route: r2, subscription: "s2", expires: exp });

  // Empty / unparseable batch takes 0 D1 trips
  const emptyRes = await h.post(GRAPH_WAKE_PATH, { value: [{ bad: true }] });
  expect(emptyRes.status).toBe(202);
  expect(tripsOf(emptyRes)).toBe(0);

  // Unknown route takes 1 D1 trip and wakes nothing
  const missRes = await h.post(GRAPH_WAKE_PATH, { value: [{ clientState: "B".repeat(43), subscriptionId: "s", changeType: "created", resourceData: { id: "x" } }] });
  expect(missRes.status).toBe(202);
  expect(tripsOf(missRes)).toBe(1);
  expect(traceOf(missRes)).not.toContain("do:mail");

  // 3 routes, 0 renewals -> 1 D1 trip
  const readOnlyRes = await h.post(GRAPH_WAKE_PATH, { value: [
    { clientState: r1a, subscriptionId: "s1a", changeType: "created", resourceData: { id: "msg-1a" } },
    { clientState: r1b, subscriptionId: "s1b", changeType: "created", resourceData: { id: "msg-1b" } },
    { clientState: r2, subscriptionId: "s2", changeType: "created", resourceData: { id: "msg-2" } },
  ] });
  expect(readOnlyRes.status).toBe(202);
  expect(tripsOf(readOnlyRes)).toBe(1);
  expect((await call(a1.N, { op: "hint" })).hints?.map((x) => x.holds).sort()).toEqual([h1a, h1b].sort());
  expect((await call(a2.N, { op: "hint" })).hints?.map((x) => x.holds)).toEqual([h2]);
});

it("batches Graph lifecycle renewals across five routes into two D1 trips", async () => {
  const a1 = await shared(h, "graph-renew5-1");
  const a2 = await shared(h, "graph-renew5-2");
  const h1 = [rand(), rand()], h2 = [rand(), rand(), rand()];
  await listen(a1.N, h1);
  await listen(a2.N, h2);
  const exp = Date.now() + 5 * DAY;
  const leases = await Promise.all([
    ...[0, 1].map(async (i) => {
      const route = (await call(a1.N, { op: "claim", kind: "outlook", holds: h1[i]! })).lease.route;
      await call(a1.N, { op: "commit", route, subscription: `r1-${i}`, expires: exp });
      return { route, subscription: `r1-${i}` };
    }),
    ...[0, 1, 2].map(async (i) => {
      const route = (await call(a2.N, { op: "claim", kind: "outlook", holds: h2[i]! })).lease.route;
      await call(a2.N, { op: "commit", route, subscription: `r2-${i}`, expires: exp });
      return { route, subscription: `r2-${i}` };
    }),
  ]);

  const renew5Res = await h.post(GRAPH_WAKE_PATH, { value: [
    { clientState: leases[0]!.route, subscriptionId: leases[0]!.subscription, lifecycleEvent: "reauthorizationRequired" },
    { clientState: leases[1]!.route, subscriptionId: leases[1]!.subscription, lifecycleEvent: "subscriptionRemoved" },
    { clientState: leases[2]!.route, subscriptionId: leases[2]!.subscription, lifecycleEvent: "reauthorizationRequired" },
    { clientState: leases[3]!.route, subscriptionId: leases[3]!.subscription, lifecycleEvent: "subscriptionRemoved" },
    { clientState: leases[4]!.route, subscriptionId: leases[4]!.subscription, lifecycleEvent: "reauthorizationRequired" },
  ] });
  expect(renew5Res.status).toBe(202);
  expect(tripsOf(renew5Res)).toBe(2);
  const rows = await h.db.prepare("SELECT route, renew, subscription FROM mail_leases WHERE route IN (?,?,?,?,?)")
    .bind(...leases.map((l) => l.route)).all<{ route: string; renew: number; subscription: string | null }>();
  const byRoute = new Map(rows.results.map((r) => [r.route, r]));
  expect(byRoute.get(leases[0]!.route)).toEqual({ route: leases[0]!.route, renew: 1, subscription: leases[0]!.subscription });
  expect(byRoute.get(leases[1]!.route)).toEqual({ route: leases[1]!.route, renew: 1, subscription: null });
  expect(byRoute.get(leases[2]!.route)).toEqual({ route: leases[2]!.route, renew: 1, subscription: leases[2]!.subscription });
  expect(byRoute.get(leases[3]!.route)).toEqual({ route: leases[3]!.route, renew: 1, subscription: null });
  expect(byRoute.get(leases[4]!.route)).toEqual({ route: leases[4]!.route, renew: 1, subscription: leases[4]!.subscription });
});

it("commits batched Graph renewals for live and lapsed accounts before waking only the live DO", async () => {
  const live = await shared(h, "graph-order-live");
  const lapsed = await shared(h, "graph-order-lapsed");
  const hLive = rand(), hLapsed = rand();
  await listen(live.N, [hLive]);
  await listen(lapsed.N, [hLapsed]);
  const rLive = (await call(live.N, { op: "claim", kind: "outlook", holds: hLive })).lease.route;
  const rLapsed = (await call(lapsed.N, { op: "claim", kind: "outlook", holds: hLapsed })).lease.route;
  const exp = Date.now() + 5 * DAY;
  await call(live.N, { op: "commit", route: rLive, subscription: "s-live", expires: exp });
  await call(lapsed.N, { op: "commit", route: rLapsed, subscription: "s-lapsed", expires: exp });
  await h.db.prepare("UPDATE subscriptions SET suspended_at = 1 WHERE account_id=?").bind(lapsed.N.accountId).run();

  const res = await h.post(GRAPH_WAKE_PATH, { value: [
    { clientState: rLive, subscriptionId: "s-live", lifecycleEvent: "reauthorizationRequired" },
    { clientState: rLapsed, subscriptionId: "s-lapsed", lifecycleEvent: "subscriptionRemoved" },
  ] });
  expect(res.status).toBe(202);
  expect(tripsOf(res)).toBe(2);
  expect(traceOf(res)).toEqual(["db:batch:read", "db:batch:update", "do:mail"]);

  expect(await h.db.prepare("SELECT renew, subscription FROM mail_leases WHERE route=?").bind(rLive).first())
    .toEqual({ renew: 1, subscription: "s-live" });
  expect(await h.db.prepare("SELECT renew, subscription FROM mail_leases WHERE route=?").bind(rLapsed).first())
    .toEqual({ renew: 1, subscription: null });
  const hint = await call(live.N, { op: "hint" });
  expect(hint.renew).toBe(true);
  expect(hint.hints?.map((x) => x.holds)).toEqual([hLive]);
  expect(await objectSql(h, lapsed.N.accountId, "SELECT id FROM mail_events")).toEqual([]);
});

it("still wakes later Graph chunks after a first-chunk DO failure when subscriptions were cleared", async () => {
  const accounts = await Promise.all(Array.from({ length: 7 }, (_, i) => shared(h, `graph-partial-${i}`)));
  const exp = Date.now() + 5 * DAY;
  const items = await Promise.all(accounts.map(async ({ N }, i) => {
    const holds = rand();
    await listen(N, [holds]);
    const route = (await call(N, { op: "claim", kind: "outlook", holds })).lease.route;
    const subscription = `sub-partial-${i}`;
    await call(N, { op: "commit", route, subscription, expires: exp });
    return { N, holds, route, subscription };
  }));
  // Match SQLite's primary-key route order so items[6] is deterministically in chunk 2.
  items.sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));

  const res = await h.post(
    GRAPH_WAKE_PATH,
    { value: items.map((x) => ({ clientState: x.route, subscriptionId: x.subscription, lifecycleEvent: "subscriptionRemoved" })) },
    undefined,
    { "x-fail-mail-once": "1" },
  );
  expect(res.status).toBe(500);
  expect(tripsOf(res)).toBe(2);

  // Every route had its renewal recorded, and all 6 non-failing routes (including the 7th in chunk 2) were woken.
  for (const item of items) {
    expect(await h.db.prepare("SELECT renew, subscription FROM mail_leases WHERE route=?").bind(item.route).first())
      .toEqual({ renew: 1, subscription: null });
  }
  const delivered = await Promise.all(items.map(async (item) => (await call(item.N, { op: "hint" })).hints?.map((x) => x.holds) ?? []));
  expect(delivered.filter((holds, i) => holds.includes(items[i]!.holds))).toHaveLength(6);
  // Specifically verify chunk 2's 7th route received its wake despite chunk 1's failure.
  expect(delivered[6]).toEqual([items[6]!.holds]);
});

it("uses indexes on mail_leases and subscriptions for the actual batched webhook SQL on an analyzed database", async () => {
  // Capture the exact read SQL executed by the real Gmail and Graph handlers.
  const gmailRes = await signGoogle(`projects/terno-test/subscriptions/terno-${"C".repeat(43)}`, "m-plan");
  expect(gmailRes.status).toBe(204);
  const graphRes = await h.post(GRAPH_WAKE_PATH, {
    value: [
      { clientState: "D".repeat(43), subscriptionId: "s1", changeType: "created", resourceData: { id: "x1" } },
      { clientState: "E".repeat(43), subscriptionId: "s2", changeType: "created", resourceData: { id: "x2" } },
    ],
  });
  expect(graphRes.status).toBe(202);
  const gmailQueries = queriesOf(gmailRes);
  const graphQueries = queriesOf(graphRes);
  expect(gmailQueries).toHaveLength(2);
  expect(graphQueries).toHaveLength(2);

  // Seed 100 live accounts/subscriptions/leases and ANALYZE so SQLite's planner sees realistic cardinality.
  const now = Date.now();
  const seed = Array.from({ length: 100 }, (_, i) => {
    const acc = `plan-acc-${i}`;
    return [
      h.db.prepare("INSERT INTO accounts(id,email,created_at) VALUES(?,?,?)").bind(acc, `${acc}@example.com`, now),
      h.db.prepare("INSERT INTO subscriptions(id,account_id,status,creem_updated_at,eligible_until,synced_at) VALUES(?,?,?,?,?,?)")
        .bind(`plan-sub-${i}`, acc, "active", now, now + DAY, now),
      h.db.prepare("INSERT INTO mail_leases(route,account_id,epoch,holds,kind,subscription,expires,busy_until,renew) VALUES(?,?,1,?,?,?,?,0,0)")
        .bind("P".repeat(40) + String(i).padStart(3, "0"), acc, `plan-h-${i}`, "outlook", `plan-s-${i}`, now + DAY),
    ];
  }).flat();
  await h.db.batch(seed);
  await h.db.prepare("ANALYZE").run();

  const explain = async (q: { sql: string; params: unknown[] }) =>
    (await h.db.prepare(`EXPLAIN QUERY PLAN ${q.sql}`).bind(...q.params).all<{ detail: string }>()).results.map((r) => r.detail).join("\n");

  const [gmailLease, gmailSubs] = await Promise.all(gmailQueries.map(explain));
  const [graphLease, graphSubs] = await Promise.all(graphQueries.map(explain));

  for (const plan of [gmailLease!, gmailSubs!, graphLease!, graphSubs!]) {
    expect(plan).not.toMatch(/\bSCAN (mail_leases|subscriptions)\b/);
    expect(plan).not.toContain("mail_leases_expiry");
  }
  expect(gmailLease).toContain("SEARCH mail_leases USING INDEX sqlite_autoindex_mail_leases_1");
  expect(gmailSubs).toContain("SEARCH subscriptions USING INDEX subscriptions_account");
  expect(gmailSubs).toContain("SEARCH mail_leases USING INDEX sqlite_autoindex_mail_leases_1");
  expect(graphLease).toContain("SEARCH mail_leases USING INDEX sqlite_autoindex_mail_leases_1");
  expect(graphSubs).toContain("SEARCH subscriptions USING INDEX subscriptions_account");
  expect(graphSubs).toContain("SEARCH mail_leases USING INDEX sqlite_autoindex_mail_leases_1");
});
