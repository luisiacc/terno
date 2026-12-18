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
  h = await startWorker({ vars: {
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

it("retires the surviving phone and pending claims when its last peer leaves", async () => {
  const { O, N } = await shared(h, "last-peer");
  const holds = rand();
  const page = async () => (await N.share("records/pull", { kinds: ["act"], cursors: [{ holds, after: 0 }] })).body;
  expect((await page()).pushEligible).toBe(true);
  await listen(N, [holds]);
  const claim = { op: "claim", holds, kind: "outlook" };
  const { lease } = await call(N, claim);
  await call(O, { op: "arrived", holds });
  await N.stepUp();
  expect((await N.share("devices/remove", { installId: O.id })).status).toBe(200);
  expect(await objectSql(h, N.accountId, "SELECT due FROM phones")).toEqual([]);
  expect((await page()).pushEligible).toBe(false);
  expect((await N.share("phone", { epoch: 1, target: { token: "0".repeat(64), sandbox: true } })).status).toBe(403);
  expect((await h.post(MAIL_WAKE_PATH, claim, N.auth)).status).toBe(403);
  expect((await h.post(MAIL_WAKE_PATH, { op: "arrived", holds }, N.auth)).status).toBe(403);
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
