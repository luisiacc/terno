import { describe, expect, it } from "vitest";
import { configProblem, creemModeOk, devConfigProblem, MAIL_DOMAINS, mailFromProblem } from "../src/config";
import { buy, install, lastCode, PRODUCTION_VARS, startWorker } from "./harness";

const good = {
  ENVIRONMENT: "dev",
  PUBLIC_ORIGIN: "http://127.0.0.1:8789",
  CREEM_API_KEY: "creem_test_abc",
  CREEM_BASE_URL: "https://test-api.creem.io",
  CREEM_PRODUCT_ID: "prod_x",
  CREEM_WEBHOOK_SECRET: "whsec_0123456789abcdef",
  SIGNING_KEY: "k",
  SIGNING_KEY_ID: "dev-1",
  CODE_HMAC_SECRET: "x".repeat(32),
};

describe("plan 298 §1: production stays out of reach", () => {
  it("accepts only Creem's test mode, the dev environment and a loopback origin", () => {
    expect(configProblem(good)).toBeNull();
    for (const bad of [
      { CREEM_API_KEY: "creem_live_abc" },
      { CREEM_API_KEY: "creem_abc" },
      { CREEM_BASE_URL: "https://api.creem.io" },
      { CREEM_BASE_URL: "https://test-api.creem.io.evil.example" },
      { ENVIRONMENT: "production" },
      { PUBLIC_ORIGIN: "https://cloud.terno.app" },
      { SIGNING_KEY: "" },
      { CODE_HMAC_SECRET: "short" },
    ]) {
      expect(configProblem({ ...good, ...bad })).toBeTypeOf("string");
    }
  });

  it("plan 302: staging is test mode too, at exactly https://<name>.staging.terno.app; a local server never starts with it", () => {
    const staging = { ...good, ENVIRONMENT: "staging", PUBLIC_ORIGIN: "https://cloud.staging.terno.app", MAIL_FROM: "signin@staging.terno.app", CREEM_PRODUCT_ID_YEARLY: "prod_test_yearly" };
    expect(configProblem(staging)).toBeNull();
    // before Creem's webhook is registered: still serves (only the webhook route needs its secret)
    expect(configProblem({ ...staging, CREEM_WEBHOOK_SECRET: undefined })).toBeNull();
    expect(configProblem({ ...good, CREEM_WEBHOOK_SECRET: undefined })).toBeTypeOf("string");
    for (const bad of [
      { CREEM_API_KEY: "creem_live_abc" },
      { CREEM_BASE_URL: "https://api.creem.io" },
      { PUBLIC_ORIGIN: "https://cloud.terno.app" },
      { PUBLIC_ORIGIN: "http://cloud.staging.terno.app" },
      { PUBLIC_ORIGIN: "https://cloud.staging.terno.app/" },
      { PUBLIC_ORIGIN: "https://cloud.staging.terno.app.evil.example" },
      { PUBLIC_ORIGIN: "https://a.b.staging.terno.app" },
      { PUBLIC_ORIGIN: "http://127.0.0.1:8789" },
      // each environment sends from its own domain: staging never as terno.app, production never as staging
      { MAIL_FROM: "signin@terno.app" },
      { MAIL_FROM: "signin@mail.staging.terno.app" },
      { MAIL_FROM: undefined },
      // plan 307: staging sells yearly too, as a product of its own
      { CREEM_PRODUCT_ID_YEARLY: undefined },
      { CREEM_PRODUCT_ID_YEARLY: "yearly" },
      { CREEM_PRODUCT_ID_YEARLY: staging.CREEM_PRODUCT_ID },
    ]) {
      expect(configProblem({ ...staging, ...bad }), JSON.stringify(bad)).toBeTypeOf("string");
    }
    // a local server may run without it (yearly is then refused, monthly sold)
    expect(configProblem({ ...good, CREEM_PRODUCT_ID_YEARLY: undefined })).toBeNull();
    expect(mailFromProblem("signin@terno.app", MAIL_DOMAINS.production)).toBeNull();
    expect(mailFromProblem("signin@staging.terno.app", MAIL_DOMAINS.production)).toBeTypeOf("string");
    expect(devConfigProblem(good)).toBeNull();
    expect(devConfigProblem(staging)).toBeTypeOf("string");
  });

  it("plan 302: on staging the Worker answers only at its own address, codes only for test addresses, and no webhook without its secret", async () => {
    const origin = "https://cloud.staging.terno.app";
    // review #8: an admin token that would open the admin in dev, so only staging's own rule keeps it shut
    const vars = { ENVIRONMENT: "staging", PUBLIC_ORIGIN: origin, MAIL_FROM: "signin@staging.terno.app", CREEM_WEBHOOK_SECRET: "", SIGN_IN_ALLOW: "owner@terno.app, Other@Terno.app", ADMIN_TOKEN: "a".repeat(40) };
    const elsewhere = await startWorker({ vars });
    try {
      // a workers.dev or any other address: nothing
      expect((await elsewhere.post("/v1/installs", {})).status).toBe(404);
    } finally {
      await elsewhere.dispose();
    }
    const h = await startWorker({ vars, base: origin });
    try {
      const ins = await install(h);
      // only test addresses (kept in the outbox) and staging's own list (real mail); nobody else
      expect((await h.post("/v1/auth/code", { email: "someone@gmail.com" }, ins.auth)).status).toBe(400);
      expect((await h.post("/v1/auth/code", { email: "stranger@terno.app" }, ins.auth)).status).toBe(400);
      expect((await h.post("/v1/auth/code", { email: "tester@example.com" }, ins.auth)).status).toBe(200);
      expect(await lastCode(h, "tester@example.com")).toMatch(/^\d{6}$/);
      // a listed address goes to Email Service, never the outbox; with no binding here, it says the service is unavailable
      const listed = await h.post("/v1/auth/code", { email: "other@terno.app" }, ins.auth);
      expect([listed.status, await listed.json()]).toEqual([503, { error: "unavailable" }]);
      expect(h.logs.some((l) => (JSON.parse(l) as { notes?: string[] }).notes?.includes("mail_failed"))).toBe(true);
      expect(await h.db.prepare("SELECT COUNT(*) AS n FROM dev_outbox WHERE to_email != 'tester@example.com'").first("n")).toBe(0);
      const webhook = await h.fetch("/v1/billing/webhook", { method: "POST", headers: { "content-type": "application/json", "creem-signature": "x" }, body: "{}" });
      expect([webhook.status, await webhook.json()]).toEqual([503, { error: "unavailable" }]);
      // the admin stays off on staging
      expect((await h.fetch("/admin")).status).toBe(404);
    } finally {
      await h.dispose();
    }
  });

  it("the Worker refuses every request when configured for anything but test mode, and reaches nothing", async () => {
    const h = await startWorker({ vars: { CREEM_API_KEY: "creem_live_abc", CREEM_BASE_URL: "https://api.creem.io" } });
    try {
      for (const path of ["/v1/installs", "/v1/checkout", "/v1/billing/webhook", "/v1/ai/anthropic/v1/messages"]) {
        const res = await h.post(path, {});
        expect([res.status, await res.json()]).toEqual([503, { error: "unavailable" }]);
      }
      expect(h.creem.calls).toEqual([]);
      expect(h.logs.every((l) => (JSON.parse(l) as { notes?: string[] }).notes?.includes("config_refused"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("plan 340: production takes Creem's live mode at exactly https://cloud.terno.app, and nothing else takes live", () => {
    const production = { ...good, ...PRODUCTION_VARS, CREEM_PRODUCT_ID_YEARLY: "prod_live_yearly" };
    expect(configProblem(production)).toBeNull();
    for (const bad of [
      // production never runs on test values
      { CREEM_API_KEY: "creem_test_abc" },
      { CREEM_API_KEY: "sk_live_abc" },
      { CREEM_BASE_URL: "https://test-api.creem.io" },
      { CREEM_BASE_URL: "https://api.creem.io.evil.example" },
      // nor anywhere but its own address
      { PUBLIC_ORIGIN: "https://cloud.staging.terno.app" },
      { PUBLIC_ORIGIN: "https://terno-cloud-production.luisiacc.workers.dev" },
      { PUBLIC_ORIGIN: "http://cloud.terno.app" },
      { PUBLIC_ORIGIN: "https://cloud.terno.app/" },
      { PUBLIC_ORIGIN: "http://127.0.0.1:8789" },
      // the webhook is how a payment is heard: never without its secret
      { CREEM_WEBHOOK_SECRET: undefined },
      { CREEM_WEBHOOK_SECRET: "short" },
      // mail from terno.app itself, never staging's domain
      { MAIL_FROM: "signin@staging.terno.app" },
      { MAIL_FROM: "signin@mail.terno.app" },
      { MAIL_FROM: undefined },
      { CREEM_PRODUCT_ID_YEARLY: undefined },
      // a local admin's mark is never a deployed Worker's
      { ADMIN_TARGET: "Production" },
    ]) {
      expect(configProblem({ ...production, ...bad }), JSON.stringify(bad)).toBeTypeOf("string");
    }
    // dev and staging never take live values
    const staging = { ...good, ENVIRONMENT: "staging", PUBLIC_ORIGIN: "https://cloud.staging.terno.app", MAIL_FROM: "signin@staging.terno.app", CREEM_PRODUCT_ID_YEARLY: "prod_test_yearly" };
    for (const env of [good, staging]) {
      expect(configProblem({ ...env, CREEM_API_KEY: PRODUCTION_VARS.CREEM_API_KEY })).toBeTypeOf("string");
      expect(configProblem({ ...env, CREEM_BASE_URL: "https://api.creem.io" })).toBeTypeOf("string");
      expect(configProblem({ ...env, CREEM_API_KEY: PRODUCTION_VARS.CREEM_API_KEY, CREEM_BASE_URL: "https://api.creem.io" })).toBeTypeOf("string");
    }
    expect(configProblem({ ...staging, ...PRODUCTION_VARS, ENVIRONMENT: "staging" })).toBeTypeOf("string");
    expect(configProblem({ ...production, ENVIRONMENT: "prod" })).toBeTypeOf("string");
  });

  it("plan 372: a test App Store root only in dev; Sandbox on production only by an explicit 0 or 1", () => {
    expect(configProblem({ ...good, APPLE_TEST_ROOT: "MIIB" })).toBeNull();
    const staging = { ...good, ENVIRONMENT: "staging", PUBLIC_ORIGIN: "https://cloud.staging.terno.app", MAIL_FROM: "signin@staging.terno.app", CREEM_PRODUCT_ID_YEARLY: "prod_test_yearly" };
    expect(configProblem({ ...staging, APPLE_TEST_ROOT: "MIIB" })).toBeTypeOf("string");
    expect(configProblem({ ...good, APPLE_ALLOW_SANDBOX: "1" })).toBeNull();
    expect(configProblem({ ...good, APPLE_ALLOW_SANDBOX: "yes" })).toBeTypeOf("string");
  });

  it("plan 340: only a local admin on production's data may hold the live key, and the local server never", () => {
    const admin = { ...good, ADMIN_TARGET: "Production", CREEM_API_KEY: PRODUCTION_VARS.CREEM_API_KEY, CREEM_BASE_URL: "https://api.creem.io" };
    expect(configProblem(admin)).toBeNull();
    // staging's admin stays test mode; an unknown target is refused
    expect(configProblem({ ...admin, ADMIN_TARGET: "Staging" })).toBeTypeOf("string");
    expect(configProblem({ ...good, ADMIN_TARGET: "Staging" })).toBeNull();
    expect(configProblem({ ...admin, ADMIN_TARGET: "production" })).toBeTypeOf("string");
    // the live key without the live API, and the reverse
    expect(configProblem({ ...admin, CREEM_BASE_URL: "https://test-api.creem.io" })).toBeTypeOf("string");
    expect(configProblem({ ...admin, CREEM_API_KEY: "creem_test_abc" })).toBeTypeOf("string");
    // `pnpm --filter @terno/cloud dev` never starts as anyone's admin
    expect(devConfigProblem(admin)).toBeTypeOf("string");
    expect(devConfigProblem({ ...good, ADMIN_TARGET: "Staging" })).toBeTypeOf("string");
  });

  it("plan 340: a Creem object counts only in its own mode: prod in production (and its admin), test elsewhere", () => {
    expect(creemModeOk({ ENVIRONMENT: "production" }, "prod")).toBe(true);
    expect(creemModeOk({ ENVIRONMENT: "production" }, "test")).toBe(false);
    expect(creemModeOk({ ENVIRONMENT: "production" }, "sandbox")).toBe(false);
    expect(creemModeOk({ ENVIRONMENT: "dev", ADMIN_TARGET: "Production" }, "prod")).toBe(true);
    for (const env of [{ ENVIRONMENT: "dev" }, { ENVIRONMENT: "staging" }, { ENVIRONMENT: "dev", ADMIN_TARGET: "Staging" }]) {
      expect(creemModeOk(env, "prod")).toBe(false);
      expect(creemModeOk(env, "test")).toBe(true);
    }
  });

  it("plan 340: in production the Worker answers only at its own address, mails codes only through Email Service, and refuses @example.com", async () => {
    const elsewhere = await startWorker({ production: true, base: "https://terno-cloud-production.luisiacc.workers.dev" });
    try {
      expect((await elsewhere.post("/v1/installs", {})).status).toBe(404);
    } finally {
      await elsewhere.dispose();
    }
    const h = await startWorker({ production: true, vars: { ADMIN_TOKEN: "a".repeat(40) } });
    try {
      const ins = await install(h);
      // no mail exists at @example.com: refused, never kept
      expect((await h.post("/v1/auth/code", { email: "tester@example.com" }, ins.auth)).status).toBe(400);
      // anyone else goes to Email Service; with no binding here, unavailable, and nothing is kept readable
      const real = await h.post("/v1/auth/code", { email: "someone@gmail.com" }, ins.auth);
      expect([real.status, await real.json()]).toEqual([503, { error: "unavailable" }]);
      expect(await h.db.prepare("SELECT COUNT(*) AS n FROM dev_outbox").first("n")).toBe(0);
      expect(await h.db.prepare("SELECT COUNT(*) AS n FROM email_challenges").first("n")).toBe(0);
      // the admin is never on the public address
      expect((await h.fetch("/admin")).status).toBe(404);
    } finally {
      await h.dispose();
    }
  });

  it("plan 340: production sells in Creem's live mode, and a test-mode checkout or subscription never counts there", async () => {
    const h = await startWorker({ production: true });
    try {
      const ins = await install(h);
      const paid = await buy(h, ins);
      h.creem.pay(paid.checkoutId);
      const status = await h.post("/v1/claims/status", { claimId: paid.claimId, claimSecret: paid.claimSecret }, ins.auth);
      expect(((await status.json()) as { state: string }).state).toBe("paid");
      // a test-mode object reaching production (a mixed-up key or webhook): never paid
      const other = await install(h);
      const tested = await buy(h, other);
      h.creem.pay(tested.checkoutId);
      (h.creem.checkouts.get(tested.checkoutId) as unknown as { mode: string }).mode = "test";
      const refused = await h.post("/v1/claims/status", { claimId: tested.claimId, claimSecret: tested.claimSecret }, other.auth);
      expect(((await refused.json()) as { state: string }).state).not.toBe("paid");
      // a test-mode subscription behind a live checkout: never paid either (Codex's code review, 12: each varied alone)
      const third = await install(h);
      const subbed = await buy(h, third);
      const sub = h.creem.pay(subbed.checkoutId);
      (sub as unknown as { mode: string }).mode = "test";
      const notOurs = await h.post("/v1/claims/status", { claimId: subbed.claimId, claimSecret: subbed.claimSecret }, third.auth);
      expect(((await notOurs.json()) as { state: string }).state).not.toBe("paid");
      // and a checkout Creem makes in the other mode is never handed to the app
      (h.creem as unknown as { mode: string }).mode = "test";
      const wrong = await h.post("/v1/checkout", {}, (await install(h)).auth);
      expect([wrong.status, await wrong.json()]).toEqual([502, { error: "upstream" }]);
    } finally {
      await h.dispose();
    }
  });

  it("plan 340 (Codex's code review, 4): a completed checkout is paid only with its order paid", async () => {
    const h = await startWorker({ production: true });
    try {
      const ins = await install(h);
      const p = await buy(h, ins);
      h.creem.pay(p.checkoutId);
      const checkout = h.creem.checkouts.get(p.checkoutId) as unknown as { order?: { status: string } };
      checkout.order!.status = "pending";
      const ask = () => h.post("/v1/claims/status", { claimId: p.claimId, claimSecret: p.claimSecret }, ins.auth).then(async (r) => ((await r.json()) as { state: string }).state);
      expect(await ask()).toBe("pending");
      delete checkout.order;
      await h.db.prepare("UPDATE claims SET checked_at = 0").run();
      expect(await ask()).toBe("pending");
    } finally {
      await h.dispose();
    }
  });
});
