import { afterAll, beforeAll, expect, it } from "vitest";
import { GRAPH_WAKE_PATH, GOOGLE_WAKE_PATH, MAIL_WAKE_PATH, toBase64Url } from "@terno/cloud-protocol";
import { startWorker, type Harness } from "./harness";
import { DAY, objectSql, rand, shared, type Device } from "./share-kit";

let h: Harness;
let keys: CryptoKeyPair;
const calls: string[] = [];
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
    calls.push(req.method + " " + url.pathname);
    if (url.pathname === "/token") return Response.json({ access_token: "fake", expires_in: 3600 });
    return Response.json({});
  } });
});
afterAll(() => h.dispose());

const call = async (who: Device, input: object) => {
  const response = await h.post(MAIL_WAKE_PATH, input, who.auth);
  if (!response.ok) throw new Error("mail request: " + response.status);
  return await response.json() as { lease: { route: string; claimed: boolean; topic: string }; hint?: string; removed?: unknown[] };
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
  const hint = async () => (await call(N, { op: "hint" })).hint;
  await send({ clientState: rand() });
  await send({ subscriptionId: "other" });
  expect(await hint()).toBeUndefined();
  expect((await send()).status).toBe(202);
  expect(await hint()).toBe(holds);
  await send();
  expect(await hint()).toBeUndefined();
  await send({ lifecycleEvent: "missed" });
  expect(await hint()).toBe(holds);
  await send({ lifecycleEvent: "subscriptionRemoved" });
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
  expect((await deliver()).status).toBe(204);
  expect((await call(N, { op: "hint" })).hint).toBe(holds);
  await deliver();
  expect((await call(N, { op: "hint" })).hint).toBeUndefined();
  expect(h.logs.join(" ")).not.toContain(body.message.data);
});

it("routes desktop IMAP hints only to another listening install with the same opaque handle", async () => {
  const { O, N } = await shared(h, "imap-wake");
  const holds = rand();
  await listen(N, [holds]);
  await call(O, { op: "arrived", holds: rand() });
  await call(N, { op: "arrived", holds });
  expect((await call(N, { op: "hint" })).hint).toBeUndefined();
  await call(O, { op: "arrived", holds });
  expect((await call(N, { op: "hint" })).hint).toBe(holds);
  expect(await objectSql(h, O.accountId, "SELECT count(*) AS n FROM mail_events")).toEqual([{ n: 0 }]);
});
