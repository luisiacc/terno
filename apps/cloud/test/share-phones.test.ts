import { afterAll, beforeAll, expect, it } from "vitest";
import { fromBase64Url } from "@terno/cloud-protocol";
import { deliver } from "../src/apple/push";
import { startWorker, type Harness } from "./harness";
import { advance, alarmOf, another, DAY, objectSql, record, shared } from "./share-kit";

let h: Harness;
const target = { token: "0".repeat(64), sandbox: true };
beforeAll(async () => { h = await startWorker(); });
afterAll(() => h.dispose());

it("wakes a different paired phone only for committed decisions and keeps one trailing wake", async () => {
  const { O, N, keys, email } = await shared(h, "phone");
  const other = await another(h, O, email);
  const register = { target, epoch: 1 };
  expect((await other.share("phone", register)).status).toBe(403);
  expect((await N.share("phone", { ...register, epoch: 2 })).status).toBe(403);
  expect((await N.share("phone", { ...register, install: O.id })).status).toBe(400);
  expect((await N.share("phone", register)).body).toEqual({ registered: true, delivered: false });
  const daily = await alarmOf(h, O.accountId);
  const rows = () => objectSql(h, O.accountId, "SELECT due,next,delivered FROM phones");
  await N.share("records/push", { epoch: 1, records: [record({ kind: "act" })] }, { keys });
  await O.share("records/push", { epoch: 1, records: [record()] }, { keys });
  expect((await rows())[0]?.due).toBeNull();
  const change = record({ kind: "act" });
  const write = (r: ReturnType<typeof record>) => O.share("records/push", { epoch: 1, records: [r] }, { keys });
  await write(change);
  expect((await alarmOf(h, O.accountId)).alarmAt!).toBeLessThan(daily.alarmAt!);
  const fire = async (ms: number) => {
    await advance(h, O.accountId, ms);
    await (await h.shareObject(O.accountId)).debug({ alarm: true });
  };
  await fire(1000);
  expect((await N.share("phone", { status: true })).body.delivered).toBe(true);
  await write(change);
  expect((await rows())[0]?.due).toBeNull();
  await write(record({ kind: "needsYou" }));
  await write(record({ kind: "reminder" }));
  const [row] = await rows();
  expect(row!.due).toBe(row!.next);
  await fire(20 * 60_000);
  expect((await rows())[0]?.due).toBeNull();
  await write(record({ kind: "act" }));
  await h.db.prepare("UPDATE sessions SET revoked_at = ? WHERE install_id = ?").bind(Date.now(), N.id).run();
  await fire(20 * 60_000);
  expect(await rows()).toEqual([]);
  expect(h.logs.join(" ")).not.toContain(target.token);
});

it("transfers a token within an account and withdraws it even after another sign-in", async () => {
  const { O, N, keys } = await shared(h, "phone-transfer");
  const register = { target, epoch: 1 };
  await N.share("phone", register);
  await objectSql(h, O.accountId, "UPDATE phones SET next=?", Date.now() + DAY);
  await O.share("records/push", { epoch: 1, records: [record({ kind: "act" })] }, { keys });
  const rows = () => objectSql(h, O.accountId, "SELECT install,generation,due FROM phones");
  const [before] = await rows();
  await N.share("phone", register);
  expect((await rows())[0]).toEqual(before);
  expect((await O.share("phone", register)).body.registered).toBe(true);
  expect(await rows()).toMatchObject([{ install: O.id, due: before!.due }]);
  await objectSql(h, O.accountId, "UPDATE phones SET session='previous'");
  await O.share("phone", { target: null, epoch: 1 });
  expect(await rows()).toEqual([]);
});

it("withdraws destinations on disable, expiry, removal and a lapse of Pro", async () => {
  const { O, N, keys } = await shared(h, "phone-off");
  const register = () => N.share("phone", { target, epoch: 1 });
  const rows = () => objectSql(h, O.accountId, "SELECT install FROM phones");
  await register();
  await N.share("phone", { target: null, epoch: 1 });
  expect(await rows()).toEqual([]);
  await register();
  await advance(h, O.accountId, 31 * DAY);
  const obj = await h.shareObject(O.accountId);
  await obj.debug({ alarm: true });
  expect(await rows()).toEqual([]);
  await advance(h, O.accountId, -31 * DAY);
  await register();
  await O.share("records/push", { epoch: 1, records: [record({ kind: "act" })] }, { keys });
  await h.db.prepare("UPDATE subscriptions SET suspended_at = 1 WHERE account_id = ?").bind(O.accountId).run();
  await advance(h, O.accountId, 1000);
  await obj.debug({ alarm: true });
  expect(await rows()).toEqual([]);
  await h.db.prepare("UPDATE subscriptions SET suspended_at = NULL WHERE account_id = ?").bind(O.accountId).run();
  expect((await register()).body.registered).toBe(true);
  await O.stepUp();
  await O.share("devices/remove", { installId: N.id });
  expect(await rows()).toEqual([]);
});

it("signs the Apple request with ES256, sends a collapsed silent wake and distinguishes invalid tokens and retries", async () => {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const env = { ENVIRONMENT: "staging", APNS_KEY_ID: "TEST", APNS_PRIVATE_KEY: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64") };
  const dest = { token: "ab".repeat(32), sandbox: true };
  await expect(deliver({ ...env, APNS_PRIVATE_KEY: "invalid" }, dest, () => true, async () => new Response())).rejects.toThrow();
  const send = async (status: number) => deliver(env, dest, () => true, async (url, init) => {
    expect(url).toBe("https://api.sandbox.push.apple.com/3/device/" + dest.token);
    expect(init?.redirect).toBe("manual");
    const headers = new Headers(init?.headers);
    expect(headers.get("apns-push-type")).toBe("background");
    expect(headers.get("apns-priority")).toBe("5");
    expect(headers.get("apns-topic")).toBe("dev.terno.mobile");
    expect(headers.get("apns-collapse-id")).toBe("terno-sync");
    expect(JSON.parse(String(init?.body))).toEqual({ aps: { "content-available": 1 }, terno: "sync" });
    const [header, claims, sig] = headers.get("authorization")!.slice(7).split(".");
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, keys.publicKey, new Uint8Array(fromBase64Url(sig!)!), new TextEncoder().encode(header + "." + claims))).toBe(true);
    return new Response("{}", { status });
  });
  expect(await send(200)).toBe("accepted");
  expect(await send(410)).toBe("expired");
  expect(await send(429)).toBe("retry");
  expect(await send(500)).toBe("retry");
  expect(await send(403)).toBe("refused");
});
