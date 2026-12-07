/** Plan 340: what each deployed environment is, as the deploy and the remote admin check it before anything remote. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { configProblem } from "../src/config";
// @ts-expect-error the scripts are plain JavaScript
import { ENVIRONMENTS, parseWranglerConfig, shareProblem, wranglerProblem } from "../scripts/environments.mjs";

const config = parseWranglerConfig(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const clone = () => JSON.parse(JSON.stringify(config)) as typeof config;

describe("plan 340: wrangler.jsonc's environments", () => {
  it("each names its own Worker, account, address, database and environment", () => {
    expect(wranglerProblem(config, "staging")).toBeNull();
    expect(wranglerProblem(config, "production")).toBeNull();
    expect(wranglerProblem(config, "prod")).toBeTypeOf("string");
  });

  it("a staging setting in production (or the reverse) is refused before anything remote", () => {
    const swaps: Array<(c: typeof config) => void> = [
      (c) => (c.env.production.d1_databases[0].database_id = ENVIRONMENTS.staging.databaseId),
      (c) => (c.env.production.d1_databases[0].database_name = "terno-cloud-staging"),
      (c) => (c.env.production.vars.ENVIRONMENT = "staging"),
      (c) => (c.env.production.vars.PUBLIC_ORIGIN = "https://cloud.staging.terno.app"),
      (c) => (c.env.production.routes[0].pattern = "cloud.staging.terno.app"),
      (c) => (c.env.production.name = "terno-cloud-staging"),
      (c) => (c.env.production.workers_dev = true),
      // sign-in mail: the binding gone, or the sender one it may not send as
      (c) => delete c.env.production.send_email,
      (c) => (c.env.production.vars.MAIL_FROM = "hello@terno.app"),
      (c) => (c.env.production.send_email[0].allowed_sender_addresses = ["signin@staging.terno.app"]),
      (c) => (c.env.staging.d1_databases[0].database_id = ENVIRONMENTS.production.databaseId),
      (c) => (c.env.staging.vars.ENVIRONMENT = "production"),
    ];
    for (const swap of swaps) {
      const c = clone();
      swap(c);
      expect(wranglerProblem(c, "staging") ?? wranglerProblem(c, "production"), swap.toString()).toBeTypeOf("string");
    }
  });

  it("production sells Creem's live products, sends from terno.app only, and its vars pass the Worker's rule with live secrets", () => {
    const p = config.env.production;
    expect(p.vars).toMatchObject({ CREEM_BASE_URL: "https://api.creem.io", CREEM_PRODUCT_ID: "prod_RYdtNdC1qlwtcfhdF0LDO", CREEM_PRODUCT_ID_YEARLY: "prod_38blXW8UkoCJuL8isFWs5w", MAIL_FROM: "signin@terno.app" });
    expect(p.send_email).toEqual([{ name: "EMAIL", allowed_sender_addresses: ["signin@terno.app"] }]);
    expect(p.observability.logs.invocation_logs).toBe(false);
    const secrets = { CREEM_API_KEY: "creem_live_shaped", CREEM_WEBHOOK_SECRET: "whsec_0123456789abcdef", SIGNING_KEY: "k", SIGNING_KEY_ID: "production-1", CODE_HMAC_SECRET: "x".repeat(32) };
    expect(configProblem({ ...p.vars, ...secrets })).toBeNull();
    // and staging's vars never pass with them
    expect(configProblem({ ...config.env.staging.vars, ...secrets })).toBeTypeOf("string");
  });

  it("plan 320: every environment repeats the share object's binding, its SQLite migration and the cron (none is inherited)", () => {
    expect(shareProblem(config)).toBeNull();
    const losses: Array<(e: Record<string, any>) => void> = [
      (e) => delete e.durable_objects,
      (e) => (e.durable_objects.bindings[0].class_name = "Other"),
      (e) => delete e.migrations,
      (e) => (e.migrations[0].new_sqlite_classes = []),
      (e) => delete e.triggers,
      (e) => (e.triggers.crons = []),
    ];
    for (const target of ["staging", "production"] as const) {
      for (const lose of losses) {
        const c = clone();
        lose(c.env[target]);
        expect(wranglerProblem(c, target), `${target}: ${lose.toString()}`).toBeTypeOf("string");
      }
    }
  });
});
