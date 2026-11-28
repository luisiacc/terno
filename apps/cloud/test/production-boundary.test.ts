import { describe, expect, it } from "vitest";
import { configProblem } from "../src/config";
import { startWorker } from "./harness";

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
