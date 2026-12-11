/**
 * Plan 320 (owner, 2026-12-08): Pro from the connected account itself, through the real Worker (Miniflare) with the
 * providers' keys given in the environment. Codex's critique of the design: only this install's own sign-in (its nonce,
 * once), only Terno's client, only an address the provider hosts the mailbox of; a session only where it has Pro, and
 * nothing kept otherwise.
 */
import { providerSignInResponse } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error the scripts are plain JavaScript
import { phoneOAuth, providerAudiences } from "../scripts/environments.mjs";
import { install, proAccount, startWorker, type Harness, type Install } from "./harness";

const CONSUMER = "9188040d-6c67-4c5b-b112-36a304b66dad";
const WORK = "72f988bf-86f1-41af-91ab-2d7cd011db47";
const enc = (o: unknown) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

let h: Harness;
let google: CryptoKeyPair;
let microsoft: CryptoKeyPair;
let stranger: CryptoKeyPair;
const gen = () => crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;

beforeAll(async () => {
  [google, microsoft, stranger] = await Promise.all([gen(), gen(), gen()]);
  const pub = async (k: CryptoKeyPair, kid: string, extra: object = {}) => ({ ...(await crypto.subtle.exportKey("jwk", k.publicKey)), kid, use: "sig", ...extra });
  const jwks = {
    google: { keys: [await pub(google, "g1")] },
    microsoft: { keys: [await pub(microsoft, "m1", { issuer: "https://login.microsoftonline.com/{tenantid}/v2.0" }), await pub(microsoft, "m-work", { issuer: `https://login.microsoftonline.com/${WORK}/v2.0` })] },
  };
  // production's audiences as the deploy sets them: the desktop's clients (stand-in ids for .env's) and the phone's own
  const audiences = providerAudiences("production", { TERNO_GOOGLE_DESKTOP_ID: "g-desktop", TERNO_GOOGLE_DESKTOP_DEV_ID: "g-dev", TERNO_MICROSOFT_CLIENT_ID: "m-desktop", TERNO_MICROSOFT_DEV_CLIENT_ID: "m-dev" });
  h = await startWorker({ vars: { ...audiences, PROVIDER_TEST_JWKS: JSON.stringify(jwks) } });
});
afterAll(() => h.dispose());

async function jwt(key: CryptoKey, kid: string, claims: Record<string, unknown>, alg = "RS256"): Promise<string> {
  const head = `${enc({ alg, kid, typ: "JWT" })}.${enc(claims)}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head)));
  return `${head}.${Buffer.from(sig).toString("base64url")}`;
}
const now = () => Math.floor(Date.now() / 1000);
async function nonceFor(ins: Install): Promise<string> {
  return ((await (await h.post("/v1/auth/provider/nonce", {}, ins.auth)).json()) as { nonce: string }).nonce;
}
const googleToken = async (ins: Install, email: string, extra: Record<string, unknown> = {}, o: { key?: CryptoKey; kid?: string; alg?: string } = {}) =>
  jwt(o.key ?? google.privateKey, o.kid ?? "g1", { iss: "https://accounts.google.com", aud: "g-desktop", azp: "g-desktop", sub: "1", email, email_verified: true, iat: now(), exp: now() + 3600, nonce: await nonceFor(ins), ...extra }, o.alg);
const msToken = async (ins: Install, email: string, extra: Record<string, unknown> = {}, kid = "m1") =>
  jwt(microsoft.privateKey, kid, { iss: `https://login.microsoftonline.com/${CONSUMER}/v2.0`, aud: "m-desktop", tid: CONSUMER, oid: "o1", email, iat: now(), exp: now() + 3600, nonce: await nonceFor(ins), ...extra });
const signIn = async (ins: Install, provider: "google" | "microsoft", idToken: string) => {
  const res = await h.post("/v1/auth/provider", { provider, idToken }, ins.auth);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("plan 320: Pro from the connected account itself", () => {
  it("a Gmail address with Pro signs in with its ID token, nothing typed; the session works; the token signs in once", async () => {
    const pro = await proAccount(h, "ana@gmail.com");
    const mac = await install(h);
    const token = await googleToken(mac, "Ana@Gmail.com");
    const first = await signIn(mac, "google", token);
    expect(first.status).toBe(200);
    const body = providerSignInResponse.parse(first.body);
    expect(body).toMatchObject({ pro: true, accountId: pro.accountId, email: "ana@gmail.com", others: 1 });
    const ent = await h.post("/v1/entitlement", {}, `Session ${(body as { session: string }).session}`);
    expect(((await ent.json()) as { token: string | null }).token).toEqual(expect.any(String));
    expect((await signIn(mac, "google", token)).status).toBe(400);
  });

  it("an address with no Pro: { pro: false }, no account and no session made", async () => {
    const mac = await install(h);
    const before = await h.db.prepare("SELECT (SELECT COUNT(*) FROM accounts) AS a, (SELECT COUNT(*) FROM sessions) AS s").first<{ a: number; s: number }>();
    expect((await signIn(mac, "google", await googleToken(mac, "free@gmail.com"))).body).toEqual({ pro: false });
    expect((await signIn(mac, "microsoft", await msToken(mac, "free@outlook.com"))).body).toEqual({ pro: false });
    expect(await h.db.prepare("SELECT (SELECT COUNT(*) FROM accounts) AS a, (SELECT COUNT(*) FROM sessions) AS s").first()).toEqual(before);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE email IN ('free@gmail.com', 'free@outlook.com')").first()).toEqual({ n: 0 });
  });

  it("an address the provider doesn't host the mailbox of proves nothing, even with Pro (Google's outside address, Microsoft's work tenant or outside alias)", async () => {
    await proAccount(h, "bo@example.com");
    await proAccount(h, "cy@contoso.com");
    const mac = await install(h);
    // a Google account made with an outside address: verified once, not proof of the mailbox now
    expect((await signIn(mac, "google", await googleToken(mac, "bo@example.com"))).body).toEqual({ pro: false });
    // …unless Google names the address's domain as the account's Workspace
    expect((await signIn(mac, "google", await googleToken(mac, "bo@example.com", { hd: "example.com" }))).body).toMatchObject({ pro: true });
    expect((await signIn(mac, "google", await googleToken(mac, "dee@gmail.com", { email_verified: false }))).body).toEqual({ pro: false });
    // Microsoft: a work tenant's `email` (nOAuth), a personal account on an outside address
    const work = await jwt(microsoft.privateKey, "m1", { iss: `https://login.microsoftonline.com/${WORK}/v2.0`, aud: "m-desktop", tid: WORK, email: "cy@contoso.com", xms_edov: true, iat: now(), exp: now() + 3600, nonce: await nonceFor(mac) });
    expect((await signIn(mac, "microsoft", work)).body).toEqual({ pro: false });
    expect((await signIn(mac, "microsoft", await msToken(mac, "bo@example.com"))).body).toEqual({ pro: false });
    // an outside domain spelled like one of Microsoft's (the Codex review): only Microsoft's own, exactly
    await proAccount(h, "eve@outlook.co");
    expect((await signIn(mac, "microsoft", await msToken(mac, "eve@outlook.co"))).body).toEqual({ pro: false });
    expect((await signIn(mac, "microsoft", await msToken(mac, "eve@live.zz"))).body).toEqual({ pro: false });
  });

  it("refuses what isn't this install's own sign-in with Terno's client: another key, alg, audience, presenter, issuer, age, another install's nonce, a key bound to another tenant", async () => {
    const mac = await install(h);
    const other = await install(h);
    const refused = async (provider: "google" | "microsoft", token: string) => expect((await signIn(mac, provider, token)).status).toBe(400);
    await refused("google", await googleToken(mac, "ana@gmail.com", {}, { key: stranger.privateKey }));
    await refused("google", await googleToken(mac, "ana@gmail.com", {}, { alg: "RS512" }));
    await refused("google", await googleToken(mac, "ana@gmail.com", { aud: "g-web" }));
    await refused("google", await googleToken(mac, "ana@gmail.com", { azp: "someone-else" }));
    await refused("google", await googleToken(mac, "ana@gmail.com", { iss: "https://evil.example" }));
    await refused("google", await googleToken(mac, "ana@gmail.com", { iat: now() - 30 * 60, exp: now() + 1800 }));
    await refused("google", await googleToken(mac, "ana@gmail.com", { exp: now() - 600 }));
    await refused("google", await googleToken(other, "ana@gmail.com"));
    await refused("microsoft", await msToken(mac, "ana@outlook.com", {}, "m-work"));
    await refused("microsoft", await msToken(mac, "ana@outlook.com", { aud: "m-dev" }));
  });

  it("plan 386 (Astra's code review of step 3, 1): a terno.app subscriber connecting Gmail on the iPhone signs in with the phone's Google client", async () => {
    const iphone = (phoneOAuth() as { google: string | null }).google;
    expect(iphone).toMatch(/\.apps\.googleusercontent\.com$/);
    // a web subscription (Creem), then the phone's Gmail sign-in: Google's iOS client is both audience and presenter
    const pro = await proAccount(h, "gus@gmail.com");
    const phone = await install(h);
    const first = await signIn(phone, "google", await googleToken(phone, "gus@gmail.com", { aud: iphone, azp: iphone }));
    expect(first.status).toBe(200);
    const body = providerSignInResponse.parse(first.body);
    expect(body).toMatchObject({ pro: true, accountId: pro.accountId, email: "gus@gmail.com" });
    // its session brings the entitlement: Pro on the phone, so Get Pro goes
    const ent = await h.post("/v1/entitlement", {}, `Session ${(body as { session: string }).session}`);
    expect(((await ent.json()) as { token: string | null }).token).toEqual(expect.any(String));
  });

  it("an Outlook.com address with Pro signs in with Microsoft's ID token", async () => {
    const pro = await proAccount(h, "eve@outlook.com");
    const mac = await install(h);
    expect((await signIn(mac, "microsoft", await msToken(mac, "eve@outlook.com"))).body).toMatchObject({ pro: true, accountId: pro.accountId });
  });
});
