import { describe, expect, it } from "vitest";
import { configProblem, devConfigProblem, MAIL_DOMAINS, mailFromProblem } from "../src/config";
import { install, lastCode, startWorker } from "./harness";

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
});
