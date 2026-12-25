/** Plan 550: what an AI credential costs before a client's request can start, and who still gets none. */
import { aiCredentialResponse } from "@terno/cloud-protocol";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deliver, proAccount, startWorker, type Harness, type ProAccount } from "./harness";

let h: Harness;
beforeAll(async () => (h = await startWorker({ countTrips: true })));
afterAll(() => h.dispose());
afterEach(() => {
  h.creem.beforeAnswer = null;
});

const DAY = 86_400_000;
const issue = (pro: ProAccount, headers: Record<string, string> = {}) => h.post("/v1/ai/credential", {}, `Session ${pro.session}`, headers);
const stale = (pro: ProAccount) => h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(pro.subscriptionId).run();
const kept = (pro: ProAccount) => h.db.prepare("SELECT count(*) AS n FROM ai_credentials WHERE account_id = ?").bind(pro.accountId).first<number>("n");
const refusal = async (res: Response) => [res.status, await res.json()];
/** an answer's status, its D1 trips, and the Creem calls made for it by then */
const cost = async (pro: ProAccount) => {
  const before = h.creem.calls.length;
  const res = await issue(pro);
  return { status: res.status, trips: Number(res.headers.get("x-d1-trips")), creem: h.creem.calls.length - before };
};

describe("plan 550: an AI credential's trips", () => {
  it("two trips to D1 and nothing asked of Creem, whether the row is fresh or stale", async () => {
    const pro = await proAccount(h, "trips-550@example.com");
    const fresh = await cost(pro);
    await stale(pro);
    expect({ fresh, stale: await cost(pro) }).toEqual({ fresh: { status: 200, trips: 2, creem: 0 }, stale: { status: 200, trips: 2, creem: 0 } });
  });

  it("a hung Creem doesn't delay a stale Pro row's credential", async () => {
    const pro = await proAccount(h, "hung-550@example.com");
    await stale(pro);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    h.creem.beforeAnswer = () => held;
    try {
      const before = h.creem.calls.length;
      const res = await issue(pro);
      expect(aiCredentialResponse.parse(await res.json()).expiresAt).toBeGreaterThan(Date.now());
      expect(h.creem.calls.length).toBe(before);
    } finally {
      release();
    }
  });

  it("a session last used over a day ago still slides", async () => {
    const pro = await proAccount(h, "slide-550@example.com");
    const session = () => h.db.prepare("SELECT used_at, expires_at FROM sessions WHERE account_id = ?").bind(pro.accountId).first<{ used_at: number; expires_at: number }>();
    const old = Date.now() - 2 * DAY;
    await h.db.prepare("UPDATE sessions SET used_at = ?, expires_at = ? WHERE account_id = ?").bind(old, Date.now() + DAY, pro.accountId).run();
    expect((await issue(pro)).status).toBe(200);
    const after = await session();
    expect(after!.used_at).toBeGreaterThan(old);
    expect(after!.expires_at).toBeGreaterThan(Date.now() + 2 * DAY);
  });
});

describe("plan 550: who gets a credential", () => {
  it("a refunded or disputed account is refused, its rows stale or not", async () => {
    for (const eventType of ["refund.created", "dispute.created"]) {
      const pro = await proAccount(h, `${eventType}-550@example.com`);
      if (eventType === "refund.created") h.creem.update(pro.subscriptionId, { last_transaction: { ...h.creem.subscriptions.get(pro.subscriptionId)!.last_transaction!, status: "refunded" } });
      expect((await deliver(h, { id: `evt_550_${eventType}`, eventType, object: { id: "x_1", subscription: pro.subscriptionId } })).status).toBe(200);
      const had = await kept(pro);
      expect(await refusal(await issue(pro))).toEqual([403, { error: "not_pro" }]);
      await stale(pro);
      expect(await refusal(await issue(pro))).toEqual([403, { error: "not_pro" }]);
      expect(await kept(pro)).toBe(had);
    }
  });

  it("a refund only Creem knows of: the credential is good for what the relay already served on the stored rows, until its re-read", async () => {
    const pro = await proAccount(h, "unheard-550@example.com");
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } }));
    h.creem.update(pro.subscriptionId, { last_transaction: { ...h.creem.subscriptions.get(pro.subscriptionId)!.last_transaction!, status: "refunded" } });
    await stale(pro);
    const { token } = aiCredentialResponse.parse(await (await issue(pro)).json());
    const ask = async () => {
      const res = await h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": token, "anthropic-version": "2023-06-01" });
      await res.text();
      return res.status;
    };
    expect(await ask()).toBe(200);
    await expect.poll(() => h.db.prepare("SELECT revoked FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("revoked")).not.toBeNull();
    // its hour isn't up, but the relay checks Pro on every request; and there's no other
    expect(await ask()).toBe(403);
    expect(await refusal(await issue(pro))).toEqual([403, { error: "not_pro" }]);
  });

  it("a renewal the rows haven't heard of still gets one", async () => {
    const pro = await proAccount(h, "renewed-550@example.com");
    // as stored, over and past its grace; Creem has the next period
    await h.db.prepare("UPDATE subscriptions SET period_end = ?1, eligible_until = ?1, synced_at = 0 WHERE id = ?2").bind(Date.now() - 20 * DAY, pro.subscriptionId).run();
    const next = Date.now() + 29 * DAY;
    h.creem.update(pro.subscriptionId, { status: "active", current_period_start_date: new Date(Date.now() - DAY).toISOString(), current_period_end_date: new Date(next).toISOString() });
    const res = await issue(pro);
    expect(res.status).toBe(200);
    aiCredentialResponse.parse(await res.json());
    expect(await h.db.prepare("SELECT period_end FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("period_end")).toBe(next);
  });

  it("an already-expired or already-revoked session is refused with 401 and leaves credential counts unchanged", async () => {
    const expired = await proAccount(h, "expired-session-550@example.com");
    const expiredHad = await kept(expired);
    await h.db.prepare("UPDATE sessions SET expires_at = ? WHERE account_id = ?").bind(Date.now() - 1, expired.accountId).run();
    expect(await refusal(await issue(expired))).toEqual([401, { error: "unauthorized" }]);
    expect(await kept(expired)).toBe(expiredHad);

    const revoked = await proAccount(h, "revoked-session-550@example.com");
    const revokedHad = await kept(revoked);
    await h.db.prepare("UPDATE sessions SET revoked_at = ? WHERE account_id = ?").bind(Date.now() - 1, revoked.accountId).run();
    expect(await refusal(await issue(revoked))).toEqual([401, { error: "unauthorized" }]);
    expect(await kept(revoked)).toBe(revokedHad);
  });

  it("a session ended in between gets none (after Creem's word too: sign-in.test.ts)", async () => {
    const pro = await proAccount(h, "ended-550@example.com");
    const had = await kept(pro);
    const end = `UPDATE sessions SET revoked_at = 1 WHERE account_id = '${pro.accountId}'`;
    expect(await refusal(await issue(pro, { "x-before-trip-2": end }))).toEqual([401, { error: "unauthorized" }]);
    expect(await kept(pro)).toBe(had);
  });
});
