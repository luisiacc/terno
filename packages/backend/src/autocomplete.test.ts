import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { msg } from "@terno/store/conformance";
import type { ProviderRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

/** Plan 18 through the RPC surface: warm, recipient suggestions, account removal, MCP and the lifecycle. */
const NOW = Date.UTC(2026, 9, 22, 12);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const registry: ProviderRegistry = {
  create: () => ({ async verify() {}, async sync() {}, async execute() {}, async close() {} }),
  async verifyImap() {},
  async connectGmail() {
    throw new Error("not in tests");
  },
} as unknown as ProviderRegistry;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-ac-backend-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: registry, now: () => NOW, autoSync: false });
  await backend.store.ready;
  const connect = (origin: "renderer" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: origin, origin });
    return new RpcClient(c);
  };
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const accountId = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", providerConfig: { senderName: "Luis" } }).id;
  return { backend, client: connect("renderer"), mcp: connect("mcp"), accountId, dir };
}

const me = { name: "Luis", email: "me@example.com" };
const ana = { name: "Ana Martínez", email: "ana@acme.studio" };

describe("autocomplete over RPC", () => {
  it("your own address by the account's sender name, also one changed while the composer warms (plan 228)", async () => {
    const { backend, client, accountId } = await setup();
    // someone's To names you after them
    await backend.ingestSliced([msg({ accountId, from: { name: "Bob Stone", email: "bob@stone.io" }, to: [{ name: "Dianela Mompie", email: me.email }] })]);
    // the edit lands while warming is under way, after it read the accounts and before the index warms (Codex review)
    const warm = backend.autocomplete.warm.bind(backend.autocomplete);
    let edited = false;
    vi.spyOn(backend.autocomplete, "warm").mockImplementation(async () => {
      if (!edited) {
        edited = true;
        await client.call("accounts.update", { id: accountId, senderName: "Luis Cordero" });
      }
      return warm();
    });
    await client.call("compose.warm", {});
    expect((await client.call("compose.suggestRecipients", { query: me.email })).items).toEqual([{ name: "Luis Cordero", email: me.email }]);
  });

  it("nothing is built until a composer warms it; then recipients answer from memory", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced([
      msg({ accountId, from: { name: "Bob Stone", email: "bob@stone.io" }, to: [me] }),
      ...[1, 2, 3, 4].map(() => msg({ accountId, from: me, to: [ana], isSent: true, inInbox: false, bodyText: "Let me know if you have any questions." })),
    ]);
    await new Promise((r) => setTimeout(r, 20));
    expect(backend.autocomplete.report.state).toBe("cold");
    await client.call("compose.warm", {});
    // a first lookup waits briefly for the first build
    const r = await client.call("compose.suggestRecipients", { query: "an" });
    expect(r).toEqual({ items: [ana], ready: true });
    expect((await client.call("compose.suggestRecipients", { query: "b", exclude: [] })).items).toEqual([{ name: "Bob Stone", email: "bob@stone.io" }]);
    // what is already in the draft is skipped; own addresses only when typed in full
    expect((await client.call("compose.suggestRecipients", { query: "an", exclude: ["ANA@acme.studio"] })).items).toEqual([]);
    expect((await client.call("compose.suggestRecipients", { query: "me" })).items).toEqual([]);
    // a new message after warm: followed through the change notification
    await backend.ingestSliced([msg({ accountId, from: { name: "Carla Ruiz", email: "carla@ruiz.mx" }, to: [me] })]);
    await backend.autocomplete.idle();
    expect((await client.call("compose.suggestRecipients", { query: "carl" })).items).toHaveLength(1);
  });

  it("senders.named (plan 161): a cold index is warmed and waited for; a name's start or a domain's own label, from someone who wrote", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced([
      msg({ accountId, from: { name: "Uber Receipts", email: "uber.receipts@uber.com" }, to: [me] }),
      msg({ accountId, from: { name: "Morning Brew", email: "crew@morningbrew.test" }, to: [me] }),
      // someone only written to isn't a sender
      msg({ accountId, from: me, to: [ana], isSent: true, inInbox: false }),
    ]);
    await new Promise((r) => setTimeout(r, 20));
    expect(backend.autocomplete.report.state).toBe("cold");
    expect(await client.call("senders.named", { phrases: ["Uber older", "Brew", "Ana", "bank"] })).toEqual({ named: ["Uber"], ready: true });
    expect(await client.call("senders.named", { phrases: ["morning brew team", "uber"] })).toEqual({ named: ["morning brew", "uber"], ready: true });
  });

  it("plan 316: warming deletes a phrase snapshot an earlier version left beside the database, and writes none", async () => {
    const { backend, client, accountId, dir } = await setup();
    await backend.ingestSliced([msg({ accountId, from: ana, to: [me] }), msg({ accountId, from: me, to: [ana], isSent: true, inInbox: false, bodyText: "Let me know if you have any questions." })]);
    writeFileSync(join(dir, "terno.db.phrases"), "left by plan 18's ghost text");
    await client.call("compose.warm", {});
    await backend.autocomplete.idle();
    expect(existsSync(join(dir, "terno.db.phrases"))).toBe(false);
    await backend.autocomplete.close();
    // closing writes the contacts' snapshot only
    expect(existsSync(join(dir, "terno.db.contacts"))).toBe(true);
    expect(existsSync(join(dir, "terno.db.phrases"))).toBe(false);
  });

  it("plan 316: a stored ghost text switch is left in its row and never shown", async () => {
    const { backend, client } = await setup();
    await backend.store.settings.set("app", { ...(await backend.store.settings.get<object>("app", {})), composeSuggestions: false });
    expect((await client.call("app.bootstrap", {})).settings).not.toHaveProperty("composeSuggestions");
    // an update keeps it where it was (no rewrite of the user's settings)
    await client.call("settings.update", { undoSend: false });
    expect(await backend.store.settings.get<Record<string, unknown>>("app", {})).toHaveProperty("composeSuggestions", false);
    expect((await client.call("app.bootstrap", {})).settings).not.toHaveProperty("composeSuggestions");
  });

  it("removing an account resets the models: none of its people linger", async () => {
    const { backend, client, accountId } = await setup();
    const other = createAccount(sqlDb(backend.store), { kind: "imap", email: "two@example.com", displayName: "Two", color: "brown", providerConfig: {} }).id;
    await backend.ingestSliced([msg({ accountId: other, from: { name: "Zed Zero", email: "zed@zero.io" }, to: [{ name: "", email: "two@example.com" }] }), msg({ accountId, from: ana, to: [me] })]);
    await client.call("compose.warm", {});
    expect((await client.call("compose.suggestRecipients", { query: "zed" })).items).toHaveLength(1);
    await client.call("accounts.remove", { id: other });
    await backend.autocomplete.idle();
    expect((await client.call("compose.suggestRecipients", { query: "zed" })).items).toEqual([]);
    expect((await client.call("compose.suggestRecipients", { query: "ana" })).items).toEqual([ana]);
  });

  it("agents (MCP) can't read suggestions", async () => {
    const { mcp } = await setup();
    await expect(mcp.call("compose.suggestRecipients", { query: "a" })).rejects.toThrow();
    await expect(mcp.call("compose.warm", {})).rejects.toThrow();
  });

  it("the request limits are enforced", async () => {
    const { client } = await setup();
    await expect(client.call("compose.suggestRecipients", { query: "a".repeat(321) })).rejects.toThrow();
    await expect(client.call("compose.suggestRecipients", { query: "a", limit: 11 })).rejects.toThrow();
  });
});
