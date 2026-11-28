/** Plan 297: Pro's offer and checkout, one rule in the backend (rev. 3, 4, 8, 9). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient, type RpcError } from "@terno/core/rpc";
import type { MailProvider, ProviderRegistry } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const CHECKOUT = "https://checkout.creem.io/p/terno-pro";
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

const registry: ProviderRegistry = {
  create: (): MailProvider => ({ async verify() {}, async sync() {}, async execute() {}, async close() {} }),
  async verifyImap() {},
  async connectGmail() {
    throw new Error("not in these tests");
  },
};

function setup(o: { checkoutUrl?: string; devAi?: boolean; demo?: boolean; open?: boolean | "fails" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-plan-"));
  const opened: string[] = [];
  const backend = new Backend({
    dbPath: join(dir, "u.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: registry,
    autoSync: false,
    demo: o.demo,
    devAi: o.devAi ? { anthropic: "env-anthropic" } : undefined,
    proOffer: o.checkoutUrl === undefined ? undefined : { checkoutUrl: o.checkoutUrl },
    openExternal: o.open === false ? undefined : o.open === "fails" ? async () => { throw new Error("no browser"); } : async (url) => void opened.push(url),
  });
  const connect = (origin: "renderer" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: origin, origin });
    return new RpcClient(c);
  };
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { client: connect("renderer"), mcp: connect("mcp"), opened };
}

const imap = (email: string) => ({
  email,
  displayName: "Ana",
  imap: { host: "imap.example.com", port: 993, secure: true, user: email },
  smtp: { host: "smtp.example.com", port: 465, secure: true, user: email },
  password: "pw",
});
const errorOf = (p: Promise<unknown>) => p.then(() => null, (e: RpcError) => e);

describe("plan 297: the offer", () => {
  it("is Free with no offer unless a checkout is configured, and an unsafe checkout counts as none", async () => {
    expect((await setup().client.call("app.bootstrap", {})).plan).toEqual({ plan: { tier: "free" }, offer: { available: false, monthly: null } });
    expect((await setup({ checkoutUrl: "http://evil.example/pay" }).client.call("app.bootstrap", {})).plan?.offer.available).toBe(false);
    expect((await setup({ checkoutUrl: CHECKOUT }).client.call("app.bootstrap", {})).plan).toEqual({ plan: { tier: "free" }, offer: { available: true, monthly: { amount: 15, currency: "USD" } } });
  });

  it("agents get no plan, and can't start a checkout", async () => {
    const { mcp, opened } = setup({ checkoutUrl: CHECKOUT });
    expect((await mcp.call("app.bootstrap", {})).plan).toBeUndefined();
    expect(await errorOf(mcp.call("plan.checkout", {}))).not.toBeNull();
    expect(opened).toEqual([]);
  });
});

describe("plan 297: checkout", () => {
  it("opens the configured checkout once the Terno account exists", async () => {
    const { client, opened } = setup({ checkoutUrl: CHECKOUT });
    expect((await errorOf(client.call("plan.checkout", {})))?.code).toBe("BAD_REQUEST");
    await client.call("accounts.addImap", imap("ana@example.com"));
    await client.call("plan.checkout", {});
    // no address goes along in the URL (rev. 4)
    expect(opened).toEqual([CHECKOUT]);
  });

  it("is refused with no offer, under Dev mode's Pro AI, in a demo, and without a way to open the browser", async () => {
    for (const o of [{}, { checkoutUrl: CHECKOUT, devAi: true }, { checkoutUrl: CHECKOUT, demo: true }, { checkoutUrl: CHECKOUT, open: false }]) {
      const { client, opened } = setup(o);
      await client.call("accounts.addImap", imap("ana@example.com")).catch(() => {});
      if ("devAi" in o) await client.call("settings.update", { devAi: true });
      expect(await errorOf(client.call("plan.checkout", {})), JSON.stringify(o)).not.toBeNull();
      expect(opened).toEqual([]);
    }
  });

  it("says so when the browser doesn't open, instead of reporting a checkout that never showed (Codex code review #2)", async () => {
    const { client } = setup({ checkoutUrl: CHECKOUT, open: "fails" });
    await client.call("accounts.addImap", imap("ana@example.com"));
    const error = await errorOf(client.call("plan.checkout", {}));
    expect(error?.code).toBe("UNAVAILABLE");
    expect(error?.message).toContain("couldn’t open the checkout");
  });
});
