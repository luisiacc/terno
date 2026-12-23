/** Plans 297 and 298: Pro's offer, its purchase on Terno's server, the sign-in that confirms it and the entitlement. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogTier } from "@terno/cloud-protocol";
import { BUILT_IN_PRO, proOfferEligible, type PlanState } from "@terno/core";
import { createMemoryTransportPair, RpcClient, type HostInfo, type RpcError } from "@terno/core/rpc";
import type { MailProvider, ProviderRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { localeTag, setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { CloudRequestError } from "./cloud/client";
import { cloudRpcError, type ProHost } from "./cloud/pro";
import type { GoogleClients } from "./oauth-clients";
import { claimSecret, RECORD_KEY, SECRET } from "./cloud/record";
import { ProAccessError } from "./pro/types";
import { startFakeCloud, type FakeCloud } from "./test/fake-cloud";
import { appleJws, STAND_IN_CODE_FROM } from "./cloud/stand-in";

const NOW = Date.UTC(2026, 10, 28, 12);
const DAY = 24 * 60 * 60_000;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const registry: ProviderRegistry = {
  create: (): MailProvider => ({ async verify() {}, async sync() {}, async execute() {}, async close() {} }),
  async verifyImap() {},
  async connectGmail() {
    throw new Error("not in these tests");
  },
};

async function cloud(): Promise<FakeCloud> {
  const fake = await startFakeCloud({ now: () => clock.now });
  cleanups.push(() => fake.close());
  return fake;
}

const clock = { now: NOW };

function setup(o: { host?: HostInfo; cloud?: FakeCloud | null; devAi?: boolean; demo?: boolean; open?: boolean | "fails"; dir?: string; onOpen?: (url: string, backend: Backend) => Promise<void>; standIn?: boolean; sender?: string; providers?: ProviderRegistry; googleClients?: GoogleClients } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "terno-plan-"));
  const opened: string[] = [];
  const backend: Backend = new Backend({
    dbPath: join(dir, "u.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: o.providers ?? registry,
    ...(o.googleClients ? { googleClients: o.googleClients } : {}),
    autoSync: false,
    demo: o.demo,
    ...(o.host ? { host: o.host } : {}),
    now: () => clock.now,
    devAi: o.devAi ? { anthropic: "env-anthropic" } : undefined,
    ...(o.cloud ? { cloudUrl: o.cloud.url, entitlementKeys: o.cloud.keys } : {}),
    ...(o.cloud && o.standIn ? { devStandIn: o.cloud } : {}),
    openExternal:
      o.open === false
        ? undefined
        : o.open === "fails"
          ? async () => {
              throw new Error("no browser");
            }
          : async (url) => {
              await o.onOpen?.(url, backend);
              opened.push(url);
            },
  });
  const connect = (origin: "renderer" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: origin, origin });
    return new RpcClient(c);
  };
  const client = connect("renderer");
  const events: PlanState[] = [];
  client.on("plan", (s) => events.push(s));
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await backend.stop();
  };
  cleanups.push(async () => {
    await stop();
    if (!o.dir) rmSync(dir, { recursive: true, force: true });
  });
  return { backend, client, mcp: connect("mcp"), opened, events, dir, stop };
}

/** a profile kept across restarts (the same database, a new backend each time) */
function profile() {
  const dir = mkdtempSync(join(tmpdir(), "terno-plan-"));
  cleanups.push(async () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const imap = (email: string) => ({
  email,
  displayName: "Ana",
  imap: { host: "imap.example.com", port: 993, secure: true, user: email },
  smtp: { host: "smtp.example.com", port: 465, secure: true, user: email },
  password: `pw-${email}`,
});
const errorOf = (p: Promise<unknown>) => p.then(() => null, (e: RpcError) => e);
const paths = (fake: FakeCloud) => fake.calls.map((c) => c.path);
const settle = () => new Promise((r) => setTimeout(r, 30));

afterEach(() => {
  clock.now = NOW;
});

describe("the phone (plan 380, Neon's review 10)", () => {
  it("never opens a checkout or the subscription's page in the browser", async () => {
    const { client, opened } = setup({ cloud: await cloud(), host: { kind: "mobile" } as HostInfo });
    for (const method of ["plan.checkout", "plan.portal"] as const) expect((await errorOf(client.call(method, {})))?.message).toBe("Buying Pro needs the desktop app for now.");
    expect(opened).toEqual([]);
  });
});

describe("plan 297: the offer", () => {
  it("is Free with no offer and no request when the build has no server (every release build until it's deployed)", async () => {
    const fake = await cloud();
    const { client, backend } = setup();
    await backend.start();
    expect((await client.call("app.bootstrap", {})).plan).toEqual({ plan: { tier: "free" }, offer: { available: false, tiers: [], revision: null } });
    await client.call("accounts.addImap", imap("ana@example.com"));
    for (const method of ["plan.checkout", "plan.sendCode", "plan.portal", "plan.signOut"] as const) expect(await errorOf(client.call(method, {}))).not.toBeNull();
    expect(await errorOf(client.call("plan.verifyCode", { code: "123456" }))).not.toBeNull();
    await client.call("plan.claimStatus", {});
    await client.call("plan.refresh", {});
    await client.call("sync.focus", { focused: true });
    await settle();
    expect(fake.calls).toEqual([]);
  });

  it("is offered where a server is configured, and nothing is asked of it until the user acts (plan 97, rev. 6)", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    const { plan } = await client.call("app.bootstrap", {});
    expect(plan).toEqual({ plan: { tier: "free" }, offer: { available: true, tiers: [BUILT_IN_PRO], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } });
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("sync.focus", { focused: true });
    await client.call("plan.claimStatus", {});
    await client.call("plan.refresh", {});
    await settle();
    expect(fake.calls).toEqual([]);
  });

  it("agents get no plan, and can't start or confirm a purchase", async () => {
    const fake = await cloud();
    const { mcp, opened } = setup({ cloud: fake });
    expect((await mcp.call("app.bootstrap", {})).plan).toBeUndefined();
    for (const method of ["plan.checkout", "plan.claimStatus", "plan.sendCode", "plan.portal", "plan.refresh", "plan.catalog", "plan.dismissHint"] as const) expect(await errorOf(mcp.call(method, {}))).not.toBeNull();
    expect(await errorOf(mcp.call("plan.change", { tier: "pro_plus", revision: 1, interval: "month" }))).not.toBeNull();
    expect(await errorOf(mcp.call("plan.consentAi", { consent: true }))).not.toBeNull();
    expect(opened).toEqual([]);
    expect(fake.calls).toEqual([]);
  });
});

describe("plan 298: checkout", () => {
  it("plan 307: yearly is asked for and kept as yearly; Get Pro again reopens a checkout only for the same interval", async () => {
    const fake = await cloud();
    const { client, opened } = setup({ cloud: fake });
    await client.call("plan.checkout", { interval: "year" });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/checkout", body: { interval: "year" } });
    expect(opened).toHaveLength(1);
    // the same interval: the one open is reopened, nothing asked; none said (Open checkout again) reopens it too
    await client.call("plan.checkout", { interval: "year" });
    await client.call("plan.checkout", {});
    expect(paths(fake).filter((p) => p === "/v1/checkout")).toHaveLength(1);
    expect(opened).toHaveLength(3);
    // monthly: a checkout of its own
    await client.call("plan.checkout", { interval: "month" });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/checkout", body: { interval: "month" } });
    expect(opened).toHaveLength(4);
  });

  it("plan 307 (Codex #8): a server that doesn't say it sold yearly (one from before plan 307) is never opened as yearly", async () => {
    const fake = await cloud();
    fake.saysInterval = false;
    const { client, opened } = setup({ cloud: fake });
    const error = await errorOf(client.call("plan.checkout", { interval: "year" }));
    expect(error?.message).toBe("Yearly isn’t available yet. Choose monthly, or try again later.");
    expect(opened).toEqual([]);
    // monthly still opens
    await client.call("plan.checkout", {});
    expect(opened).toEqual([fake.checkoutUrl]);
  });

  it("registers the install, makes the purchase and keeps it before the browser opens; a second Get Pro reopens it", async () => {
    const fake = await cloud();
    const seenAtOpen: unknown[] = [];
    const { client, backend, opened, events } = setup({
      cloud: fake,
      onOpen: async (_url, b) => {
        const record = await b.store.settings.get<{ claims: { id: string }[] }>(RECORD_KEY, { claims: [] });
        seenAtOpen.push([record, await b.store.secrets.has(claimSecret(record.claims[0]?.id ?? "")), await b.store.secrets.has(SECRET.install)]);
      },
    });
    await client.call("plan.checkout", {});
    expect(paths(fake)).toEqual(["/v1/installs", "/v1/checkout"]);
    expect(fake.calls[1]!.auth).toMatch(/^Install [\w-]+:[\w-]+$/);
    expect(opened).toEqual([fake.checkoutUrl]);
    // kept before it opened: the claim's id and state, its secret and the install's in the secret store
    expect(seenAtOpen).toEqual([[expect.objectContaining({ claims: [expect.objectContaining({ state: "pending", checkoutUrl: fake.checkoutUrl })] }), true, true]]);
    expect(events.at(-1)?.purchase?.claim).toBe("pending");
    // no address goes along (plan 297 rev. 4), and the secrets never sit in the record
    const stored = JSON.stringify(await backend.store.settings.get(RECORD_KEY, null));
    for (const call of fake.calls) expect(JSON.stringify(call.body)).not.toContain("@");
    expect(stored).not.toMatch(/Secret|session/i);

    await client.call("plan.checkout", {});
    expect(paths(fake)).toEqual(["/v1/installs", "/v1/checkout"]);
    expect(opened).toEqual([fake.checkoutUrl, fake.checkoutUrl]);
    // a day later the pending one is stale: a new purchase
    clock.now += 25 * 60 * 60_000;
    await client.call("plan.checkout", {});
    // review #4: the old one asked about first (still unpaid), then a new one
    expect(paths(fake)).toEqual(["/v1/installs", "/v1/checkout", "/v1/claims/status", "/v1/checkout"]);
  });

  it("is refused under Dev mode's Pro AI, in a demo, and without a way to open the browser, before any request", async () => {
    const fake = await cloud();
    for (const o of [{ devAi: true }, { demo: true }, { open: false }] as const) {
      const { client, opened } = setup({ cloud: fake, ...o });
      if ("devAi" in o) await client.call("settings.update", { devAi: true });
      expect(await errorOf(client.call("plan.checkout", {})), JSON.stringify(o)).not.toBeNull();
      expect(opened).toEqual([]);
    }
    expect(fake.calls).toEqual([]);
  });

  it("says so when the browser doesn't open (plan 297, the Codex code review #2)", async () => {
    const fake = await cloud();
    const { client } = setup({ cloud: fake, open: "fails" });
    const error = await errorOf(client.call("plan.checkout", {}));
    expect(error?.code).toBe("UNAVAILABLE");
    expect(error?.message).toContain("couldn’t open the checkout");
  });

  it("never follows a redirect (rev. 6): the request fails and nothing opens", async () => {
    const fake = await cloud();
    fake.redirectAll = true;
    const { client, opened } = setup({ cloud: fake });
    const error = await errorOf(client.call("plan.checkout", {}));
    expect(error?.message).toContain("can’t be reached");
    expect(paths(fake)).toEqual(["/v1/installs"]);
    expect(opened).toEqual([]);
  });
});

describe("plan 298: from paid to Pro", () => {
  it("resumes after a restart between every step: paid, account, Pro (plan 344: no code), Terno AI on, its welcome due", async () => {
    const fake = await cloud();
    const dir = profile();
    let run = setup({ cloud: fake, dir });
    await run.client.call("plan.checkout", {});
    await run.stop();

    // restarted: still pending; paid in the browser meanwhile; the window's return asks
    run = setup({ cloud: fake, dir });
    await run.backend.start();
    expect((await run.client.call("app.bootstrap", {})).plan?.purchase?.claim).toBe("pending");
    fake.pay();
    await run.client.call("sync.focus", { focused: true });
    // no email account yet: paid, waiting for one
    await expect.poll(() => run.events.at(-1)?.purchase?.claim).toBe("paid");
    // paid: not offered again
    expect(await errorOf(run.client.call("plan.checkout", {}))).not.toBeNull();
    await run.stop();

    // restarted, then an account connected: Pro starts on its own, with no code
    run = setup({ cloud: fake, dir });
    await run.backend.start();
    await run.client.call("accounts.addImap", imap("Ana@Example.com"));
    await expect.poll(() => run.events.at(-1)?.plan.tier).toBe("pro");
    const state = await run.client.call("app.bootstrap", {});
    expect(state.plan?.plan).toEqual({ tier: "pro", renews: true, periodEnd: NOW + 30 * DAY, tierId: "pro", name: null, interval: "month", store: "web" });
    expect(state.plan?.purchase).toEqual({ claim: "none", account: "ana@example.com", signInAgain: false, aiConsent: true, welcome: NOW });
    expect(run.backend.pro.isPro()).toBe(true);
    expect(paths(fake)).not.toContain("/v1/auth/code");
    // the start's own entitlement is kept; it isn't asked for a second time
    expect(paths(fake).slice(paths(fake).lastIndexOf("/v1/claims/start"))).not.toContain("/v1/entitlement");
    // plan 320 §4.7 (the code review, G5): the buying Mac knows the codes' sender (its knock) and that it's alone, with
    // no entitlement asked to learn it
    expect(await run.backend.pro.codeFrom()).toBe(STAND_IN_CODE_FROM);
    expect(await run.backend.pro.others()).toBe(0);
    expect(paths(fake).slice(paths(fake).lastIndexOf("/v1/claims/start"))).not.toContain("/v1/entitlement");
    await run.stop();

    // Pro after a restart, verified offline: nothing asked (the period isn't ending); the welcome still due
    const before = fake.calls.length;
    run = setup({ cloud: fake, dir });
    await run.backend.start();
    const boot = await run.client.call("app.bootstrap", {});
    expect(boot.plan?.plan.tier).toBe("pro");
    expect(boot.plan?.purchase?.welcome).toBe(NOW);
    await run.client.call("sync.focus", { focused: true });
    await settle();
    expect(fake.calls.length).toBe(before);
    expect((await run.client.call("plan.welcomeSeen", { at: NOW })).purchase?.welcome).toBeUndefined();
  });

  it("says what went wrong with a code, in plain words", async () => {
    const fake = await cloud();
    const { client } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    expect((await errorOf(client.call("plan.verifyCode", { code: "123456" })))?.message).toContain("Send a code first");
    await client.call("plan.sendCode", {});
    const wrong = fake.lastCode("ana@example.com") === "000000" ? "111111" : "000000";
    const error = await errorOf(client.call("plan.verifyCode", { code: wrong }));
    expect(error?.message).toContain("That code isn’t right");
    expect(error?.details).toMatchObject({ cloud: "code_invalid" });
  });

  it("restores Pro on a reinstall with a code, and says so when the account has none", async () => {
    const fake = await cloud();
    fake.subscription("ana@example.com", { status: "scheduled_cancel", periodEnd: NOW + 3 * DAY });
    const { client } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", {});
    const state = await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    expect(state.plan).toEqual({ tier: "pro", renews: false, periodEnd: NOW + 3 * DAY, tierId: "pro", name: null, interval: null, store: null });

    const other = setup({ cloud: fake });
    await other.client.call("accounts.addImap", imap("leo@example.com"));
    await other.client.call("plan.sendCode", {});
    const none = await errorOf(other.client.call("plan.verifyCode", { code: fake.lastCode("leo@example.com")! }));
    expect(none?.message).toBe("There’s no Pro subscription on leo@example.com.");
  });
});

describe("plan 320, the one-code design (A): Pro's half", () => {
  const deviceOf = (fake: FakeCloud) => fake.calls.filter((c) => c.path === "/v1/auth/code").map((c) => c.body.device as { joinId: string; nN: string } | undefined);

  it("a code to another address whose mailbox isn't here asks a code join with it, a new one each send; the owner's own asks none; Sign out drops it", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", { email: "leo@example.com" });
    await client.call("plan.sendCode", { email: "Leo@Example.com" });
    const [first, second] = deviceOf(fake);
    expect(first).toMatchObject({ joinId: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), nN: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    expect(second!.joinId).not.toBe(first!.joinId);
    // the Joiner's seed for that address (a code join begun once signed in by the email code is the same join)
    expect(await backend.pro.preJoinFor("leo@example.com")).toEqual(second);
    expect(await backend.pro.deviceIntent()).toMatchObject({ email: "leo@example.com", joinId: second!.joinId });
    // the owner's own mailbox is here: no join asked, and the earlier one ends
    await client.call("plan.sendCode", {});
    expect(deviceOf(fake)[2]).toBeUndefined();
    expect(await backend.pro.preJoinFor("leo@example.com")).toBeNull();
    await client.call("plan.sendCode", { email: "leo@example.com" });
    expect(await backend.pro.deviceIntent()).not.toBeNull();
    clock.now = NOW + 21 * 60_000;
    expect(await backend.pro.deviceIntent()).toBeNull();
  });

  it("the session the commit's grant gives: for that address and account only, kept as a sign-in; Terno AI on as a restore turns it", async () => {
    const fake = await cloud();
    fake.subscription("leo@example.com", { status: "active", periodEnd: NOW + 30 * DAY });
    const { client, backend } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    // nothing sent yet
    expect((await errorOf(backend.pro.deviceSession()))?.message).toContain("Send a code first");
    await client.call("plan.sendCode", { email: "leo@example.com" });
    const { joinId } = deviceOf(fake)[0]!;
    // a commit for another account than the one the grant names is refused, nothing kept
    fake.grantDevice(joinId, "leo@example.com");
    expect(await backend.pro.deviceCommitted(joinId, "acct_someone_else")).toBe(true);
    expect((await errorOf(backend.pro.deviceSession()))?.message).toBeTruthy();
    expect((await client.call("app.bootstrap", {})).plan!.purchase?.account ?? null).toBeNull();
    // another join's commit (a send replaced it meanwhile) keeps nothing
    expect(await backend.pro.deviceCommitted("A".repeat(22), "acct_x")).toBe(false);
    expect(await backend.pro.deviceCommitted(joinId, fake.grantDevice(joinId, "leo@example.com"))).toBe(true);
    const state = await backend.pro.deviceSession();
    expect(state.plan).toMatchObject({ tier: "pro" });
    expect(state.purchase).toMatchObject({ account: "leo@example.com", aiConsent: true });
    // done: nothing is left to resume, and the token is gone from the secret store
    expect(await backend.pro.deviceIntent()).toBeNull();
    const sessionCalls = fake.calls.filter((c) => c.path === "/v1/auth/device");
    expect(sessionCalls).toHaveLength(2);
    expect(sessionCalls[0]!.body.token).toBe(sessionCalls[1]!.body.token);
  });

  it("the Codex review, 10: a resend that fails keeps the join a member already shows", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    expect(await client.call("plan.sendCode", { email: "leo@example.com" })).toEqual({ email: "leo@example.com", device: true });
    const kept = await backend.pro.deviceIntent();
    fake.down = true;
    expect(await errorOf(client.call("plan.sendCode", { email: "leo@example.com" }))).not.toBeNull();
    fake.down = false;
    expect(await backend.pro.deviceIntent()).toMatchObject({ joinId: kept!.joinId, nN: kept!.nN });
  });

  it("the Codex review, 5, 9: a quit after the commit resumes at the next start; a join dropped after its commit leaves that account here", async () => {
    const fake = await cloud();
    fake.subscription("leo@example.com", { status: "active", periodEnd: NOW + 30 * DAY });
    const dir = profile();
    let run = setup({ cloud: fake, dir });
    await run.client.call("accounts.addImap", imap("ana@example.com"));
    await run.client.call("plan.sendCode", { email: "leo@example.com" });
    const { joinId } = deviceOf(fake)[0]!;
    expect(await run.backend.pro.deviceCommitted(joinId, fake.grantDevice(joinId, "leo@example.com"))).toBe(true);
    await run.stop();
    // the next start asks for the session by itself, and Pro starts with Terno AI
    run = setup({ cloud: fake, dir });
    await run.backend.start();
    await expect.poll(async () => (await run.client.call("app.bootstrap", {})).plan?.plan.tier).toBe("pro");
    expect((await run.client.call("app.bootstrap", {})).plan?.purchase).toMatchObject({ account: "leo@example.com", aiConsent: true });
    expect(await run.backend.pro.deviceIntent()).toBeNull();
    await run.stop();

    // another: committed, then a new send for the owner's own address drops it, and that account is left here
    const other = setup({ cloud: fake });
    const { heard } = await hooks(other.backend);
    await other.client.call("accounts.addImap", imap("ana@example.com"));
    await other.client.call("plan.sendCode", { email: "leo@example.com" });
    const second = deviceOf(fake).at(-1)!;
    const acct = fake.grantDevice(second.joinId, "leo@example.com");
    await other.backend.pro.deviceCommitted(second.joinId, acct);
    await other.client.call("plan.sendCode", {});
    await expect.poll(() => heard).toContain(`out:${acct}`);
  });
});

/** plan 320: what the sync engine's hooks hear (in order), and the Terno account signed in when they were attached */
async function hooks(backend: Backend) {
  const host = (backend.pro as unknown as { host: ProHost }).host;
  const heard: string[] = [];
  host.onSignedIn = (id) => void heard.push(`in:${id}`);
  host.onSignedOut = (id) => void heard.push(`out:${id}`);
  return { heard, account: (await backend.store.settings.get<{ accountId: string | null }>(RECORD_KEY, { accountId: null })).accountId };
}

const claimsOf = async (backend: Backend) => (await backend.store.settings.get<{ claims: { id: string; state: string }[] }>(RECORD_KEY, { claims: [] })).claims;

/** Pro on a fresh profile, by a purchase confirmed with a code */
async function proRun(fake: FakeCloud, o: { dir?: string } = {}) {
  const run = setup({ cloud: fake, ...o });
  await run.backend.start();
  await run.client.call("plan.checkout", {});
  fake.pay();
  // plan 344: an account connected, and the paid purchase starts Pro with no code
  const ana = await run.client.call("accounts.addImap", imap("ana@example.com"));
  await run.client.call("plan.claimStatus", {});
  if (!run.backend.pro.isPro()) throw new Error("Pro didn't start");
  return { ...run, ana };
}

describe("plan 298: Pro, kept honest", () => {
  it("verifies the entitlement on every use: a tampered or expired one is Free", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    const record = await backend.store.settings.get<Record<string, unknown>>(RECORD_KEY, {});
    const token = String(record.entitlement);
    await backend.store.settings.set(RECORD_KEY, { ...record, entitlement: `${token.slice(0, -4)}AAAA` });
    expect((await client.call("app.bootstrap", {})).plan?.plan.tier).toBe("free");
    expect(backend.pro.isPro()).toBe(false);
    await backend.store.settings.set(RECORD_KEY, record);
    expect((await client.call("app.bootstrap", {})).plan?.plan.tier).toBe("pro");
    // past the grace (period end + 7 days): Free, and the token isn't trusted for AI either
    clock.now = NOW + 38 * DAY;
    expect(backend.pro.isPro()).toBe(false);
    expect((await client.call("app.bootstrap", {})).plan?.plan.tier).toBe("free");
  });

  it("refreshes on a wake-up within 7 days of the period's end, at most hourly", async () => {
    const fake = await cloud();
    const { client } = await proRun(fake);
    const asked = () => paths(fake).filter((p) => p === "/v1/entitlement").length;
    const first = asked();
    clock.now = NOW + 24 * DAY;
    await client.call("sync.focus", { focused: true });
    await expect.poll(asked).toBe(first + 1);
    await client.call("sync.focus", { focused: true });
    await settle();
    expect(asked()).toBe(first + 1);
  });

  it("rev. 5, plan 320 §3.4: an owner changed from the one signed in under: this Mac leaves the Terno account and unpairs", async () => {
    const fake = await cloud();
    const { client, backend, events } = await proRun(fake);
    const left = await hooks(backend);
    const work = await client.call("accounts.addImap", imap("work@acme.studio"));
    await client.call("plan.consentAi", { consent: true });
    expect(backend.pro.managedConsent()).toBe(true);
    await client.call("identity.changeOwner", { accountId: work.id, password: "pw-work@acme.studio" });
    // out of the account (Restore signs in again), not asked to sign in to the first person's
    await expect.poll(() => events.at(-1)?.purchase?.account).toBeNull();
    expect(events.at(-1)?.purchase?.signInAgain).toBe(false);
    expect(events.at(-1)?.plan.tier).toBe("free");
    // review 2026-11-28 (Fable #12): the server's session ends too, and the device leaves the account's pairing
    expect(fake.calls.find((c) => c.path === "/v1/auth/signout")?.body).toEqual({ unpair: true });
    await expect.poll(() => left.heard).toEqual([`out:${left.account}`]);
    expect(backend.pro.isPro()).toBe(false);
    expect(await backend.store.secrets.has(SECRET.session)).toBe(false);
    await expect(backend.pro.aiCredential()).rejects.toBeInstanceOf(ProAccessError);
    // no request for an account that isn't the owner's
    const before = fake.calls.length;
    clock.now = NOW + 25 * DAY;
    await client.call("plan.refresh", {});
    expect(fake.calls.length).toBe(before);
  });

  it("opens the portal and asks again afterwards; Terno AI turned off waits for the user's yes, and its credential is reused", async () => {
    const fake = await cloud();
    const { client, backend, opened } = await proRun(fake);
    await client.call("plan.portal", {});
    expect(opened.at(-1)).toBe(fake.portalUrl);
    const asked = () => paths(fake).filter((p) => p === "/v1/entitlement").length;
    const first = asked();
    await client.call("sync.focus", { focused: true });
    await expect.poll(asked).toBe(first + 1);

    // plan 344: on with Pro; turned off, nothing goes to the relay until the yes
    expect((await client.call("plan.consentAi", { consent: false })).purchase?.aiConsent).toBe(false);
    await expect(backend.pro.aiCredential()).rejects.toMatchObject({ reason: "noConsent" });
    let changes = 0;
    backend.pro.onChange(() => changes++);
    expect((await client.call("plan.consentAi", { consent: true })).purchase?.aiConsent).toBe(true);
    expect(changes).toBe(1);
    const a = await backend.pro.aiCredential();
    const b = await backend.pro.aiCredential();
    expect(b).toEqual(a);
    expect(paths(fake).filter((p) => p === "/v1/ai/credential")).toHaveLength(1);
    // one the relay refused is replaced, not handed back
    const c = await backend.pro.aiCredential(undefined, a.token);
    expect(c.token).not.toBe(a.token);
    expect(paths(fake).filter((p) => p === "/v1/ai/credential")).toHaveLength(2);
    expect(backend.pro.relayOrigin()).toBe(fake.url);
    // a session the server forgot: signed out, asked to sign in again, Pro holding on its token meanwhile
    fake.revokeSessions();
    clock.now += 2 * 60 * 60_000;
    await expect(backend.pro.aiCredential()).rejects.toMatchObject({ reason: "signedOut" });
    const state = (await client.call("app.bootstrap", {})).plan;
    expect(state?.plan.tier).toBe("pro");
    expect(state?.purchase?.signInAgain).toBe(true);
  });
});

describe("plan 298: Codex Astra's review", () => {
  it("#3: a subscriber back after the token's grace is asked for again on start, and is Pro", async () => {
    const fake = await cloud();
    const dir = profile();
    const run = await proRun(fake, { dir });
    await run.stop();
    // away past the grace; the subscription renewed meanwhile
    clock.now = NOW + 40 * DAY;
    fake.subscription("ana@example.com", { status: "active", periodEnd: NOW + 60 * DAY });
    const back = setup({ cloud: fake, dir });
    await back.backend.start();
    await expect.poll(() => back.events.at(-1)?.plan.tier).toBe("pro");
    expect(back.backend.pro.isPro()).toBe(true);
  });

  it("plan 540 (2c): a wake past the grace asks for the proof again, once it's needed and only while Pro was there to renew", async () => {
    const fake = await cloud();
    const { backend } = await proRun(fake);
    const asked = () => paths(fake).filter((p) => p === "/v1/entitlement").length;
    const before = asked();
    // it holds: nothing asked
    await backend.pro.renewBehind();
    expect(asked()).toBe(before);
    clock.now = NOW + 40 * DAY;
    fake.subscription("ana@example.com", { status: "active", periodEnd: NOW + 60 * DAY });
    await backend.pro.renewBehind();
    expect(backend.pro.isPro()).toBe(true);
    expect(asked()).toBe(before + 1);
    // Pro really over: the server says so once, and no later wake asks again
    clock.now = NOW + 80 * DAY;
    fake.subscription("ana@example.com", { status: "scheduled_cancel", periodEnd: NOW + 60 * DAY });
    await backend.pro.renewBehind();
    await backend.pro.renewBehind();
    expect(backend.pro.isPro()).toBe(false);
    expect(asked()).toBe(before + 2);
  });

  it("#4: Get Pro a day later asks about the old purchase first: paid, it's confirmed, never replaced", async () => {
    const fake = await cloud();
    const { client, backend, opened } = setup({ cloud: fake });
    await client.call("plan.checkout", {});
    const first = (await claimsOf(backend))[0]!;
    fake.pay();
    clock.now += 25 * 60 * 60_000;
    const error = await errorOf(client.call("plan.checkout", {}));
    expect(error?.message).toContain("already paid");
    expect(paths(fake).filter((p) => p === "/v1/checkout")).toHaveLength(1);
    expect(opened).toHaveLength(1);
    expect(await claimsOf(backend)).toEqual([expect.objectContaining({ id: first.id, state: "paid" })]);
    expect(await backend.store.secrets.has(claimSecret(first.id))).toBe(true);
  });

  it("#4: unreachable, the old purchase and its proof stay as they were", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("plan.checkout", {});
    const before = JSON.stringify(await backend.store.settings.get(RECORD_KEY, null));
    const [old] = await claimsOf(backend);
    const proof = await backend.store.secrets.get(claimSecret(old!.id));
    clock.now += 25 * 60 * 60_000;
    fake.down = true;
    expect((await errorOf(client.call("plan.checkout", {})))?.message).toContain("can’t be reached");
    expect(JSON.stringify(await backend.store.settings.get(RECORD_KEY, null))).toBe(before);
    expect(await backend.store.secrets.get(claimSecret(old!.id))).toEqual(proof);
  });

  it("#4 (follow-up): a purchase over a day old and unpaid stays beside the new one; paid later, it's found and redeemed", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("plan.checkout", {});
    const [old] = await claimsOf(backend);
    clock.now += 25 * 60 * 60_000;
    await client.call("plan.checkout", {});
    expect(paths(fake).filter((p) => p === "/v1/checkout")).toHaveLength(2);
    // both kept, each with its proof
    const both = await claimsOf(backend);
    expect(both.map((c) => c.id)).toEqual([old!.id, expect.any(String)]);
    for (const c of both) expect(await backend.store.secrets.has(claimSecret(c.id))).toBe(true);
    // the old checkout is paid after all
    fake.pay(old!.id);
    expect((await client.call("plan.claimStatus", {})).purchase?.claim).toBe("paid");
    // plan 344: an account connected, the paid one starts Pro with no code
    await client.call("accounts.addImap", imap("ana@example.com"));
    expect((await client.call("app.bootstrap", {})).plan?.plan.tier).toBe("pro");
    const redeemed = fake.calls.filter((c) => c.path === "/v1/claims/start").map((c) => c.body.claimId);
    expect(redeemed).toEqual([old!.id]);
    // the unpaid newer one is still kept; the redeemed one and its proof are gone
    expect((await claimsOf(backend)).map((c) => c.id)).toEqual([both[1]!.id]);
    expect(await backend.store.secrets.has(claimSecret(old!.id))).toBe(false);
  });

  it("#4 (follow-up): a purchase goes when the server voids it or after 30 days, and at most five are kept", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    for (let i = 0; i < 6; i++) {
      await client.call("plan.checkout", {});
      clock.now += 25 * 60 * 60_000;
    }
    const kept = await claimsOf(backend);
    expect(kept).toHaveLength(5);
    clock.now += 31 * DAY;
    await client.call("plan.claimStatus", {});
    expect(await claimsOf(backend)).toEqual([]);
    for (const c of kept) expect(await backend.store.secrets.has(claimSecret(c.id))).toBe(false);
  });

  it("#9: a credential answer for a session signed out since never signs out the newer one", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    await client.call("plan.consentAi", { consent: true });
    fake.revokeSessions();
    const release = fake.hold("/v1/ai/credential");
    const asked = backend.pro.aiCredential().then(() => "ok", (e: ProAccessError) => e.reason);
    await expect.poll(() => paths(fake).at(-1)).toBe("/v1/ai/credential");
    // signed in again while the old session's request is out
    await client.call("plan.sendCode", {});
    await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    release();
    expect(await asked).toBe("signedOut");
    expect(await backend.store.secrets.has(SECRET.session)).toBe(true);
    expect((await client.call("app.bootstrap", {})).plan?.purchase?.signInAgain).toBe(false);
    expect((await backend.pro.aiCredential()).token).toBeTruthy();
  });

  it("#10: an owner change waits for a purchase being started (plan 344): it starts for the owner then, and this Mac leaves that account (plan 320)", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("plan.checkout", {});
    fake.pay();
    // paid, and no email account yet to start it for
    expect((await client.call("plan.claimStatus", {})).purchase?.claim).toBe("paid");
    const owners: string[] = [];
    fake.onRequest = async (path) => void (path === "/v1/claims/start" && owners.push((await backend.store.owner.get())!.email));
    // the purchase's start is out when the owner changes
    const release = fake.hold("/v1/claims/start");
    const ana = client.call("accounts.addImap", imap("ana@example.com"));
    await expect.poll(() => paths(fake).at(-1)).toBe("/v1/claims/start");
    const work = await client.call("accounts.addImap", imap("work@acme.studio"));
    const changed = client.call("identity.changeOwner", { accountId: work.id, password: "pw-work@acme.studio" });
    await settle();
    release();
    await Promise.all([ana, changed]);
    expect(owners).toEqual(["ana@example.com"]);
    const state = (await client.call("app.bootstrap", {})).plan;
    expect(state?.purchase).toMatchObject({ account: null, signInAgain: false });
    expect(paths(fake)).toContain("/v1/auth/signout");
    expect((await backend.store.owner.get())?.email).toBe("work@acme.studio");
  });

  it("#16: a sign-in, a sign-out and an owner change each move the session generation and tell the listeners", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    const signedIn = backend.pro.sessionGeneration();
    let heard = 0;
    backend.pro.onChange(() => heard++);
    await client.call("plan.sendCode", {});
    await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    expect(backend.pro.sessionGeneration()).toBeGreaterThan(signedIn);
    expect(heard).toBeGreaterThan(0);
    const again = backend.pro.sessionGeneration();
    const work = await client.call("accounts.addImap", imap("work@acme.studio"));
    await client.call("identity.changeOwner", { accountId: work.id, password: "pw-work@acme.studio" });
    await expect.poll(() => backend.pro.sessionGeneration()).toBeGreaterThan(again);
  });
});

describe("plan 298: the server's newer refusals, in plain words", () => {
  it("a portal shared with another Terno account says where to manage it", () => {
    const error = cloudRpcError(new CloudRequestError("portal_shared", 409));
    expect(error.message).toBe("This subscription can’t be managed from here. Manage it from the link in Creem’s email.");
    expect(cloudRpcError(new CloudRequestError("already_processed", 409)).message).toContain("already handled");
  });
});

describe("plan 298: the 2026-11-28 review (Fable and Codex Astra)", () => {
  it("Astra #1, Fable #9: a purchase paid more than 30 days after its checkout opened is kept, on the server's word, and redeemed", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("plan.checkout", {});
    const [claim] = await claimsOf(backend);
    clock.now += 31 * DAY;
    fake.pay(claim!.id);
    expect((await client.call("plan.claimStatus", {})).purchase?.claim).toBe("paid");
    expect(await backend.store.secrets.has(claimSecret(claim!.id))).toBe(true);
    await client.call("accounts.addImap", imap("late@example.com"));
    await client.call("plan.sendCode", {});
    expect((await client.call("plan.verifyCode", { code: fake.lastCode("late@example.com")! })).plan.tier).toBe("pro");
  });

  it("Fable #4: a purchase paid while already signed in becomes Pro on the next wake-up, with no new code", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("signed@example.com"));
    await client.call("plan.sendCode", {});
    // signed in, nothing to show for it yet
    expect(await errorOf(client.call("plan.verifyCode", { code: fake.lastCode("signed@example.com")! }))).not.toBeNull();
    await client.call("plan.checkout", {});
    fake.pay();
    await client.call("plan.claimStatus", {});
    const codes = paths(fake).filter((p) => p === "/v1/auth/code").length;
    clock.now += 60_000;
    await client.call("sync.focus", { focused: true });
    await expect.poll(() => backend.pro.isPro()).toBe(true);
    expect(paths(fake).filter((p) => p === "/v1/auth/code").length).toBe(codes);
  });

  it("Fable #4: a purchase the server no longer has is skipped, not a failed sign-in", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await client.call("plan.checkout", {});
    const [gone] = await claimsOf(backend);
    fake.pay(gone!.id);
    await client.call("plan.claimStatus", {});
    fake.forget(gone!.id);
    await client.call("accounts.addImap", imap("skipped@example.com"));
    await client.call("plan.sendCode", {});
    // signed in; no Pro to show (the purchase is gone), said as such, not as a refusal of the sign-in
    const error = await errorOf(client.call("plan.verifyCode", { code: fake.lastCode("skipped@example.com")! }));
    expect(error?.code).toBe("NOT_FOUND");
    expect(await claimsOf(backend)).toEqual([]);
    expect(await backend.store.secrets.has(SECRET.session)).toBe(true);
  });

  it("Fable #5: one caller cancelling doesn't fail the others waiting on the same credential", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    await client.call("plan.consentAi", { consent: true });
    const release = fake.hold("/v1/ai/credential");
    const first = new AbortController();
    const a = backend.pro.aiCredential(first.signal);
    const b = backend.pro.aiCredential();
    // the shared request is on its way before the first caller gives up
    await expect.poll(() => paths(fake).includes("/v1/ai/credential")).toBe(true);
    first.abort();
    await expect(a).rejects.toBeDefined();
    release();
    expect((await b).token).toEqual(expect.any(String));
  });

  it("Astra #8: a pause belongs to the session it happened in: signing in again starts unpaused", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    backend.pro.notePaused(clock.now + 10 * DAY);
    expect(backend.pro.pausedUntil()).not.toBeNull();
    await client.call("plan.sendCode", {});
    await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    expect(backend.pro.pausedUntil()).toBeNull();
  });

});

describe("plan 304: Terno's code, filled in from the owner's own mailbox", () => {
  /** the code mailed to the owner, as the owner's mailbox stores it once it arrives */
  async function arrives(backend: Backend, accountId: number, code: string, o: { spam?: boolean; trash?: boolean; from?: string } = {}) {
    await backend.store.sync.ingest(
      [msg({ accountId, from: { name: "Terno", email: o.from ?? "signin@terno.app" }, subject: "Your Terno code", bodyText: `Your Terno code is ${code}.\n\nIt works for 10 minutes.`, date: clock.now, isSpam: o.spam ?? false, isTrash: o.trash ?? false })],
      { applyFilters: false, now: clock.now, classifier: null },
    );
    backend.codeWatch.changed(accountId);
  }

  it("watches only once a code was mailed: the code from Terno's sender, in Spam too, comes to the window that asked", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    const ana = await client.call("accounts.addImap", imap("ana@example.com"));
    // nothing sent yet: nothing to watch for
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: false });
    await client.call("plan.sendCode", {});
    const codes: (string | null)[] = [];
    client.on("proCode", ({ code }) => codes.push(code));
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: true });
    // someone else's mail, and Terno's in the Trash, are passed over
    await arrives(backend, ana.id, "111111", { from: "signin@evil.example" });
    await arrives(backend, ana.id, "222222", { trash: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(codes).toEqual([]);
    await arrives(backend, ana.id, fake.lastCode("ana@example.com")!, { spam: true });
    await expect.poll(() => codes).toEqual([fake.lastCode("ana@example.com")]);
    // confirmed: the watch is over, and the window hears it
    await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! }).catch(() => {});
    expect(backend.codeWatch.watching).toBe(false);
    await expect.poll(() => codes.at(-1)).toBeNull();
  });

  it("Codex review #2: a new code sent ends the watch for the one before (another window can't fill in the old one)", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", {});
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: true });
    const heard: (string | null)[] = [];
    client.on("proCode", ({ code }) => heard.push(code));
    await client.call("plan.sendCode", {});
    expect(backend.codeWatch.watching).toBe(false);
    await expect.poll(() => heard).toEqual([null]);
  });

  it("a code that wasn't mailed (the dev outbox) is typed, as before: nothing is watched", async () => {
    const fake = await cloud();
    fake.mailFrom = null;
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", {});
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: false });
    expect(backend.codeWatch.watching).toBe(false);
  });

  it("the window's field going away or the code being confirmed ends the watch; plan 320: an owner change doesn't (the code's mailbox is still here)", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", {});
    await client.call("plan.watchCode", {});
    await client.call("plan.stopCodeWatch", {});
    expect(backend.codeWatch.watching).toBe(false);
    // confirmed by typing: the code is used, nothing more to watch for
    await client.call("plan.watchCode", {});
    await errorOf(client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! }));
    expect(backend.codeWatch.watching).toBe(false);
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: false });
    // a new code, then a new owner: the code went to ana's mailbox, still here, and is still watched for there
    await client.call("plan.sendCode", {});
    await client.call("plan.watchCode", {});
    const work = await client.call("accounts.addImap", imap("work@acme.studio"));
    await client.call("identity.changeOwner", { accountId: work.id, password: "pw-work@acme.studio" });
    await settle();
    expect(backend.codeWatch.watching).toBe(true);
  });
});


describe("plan 320 §3.4: a Terno account whose mailbox isn't on this Mac", () => {
  const recordOf = async (backend: Backend) => backend.store.settings.get<{ accountId: string | null; email: string | null; owner: string | null }>(RECORD_KEY, { accountId: null, email: null, owner: null });

  it("signs in by its address (the code isn't watched for: its mailbox isn't here), keeps the owner's, and stays signed in while the owner is unchanged", async () => {
    const fake = await cloud();
    fake.subscription("ana@gmail.com", { status: "active", periodEnd: NOW + 20 * DAY });
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    const ana = await client.call("accounts.addImap", imap("ana@example.com"));
    const heard = await hooks(backend);
    expect(await client.call("plan.sendCode", { email: " Ana@Gmail.com " })).toEqual({ email: "Ana@Gmail.com", device: true });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/auth/code", body: { email: "Ana@Gmail.com" } });
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: false });
    const state = await client.call("plan.verifyCode", { code: fake.lastCode("ana@gmail.com")!, email: "Ana@Gmail.com" });
    expect(state.plan.tier).toBe("pro");
    expect(state.purchase).toMatchObject({ account: "ana@gmail.com", signInAgain: false, aiConsent: true });
    const record = await recordOf(backend);
    expect(record).toMatchObject({ email: "ana@gmail.com", owner: "ana@example.com" });
    await expect.poll(() => heard.heard).toEqual([`in:${record.accountId}`]);
    // linked by the account signed in, not the owner: its Pro is asked for
    const asked = paths(fake).filter((p) => p === "/v1/entitlement").length;
    await client.call("plan.refresh", {});
    expect(paths(fake).filter((p) => p === "/v1/entitlement").length).toBe(asked + 1);
    // an owner event with the same address (the owner's mailbox removed: the owner row stays) keeps it
    await client.call("accounts.remove", { id: ana.id });
    await backend.emitOwner();
    await settle();
    expect(backend.pro.isPro()).toBe(true);
    expect(paths(fake)).not.toContain("/v1/auth/signout");
    expect(await backend.store.secrets.has(SECRET.session)).toBe(true);
  });

  it("the code's watch follows the connected mailbox that holds the account's address, not the owner's", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("ana@example.com"));
    const leo = await client.call("accounts.addImap", imap("leo@work.example"));
    await client.call("plan.sendCode", { email: "leo@work.example" });
    const codes: (string | null)[] = [];
    client.on("proCode", ({ code }) => codes.push(code));
    expect(await client.call("plan.watchCode", {})).toEqual({ watching: true });
    await backend.store.sync.ingest([msg({ accountId: leo.id, from: { name: "Terno", email: "signin@terno.app" }, subject: "Your Terno code", bodyText: `Your Terno code is ${fake.lastCode("leo@work.example")}.`, date: clock.now })], { applyFilters: false, now: clock.now, classifier: null });
    backend.codeWatch.changed(leo.id);
    await expect.poll(() => codes).toEqual([fake.lastCode("leo@work.example")]);
  });

  it("a purchase made here redeems to the account signed in here, whatever its address (no new account is made)", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", { email: "ana@gmail.com" });
    // signed in, no Pro on it yet
    expect((await errorOf(client.call("plan.verifyCode", { code: fake.lastCode("ana@gmail.com")!, email: "ana@gmail.com" })))?.message).toBe("There’s no Pro subscription on ana@gmail.com.");
    await client.call("plan.checkout", {});
    fake.pay();
    const state = await client.call("plan.claimStatus", {});
    expect(state.plan.tier).toBe("pro");
    expect(state.purchase).toMatchObject({ account: "ana@gmail.com", claim: "none" });
    expect(paths(fake)).toContain("/v1/claims/redeem");
    expect(paths(fake)).not.toContain("/v1/claims/start");
  });

  it("a purchase asked about before it was paid, then an account connected without leaving the window: it's asked about again, and Pro starts", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("plan.checkout", {});
    // back in the window before the payment went through
    await client.call("sync.focus", { focused: true });
    await expect.poll(() => paths(fake).filter((p) => p === "/v1/claims/status").length).toBe(1);
    fake.pay();
    // the account is connected without waiting for the server's answer
    const release = fake.hold("/v1/claims/status");
    await client.call("accounts.addImap", imap("ana@example.com"));
    expect(backend.pro.isPro()).toBe(false);
    release();
    await expect.poll(() => backend.pro.isPro()).toBe(true);
  });

  it("a purchase known as paid starts with the account, whatever a status request would say", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("plan.checkout", {});
    fake.pay();
    await client.call("sync.focus", { focused: true });
    await expect.poll(async () => (await claimsOf(backend))[0]?.state).toBe("paid");
    fake.onRequest = async (path) => {
      if (path === "/v1/claims/status") throw new Error("down for a moment");
    };
    await client.call("accounts.addImap", imap("ana@example.com"));
    await expect.poll(() => backend.pro.isPro()).toBe(true);
  });

  it("an owner change made while Terno wasn't running is followed at start: the Mac leaves the account", async () => {
    const fake = await cloud();
    const dir = profile();
    const run = await proRun(fake, { dir });
    await run.backend.store.settings.set(RECORD_KEY, { ...(await run.backend.store.settings.get<Record<string, unknown>>(RECORD_KEY, {})), owner: "someone@else.example" });
    await run.stop();
    const again = setup({ cloud: fake, dir });
    await again.backend.start();
    expect(again.backend.pro.isPro()).toBe(false);
    expect((await recordOf(again.backend)).accountId).toBeNull();
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/auth/signout", body: { unpair: true } });
  });
});

describe("plan 320 §3.5: Sign out, chosen", () => {
  it("leaves the Terno account and unpairs: Pro, the session and the AI credential go, the purchases and the AI switch stay; a code signs in again", async () => {
    const fake = await cloud();
    const { client, backend, mcp } = await proRun(fake);
    expect(await errorOf(mcp.call("plan.signOut", {}))).not.toBeNull();
    await client.call("plan.consentAi", { consent: false });
    const heard = await hooks(backend);
    const out = await client.call("plan.signOut", {});
    expect(out.plan.tier).toBe("free");
    expect(out.purchase).toMatchObject({ account: null, signInAgain: false, aiConsent: false });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/auth/signout", body: { unpair: true } });
    expect(await backend.store.secrets.has(SECRET.session)).toBe(false);
    await expect(backend.pro.aiCredential()).rejects.toMatchObject({ reason: "notPro" });
    await expect.poll(() => heard.heard).toEqual([`out:${heard.account}`]);
    // nothing more is asked for the account left
    const before = fake.calls.length;
    await client.call("plan.refresh", {});
    expect(fake.calls.length).toBe(before);
    // signed in again: Pro back, Terno AI still as the user left it (off)
    await client.call("plan.sendCode", {});
    const back = await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    expect(back.plan.tier).toBe("pro");
    expect(back.purchase?.aiConsent).toBe(false);
    await expect.poll(() => heard.heard).toEqual([`out:${heard.account}`, `in:${heard.account}`]);
  });

  it("plan 320's substrate review (A5, G11): the sync engine hears it's leaving while the account is still held, and signing out waits for its key to go", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    const host = (backend.pro as unknown as { host: ProHost }).host;
    const order: string[] = [];
    host.onSigningOut = async (id) => {
      const held = (await backend.store.settings.get<{ accountId: string | null }>(RECORD_KEY, { accountId: null })).accountId;
      order.push(`leaving, still held: ${id === held}`);
    };
    host.onSignedOut = async () => {
      await new Promise((r) => setTimeout(r, 50));
      order.push("key gone");
    };
    await client.call("plan.signOut", {});
    expect(order).toEqual(["leaving, still held: true", "key gone"]);
  });

  it("plan 371 (Astra's review 5): what's shared under the account is taken back before its session ends and this Mac is unpaired", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    const host = (backend.pro as unknown as { host: ProHost }).host;
    let signedOutBefore: boolean | null = null;
    host.beforeSigningOut = async () => {
      signedOutBefore = fake.calls.some((c) => c.path === "/v1/auth/signout");
    };
    await client.call("plan.signOut", {});
    expect(signedOutBefore).toBe(false);
    expect(fake.calls.some((c) => c.path === "/v1/auth/signout")).toBe(true);
  });

  it("signing in to another Terno account leaves the one held here first (its session ended and unpaired)", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    const heard = await hooks(backend);
    await client.call("plan.sendCode", { email: "other@gmail.com" });
    await errorOf(client.call("plan.verifyCode", { code: fake.lastCode("other@gmail.com")!, email: "other@gmail.com" }));
    expect(fake.calls.find((c) => c.path === "/v1/auth/signout")?.body).toEqual({ unpair: true });
    const now = (await backend.store.settings.get<{ accountId: string }>(RECORD_KEY, { accountId: "" })).accountId;
    expect(now).not.toBe(heard.account);
    await expect.poll(() => heard.heard).toEqual([`out:${heard.account}`, `in:${now}`]);
  });
});

describe("plan 308: Terno's plans, from its server", () => {
  const PRO: CatalogTier = { id: "pro", rank: 10, lang: "", name: "Pro", tagline: "", benefits: [], month: { cents: 1500, currency: "USD" }, year: { cents: 14_400, currency: "USD" } };
  const PLUS: CatalogTier = { id: "pro_plus", rank: 20, lang: "en", name: "Pro+", tagline: "For heavy use", benefits: ["Four times the AI"], month: { cents: 3000, currency: "USD" }, year: null };
  /** Pro+ on sale beside Pro, at this revision (its prices changed, or taken off sale, where said) */
  const sellPlus = (fake: FakeCloud, revision = 2, o: { proMonth?: number; plusMonth?: number; noPlus?: boolean } = {}) => {
    const pro = { ...PRO, month: { cents: o.proMonth ?? 1500, currency: "USD" } };
    const plus = { ...PLUS, month: { cents: o.plusMonth ?? 3000, currency: "USD" } };
    fake.plans = () => ({ revision, tiers: o.noPlus ? [pro] : [pro, plus], known: [{ id: "pro", rank: 10, name: "Pro" }, { id: "pro_plus", rank: 20, name: "Pro+" }] });
  };
  const plansRead = (fake: FakeCloud) => paths(fake).filter((p) => p === "/v1/plans").length;

  it("are read only when a Pro screen asks, at most hourly, never at launch; the offer is theirs; a failed read keeps the last", async () => {
    const fake = await cloud();
    sellPlus(fake);
    const { client, backend, events } = setup({ cloud: fake });
    await backend.start();
    await client.call("sync.focus", { focused: true });
    await settle();
    expect(fake.calls).toEqual([]);
    expect((await client.call("app.bootstrap", {})).plan?.offer).toEqual({ available: true, tiers: [BUILT_IN_PRO], revision: null });

    const state = await client.call("plan.catalog", {});
    expect(state.offer).toEqual({
      available: true,
      revision: 2,
      // Pro has no words of its own on the server: the app's own; Pro+ is worded by the catalog
      tiers: [
        { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: { amount: 15, currency: "USD" }, yearly: { amount: 144, currency: "USD" } },
        { id: "pro_plus", rank: 20, name: "Pro+", tagline: "For heavy use", benefits: ["Four times the AI"], monthly: { amount: 30, currency: "USD" }, yearly: null },
      ],
    });
    expect(events.at(-1)?.offer.revision).toBe(2);
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/plans", auth: null, body: { lang: "en" } });
    await client.call("plan.catalog", {});
    expect(plansRead(fake)).toBe(1);

    // an hour on, read again; unreachable, the last read stands and isn't tried again for a while
    clock.now += 61 * 60_000;
    fake.down = true;
    expect((await client.call("plan.catalog", {})).offer.revision).toBe(2);
    expect(plansRead(fake)).toBe(2);
    await client.call("plan.catalog", {});
    expect(plansRead(fake)).toBe(2);
    fake.down = false;
    clock.now += 6 * 60_000;
    sellPlus(fake, 3);
    expect((await client.call("plan.catalog", {})).offer.revision).toBe(3);
  });

  it("a checkout sends the plan and the revision shown; plans changed since go on at the same price, else say the new price or that it's gone; a server that sells another plan isn't opened", async () => {
    const fake = await cloud();
    sellPlus(fake);
    const { client, events, opened } = setup({ cloud: fake });
    await client.call("plan.catalog", {});
    await client.call("plan.checkout", { tier: "pro_plus" });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/checkout", body: { interval: "month", tier: "pro_plus", revision: 2 } });
    expect(opened).toEqual([fake.checkoutUrl]);

    // the owner (2026-11-29): the plans changed, Pro's yearly price didn't: it goes on at once, on the plans read again
    sellPlus(fake, 3);
    await client.call("plan.checkout", { tier: "pro", interval: "year", revision: 2, price: { amount: 144, currency: "USD" } });
    expect(fake.calls.filter((c) => c.path === "/v1/checkout").map((c) => c.body.revision)).toEqual([2, 2, 3]);
    expect(opened).toHaveLength(2);
    expect(events.at(-1)?.offer.revision).toBe(3);

    // Pro's monthly price changed: nothing opens, the window shows the new price, and says it
    sellPlus(fake, 4, { proMonth: 1800 });
    expect((await errorOf(client.call("plan.checkout", { tier: "pro", interval: "month", revision: 3, price: { amount: 15, currency: "USD" } })))?.message).toBe("Pro now costs $18 a month.");
    expect(events.at(-1)?.offer.tiers[0]?.monthly).toEqual({ amount: 18, currency: "USD" });
    expect(opened).toHaveLength(2);

    // (not the checkout already open for Pro+ monthly, which opens again as it is)
    fake.saysTier = false;
    const other = await errorOf(client.call("plan.checkout", { tier: "pro_plus", interval: "year", revision: 4 }));
    expect(other?.message).toBe("That plan isn’t available right now. Try again later.");
    fake.saysTier = true;
    // taken off sale since it was shown
    sellPlus(fake, 5, { proMonth: 1800, noPlus: true });
    expect((await errorOf(client.call("plan.checkout", { tier: "pro_plus", interval: "year", revision: 4, price: { amount: 288, currency: "USD" } })))?.message).toBe("Pro+ isn’t sold any more.");
    expect(opened).toHaveLength(2);
  });

  it("plan 459 (Codex review #1): a checkout opened before the price changed isn't reopened for a new choice; Open checkout again still reopens it", async () => {
    const fake = await cloud();
    sellPlus(fake, 2, { noPlus: true });
    const { client, opened } = setup({ cloud: fake });
    await client.call("plan.catalog", {});
    await client.call("plan.checkout", { tier: "pro", interval: "month", revision: 2, price: { amount: 15, currency: "USD" } });
    const checkouts = () => fake.calls.filter((c) => c.path === "/v1/checkout").length;
    expect(checkouts()).toBe(1);
    // the same choice on the same plans: the one open, nothing asked
    await client.call("plan.checkout", { tier: "pro", interval: "month", revision: 2, price: { amount: 15, currency: "USD" } });
    expect(checkouts()).toBe(1);
    // Pro now costs $11.99: the window shows it, and Get Pro asks the server for a checkout at that price
    sellPlus(fake, 3, { noPlus: true, proMonth: 1199 });
    await client.call("plan.checkout", { tier: "pro", interval: "month", revision: 3, price: { amount: 11.99, currency: "USD" } });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/checkout", body: { interval: "month", tier: "pro", revision: 3 } });
    expect(checkouts()).toBe(2);
    // Open checkout again (nothing chosen) reopens the one pending, as it is
    await client.call("plan.checkout", {});
    expect(checkouts()).toBe(2);
    expect(opened).toHaveLength(4);
  });

  it("a subscriber is offered the plan up in their interval; Upgrade moves them, names the new plan and lifts the old limit's pause", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    sellPlus(fake);
    expect((await client.call("app.bootstrap", {})).plan?.upgrade).toBeUndefined();
    const read = await client.call("plan.catalog", {});
    expect(read.plan).toMatchObject({ tier: "pro", tierId: "pro", name: null, interval: "month" });
    expect(read.upgrade).toMatchObject({ id: "pro_plus", name: "Pro+", monthly: { amount: 30, currency: "USD" } });

    // never in another interval than the one priced
    expect((await errorOf(client.call("plan.change", { tier: "pro_plus", revision: 2, interval: "year" })))?.message).toContain("can’t be changed here right now");
    // Codex code review #1, the owner (2026-11-29): Pro+'s price changed since the window showed it: never charged at it;
    // the window shows the new price, and says it
    sellPlus(fake, 3, { plusMonth: 3500 });
    expect((await errorOf(client.call("plan.change", { tier: "pro_plus", revision: 2, interval: "month", price: { amount: 30, currency: "USD" } })))?.message).toBe("Pro+ now costs $35 a month.");
    expect(fake.calls.filter((c) => c.path === "/v1/subscription/change").map((c) => c.body.revision)).toEqual([2, 2]);
    // the plans changed again, the price shown ($35) didn't: it goes on at once, on the plans read again
    sellPlus(fake, 4, { plusMonth: 3500 });
    backend.pro.notePaused(clock.now + 5 * DAY);
    const moved = await client.call("plan.change", { tier: "pro_plus", revision: 3, interval: "month", price: { amount: 35, currency: "USD" } });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/subscription/change", body: { tier: "pro_plus", revision: 4, interval: "month" } });
    expect(moved.plan).toMatchObject({ tier: "pro", tierId: "pro_plus", name: "Pro+" });
    expect(moved.upgrade).toBeUndefined();
    expect(backend.pro.pausedUntil()).toBeNull();
    // nothing higher: refused in plain words
    expect((await errorOf(client.call("plan.change", { tier: "pro_plus", revision: 4, interval: "month" })))?.message).toContain("can’t be changed here right now");
  });

  it("Codex code review #7: a plan changed on another Mac, read in a refresh, lifts this one's pause", async () => {
    const fake = await cloud();
    const { client, backend } = await proRun(fake);
    backend.pro.notePaused(clock.now + 5 * DAY);
    await client.call("plan.refresh", {});
    expect(backend.pro.pausedUntil()).not.toBeNull();
    fake.subscription("ana@example.com", { status: "active", periodEnd: NOW + 30 * DAY, tier: "pro_plus", interval: "month" });
    await client.call("plan.refresh", {});
    expect(backend.pro.pausedUntil()).toBeNull();
  });

  describe("plan 462: a window that showed a price but not which plans buys only at that price", () => {
    const BUILT_MONTH = { amount: BUILT_IN_PRO.monthly!.amount, currency: "USD" };
    const atBuiltIn = (fake: FakeCloud, revision: number) => {
      fake.plans = () => ({ revision, tiers: [{ ...PRO, month: { cents: Math.round(BUILT_IN_PRO.monthly!.amount * 100), currency: "USD" }, year: { cents: Math.round(BUILT_IN_PRO.yearly!.amount * 100), currency: "USD" } }], known: [{ id: "pro", rank: 10, name: "Pro" }] });
    };

    it("the built-in Pro, no plans read: they're read first; at another price nothing opens and the window hears it, at its own it goes on", async () => {
      const fake = await cloud();
      // the server still sells the price before the built-in's
      sellPlus(fake, 3, { proMonth: 1500, noPlus: true });
      const { client, events, opened } = setup({ cloud: fake });
      expect((await errorOf(client.call("plan.checkout", { interval: "month", price: BUILT_MONTH })))?.message).toBe("Pro now costs $15 a month.");
      expect(paths(fake)).not.toContain("/v1/checkout");
      expect(opened).toEqual([]);
      expect(plansRead(fake)).toBe(1);
      expect(events.at(-1)?.offer.tiers[0]?.monthly).toEqual({ amount: 15, currency: "USD" });

      const at = await cloud();
      atBuiltIn(at, 7);
      const fresh = setup({ cloud: at });
      await fresh.client.call("plan.checkout", { interval: "year", price: { amount: BUILT_IN_PRO.yearly!.amount, currency: "USD" } });
      expect(paths(at).filter((p) => p === "/v1/plans" || p === "/v1/checkout")).toEqual(["/v1/plans", "/v1/checkout"]);
      expect(at.calls.at(-1)).toMatchObject({ path: "/v1/checkout", body: { interval: "year", tier: "pro", revision: 7 } });
      expect(fresh.opened).toEqual([at.checkoutUrl]);
    });

    it("a price shown without an interval is a monthly choice (the contract), held to that price like any other (Codex review #2)", async () => {
      const fake = await cloud();
      fake.noPlans = true;
      const { client, opened } = setup({ cloud: fake });
      expect((await errorOf(client.call("plan.checkout", { price: BUILT_MONTH })))?.message).toBe("That plan isn’t available right now. Try again later.");
      const sells = await cloud();
      sellPlus(sells, 3, { proMonth: 1500, noPlus: true });
      const other = setup({ cloud: sells });
      expect((await errorOf(other.client.call("plan.checkout", { price: BUILT_MONTH })))?.message).toBe("Pro now costs $15 a month.");
      expect([...paths(fake), ...paths(sells)]).not.toContain("/v1/checkout");
      expect([...opened, ...other.opened]).toEqual([]);
    });

    it("in Spanish, the new price is written as the windows write prices", async () => {
      const fake = await cloud();
      sellPlus(fake, 3, { proMonth: 1550, noPlus: true });
      const { client } = setup({ cloud: fake });
      setLocale("es", es);
      try {
        const price = new Intl.NumberFormat(localeTag(), { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(15.5);
        const said = (await errorOf(client.call("plan.checkout", { interval: "month", price: BUILT_MONTH })))?.message;
        expect(said).toContain(price);
        expect(said).not.toContain("15,50 US$");
      } finally {
        setLocale("en", en);
      }
    });

    it("plans read after the window drew: its price is checked against them, never bought at theirs unseen", async () => {
      const fake = await cloud();
      sellPlus(fake, 0, { proMonth: 1500, noPlus: true });
      const { client, opened } = setup({ cloud: fake });
      await client.call("plan.catalog", {});
      expect((await errorOf(client.call("plan.checkout", { interval: "month", price: BUILT_MONTH })))?.message).toBe("Pro now costs $15 a month.");
      expect(paths(fake)).not.toContain("/v1/checkout");
      expect(opened).toEqual([]);
      // at the plans' own price it goes on, on their revision, without reading them again
      await client.call("plan.checkout", { interval: "month", price: { amount: 15, currency: "USD" } });
      expect(plansRead(fake)).toBe(1);
      expect(fake.calls.at(-1)).toMatchObject({ path: "/v1/checkout", body: { interval: "month", revision: 0 } });
    });

    it("a read under way is shared, not made twice; a server with no plans or unreachable sells nothing at a price it can't confirm", async () => {
      const fake = await cloud();
      atBuiltIn(fake, 4);
      const { client, opened } = setup({ cloud: fake });
      await Promise.all([client.call("plan.catalog", {}), client.call("plan.checkout", { interval: "month", price: BUILT_MONTH })]);
      expect(plansRead(fake)).toBe(1);
      expect(opened).toEqual([fake.checkoutUrl]);

      // a rollback to a server from before plan 308: it sells its own products, at prices it doesn't say
      const old = await cloud();
      old.noPlans = true;
      const rolledBack = setup({ cloud: old });
      expect((await errorOf(rolledBack.client.call("plan.checkout", { interval: "month", price: BUILT_MONTH })))?.message).toBe("That plan isn’t available right now. Try again later.");
      // then an outage: said as one, not as no plans
      old.down = true;
      expect((await errorOf(rolledBack.client.call("plan.checkout", { interval: "month", price: BUILT_MONTH })))?.message).toBe("Terno’s server can’t be reached right now. Check your connection and try again.");
      expect(paths(old)).not.toContain("/v1/checkout");
      expect(rolledBack.opened).toEqual([]);
    });
  });

  it("Codex code review #10: a server with no plans (from before plan 308, a rollback) sells the built-in Pro again; unreachable keeps the last", async () => {
    const fake = await cloud();
    sellPlus(fake);
    const { client } = setup({ cloud: fake });
    expect((await client.call("plan.catalog", {})).offer.revision).toBe(2);
    clock.now += 61 * 60_000;
    fake.down = true;
    expect((await client.call("plan.catalog", {})).offer.revision).toBe(2);
    fake.down = false;
    fake.noPlans = true;
    clock.now += 6 * 60_000;
    expect((await client.call("plan.catalog", {})).offer).toEqual({ available: true, tiers: [BUILT_IN_PRO], revision: null });
  });

  it("a yearly subscriber isn't offered a plan sold only monthly", async () => {
    const fake = await cloud();
    const { client } = setup({ cloud: fake });
    await client.call("plan.checkout", { interval: "year" });
    fake.pay();
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.sendCode", {});
    await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    sellPlus(fake);
    const state = await client.call("plan.catalog", {});
    expect(state.plan).toMatchObject({ tier: "pro", interval: "year" });
    expect(state.upgrade).toBeUndefined();
  });

  it("the relay's hint: the prompt shows where a plan up is sold, kept at most hourly, gone for a month once dismissed", async () => {
    const fake = await cloud();
    sellPlus(fake);
    const free = setup({ cloud: fake });
    free.backend.pro.noteHint();
    await settle();
    expect(fake.calls).toEqual([]);

    const { client, backend, events } = await proRun(fake);
    // a monthly subscriber: the allowance renews with the period, before the relay says anything
    expect((await client.call("app.bootstrap", {})).plan?.aiRenews).toBe(NOW + 30 * DAY);
    backend.pro.noteHint(NOW + 3 * DAY);
    // the plans read for it (the prompt names the plan up)
    await expect.poll(() => events.at(-1)?.suggestUpgrade).toBe(true);
    // and the relay's renewal date is what's said
    expect(events.at(-1)?.aiRenews).toBe(NOW + 3 * DAY);
    expect(events.at(-1)?.upgrade?.id).toBe("pro_plus");
    const writes = plansRead(fake);
    backend.pro.noteHint();
    await settle();
    expect(plansRead(fake)).toBe(writes);

    // twenty days into the month: heard again, then dismissed
    clock.now = NOW + 20 * DAY;
    backend.pro.noteHint();
    await expect.poll(async () => (await client.call("app.bootstrap", {})).plan?.suggestUpgrade).toBe(true);
    expect((await client.call("plan.dismissHint", {})).suggestUpgrade).toBeUndefined();
    clock.now += 2 * 60 * 60_000;
    backend.pro.noteHint();
    await settle();
    expect((await client.call("app.bootstrap", {})).plan?.suggestUpgrade).toBeUndefined();
    // Codex code review #12: the next period (the month renewed at NOW + 30 days), heard again: shown again, though only
    // ten days have passed since the dismissal
    clock.now = NOW + 30 * DAY + 60_000;
    backend.pro.noteHint();
    await expect.poll(async () => (await client.call("app.bootstrap", {})).plan?.suggestUpgrade).toBe(true);
  });
});

describe("plan 345: Dev Stuff's simulated purchase", () => {
  it("only on a dev run whose Pro server is its stand-in, and only for the window", async () => {
    const fake = await cloud();
    const plain = setup({ cloud: fake });
    expect(await plain.client.call("dev.standIn", {})).toEqual({ on: false });
    expect((await errorOf(plain.client.call("dev.simulatePayment", {})))?.code).toBe("FORBIDDEN");
    const dev = setup({ cloud: fake, standIn: true });
    expect(await dev.client.call("dev.standIn", {})).toEqual({ on: true });
    // an agent can't reach either (not in the agents' methods at all)
    expect(await errorOf(dev.mcp.call("dev.standIn", {}))).not.toBeNull();
    expect(await errorOf(dev.mcp.call("dev.simulatePayment", {}))).not.toBeNull();
  });

  it("pays this Mac's newest checkout, and Pro starts with Terno AI on and its welcome due; with no checkout open it says so", async () => {
    const fake = await cloud();
    const { client } = setup({ cloud: fake, standIn: true });
    await client.call("accounts.addImap", imap("dev@example.com"));
    expect((await errorOf(client.call("dev.simulatePayment", {})))?.message).toContain("no checkout open");
    await client.call("plan.checkout", {});
    // another install's checkout at the same server is never the one paid
    const other = setup({ cloud: fake });
    await other.client.call("plan.checkout", {});
    const state = await client.call("dev.simulatePayment", {});
    expect(state.plan.tier).toBe("pro");
    expect(state.purchase).toMatchObject({ aiConsent: true, welcome: NOW });
    expect((await other.client.call("plan.claimStatus", {})).purchase?.claim).toBe("pending");
  });

  it("keeps the stand-in's purchase apart: a dev run on the real profile never touches the real Pro record or credentials", async () => {
    const fake = await cloud();
    const dir = profile();
    // the real Pro, as the installed app left it in this profile
    const real = setup({ cloud: fake, dir });
    await real.backend.start();
    await real.client.call("plan.checkout", {});
    const before = await real.backend.store.settings.get<Record<string, unknown>>(RECORD_KEY, {});
    const install = await real.backend.store.secrets.get(SECRET.install);
    await real.stop();
    // a dev run on that profile, its stand-in as Pro's server: a simulated purchase all the way to Pro
    const local = await cloud();
    const dev = setup({ cloud: local, dir, standIn: true });
    await dev.backend.start();
    await dev.client.call("accounts.addImap", imap("dev@example.com"));
    await dev.client.call("plan.checkout", {});
    // Codex code review #8: the stand-in's purchase proof is kept under its own name too
    const [simulated] = (await dev.backend.store.settings.get<{ claims: { id: string }[] }>("cloud:stand-in", { claims: [] })).claims;
    expect(await dev.backend.store.secrets.get(`cloud:claim:${simulated!.id}`)).toBeNull();
    expect(await dev.backend.store.secrets.get(`cloud:stand-in:claim:${simulated!.id}`)).not.toBeNull();
    expect((await dev.client.call("dev.simulatePayment", {})).plan.tier).toBe("pro");
    // Codex code review #6: the profile's own provider isn't marked as waiting for its word after Pro
    await settle();
    expect((await dev.backend.store.settings.get<{ ai?: { afterPro?: boolean } }>("app", {})).ai?.afterPro).toBeUndefined();
    expect(await dev.backend.store.settings.get<Record<string, unknown>>(RECORD_KEY, {})).toEqual(before);
    expect(await dev.backend.store.secrets.get(SECRET.install)).toEqual(install);
    expect(await dev.backend.store.secrets.get(SECRET.session)).toBeNull();
    await dev.stop();
  });

  it("a dev demo (./run.sh demo) sells the stand-in's simulated Pro and starts it for the demo's first account; a demo with Terno's server still sells nothing", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake, standIn: true, demo: true });
    await backend.start();
    // the demo's accounts (the desktop seeds the mailbox); a demo never has an owner
    await client.call("accounts.addImap", imap("demo-first@example.com"));
    await client.call("accounts.addImap", imap("demo-second@example.com"));
    const first = (await backend.store.accounts.list())[0]!.email;
    expect(await backend.store.owner.get()).toBeNull();
    expect((await client.call("app.bootstrap", {})).plan?.offer).toMatchObject({ available: true, standIn: true });
    await client.call("plan.checkout", {});
    const state = await client.call("dev.simulatePayment", {});
    expect(state.plan.tier).toBe("pro");
    expect(state.purchase).toMatchObject({ account: first, aiConsent: true, welcome: NOW });
    // a demo pointed at a real server (never a dev stand-in) still refuses
    const real = setup({ cloud: await cloud(), demo: true });
    await real.backend.start();
    expect(await errorOf(real.client.call("plan.checkout", {}))).not.toBeNull();
  });
});

describe("plan 320 (owner, 2026-12-08): Pro from the connected account itself", () => {
  it("the connect's ID token, with Terno's nonce in it: Pro with nothing typed; a sign-out sticks; a Mac signed in asks for no nonce", async () => {
    const fake = await cloud();
    const buyer = await proRun(fake);
    await buyer.client.call("plan.sendCode", {});
    await buyer.client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("ana@example.com"));
    // a Mac signed in already asks for none
    expect(await buyer.backend.pro.providerNonce()).toBeNull();
    const nonce = (await backend.pro.providerNonce())!;
    expect(nonce).toEqual(expect.any(String));
    expect(await backend.pro.signInWithProvider("google", `stand-in:ana@example.com:${nonce}`, "ana@example.com")).toBe(true);
    expect(backend.pro.isPro()).toBe(true);
    expect((await client.call("app.bootstrap", {})).plan?.purchase?.account).toBe("ana@example.com");
    // signed out by the person: the same address's proof doesn't sign it in again
    await client.call("plan.signOut", {});
    const again = (await backend.pro.providerNonce())!;
    expect(await backend.pro.signInWithProvider("google", `stand-in:ana@example.com:${again}`, "ana@example.com")).toBe(false);
    expect(backend.pro.isPro()).toBe(false);
    // …until the person signs in by hand once
    await client.call("plan.sendCode", {});
    await client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    await client.call("plan.signOut", {}).catch(() => {});
  });

  it("plan 386 (Astra's code review of step 3, 1): a terno.app subscriber connects Gmail on the phone with its iOS client; that sign-in's ID token starts Pro, so nothing is offered to buy", async () => {
    const fake = await cloud();
    // a web subscription, bought on the desktop and signed in there
    const buyer = await proRun(fake);
    await buyer.client.call("plan.sendCode", {});
    await buyer.client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    const iphone = "616504883804-ios.apps.googleusercontent.com";
    const given: { clientId: string; nonce?: string }[] = [];
    const phone = setup({
      cloud: fake,
      host: { kind: "mobile" } as HostInfo,
      googleClients: { preferred: iphone, clients: [{ clientId: iphone, clientSecret: "" }] },
      providers: {
        ...registry,
        // Google's sign-in on the phone: its ID token carries Terno's nonce (the stand-in server's token names the address)
        async connectGmail(opts) {
          const { nonce } = opts as { nonce?: string };
          given.push({ clientId: opts.clientId, nonce });
          return { email: "ana@example.com", name: "Ana", sub: "g-ana", emailVerified: true, refreshToken: "r", grantedScopes: ["https://www.googleapis.com/auth/gmail.modify"], idToken: `stand-in:ana@example.com:${nonce}` };
        },
      },
    });
    await phone.backend.start();
    // Free and sold through the App Store before the account (Welcome's Terno Pro step; "Already have Pro?" skips it)
    const before = (await phone.client.call("app.bootstrap", {})).plan!;
    expect(proOfferEligible({ state: before, simulated: false, demo: false })).toBe(true);
    await phone.client.call("accounts.connectGmail", {});
    expect(given).toEqual([{ clientId: iphone, nonce: expect.any(String) }]);
    await expect.poll(() => phone.backend.pro.isPro()).toBe(true);
    const state = (await phone.client.call("app.bootstrap", {})).plan!;
    expect(state.plan.tier).toBe("pro");
    expect(state.purchase).toMatchObject({ account: "ana@example.com" });
    // Pro already: My Account's Get Pro (appleOffered, on this eligibility) has nothing to sell
    expect(proOfferEligible({ state, simulated: false, demo: false })).toBe(false);
    expect(paths(fake).filter((p) => p === "/v1/auth/provider")).toHaveLength(1);
  });

  it("an address without Pro: false, no session, the plan stays Free", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    await backend.start();
    await client.call("accounts.addImap", imap("free@example.com"));
    const nonce = (await backend.pro.providerNonce())!;
    expect(await backend.pro.signInWithProvider("microsoft", `stand-in:free@example.com:${nonce}`, "free@example.com")).toBe(false);
    expect((await client.call("app.bootstrap", {})).plan?.purchase?.account ?? null).toBeNull();
  });
});

describe("plan 372: Pro through Apple", () => {
  const phone = { kind: "mobile" } as HostInfo;
  const tx = (token: string | undefined, o: { otx?: string; expires?: number; bundleId?: string; productId?: string } = {}) => appleJws({ originalTransactionId: o.otx ?? "2000000001", ...(token ? { appAccountToken: token } : {}), expiresDate: o.expires ?? NOW + 30 * DAY, ...(o.bundleId ? { bundleId: o.bundleId } : {}), ...(o.productId ? { productId: o.productId } : {}) });

  it("a purchase made ready, bought, sent: Pro starts with no code, bought through Apple; nothing waits as a checkout", async () => {
    const fake = await cloud();
    // the backend is the same on the phone (whose mailbox the tests can't connect: IMAP is the desktop's)
    const { client, events, opened, backend } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    const ready = await client.call("plan.applePrepare", {});
    expect(ready).toEqual({ appAccountToken: expect.stringMatching(/^[0-9a-f-]{36}$/), productId: "app.terno.pro.monthly" });
    // made ready again (the sheet closed, Get Pro again): the same purchase, never a second
    expect((await client.call("plan.applePrepare", {})).appAccountToken).toBe(ready.appAccountToken);
    expect(await claimsOf(backend)).toHaveLength(1);
    // a purchase made ready and not bought is no checkout being paid, and a wake-up doesn't ask about it
    expect((await client.call("app.bootstrap", {})).plan?.purchase?.claim).toBe("none");
    await client.call("sync.focus", { focused: true });
    await settle();
    expect(paths(fake)).not.toContain("/v1/claims/status");

    expect(await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken) })).toEqual({ finish: true, state: "active" });
    await expect.poll(() => events.at(-1)?.plan.tier).toBe("pro");
    const state = await client.call("app.bootstrap", {});
    expect(state.plan?.plan).toEqual({ tier: "pro", renews: true, periodEnd: NOW + 30 * DAY, tierId: "pro", name: null, interval: "month", store: "apple" });
    expect(state.plan?.purchase).toMatchObject({ claim: "none", account: "ana@example.com", aiConsent: true });
    expect(paths(fake)).toContain("/v1/claims/start");
    expect(paths(fake)).not.toContain("/v1/auth/code");
    expect(opened).toEqual([]);
    // sent again (StoreKit's listener after a quit before finish): the same answer, nothing bought twice
    expect(await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken) })).toEqual({ finish: true, state: "active" });
  });

  it("plan 386 §3: bought on the phone's onboarding before any account, quit, then an account connects: Pro starts with no code", async () => {
    const fake = await cloud();
    const dir = profile();
    let run = setup({ cloud: fake, host: phone, dir });
    await run.backend.start();
    // no account: Welcome's Terno Pro step offers it as My Account would
    const offered = (await run.client.call("app.bootstrap", {})).plan!;
    expect(offered.plan.tier).toBe("free");
    expect(offered.offer.available).toBe(true);
    const ready = await run.client.call("plan.applePrepare", {});
    expect(await run.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000020" }) })).toEqual({ finish: true, state: "active" });
    // received, not on: a paid purchase waits for an account (the step says "Add your mail to start Pro")
    await expect.poll(async () => (await run.client.call("app.bootstrap", {})).plan?.purchase?.claim).toBe("paid");
    expect((await run.client.call("app.bootstrap", {})).plan?.plan.tier).toBe("free");
    expect(run.backend.pro.isPro()).toBe(false);
    await run.stop();

    // quit and opened again: still received; then the first account connects (the same profile, opened on the desktop's
    // host only because the tests can connect IMAP there: the phone's Google or Microsoft sign-in adds it the same way)
    run = setup({ cloud: fake, dir });
    await run.backend.start();
    expect((await run.client.call("app.bootstrap", {})).plan?.purchase?.claim).toBe("paid");
    await run.client.call("accounts.addImap", imap("ana@example.com"));
    await expect.poll(() => run.events.at(-1)?.plan.tier).toBe("pro");
    const state = await run.client.call("app.bootstrap", {});
    expect(state.plan?.plan).toMatchObject({ tier: "pro", store: "apple" });
    expect(state.plan?.purchase).toMatchObject({ claim: "none", account: "ana@example.com" });
    expect(paths(fake)).not.toContain("/v1/auth/code");
  });

  it("revision 10: another account's is finished as linked, another app's as refused; unreachable keeps it", async () => {
    const fake = await cloud();
    const buyer = setup({ cloud: fake, host: phone });
    const ready = await buyer.client.call("plan.applePrepare", {});
    await buyer.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000002" }) });

    const other = setup({ cloud: fake, host: phone });
    await other.client.call("plan.applePrepare", {});
    expect(await other.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000002" }) })).toEqual({ finish: true, state: "linked" });
    expect(await other.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000003", bundleId: "com.example.other" }) })).toEqual({ finish: true, state: "refused" });
    // a renewal from the same Apple ID that the server hasn't heard of yet, on an install with no purchase of its own
    // (one with a pending purchase gives it that home): kept for the next start
    const third = setup({ cloud: fake, host: phone });
    expect(await third.client.call("plan.appleSubmit", { jws: tx(undefined, { otx: "2000000004" }) })).toEqual({ finish: false, state: "later" });
    fake.down = true;
    expect(await other.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000002" }) })).toEqual({ finish: false, state: "later" });
  });

  it("Restore makes a purchase only for a transaction the server has no home for (plan 461: after it says so), of its product", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake, host: phone });
    expect(await client.call("plan.appleSubmit", { jws: tx(undefined, { otx: "2000000005", productId: "app.terno.pro.yearly", expires: NOW + 365 * DAY }), restore: true })).toEqual({ finish: true, state: "active" });
    expect(paths(fake).slice(0, 4)).toEqual(["/v1/installs", "/v1/apple/transactions", "/v1/apple/claim", "/v1/apple/transactions"]);
    expect(fake.calls.find((c) => c.path === "/v1/apple/claim")?.body).toEqual({ interval: "year" });
    expect(await claimsOf(backend)).toEqual([expect.objectContaining({ state: "paid" })]);
    // a second Restore: the server knows it now, so no purchase is made
    await client.call("plan.appleSubmit", { jws: tx(undefined, { otx: "2000000005", productId: "app.terno.pro.yearly", expires: NOW + 365 * DAY }), restore: true });
    expect(paths(fake).filter((p) => p === "/v1/apple/claim")).toHaveLength(1);
  });

  it("plan 461 (Codex critique #5): an account that pays through the App Store restores on a new install with its session, never refused as already paying", async () => {
    const fake = await cloud();
    const buyer = setup({ cloud: fake });
    await buyer.client.call("accounts.addImap", imap("ana@example.com"));
    const ready = await buyer.client.call("plan.applePrepare", {});
    await buyer.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000030" }) });
    await expect.poll(() => buyer.backend.pro.isPro()).toBe(true);
    // the same person on a new install, signed in to the same account, restores
    const again = setup({ cloud: fake });
    await again.client.call("accounts.addImap", imap("ana@example.com"));
    await again.client.call("plan.sendCode", {});
    await again.client.call("plan.verifyCode", { code: fake.lastCode("ana@example.com")! });
    const before = paths(fake).filter((p) => p === "/v1/apple/claim").length;
    expect(await again.client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000030" }), restore: true })).toEqual({ finish: true, state: "active" });
    expect(fake.calls.filter((c) => c.path === "/v1/apple/transactions").at(-1)?.body.session).toEqual(expect.any(String));
    expect(paths(fake).filter((p) => p === "/v1/apple/claim")).toHaveLength(before);
    await expect.poll(() => again.backend.pro.isPro()).toBe(true);
    // a yearly renewal (a crossgrade) reaches the account's plan
    await again.client.call("plan.appleSubmit", { jws: tx(undefined, { otx: "2000000030", productId: "app.terno.pro.yearly", expires: NOW + 395 * DAY }) });
    await expect.poll(async () => (await again.client.call("app.bootstrap", {})).plan?.plan).toMatchObject({ interval: "year", periodEnd: NOW + 395 * DAY });
  });

  it("plan 461 (Codex review #3): a Restore the server links to the account held here turns Terno AI on with Pro, unless it was turned off", async () => {
    for (const off of [false, true]) {
      const fake = await cloud();
      const { client, backend } = setup({ cloud: fake });
      await client.call("accounts.addImap", imap("ana@example.com"));
      const ready = await client.call("plan.applePrepare", {});
      await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000040" }) });
      await expect.poll(() => backend.pro.isPro()).toBe(true);
      // Terno AI never decided here (or turned off), the session still held
      const record = await backend.store.settings.get<Record<string, unknown>>(RECORD_KEY, {});
      await backend.store.settings.set(RECORD_KEY, { ...record, aiConsent: false, aiOff: off });
      // another subscription of the same Apple ID, no token, no purchase of this install's: linked to the held account
      expect(await client.call("plan.appleSubmit", { jws: tx(undefined, { otx: "2000000041" }), restore: true })).toEqual({ finish: true, state: "active" });
      expect(paths(fake)).not.toContain("/v1/claims/redeem");
      expect((await client.call("app.bootstrap", {})).plan?.purchase?.aiConsent).toBe(!off);
    }
  });

  it("plan 461: Get Pro yearly makes a yearly purchase ready; bought, the plan is yearly through Apple", async () => {
    const fake = await cloud();
    const { client, backend, events } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    const monthly = await client.call("plan.applePrepare", {});
    const ready = await client.call("plan.applePrepare", { interval: "year" });
    expect(ready).toEqual({ appAccountToken: expect.stringMatching(/^[0-9a-f-]{36}$/), productId: "app.terno.pro.yearly" });
    expect(ready.appAccountToken).not.toBe(monthly.appAccountToken);
    expect(fake.calls.filter((c) => c.path === "/v1/apple/claim").map((c) => c.body.interval)).toEqual(["month", "year"]);
    expect((await claimsOf(backend)).map((c) => (c as { interval?: string }).interval)).toEqual(["month", "year"]);
    expect(await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000031", productId: "app.terno.pro.yearly", expires: NOW + 365 * DAY }) })).toEqual({ finish: true, state: "active" });
    await expect.poll(() => events.at(-1)?.plan.tier).toBe("pro");
    expect((await client.call("app.bootstrap", {})).plan?.plan).toMatchObject({ interval: "year", store: "apple" });
  });

  it("is offered only where Pro is: never in a demo, never by a dev run's stand-in, never to an agent", async () => {
    const fake = await cloud();
    expect((await errorOf(setup({ cloud: fake, host: phone, demo: true }).client.call("plan.applePrepare", {})))?.message).toContain("Pro can’t be bought here right now.");
    expect(await errorOf(setup({ cloud: fake, host: phone, standIn: true }).client.call("plan.applePrepare", {}))).not.toBeNull();
    const { mcp } = setup({ cloud: fake, host: phone });
    expect(await errorOf(mcp.call("plan.applePrepare", {}))).not.toBeNull();
    expect(await errorOf(mcp.call("plan.appleSubmit", { jws: tx(undefined) }))).not.toBeNull();
    expect(paths(fake)).toEqual([]);
  });

  it("Astra's review, 3 and 11: what the server took is kept before StoreKit finishes, so a failed start is done again on wake", async () => {
    const fake = await cloud();
    const { client, backend, events } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    const ready = await client.call("plan.applePrepare", {});
    // the server takes the purchase, then starting Pro fails (a 5xx)
    fake.onRequest = async (path) => {
      if (path === "/v1/claims/start") throw new Error("down for a moment");
    };
    expect(await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000011" }) })).toEqual({ finish: true, state: "active" });
    expect(backend.pro.isPro()).toBe(false);
    // the purchase is kept as paid, under the proof the server gave again (the one made ready no longer works)
    expect(await claimsOf(backend)).toEqual([expect.objectContaining({ state: "paid" })]);
    fake.onRequest = null;
    await client.call("sync.focus", { focused: true });
    await expect.poll(() => events.at(-1)?.plan.tier).toBe("pro");
    expect(paths(fake).filter((p) => p === "/v1/claims/start").length).toBeGreaterThanOrEqual(2);
  });

  it("Astra's review, 3: a transaction the server took isn't finished when it can't be written down here", async () => {
    const fake = await cloud();
    const { client, backend } = setup({ cloud: fake });
    const ready = await client.call("plan.applePrepare", {});
    const put = backend.store.settings.set.bind(backend.store.settings);
    backend.store.settings.set = (async (key: string, value: unknown) => {
      if (key === RECORD_KEY && (value as { claims?: { state: string }[] }).claims?.some((c) => c.state === "paid")) throw new Error("disk full");
      return put(key, value);
    }) as typeof backend.store.settings.set;
    expect(await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000012" }) })).toEqual({ finish: false, state: "later" });
  });

  it("Astra's review, 4: a transaction goes with the session held here, and with none once signed out", async () => {
    const fake = await cloud();
    const { client } = setup({ cloud: fake });
    await client.call("accounts.addImap", imap("ana@example.com"));
    const ready = await client.call("plan.applePrepare", {});
    expect(fake.calls.find((c) => c.path === "/v1/apple/claim")?.body).toEqual({ interval: "month" });
    await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000013" }) });
    await expect.poll(async () => (await client.call("app.bootstrap", {})).plan?.plan.tier).toBe("pro");
    await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000013" }) });
    const sent = fake.calls.filter((c) => c.path === "/v1/apple/transactions");
    expect(sent.at(-1)?.body.session).toEqual(expect.any(String));
    await client.call("plan.signOut", {});
    await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000013" }), restore: true });
    expect(fake.calls.filter((c) => c.path === "/v1/apple/transactions").at(-1)?.body).not.toHaveProperty("session");
  });

  it("Astra's review, 5: a terno.app subscriber isn't sold an App Store purchase, nor an App Store subscriber a checkout", async () => {
    const fake = await cloud();
    const web = await proRun(fake);
    // past the window's own check (a state the window read before Pro arrived): the server says no
    const refused = await errorOf(web.backend.pro.applePrepare());
    expect(refused?.message).toBe("This Terno account already pays for Pro, so there’s nothing more to buy. Manage it where you subscribed.");
    expect(fake.calls.find((c) => c.path === "/v1/apple/claim")?.body.session).toEqual(expect.any(String));

    const fake2 = await cloud();
    const { client, backend } = setup({ cloud: fake2 });
    await client.call("accounts.addImap", imap("ana@example.com"));
    const ready = await client.call("plan.applePrepare", {});
    await client.call("plan.appleSubmit", { jws: tx(ready.appAccountToken, { otx: "2000000014" }) });
    await expect.poll(() => backend.pro.isPro()).toBe(true);
    expect((await errorOf(backend.pro.checkout()))?.message).toBe("This Terno account already pays for Pro, so there’s nothing more to buy. Manage it where you subscribed.");
  });

  it("the desktop's checkout never opens an App Store purchase made ready as its own", async () => {
    const fake = await cloud();
    const { client, opened } = setup({ cloud: fake });
    await client.call("plan.applePrepare", {});
    await client.call("plan.checkout", {});
    expect(paths(fake)).toContain("/v1/checkout");
    expect(opened).toEqual([fake.checkoutUrl]);
  });
});
