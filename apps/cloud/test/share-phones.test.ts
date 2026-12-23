import { cleanup } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { fromBase64Url, MAIL_WAKE_PATH, toBase64Url } from "@terno/cloud-protocol";
import { deriveShareKeys, newRoot } from "@terno/sync";
import { deliver } from "../src/apple/push";
import { proAccount, startWorker, type Harness } from "./harness";
import { advance, alarmOf, another, askJoin, DAY, Device, email, objectSql, rand, record, shared } from "./share-kit";
import { cloudMac, pair, settle } from "./share-macs";

let h: Harness;
const target = { token: "0".repeat(64), sandbox: true };
beforeAll(async () => { h = await startWorker(); });
afterEach(cleanup);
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
  // one wake spent of three: the next may go at once (plan 540's bucket, tested below)
  expect(row!.due).toBeLessThan(row!.next);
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

/** Plan 540: a phone that is somebody's only device. No sharing was ever set up, so there is no object and no epoch. */
const alone = { target, epoch: 0 };
const phones = (accountId: string) => objectSql(h, accountId, "SELECT install,epoch,mail,hint FROM phones");
const leases = async (accountId: string) =>
  (await h.db.prepare("SELECT epoch,holds,renew FROM mail_leases WHERE account_id=? ORDER BY epoch,renew").bind(accountId).all()).results;
const wakes = (who: Device, body: object) => h.post(MAIL_WAKE_PATH, body, who.auth);
async function solo(tag: string) {
  const address = email(tag);
  const pro = await proAccount(h, address);
  return { P: new Device(h, pro.ins, pro.session, pro.accountId), address };
}
async function lease(who: Device, holds: string) {
  expect((await wakes(who, { op: "listen", holds: [holds] })).status).toBe(200);
  const { lease } = await (await wakes(who, { op: "claim", kind: "outlook", holds })).json() as { lease: { route: string } };
  expect((await wakes(who, { op: "commit", route: lease.route, subscription: "s-" + holds, expires: Date.now() + 5 * DAY })).status).toBe(200);
}

it("plan 540: registers, listens and wakes for the only device of a first purchase, and lets it go when Pro ends", async () => {
  const { P } = await solo("alone");
  expect((await P.share("phone", { status: true })).status).toBe(410);
  // withdrawing where nothing was ever set up makes nothing
  expect((await P.share("phone", { ...alone, target: null })).status).toBe(410);
  expect((await P.share("phone", { target, epoch: 1 })).status).toBe(403);
  expect((await P.share("phone", alone)).body).toEqual({ registered: true, delivered: false });
  expect((await P.share("phone", alone)).body.registered).toBe(true);
  const holds = rand();
  await lease(P, holds);
  const obj = await h.shareObject(P.accountId);
  await obj.mail(0, holds, ["first"]);
  await advance(h, P.accountId, 1000);
  await obj.debug({ alarm: true });
  expect((await P.share("phone", { status: true })).body.delivered).toBe(true);
  const { hints } = await (await wakes(P, { op: "hint" })).json() as { hints: { holds: string }[] };
  expect(hints.map((x) => x.holds)).toEqual([holds]);
  await obj.debug({ alarm: true });
  expect(await phones(P.accountId)).toHaveLength(1);
  await h.db.prepare("UPDATE subscriptions SET suspended_at = 1 WHERE account_id = ?").bind(P.accountId).run();
  expect((await P.share("phone", alone)).status).toBe(403);
  await obj.mail(0, holds, ["second"]);
  await advance(h, P.accountId, 1000);
  await obj.debug({ alarm: true });
  expect(await phones(P.accountId)).toEqual([]);
  expect(await leases(P.accountId)).toMatchObject([{ renew: 2 }]);
});

it("plan 540: the newest phone alone replaces the last, whose leases end", async () => {
  const { P, address } = await solo("alone-two");
  await P.share("phone", alone);
  const first = rand();
  await lease(P, first);
  const Q = await another(h, P, address);
  await Q.share("phone", { target: { token: "ab".repeat(32), sandbox: true }, epoch: 0 });
  expect(await phones(P.accountId)).toEqual([{ install: P.id, epoch: 0, mail: JSON.stringify([first]), hint: null }]);
  await Q.share("phone", alone);
  expect(await phones(P.accountId)).toEqual([{ install: Q.id, epoch: 0, mail: "[]", hint: null }]);
  expect(await leases(P.accountId)).toMatchObject([{ holds: first, renew: 2 }]);
  expect((await wakes(P, { op: "listen", holds: [first] })).status).toBe(403);
});

it("plan 540: setting devices up ends the phone's registration alone; it comes back as a member, and an outsider doesn't", async () => {
  const { P, address } = await solo("alone-pairs");
  await P.share("phone", alone);
  const before = rand();
  await lease(P, before);
  await (await h.shareObject(P.accountId)).mail(0, before, ["waiting"]);
  const mac = await another(h, P, address);
  const keys = await deriveShareKeys(newRoot());
  const join = await askJoin(mac);
  expect((await P.share("bootstrap", { joinId: join.joinId, proof: join.proof, verifyKey: toBase64Url(keys.verifyKey) }, { keys })).status).toBe(200);
  // the same address and session; its handles, its hints and its leases are gone
  expect(await phones(P.accountId)).toEqual([]);
  expect(await leases(P.accountId)).toMatchObject([{ epoch: 0, renew: 2 }]);
  // a renewal that was on its way, and a late change notice
  expect((await P.share("phone", alone)).status).toBe(403);
  expect(await (await h.shareObject(P.accountId)).mail(0, before, ["late"])).toBe(false);
  expect((await mac.share("phone", { target, epoch: 1 })).status).toBe(403);
  expect((await P.share("phone", { target, epoch: 1 })).body.registered).toBe(true);
  expect(await phones(P.accountId)).toEqual([{ install: P.id, epoch: 1, mail: "[]", hint: null }]);
  const shared = rand();
  await lease(P, shared);
  expect(await leases(P.accountId)).toMatchObject([{ epoch: 0, renew: 2 }, { epoch: 1, renew: 0 }]);
  // its mailboxes from before it paired, sent then and arriving now (Codex review 5)
  expect((await wakes(P, { op: "listen", epoch: 0, holds: [before] })).status).toBe(403);
  expect(await phones(P.accountId)).toMatchObject([{ mail: JSON.stringify([shared]) }]);
  expect(await leases(P.accountId)).toMatchObject([{ epoch: 0, renew: 2 }, { epoch: 1, renew: 0 }]);
  expect((await wakes(P, { op: "listen", epoch: 1, holds: [shared] })).status).toBe(200);
});

it("plan 540, both halves: the app's phone registers alone, then again under the shared handles once a Mac joins", { timeout: 15_000 }, async () => {
  const address = email("alone-joins");
  const phone = { mailPush: async () => true, watchPhone: (tell: (t: typeof target) => void) => (tell(target), () => {}) };
  const P = await cloudMac(h, { email: address, name: "Phone", store: "sqlite", first: true, phone });
  await vi.waitFor(() => expect(P.devices.phoneRegistered).toBe(true));
  const gmail = { kind: "gmail", email: address };
  const own = P.devices.mailAccess(true)!.engine.mailHandle(gmail);
  await lease(new Device(h, P.ins, P.session!, P.accountId), own);
  const mac = await cloudMac(h, { email: address, name: "Studio", store: "sqlite" });
  await pair(P, mac);
  await settle(() => P.devices.mailAccess(true) !== null, () => P.last());
  expect(await phones(P.accountId)).toEqual([{ install: P.id, epoch: 1, mail: "[]", hint: null }]);
  const handle = P.devices.mailAccess(true)!.engine.mailHandle(gmail);
  expect(handle).not.toBe(own);
  expect(handle).toBe(mac.devices.records()!.mailHandle(gmail));
  expect(await leases(P.accountId)).toMatchObject([{ epoch: 0, holds: own, renew: 2 }]);
});

it("plan 540: removing the last Mac keeps the phone, its mailboxes and its wakes", async () => {
  const { O, N } = await shared(h, "last-mac");
  await N.share("phone", { target, epoch: 1 });
  const holds = rand();
  await lease(N, holds);
  await N.stepUp();
  expect((await N.share("devices/remove", { installId: O.id })).status).toBe(200);
  const obj = await h.shareObject(N.accountId);
  await obj.mail(1, holds, ["after"]);
  await advance(h, N.accountId, 1000);
  await obj.debug({ alarm: true });
  expect((await N.share("phone", { status: true })).body).toEqual({ registered: true, delivered: true });
  expect(await leases(N.accountId)).toMatchObject([{ holds, renew: 0 }]);
  expect((await N.share("records/pull", { kinds: ["act"], cursors: [{ holds, after: 0 }] })).body.pushEligible).toBe(true);
});

it("plan 540: three wakes at once and one back every 20 minutes; decisions alone always leave one for mail", async () => {
  const { O, N, keys } = await shared(h, "bucket");
  await N.share("phone", { target, epoch: 1 });
  const holds = rand();
  await wakes(N, { op: "listen", holds: [holds] });
  const obj = await h.shareObject(O.accountId);
  let n = 0;
  const mail = () => obj.mail(1, holds, ["m" + n++]);
  const decide = () => O.share("records/push", { epoch: 1, records: [record({ kind: "act" })] }, { keys });
  const MIN = 60_000;
  /** the wake asked for goes within the second */
  const goes = async () => {
    await advance(h, O.accountId, 1000);
    await obj.debug({ alarm: true });
    return (await objectSql(h, O.accountId, "SELECT due FROM phones"))[0]!.due === null;
  };
  await decide();
  expect(await goes()).toBe(true);
  await decide();
  expect(await goes()).toBe(true);
  // the third is mail's: a decision waits, and mail takes it along
  await decide();
  expect(await goes()).toBe(false);
  await mail();
  expect(await goes()).toBe(true);
  await mail();
  expect(await goes()).toBe(false);
  await advance(h, O.accountId, 19 * MIN);
  expect(await goes()).toBe(false);
  await advance(h, O.accountId, MIN);
  expect(await goes()).toBe(true);
  // mail fetched before its wake went spends none; a decision waiting beside it still goes, in its own time (Codex review 11)
  const due = async () => (await objectSql(h, O.accountId, "SELECT due FROM phones"))[0]!.due as number | null;
  const fetched = async () => wakes(N, { op: "ack", ids: ((await (await wakes(N, { op: "hint" })).json()) as { hints: { id: string }[] }).hints.map((x) => x.id) });
  await mail();
  expect(await due()).not.toBeNull();
  await fetched();
  expect(await due()).toBeNull();
  await mail();
  await decide();
  const forMail = (await due())!;
  await fetched();
  expect(await due()).toBeGreaterThan(forMail);
  // a decision's wake that failed is tried again, whatever mail fetched meanwhile no longer needs (second Codex review 8)
  await advance(h, O.accountId, 5 * 60 * MIN);
  await obj.debug({ alarm: true });
  await decide();
  await h.db.prepare("ALTER TABLE subscriptions RENAME TO away").run();
  await advance(h, O.accountId, 1000);
  await obj.debug({ alarm: true });
  await h.db.prepare("ALTER TABLE away RENAME TO subscriptions").run();
  expect(await due()).not.toBeNull();
  await mail();
  await fetched();
  expect(await due()).not.toBeNull();
  await advance(h, O.accountId, 5 * MIN);
  expect(await goes()).toBe(true);
  // one that went leaves nothing to try again
  await mail();
  await fetched();
  expect(await due()).toBeNull();
  // an hour's quiet fills it, and no further
  await advance(h, O.accountId, 5 * 60 * MIN);
  const sent = [];
  for (let i = 0; i < 4; i++) { await mail(); sent.push(await goes()); }
  expect(sent).toEqual([true, true, true, false]);
});
