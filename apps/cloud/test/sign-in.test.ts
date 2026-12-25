import { codeSentResponse, errorResponse, sessionResponse } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { networkOf } from "../src/network";
import { install, lastCode, proAccount, signIn, startWorker, type Harness, type Install } from "./harness";

let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());

const send = (ins: Install, email: string, headers: Record<string, string> = {}) => h.post("/v1/auth/code", { email }, ins.auth, headers);
const verify = (ins: Install, email: string, code: string) => h.post("/v1/auth/code/verify", { email, code }, ins.auth);
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

describe("plan 298: sign-in with a code (revision 4)", () => {
  it("mails a code through the dev sink (never the console) and signs in to one account per address, whatever the install", async () => {
    const a = await install(h);
    const sent = await send(a, " Owner@Example.COM ");
    expect(codeSentResponse.parse(await sent.json()).expiresAt).toBeGreaterThan(Date.now() + 9 * 60_000);
    const code = await lastCode(h, "owner@example.com");
    expect(code).toMatch(/^\d{6}$/);
    expect(h.logs.join("\n")).not.toContain(code);
    expect(h.logs.join("\n")).not.toContain("owner@example.com");
    const first = sessionResponse.parse(await (await verify(a, "owner@example.com", code)).json());
    expect(first.email).toBe("owner@example.com");
    // the code is stored only as an HMAC
    const stored = await h.db.prepare("SELECT code_hash FROM email_challenges WHERE email = ?").bind("owner@example.com").first<{ code_hash: string }>();
    expect(stored?.code_hash).not.toContain(code);
    const b = await install(h);
    const second = await signIn(h, b, "owner@example.com");
    expect(second.accountId).toBe(first.accountId);
    expect(second.session).not.toBe(first.session);
  });

  it("words the mail in Spanish when the app asks in Spanish", async () => {
    const ins = await install(h);
    await send(ins, "es@example.com", { "accept-language": "es" });
    const row = await h.db.prepare("SELECT subject FROM dev_outbox WHERE to_email = 'es@example.com'").first<{ subject: string }>();
    expect(row?.subject).toBe("Tu código de Terno");
  });

  it("counts every try: five wrong ones spend the code, so the right one is refused after", async () => {
    const ins = await install(h);
    await send(ins, "tries@example.com");
    const code = await lastCode(h, "tries@example.com");
    for (let i = 0; i < 5; i++) expect(await (await verify(ins, "tries@example.com", wrong(code))).json()).toEqual({ error: "code_invalid" });
    const spent = await verify(ins, "tries@example.com", code);
    expect(spent.status).toBe(429);
    expect(errorResponse.parse(await spent.json()).error).toBe("too_many_tries");
  });

  it("parallel tries can't get past five", async () => {
    const ins = await install(h);
    await send(ins, "burst@example.com");
    const code = await lastCode(h, "burst@example.com");
    const results = await Promise.all(Array.from({ length: 12 }, () => verify(ins, "burst@example.com", wrong(code))));
    expect(results.filter((r) => r.status === 400)).toHaveLength(5);
    expect((await verify(ins, "burst@example.com", code)).status).toBe(429);
  });

  it("is bound to its install and address, used once, replaced by a newer code, and expires after 10 minutes", async () => {
    const ins = await install(h);
    const other = await install(h);
    await send(ins, "bound@example.com");
    const code = await lastCode(h, "bound@example.com");
    expect(await (await verify(other, "bound@example.com", code)).json()).toEqual({ error: "code_invalid" });
    expect((await verify(ins, "bound@example.com", code)).status).toBe(200);
    expect(await (await verify(ins, "bound@example.com", code)).json()).toEqual({ error: "code_invalid" });

    await send(ins, "bound@example.com");
    const older = await lastCode(h, "bound@example.com");
    await send(ins, "bound@example.com");
    const newer = await lastCode(h, "bound@example.com");
    if (older !== newer) expect(await (await verify(ins, "bound@example.com", older)).json()).toEqual({ error: "code_invalid" });
    await h.db.prepare("UPDATE email_challenges SET expires_at = ? WHERE email = 'bound@example.com' AND used_at IS NULL").bind(Date.now() - 1).run();
    expect(await (await verify(ins, "bound@example.com", newer)).json()).toEqual({ error: "code_expired" });
  });

  it("sends at most 5 codes an hour to one address across installs, and 20 a day from one install, saying when to try again", async () => {
    for (let i = 0; i < 5; i++) expect((await send(await install(h), "busy@example.com")).status).toBe(200);
    const refused = await send(await install(h), "busy@example.com");
    expect(refused.status).toBe(429);
    const body = errorResponse.parse(await refused.json());
    expect(body.error).toBe("too_many_tries");
    expect(body.until).toBeGreaterThan(Date.now() + 59 * 60_000);

    const ins = await install(h);
    for (let i = 0; i < 20; i++) expect((await send(ins, `many-${i}@example.com`)).status).toBe(200);
    const day = errorResponse.parse(await (await send(ins, "many-20@example.com")).json());
    expect(day.error).toBe("too_many_tries");
    expect(day.until).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  });

  it("plan 320's staging run: a code that checked out gives its place back, so a recovery's sign-ins aren't held; unused ones still count", async () => {
    // four codes used (a step-up and three devices signing in), each from its own install
    for (let i = 0; i < 4; i++) {
      const ins = await install(h);
      expect((await send(ins, "recover@example.com")).status).toBe(200);
      expect((await verify(ins, "recover@example.com", await lastCode(h, "recover@example.com"))).status).toBe(200);
    }
    // five more unused ones still fit; the sixth unused one is refused, saying when
    for (let i = 0; i < 5; i++) expect((await send(await install(h), "recover@example.com")).status).toBe(200);
    const refused = await send(await install(h), "recover@example.com");
    expect(refused.status).toBe(429);
    expect(errorResponse.parse(await refused.json()).until).toBeGreaterThan(Date.now() + 59 * 60_000);
  });

  it("needs the install credential to send or verify", async () => {
    expect((await h.post("/v1/auth/code", { email: "x@example.com" })).status).toBe(401);
    expect((await h.post("/v1/auth/code/verify", { email: "x@example.com", code: "123456" })).status).toBe(401);
  });
});

describe("plan 298: sessions (revision 4)", () => {
  it("slide for 90 days, end when they expire, and sign-out revokes the session and the AI credentials it issued", async () => {
    const pro = await proAccount(h, "session@example.com");
    const auth = `Session ${pro.session}`;
    const hash = (await h.db.prepare("SELECT token_hash FROM sessions WHERE account_id = ?").bind(pro.accountId).first<{ token_hash: string }>())!.token_hash;
    await h.db.prepare("UPDATE sessions SET used_at = ?, expires_at = ? WHERE token_hash = ?").bind(Date.now() - 2 * 86_400_000, Date.now() + 1000, hash).run();
    expect((await h.post("/v1/entitlement", {}, auth)).status).toBe(200);
    const slid = await h.db.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?").bind(hash).first<{ expires_at: number }>();
    expect(slid!.expires_at).toBeGreaterThan(Date.now() + 89 * 86_400_000);

    const anthropic = (cred: string) => h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": cred });
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
    expect((await anthropic(pro.credential)).status).toBe(200);
    expect((await h.post("/v1/auth/signout", {}, auth)).status).toBe(200);
    expect((await h.post("/v1/entitlement", {}, auth)).status).toBe(401);
    expect(await (await anthropic(pro.credential)).json()).toEqual({ error: "unauthorized" });

    const again = await signIn(h, pro.ins, "session@example.com");
    await h.db.prepare("UPDATE sessions SET expires_at = ? WHERE account_id = ? AND revoked_at IS NULL").bind(Date.now() - 1, again.accountId).run();
    expect((await h.post("/v1/entitlement", {}, `Session ${again.session}`)).status).toBe(401);
  });
});

describe("plan 298: Astra review", () => {
  it("17. parallel code sends leave exactly one open code, and it works", async () => {
    const ins = await install(h);
    const sent = await Promise.all([send(ins, "both@example.com"), send(ins, "both@example.com"), send(ins, "both@example.com")]);
    expect(sent.map((r) => r.status)).toEqual([200, 200, 200]);
    const open = await h.db.prepare("SELECT COUNT(*) AS n FROM email_challenges WHERE email = 'both@example.com' AND used_at IS NULL").first("n");
    expect(open).toBe(1);
    const codes = (await h.db.prepare("SELECT body FROM dev_outbox WHERE to_email = 'both@example.com'").all<{ body: string }>()).results.map((r) => /\b(\d{6})\b/.exec(r.body)![1]!);
    const results = [];
    for (const code of codes) results.push((await verify(ins, "both@example.com", code)).status);
    expect(results.filter((s) => s === 200)).toHaveLength(1);
  });

  it("8. an AI credential issued while its session signs out isn't stored, and the relay refuses one whose session ended", async () => {
    const pro = await proAccount(h, "signout-race@example.com");
    const hash = (await h.db.prepare("SELECT token_hash FROM sessions WHERE account_id = ?").bind(pro.accountId).first<{ token_hash: string }>())!.token_hash;
    // the account's subscription is re-read from Creem while the credential is made: sign-out lands then (plan 550: only a
    // row that no longer says Pro is, here a renewal not heard of; without Creem: ai-credential.test.ts)
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0, period_end = 1, eligible_until = 1 WHERE id = ?").bind(pro.subscriptionId).run();
    h.creem.update(pro.subscriptionId, { status: "active" });
    h.creem.beforeAnswer = async () => {
      h.creem.beforeAnswer = null;
      await h.db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").bind(Date.now(), hash).run();
    };
    const before = await h.db.prepare("SELECT COUNT(*) AS n FROM ai_credentials WHERE account_id = ?").bind(pro.accountId).first<number>("n");
    expect((await h.post("/v1/ai/credential", {}, `Session ${pro.session}`)).status).toBe(401);
    expect(h.creem.beforeAnswer).toBeNull();
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM ai_credentials WHERE account_id = ?").bind(pro.accountId).first<number>("n")).toBe(before);

    // a credential left from before (the session ended without sign-out's cleanup) is refused by the relay
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
    const res = await h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": pro.credential });
    expect([res.status, await res.json()]).toEqual([401, { error: "unauthorized" }]);
  });
});

describe("plan 340: codes asked for from one network (Codex's critique, 6; code review, 8)", () => {
  const at = (ip: string) => ({ "cf-connecting-ip": ip });

  it("are counted together across installs and addresses: thirty issued an hour, then refused until the hour is over; another network isn't held", async () => {
    const own = await startWorker();
    try {
      // installs are free to make: two of them, each under its own daily limit, asking for thirty different addresses
      const installs = [await install(own), await install(own)];
      for (let i = 0; i < 30; i++) {
        const res = await own.post("/v1/auth/code", { email: `n${i}@example.com` }, installs[i % 2]!.auth, at("203.0.113.7"));
        expect(res.status, `code ${i}`).toBe(200);
      }
      const before = Date.now();
      const refused = await own.post("/v1/auth/code", { email: "n30@example.com" }, (await install(own)).auth, at("203.0.113.7"));
      expect(refused.status).toBe(429);
      const body = errorResponse.parse(await refused.json());
      expect(body.error).toBe("too_many_tries");
      // when to try again: the hour from the window's start, not later
      expect(body.until).toBeGreaterThan(before + 59 * 60_000);
      expect(body.until).toBeLessThanOrEqual(Date.now() + 60 * 60_000);
      // the refused one was never issued
      expect(await own.db.prepare("SELECT COUNT(*) AS n FROM email_challenges WHERE email = 'n30@example.com'").first("n")).toBe(0);
      // the network is a keyed hash in the table, never the address
      expect(JSON.stringify((await own.db.prepare("SELECT key FROM throttles").all()).results)).not.toContain("203.0.113.7");
      expect((await own.post("/v1/auth/code", { email: "n31@example.com" }, installs[0]!.auth, at("198.51.100.2"))).status).toBe(200);
    } finally {
      await own.dispose();
    }
  });

  it("only codes issued count: retries the address's own limit refuses never use the network's quota up, and a returning install isn't held by it", async () => {
    const own = await startWorker();
    try {
      // a returning person: this install has signed in as owner@example.com before
      const mine = await install(own);
      await signIn(own, mine, "owner@example.com");
      // someone on the same network asks for one address over and over: five issued, the rest refused by its own limit
      const noisy = await install(own);
      for (let i = 0; i < 40; i++) await own.post("/v1/auth/code", { email: "victim@example.com" }, noisy.auth, at("203.0.113.9"));
      // the network still has its quota for everyone else
      const other = await install(own);
      for (let i = 0; i < 20; i++) expect((await own.post("/v1/auth/code", { email: `m${i}@example.com` }, other.auth, at("203.0.113.9"))).status, `code ${i}`).toBe(200);
      // the rest of it: 30 issued in all, then the network is full for a stranger...
      for (let i = 20; i < 25; i++) expect((await own.post("/v1/auth/code", { email: `m${i}@example.com` }, (await install(own)).auth, at("203.0.113.9"))).status).toBe(200);
      expect((await own.post("/v1/auth/code", { email: "late@example.com" }, (await install(own)).auth, at("203.0.113.9"))).status).toBe(429);
      // ...but not for the returning install
      expect((await own.post("/v1/auth/code", { email: "owner@example.com" }, mine.auth, at("203.0.113.9"))).status).toBe(200);
    } finally {
      await own.dispose();
    }
  });

  it("an IPv6 network is its /64: every address of one prefix counts together", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("2001:db8:aa:1::1")).toBe("2001:db8:aa:1::/64");
    expect(networkOf("2001:0db8:00aa:0001:ffff:1:2:3")).toBe("2001:db8:aa:1::/64");
    expect(networkOf("2001:DB8:AA:1:abcd::9")).toBe("2001:db8:aa:1::/64");
    expect(networkOf("2001:db8::")).toBe("2001:db8:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
    expect(networkOf("2001:db8:aa:2::1")).not.toBe(networkOf("2001:db8:aa:1::1"));
  });
});
