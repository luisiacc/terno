/** Plan 540 stage 3: a device that is awake alerts the person's phone, with words only the phone can read. */
import { cleanup } from "@terno/backend/sync-testing";
import { ALERT_TTL_MS, ALERTS_PER_HOUR, NOTICE_SEALED_BYTES } from "@terno/cloud-protocol";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { deliver } from "../src/apple/push";
import { startWorker, type Harness } from "./harness";
import { advance, another, DAY, HOUR, objectSql, rand, shared, type Device } from "./share-kit";

let h: Harness;
const target = { token: "0".repeat(64), sandbox: true };
beforeAll(async () => { h = await startWorker(); });
afterEach(cleanup);
afterAll(() => h.dispose());

const box = rand();
const notice = (to: Device, o: object = {}) => ({ epoch: 1, to: to.id, holds: box, id: rand(), ct: rand(NOTICE_SEALED_BYTES), ...o });
const pull = async (who: Device, holds = [box]) => (await who.share("records/pull", { kinds: ["act"], cursors: holds.map((h) => ({ holds: h, after: 0 })) })).body;

it("sends one alert per notice, to a phone that wants that mailbox, whoever finds the mail, and keeps no word of it", async () => {
  const { O, N, keys } = await shared(h, "alert");
  const say = async (body: object, who = O) => (await who.share("alert", body, { keys })).body.state;
  // not registered, then registered without wanting any
  expect(await say(notice(N))).toBe("unwanted");
  await N.share("phone", { target, epoch: 1 });
  expect(await say(notice(N))).toBe("unwanted");
  expect((await pull(O)).alerting).toBeUndefined();

  const seq = (await pull(O)).seq;
  await N.share("phone", { target, epoch: 1, alerts: [box] });
  // the other devices hear it at once, for the mailboxes they hold; the phone itself never
  const heard = await pull(O, [box, rand()]);
  expect(heard.seq).toBeGreaterThan(seq);
  expect(heard.alerting).toEqual([{ install: N.id, holds: [box] }]);
  expect((await pull(O, [rand()])).alerting).toBeUndefined();
  expect((await pull(N)).alerting).toBeUndefined();

  const one = notice(N);
  expect(await say(one)).toBe("sent");
  expect(await say({ ...one, ct: rand(NOTICE_SEALED_BYTES) })).toBe("said");
  expect(await say(notice(N, { holds: rand() }))).toBe("unwanted");
  expect(await say(notice(N), N)).toBe("unwanted");
  expect(await say(notice(O))).toBe("unwanted");
  const stored = JSON.stringify([await objectSql(h, O.accountId, "SELECT * FROM notices"), await objectSql(h, O.accountId, "SELECT * FROM phones"), await objectSql(h, O.accountId, "SELECT * FROM meta")]);
  expect(stored).toContain(one.id);
  expect(stored).not.toContain(one.ct);

  // what the phone said by itself isn't said again
  const own = notice(N);
  await N.share("phone", { said: [own.id] });
  expect(await say(own)).toBe("said");

  // switched off on the phone: nothing is sent, and the others hear it
  await N.share("phone", { target, epoch: 1, alerts: [] });
  expect(await say(notice(N))).toBe("unwanted");
  expect((await pull(O)).alerting).toBeUndefined();
});

it("takes only a signed request of a member in this epoch, of the exact size, with Pro", async () => {
  const { O, N, keys, email } = await shared(h, "alert-who");
  await N.share("phone", { target, epoch: 1, alerts: [box] });
  const stranger = await another(h, O, email);
  expect((await stranger.share("alert", notice(N), { keys })).status).toBe(403);
  expect((await O.share("alert", notice(N))).status).toBe(403);
  expect((await O.share("alert", notice(N, { epoch: 2 }), { keys })).status).toBe(403);
  expect((await O.share("alert", notice(N, { ct: rand(NOTICE_SEALED_BYTES - 3) }), { keys })).status).toBe(400);
  expect((await O.share("alert", notice(N, { subject: "Lunch" }), { keys })).status).toBe(400);
  await h.db.prepare("UPDATE subscriptions SET suspended_at = 1 WHERE account_id = ?").bind(O.accountId).run();
  expect((await O.share("alert", notice(N), { keys })).status).toBe(403);
  expect(await objectSql(h, O.accountId, "SELECT * FROM notices")).toEqual([]);
});

it("stops at the hour's limit, forgets a notice after a day, and lets go of a phone that signed out", async () => {
  const { O, N, keys } = await shared(h, "alert-limit");
  await N.share("phone", { target, epoch: 1, alerts: [box] });
  const say = async (body: object) => (await O.share("alert", body, { keys })).body.state;
  const first = notice(N);
  expect(await say(first)).toBe("sent");
  await objectSql(h, O.accountId, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${ALERTS_PER_HOUR - 1}) INSERT INTO notices SELECT 'n'||i, ?, ?, 1 FROM n`, N.id, Date.now());
  expect(await say(notice(N))).toBe("limited");
  // the phone saying it had one too doesn't make room for another (second Codex review 7)
  await N.share("phone", { said: [first.id] });
  expect(await say(notice(N))).toBe("limited");
  await advance(h, O.accountId, HOUR + 1000);
  expect(await say(notice(N))).toBe("sent");
  await advance(h, O.accountId, DAY);
  await (await h.shareObject(O.accountId)).debug({ alarm: true });
  expect(await objectSql(h, O.accountId, "SELECT * FROM notices")).toEqual([]);
  await h.db.prepare("UPDATE sessions SET revoked_at = ? WHERE install_id = ?").bind(Date.now(), N.id).run();
  expect(await say(notice(N))).toBe("failed");
  expect(await objectSql(h, O.accountId, "SELECT install FROM phones")).toEqual([]);
  // nothing was shown, so it isn't counted as said
  expect(await objectSql(h, O.accountId, "SELECT id FROM notices")).toEqual([]);
});

it("Apple gets a generic line in the phone's language, the notice's id and the sealed bytes, nothing else", async () => {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const env = { ENVIRONMENT: "staging", APNS_KEY_ID: "ALERT", APNS_PRIVATE_KEY: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64") };
  const alert = { id: rand(), epoch: 3, ct: rand(NOTICE_SEALED_BYTES) };
  const at = Date.now();
  expect(await deliver(env, { token: "ab".repeat(32), sandbox: false }, () => true, async (url, init) => {
    expect(url).toBe("https://api.push.apple.com/3/device/" + "ab".repeat(32));
    const headers = new Headers(init?.headers);
    expect([headers.get("apns-push-type"), headers.get("apns-priority"), headers.get("apns-collapse-id")]).toEqual(["alert", "10", alert.id]);
    const ttl = Number(headers.get("apns-expiration")) * 1000 - at;
    expect(Math.abs(ttl - ALERT_TTL_MS)).toBeLessThan(5000);
    const body = String(init?.body);
    expect(JSON.parse(body)).toEqual({ aps: { alert: { "loc-key": "notice.generic" }, sound: "default", "mutable-content": 1 }, terno: "alert", ...alert });
    expect(body.length).toBeLessThan(4096);
    return new Response("{}");
  }, alert)).toBe("accepted");
});
