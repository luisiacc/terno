import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { ownerHistory, sqlDb } from "@terno/db";
import { IdbMailStore } from "@terno/idb";
import { IDBFactory } from "fake-indexeddb";
import { ProviderAuthError, type GmailConnectResult, type GmailRenewalProof, type ProviderRegistry } from "@terno/mail";
import { ProviderError, signInEnded } from "@terno/mail/portable";
import { L } from "@terno/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { onSqlite } from "./test/store-axis";

// plan 123: only Terno's own Google clients exist; tests carry a synthetic one
const TEST_GOOGLE = { preferred: "synthetic-client", clients: [{ clientId: "synthetic-client", clientSecret: "" }] };

const MAIL = "https://www.googleapis.com/auth/gmail.modify";
const who = { email: "reader@example.test", name: "Reader", sub: "reader-sub", emailVerified: true, grantedScopes: [MAIL] };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const fn of cleanups.splice(0).reverse()) await fn(); });
function gate() { let release!: () => void; const promise = new Promise<void>((resolve) => { release = resolve; }); return { promise, release }; }
const outcome = <T,>(p: Promise<T>) => p.then((value) => ({ value }), (error: unknown) => ({ error }));
async function setup(kind: "SQL" | "IndexedDB") {
  const gates: ReturnType<typeof gate>[] = [];
  const logs: unknown[] = [];
  let answer: GmailConnectResult = { ...who, refreshToken: "old-refresh" };
  const inspect = vi.fn(async () => ({ ...who }));
  let proofToken = "old-refresh";
  const begin = vi.fn<NonNullable<ProviderRegistry["beginGmailRenewal"]>>(async (): Promise<GmailRenewalProof> => ({ scopeSource: "resource-proof", refreshToken: proofToken, expiresAt: Date.now() + 3600_000, inspect }));
  const connect = vi.fn<ProviderRegistry["connectGmail"]>(async () => answer);
  const instances: { closes: number; syncs: number }[] = [];
  const registry: ProviderRegistry = {
    connectGmail: connect, beginGmailRenewal: begin, async verifyImap() {},
    create() { const p = { closes: 0, syncs: 0 }; instances.push(p); return { async verify() {}, async execute() {}, async sync() { p.syncs++; }, async close() { p.closes++; } }; },
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-explicit-renewal-"));
  const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((r) => setImmediate(r)) };
  const factory = new IDBFactory();
  const store = kind === "IndexedDB" ? await IdbMailStore.open({ name: "synthetic-renewal", factory, platform }) : undefined;
  const encrypt = vi.fn(plaintextCipher.encrypt), decrypt = vi.fn(plaintextCipher.decrypt);
  const backend = new Backend({ googleClients: TEST_GOOGLE, dbPath: join(dir, "test.db"), store, platform: store ? platform : undefined, version: "test", log: (...args) => { logs.push(args); }, cipher: { encrypt, decrypt }, providers: registry, autoSync: false, iconTransport: null, openExternal: async () => {} });
  const [c, s] = createMemoryTransportPair(); backend.connect(s, { clientId: "renewal", origin: "renderer" }); const client = new RpcClient(c);
  cleanups.push(async () => { for (const g of gates) g.release(); client.close(); await backend.stop(); rmSync(dir, { recursive: true, force: true }); });
  answer = { ...who, email: "owner@example.test", sub: "owner-sub", refreshToken: "owner-refresh", grantedScopes: [MAIL] };
  await client.call("accounts.connectGmail", {});
  answer = { ...who, refreshToken: "old-refresh", grantedScopes: [MAIL] };
  const account = await client.call("accounts.connectGmail", {});
  await backend.syncAccount(account.id);
  const name = `account:${account.id}:refreshToken`;
  return { backend, client, account, name, logs, registry, connect, begin, inspect, encrypt, decrypt, instances,
    store,
    async history() {
      if (!store) return ownerHistory(sqlDb(backend.store));
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = factory.open("terno-synthetic-renewal"); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      try { return await new Promise<unknown[]>((resolve, reject) => { const request = db.transaction("owner_history").objectStore("owner_history").getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
      finally { db.close(); }
    },
    answer(value: Partial<GmailConnectResult>) { answer = { ...who, refreshToken: null, ...value }; }, rotate(value: string) { proofToken = value; },
    gate() { const g = gate(); gates.push(g); return g; },
    /** a newer sign-in of the account whose consent is declined: it supersedes whatever flow was running, and fails */
    supersede() { connect.mockImplementationOnce(async () => { throw new Error("synthetic consent declined"); }); return outcome(client.call("accounts.reconnect", { id: account.id })); },
    async mark() {
      await new Promise<void>((r) => setImmediate(r));
      await backend.syncAccount(account.id);
      const provider = (await backend.provider(account.id))!;
      vi.spyOn(provider, "sync").mockRejectedValueOnce(new ProviderAuthError("preserved failure"));
      await backend.syncAccount(account.id);
    },
  };
}

describe.each(["SQL", "IndexedDB"] as const)("%s deliberate credential renewal", (kind) => {
  const sqlite = onSqlite(kind);
  it.each(["reconnect", "owner"] as const)("%s subject refusal preserves exact credential/config/history/queue/rules", async (method) => {
    const t = await setup(kind);
    await t.mark();
    const config = await t.backend.store.accounts.config(t.account.id), account = await t.backend.store.accounts.get(t.account.id);
    const secret = await t.backend.store.secrets.get(t.name), owner = await t.backend.store.owner.get(), history = await t.history();
    const ops = await t.client.call("ops.list", {}), rules = await t.backend.store.filters.list();
    t.answer({ sub: "OTHER-SUBJECT", refreshToken: "replacement" });
    const request = method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id });
    await expect(request).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await t.backend.store.accounts.config(t.account.id)).toEqual(config);
    expect(await t.backend.store.accounts.get(t.account.id)).toEqual(account);
    expect(await t.backend.store.secrets.get(t.name)).toEqual(secret);
    expect(await t.backend.store.owner.get()).toEqual(owner); expect(await t.history()).toEqual(history);
    expect(await t.client.call("ops.list", {})).toEqual(ops); expect(await t.backend.store.filters.list()).toEqual(rules);
  });

  it.each([
    { credential: "omitted", uncertain: false }, { credential: "supplied", uncertain: false },
    { credential: "omitted", uncertain: true }, { credential: "supplied", uncertain: true },
  ] as const)("superseded queued $credential owner decision preserves owner/history with uncertain recovery=$uncertain", async ({ credential, uncertain }) => {
    const t = await setup(kind), entered = t.gate(), blocked = t.gate();
    const owner = await t.backend.store.owner.get(), history = await t.history(), notifications: unknown[] = [];
    t.client.on("owner", (value) => notifications.push(value));
    t.answer({ refreshToken: credential === "omitted" ? null : "admitted-replacement" }); t.rotate("admitted-replacement");
    const generation = t.backend.credentialsOf(t.account.id);
    if (uncertain) {
      const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
      vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { await commit(...args); throw new Error("synthetic recovered credential acknowledgement lost"); });
    }
    const change = t.backend.store.owner.change.bind(t.backend.store.owner);
    vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (request) => {
      // Hold the actual IDB command queue; SQL's synchronous transaction is delayed at admission.
      if (t.store) {
        const held = t.store["exclusive"](async () => { entered.release(); await blocked.promise; }, true);
        const queued = change(request); await held; return queued;
      }
      entered.release(); await blocked.promise; return change(request);
    });
    const result = outcome(t.client.call("identity.changeOwner", { accountId: t.account.id })); await entered.promise;
    const newer = t.supersede();
    await new Promise<void>((resolve) => setImmediate(resolve)); blocked.release();
    expect(await result).toHaveProperty("error"); expect(await newer).toHaveProperty("error");
    expect.soft(await t.backend.store.owner.get()).toEqual(owner); expect.soft(await t.history()).toEqual(history);
    expect(notifications).toEqual([]); expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
    expect(t.backend.credentialsOf(t.account.id)).toBe(generation);
    await expect(t.client.call("identity.changeOwner", { accountId: t.account.id })).resolves.toMatchObject({ accountId: t.account.id });
  });

  sqlite("failed newer consent waits for a superseded write to refuse before reopening", async () => {
    const t = await setup(kind), entered = t.gate(), blocked = t.gate(), declined = t.gate();
    const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
    vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { entered.release(); await blocked.promise; return commit(...args); });
    t.answer({ refreshToken: "admitted-replacement" });
    const old = outcome(t.client.call("accounts.reconnect", { id: t.account.id })); await entered.promise;
    const create = t.registry.create.bind(t.registry);
    const reopened = vi.spyOn(t.registry, "create").mockImplementation((ctx) => {
      const loadedGrant = ctx.getSecret("refreshToken");
      return { ...create(ctx), async verify() { if (await loadedGrant !== await t.backend.getSecret(t.name)) throw new ProviderAuthError("synthetic stale grant"); } };
    });
    t.connect.mockImplementationOnce(async () => { declined.release(); throw new Error("synthetic consent declined"); });
    let settled = false;
    const newer = outcome(t.client.call("accounts.reconnect", { id: t.account.id })).then((value) => { settled = true; return value; });
    await declined.promise;
    for (let i = 0; i < 10; i++) await new Promise<void>((r) => setImmediate(r));
    const premature = reopened.mock.calls.length, recoveredEarly = settled;
    blocked.release(); expect(await old).toHaveProperty("error"); expect(await newer).toHaveProperty("error");
    const provider = await t.backend.provider(t.account.id);
    await expect(provider!.verify()).resolves.toBeUndefined();
    expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
    expect(recoveredEarly).toBe(false); expect(premature).toBe(0);
  });

  it.each(["reconnect", "owner"] as const)("superseded pre-admission %s preserves credentials until explicit recovery without resending accepted mail", async (method) => {
    const t = await setup(kind), opEntered = t.gate(), opBlocked = t.gate(), commitEntered = t.gate(), commitBlocked = t.gate();
    const inserted = await t.backend.store.sync.ingest([{ accountId: t.account.id, providerMsgId: "archive-source", providerThreadId: null, rfcMessageId: "archive@example.test", inReplyTo: null, references: [], from: { name: "", email: "sender@example.test" }, to: [], cc: [], bcc: [], subject: "Synthetic", date: 1, snippet: "", bodyText: "Synthetic", bodyHtml: null, bodyState: "full", listId: null, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 9 }], { applyFilters: false, now: Date.now(), classifier: null });
    await t.client.call("threads.act", { threadIds: inserted.touched, action: "archive" });
    const oldProvider = (await t.backend.provider(t.account.id))!;
    oldProvider.execute = async () => { opEntered.release(); await opBlocked.promise; throw new ProviderAuthError("synthetic old grant refusal"); };
    const worker = t.backend.runWorker(); await opEntered.promise;
    const generation = t.backend.credentialsOf(t.account.id);
    if (method === "reconnect") {
      const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
      vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { commitEntered.release(); await commitBlocked.promise; return commit(...args); });
    } else {
      const change = t.backend.store.owner.change.bind(t.backend.store.owner);
      vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (...args) => { commitEntered.release(); await commitBlocked.promise; return change(...args); });
    }
    t.answer({ refreshToken: "admitted-replacement" });
    const reconnect = outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id })); await commitEntered.promise;
    const newer = t.supersede();
    await new Promise<void>((r) => setImmediate(r)); commitBlocked.release();
    expect(await reconnect).toHaveProperty("error"); expect(await newer).toHaveProperty("error");
    await t.backend.syncAccount(t.account.id);
    expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
    opBlocked.release(); await worker;
    expect(t.backend.credentialsOf(t.account.id)).toBe(generation);
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect.soft((await t.client.call("ops.list", {})).find((row) => row.kind === "archive")?.awaitingAuth).not.toBe(true);
    await t.backend.runWorker();
    expect((await t.client.call("ops.list", {})).find((row) => row.kind === "archive")?.state).toBe("succeeded");

    const accepted = t.gate(), settle = t.gate(); let sends = 0;
    const provider = (await t.backend.provider(t.account.id))!;
    provider.execute = async () => { sends++; accepted.release(); await settle.promise; return { providerMsgId: "accepted-once" }; };
    const sent = await t.client.call("compose.send", { accountId: t.account.id, to: [{ name: "", email: "recipient@example.test" }], subject: "Synthetic", bodyText: "Synthetic" });
    const sending = t.backend.runWorker(); await accepted.promise;
    await t.client.call("accounts.reconnect", { id: t.account.id });
    settle.release(); await sending; await t.backend.runWorker();
    expect(sends).toBe(1); expect((await t.client.call("ops.list", {})).find((row) => row.id === sent.opId)?.state).toBe("succeeded");
  });

  it.each(["reconnect", "owner"] as const)("uncertain %s persistence retires old refusals only after a durable commit", async (method) => {
    for (const stage of ["before", "after"] as const) {
      const t = await setup(kind), entered = t.gate(), blocked = t.gate();
      const inserted = await t.backend.store.sync.ingest([{ accountId: t.account.id, providerMsgId: "uncertain-archive", providerThreadId: null, rfcMessageId: "uncertain@example.test", inReplyTo: null, references: [], from: { name: "", email: "sender@example.test" }, to: [], cc: [], bcc: [], subject: "Synthetic", date: 1, snippet: "", bodyText: "Synthetic", bodyHtml: null, bodyState: "full", listId: null, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 9 }], { applyFilters: false, now: Date.now(), classifier: null });
      await t.client.call("threads.act", { threadIds: inserted.touched, action: "archive" });
      const provider = (await t.backend.provider(t.account.id))!;
      provider.execute = async () => { entered.release(); await blocked.promise; throw new ProviderAuthError("synthetic retired refusal"); };
      const worker = t.backend.runWorker(); await entered.promise;
      const generation = t.backend.credentialsOf(t.account.id), notifications: unknown[] = [];
      t.client.on("owner", (value) => notifications.push(value));
      if (method === "reconnect") {
        const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
        vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { if (stage === "after") await commit(...args); throw new Error("PRIVATE_AFTER_COMMIT"); });
      } else {
        const change = t.backend.store.owner.change.bind(t.backend.store.owner);
        vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (...args) => { if (stage === "after") await change(...args); throw new Error("PRIVATE_AFTER_COMMIT"); });
      }
      t.answer({ refreshToken: "uncertain-replacement" });
      const result = await outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id }));
      expect(result).toHaveProperty("error"); expect(String("error" in result && result.error)).not.toContain("PRIVATE_AFTER_COMMIT");
      expect(notifications).toEqual([]); expect(await t.backend.getSecret(t.name)).toBe(stage === "after" ? "uncertain-replacement" : "old-refresh");
      expect(await t.history()).toHaveLength(method === "owner" && stage === "after" ? 1 : 0);
      await t.backend.syncAccount(t.account.id);
      expect((await t.backend.store.accounts.get(t.account.id))?.syncState.authRequired).toBe(false);
      blocked.release(); await worker;
      if (stage === "after") {
        expect.soft(t.backend.credentialsOf(t.account.id)).toBeGreaterThan(generation);
        expect.soft((await t.client.call("ops.list", {})).find((row) => row.kind === "archive")?.awaitingAuth).not.toBe(true);
        await t.backend.runWorker();
        expect.soft((await t.client.call("ops.list", {})).find((row) => row.kind === "archive")?.state).toBe("succeeded");
      } else {
        expect(t.backend.credentialsOf(t.account.id)).toBe(generation);
        expect((await t.client.call("ops.list", {})).find((row) => row.kind === "archive")).toMatchObject({ awaitingAuth: true, state: "queued" });
      }
    }
  });

  it.each(["reconnect", "owner"] as const)("uncertain %s confirmation cannot count unreadable or conflicting durable state", async (method) => {
    for (const conflict of ["unreadable", "credential", "owner"] as const) {
      if (method === "reconnect" && conflict === "owner") continue;
      const t = await setup(kind); await t.mark();
      const before = (await t.backend.store.accounts.get(t.account.id))!.syncState, generation = t.backend.credentialsOf(t.account.id);
      t.answer({ refreshToken: "uncertain-replacement" });
      if (method === "reconnect") {
        const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
        const fault = vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => {
          await commit(...args);
          if (conflict === "credential") await t.backend.store.secrets.put(t.name, await plaintextCipher.encrypt("newer-different-grant"));
          throw new Error("PRIVATE_WRITE_FAILURE");
        });
        if (conflict === "unreadable") fault.mockRejectedValueOnce(new Error("PRIVATE_CONFIRM_FAILURE"));
      } else {
        const change = t.backend.store.owner.change.bind(t.backend.store.owner);
        vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (request) => {
          await change(request);
          if (conflict === "credential") await t.backend.store.secrets.put(t.name, await plaintextCipher.encrypt("newer-different-grant"));
          if (conflict === "owner") await change({ ...request, claim: { ...request.claim, displayName: "Newer owner proof" }, secret: { kind: "retain", name: t.name, expectedBlob: request.secret.kind === "retain" ? request.secret.expectedBlob : request.secret.blob }, now: request.now + 1 });
          throw new Error("PRIVATE_WRITE_FAILURE");
        });
        if (conflict === "unreadable") vi.spyOn(t.backend.store.owner, "confirm").mockRejectedValueOnce(new Error("PRIVATE_CONFIRM_FAILURE"));
      }
      const result = await outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id }));
      expect(result).toHaveProperty("error"); expect(String("error" in result && result.error)).not.toContain("PRIVATE_");
      expect(t.logs.flat(Infinity).map(String).join(" ")).not.toContain("PRIVATE_");
      expect(t.backend.credentialsOf(t.account.id)).toBe(generation);
      expect((await t.backend.store.accounts.get(t.account.id))!.syncState).toEqual(before);
      expect(await t.backend.getSecret(t.name)).toBe(conflict === "credential" ? "newer-different-grant" : "uncertain-replacement");
      if (conflict === "owner") expect(await t.backend.store.owner.get()).toMatchObject({ displayName: "Newer owner proof" });
    }
  });

  it.each(["reconnect", "owner"] as const)("removal wins during uncertain %s durable confirmation", async (method) => {
    const t = await setup(kind), entered = t.gate(), blocked = t.gate();
    const generation = t.backend.credentialsOf(t.account.id);
    if (method === "reconnect") {
      const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
      vi.spyOn(t.backend.store.secrets, "commit")
        .mockImplementationOnce(async (...args) => { await commit(...args); throw new Error("PRIVATE_UNCERTAIN_COMMIT"); })
        .mockImplementationOnce(async (...args) => { const confirmed = await commit(...args); entered.release(); await blocked.promise; return confirmed; });
    } else {
      const change = t.backend.store.owner.change.bind(t.backend.store.owner), confirm = t.backend.store.owner.confirm.bind(t.backend.store.owner);
      vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (...args) => { await change(...args); throw new Error("PRIVATE_UNCERTAIN_COMMIT"); });
      vi.spyOn(t.backend.store.owner, "confirm").mockImplementationOnce(async (...args) => { const confirmed = await confirm(...args); entered.release(); await blocked.promise; return confirmed; });
    }
    t.answer({ refreshToken: "uncertain-replacement" });
    const result = outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id })); await entered.promise;
    const created = t.instances.length, removed = outcome(t.client.call("accounts.remove", { id: t.account.id }));
    await new Promise<void>((resolve) => setImmediate(resolve)); blocked.release();
    expect(await result).toHaveProperty("error");
    const removal = await removed; expect(removal).toHaveProperty("error");
    expect(String("error" in removal && removal.error)).not.toContain("PRIVATE_UNCERTAIN_COMMIT");
    expect(t.backend.credentialsOf(t.account.id)).toBe(generation);
    expect(t.instances).toHaveLength(created); expect(await t.backend.provider(t.account.id)).toBeNull();
    await t.client.call("accounts.remove", { id: t.account.id });
    expect(await t.backend.store.accounts.get(t.account.id)).toBeNull(); expect(await t.backend.getSecret(t.name)).toBeNull();
    expect(t.instances).toHaveLength(created); expect(await t.backend.provider(t.account.id)).toBeNull();
  });

  it.each(["reconnect", "owner"] as const)("superseded uncertain %s accounts durable credentials without resubmitting accepted send", async (method) => {
    const t = await setup(kind), accepted = t.gate(), settle = t.gate(), entered = t.gate(), blocked = t.gate(); let sends = 0;
    const provider = (await t.backend.provider(t.account.id))!;
    provider.execute = async () => { sends++; accepted.release(); await settle.promise; return { providerMsgId: "accepted-once" }; };
    const sent = await t.client.call("compose.send", { accountId: t.account.id, to: [{ name: "", email: "recipient@example.test" }], subject: "Synthetic", bodyText: "Synthetic" });
    const worker = t.backend.runWorker(); await accepted.promise;
    const generation = t.backend.credentialsOf(t.account.id), notifications: unknown[] = [];
    t.client.on("owner", (value) => notifications.push(value));
    if (method === "reconnect") {
      const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
      vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { await commit(...args); entered.release(); await blocked.promise; throw new Error("synthetic uncertain commit"); });
    } else {
      const change = t.backend.store.owner.change.bind(t.backend.store.owner);
      vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (...args) => { await change(...args); entered.release(); await blocked.promise; throw new Error("synthetic uncertain commit"); });
    }
    t.answer({ refreshToken: "uncertain-replacement" });
    const result = outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id })); await entered.promise;
    const newer = t.supersede();
    await new Promise<void>((resolve) => setImmediate(resolve)); blocked.release();
    expect(await result).toHaveProperty("error"); expect(await newer).toHaveProperty("error");
    expect(await t.backend.getSecret(t.name)).toBe("uncertain-replacement"); expect(t.backend.credentialsOf(t.account.id)).toBeGreaterThan(generation);
    expect(notifications).toEqual([]); settle.release(); await worker; await t.backend.runWorker();
    expect(sends).toBe(1); expect((await t.client.call("ops.list", {})).find((row) => row.id === sent.opId)?.state).toBe("succeeded");
  });

  sqlite.each(["execution", "acknowledgement"] as const)("owner proof expiry gates transaction %s without an unreported claim", async (delay) => {
    const t = await setup(kind), entered = t.gate(), blocked = t.gate();
    t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    const proof: GmailRenewalProof = { scopeSource: "resource-proof", refreshToken: "rotated-refresh", expiresAt: Date.now() + 60_000, inspect: t.inspect };
    t.begin.mockResolvedValueOnce(proof);
    const change = t.backend.store.owner.change.bind(t.backend.store.owner), owner = await t.backend.store.owner.get();
    vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (...args) => {
      if (delay === "execution") { entered.release(); await blocked.promise; return change(...args); }
      const result = await change(...args); entered.release(); await blocked.promise; return result;
    });
    const result = outcome(t.client.call("identity.changeOwner", { accountId: t.account.id })); await entered.promise;
    vi.spyOn(Date, "now").mockReturnValue(proof.expiresAt + 1); blocked.release();
    const response = await result;
    expect(await t.backend.getSecret(t.name)).toBe("rotated-refresh");
    if (delay === "execution") {
      expect(response).toHaveProperty("error"); expect(await t.backend.store.owner.get()).toEqual(owner);
    } else {
      expect(response).toHaveProperty("value"); expect(await t.backend.store.owner.get()).toMatchObject({ accountId: t.account.id });
    }
  });

  sqlite.each(["reconnect", "owner"] as const)("%s IMAP snapshot failures stay private and preserve read/send authorization", async (method) => {
    const t = await setup(kind);
    for (const authScope of [null, "send"] as const) {
      const config = { imap: { host: "imap.example.test", port: 993, secure: true, user: "imap@example.test" }, smtp: { host: "smtp.example.test", port: 465, secure: true, user: "imap@example.test" }, senderName: "Synthetic", signature: "Saved signature" };
      const { account } = await t.backend.store.accounts.create({ kind: "imap", email: `imap-${authScope ?? "read"}@example.test`, displayName: "IMAP", color: "brown", providerConfig: config, secret: { key: "password", blob: await plaintextCipher.encrypt("old-password") }, now: Date.now() });
      await t.backend.store.accounts.setSyncState(account.id, { status: "error", authRequired: true, authScope, lastError: "preserved failure" });
      const before = await t.backend.store.accounts.get(account.id), owner = await t.backend.store.owner.get();
      const name = `account:${account.id}:password`, get = t.backend.store.secrets.get.bind(t.backend.store.secrets), blob = await get(name);
      const marker = "PRIVATE_PASSWORD_SECRET private-address@example.test PRIVATE_SUBJECT";
      const snapshot = vi.spyOn(t.backend.store.secrets, "get").mockImplementation(async (key) => { if (key === name) throw new Error(marker); return get(key); });
      const result = await outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: account.id, password: "new-password" }) : t.client.call("identity.changeOwner", { accountId: account.id, password: "new-password" }));
      expect(result).toHaveProperty("error");
      expect("error" in result && result.error).toMatchObject({ code: "BAD_REQUEST", message: "Couldn’t save the updated sign-in. Try again.", i18n: { key: "errors.secret.replaceFailed" } });
      expect(String("error" in result ? result.error : result)).not.toContain(marker);
      expect(t.logs.flat(Infinity).map(String).join(" ")).not.toContain(marker);
      snapshot.mockRestore();
      expect(await get(name)).toEqual(blob); expect(await t.backend.store.accounts.get(account.id)).toEqual(before);
      expect((await t.backend.store.accounts.config(account.id))?.config).toEqual(config); expect(await t.backend.store.owner.get()).toEqual(owner);
    }
  });

  sqlite("initial omission and malformed present values save no new account", async () => {
    const t = await setup(kind); const before = (await t.client.call("app.bootstrap", {})).accounts.map((a) => ({ id: a.id, email: a.email }));
    for (const refreshToken of [null, undefined, "", 123]) {
      t.answer({ refreshToken } as Partial<GmailConnectResult>);
      await expect(t.client.call("accounts.connectGmail", {})).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect((await t.client.call("app.bootstrap", {})).accounts.map((a) => ({ id: a.id, email: a.email }))).toEqual(before);
  });

  it.each(["accounts.reconnect", "identity.changeOwner"] as const)("%s retains exact old blob only after cold proof", async (method) => {
    const t = await setup(kind); await t.mark(); const before = await t.backend.store.secrets.get(t.name);
    t.answer({ refreshToken: null });
    if (method === "accounts.reconnect") await t.client.call(method, { id: t.account.id });
    if (method === "identity.changeOwner") await t.client.call(method, { accountId: t.account.id });
    expect(t.begin).toHaveBeenCalledOnce(); expect(t.begin.mock.calls[0]![0]).toMatchObject({ refreshToken: "old-refresh" });
    expect(t.inspect).toHaveBeenCalledOnce(); expect(await t.backend.store.secrets.get(t.name)).toEqual(before);
    expect((await t.backend.store.accounts.get(t.account.id))?.syncState.authRequired).toBe(false);
  });

  sqlite.each(["missing", "unreadable", "refused", "wrong mailbox", "wrong subject", "unsupported"] as const)("omission fails safely for %s old grant", async (scenario) => {
    const t = await setup(kind); await t.mark(); t.answer({ refreshToken: null });
    if (scenario === "missing") await t.backend.store.secrets.delete(t.name);
    if (scenario === "unreadable") t.decrypt.mockRejectedValue(new Error("PRIVATE_REFRESH_ADDRESS_SUBJECT"));
    if (scenario === "refused") t.begin.mockRejectedValue(new ProviderAuthError("synthetic refusal"));
    if (scenario === "wrong mailbox") t.inspect.mockResolvedValue({ ...who, email: "other@example.test" });
    if (scenario === "wrong subject") t.inspect.mockResolvedValue({ ...who, sub: "other-sub" });
    if (scenario === "unsupported") delete t.registry.beginGmailRenewal;
    const result = await outcome(t.client.call("accounts.reconnect", { id: t.account.id }));
    expect(result).toHaveProperty("error"); expect(String("error" in result ? result.error : result)).not.toContain("PRIVATE_REFRESH_ADDRESS_SUBJECT");
    expect((await t.backend.store.accounts.get(t.account.id))?.syncState).toMatchObject({ authRequired: true, lastError: "preserved failure" });
    expect(await t.backend.provider(t.account.id)).not.toBeNull();
  });

  it("plan 258: a reconnect never asks for more than mail, even for an account plan 74 left waiting for photos", async () => {
    const t = await setup(kind);
    await t.backend.store.settings.set("app", { ...(await t.backend.store.settings.get<object>("app", {})), googlePhotosPending: [t.account.id] });
    t.answer({ refreshToken: "new-refresh" });
    await t.client.call("accounts.reconnect", { id: t.account.id });
    const asked = t.connect.mock.calls.at(-1)![0];
    expect(asked).toMatchObject({ loginHint: who.email });
    expect(asked).not.toHaveProperty("scopes");
    expect((await t.client.call("app.bootstrap", {})).settings).not.toHaveProperty("googlePhotosPending");
  });

  it("plan 379: a sign-in the person closed says so, never Google's invalid answer, and the credential stays", async () => {
    const t = await setup(kind);
    t.connect.mockImplementationOnce(async () => { throw signInEnded(L("mobile.signIn.closed")); });
    const closed = await outcome(t.client.call("accounts.reconnect", { id: t.account.id }));
    expect(closed).toMatchObject({ error: { i18n: { key: "mobile.signIn.closed" } } });
    t.connect.mockImplementationOnce(async () => { throw new Error("synthetic consent declined"); });
    expect(await outcome(t.client.call("accounts.reconnect", { id: t.account.id }))).toMatchObject({ error: { i18n: { key: "errors.google.invalidResponse" } } });
    // Google's own refusals reach the person in its words (Astra's plan 379 review)
    for (const key of ["errors.google.denied", "errors.google.adminPolicy"] as const) {
      t.connect.mockImplementationOnce(async () => { throw new ProviderError(L(key), false); });
      expect(await outcome(t.client.call("accounts.reconnect", { id: t.account.id }))).toMatchObject({ error: { i18n: { key } } });
    }
    // any other provider error carries the provider's own detail: never shown, Google's invalid answer instead
    t.connect.mockImplementationOnce(async () => { throw new ProviderError(L("errors.couldNotConnect", { detail: "[AUTHENTICATIONFAILED] raw provider words" }), false); });
    expect(await outcome(t.client.call("accounts.reconnect", { id: t.account.id }))).toMatchObject({ error: { i18n: { key: "errors.google.invalidResponse" } } });
    expect(await t.backend.provider(t.account.id)).not.toBeNull();
  });

  it("returned rotation commits before reconnect success", async () => {
    const t = await setup(kind); t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(await t.backend.getSecret(t.name)).toBe("rotated-refresh");
    expect(t.begin).toHaveBeenCalledOnce();
  });

  it.each(["before", "after"] as const)("failed %s-commit persistence retries one candidate without spending old refresh again", async (stage) => {
    const t = await setup(kind); t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    const original = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
    vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { if (stage === "after") await original(...args); throw new Error("PRIVATE_STORAGE_TOKEN"); });
    await expect(t.client.call("accounts.reconnect", { id: t.account.id })).rejects.toThrow();
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.begin).toHaveBeenCalledOnce(); expect(await t.backend.getSecret(t.name)).toBe("rotated-refresh");
  });

  sqlite.each(["reconnect", "owner"] as const)("newer %s wins while older reconnect encrypts", async (newer) => {
    const t = await setup(kind); const entered = t.gate(), blocked = t.gate();
    t.encrypt.mockImplementationOnce(async (value) => { entered.release(); await blocked.promise; return plaintextCipher.encrypt(value); });
    t.answer({ refreshToken: "stale-refresh" }); const old = outcome(t.client.call("accounts.reconnect", { id: t.account.id })); await entered.promise;
    t.answer({ refreshToken: "newer-refresh" });
    if (newer === "reconnect") await t.client.call("accounts.reconnect", { id: t.account.id });
    if (newer === "owner") await t.client.call("identity.changeOwner", { accountId: t.account.id });
    blocked.release(); expect(await old).toHaveProperty("error"); expect(await t.backend.getSecret(t.name)).toBe("newer-refresh");
  });

  sqlite.each(["commit", "signedIn lookup"] as const)("a newer reconnect owns finalization during old %s", async (stage) => {
    const t = await setup(kind); const entered = t.gate(), blocked = t.gate(), newerAnswered = t.gate();
    if (stage === "commit") {
      const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
      vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { entered.release(); await blocked.promise; return commit(...args); });
    } else {
      const signedIn = t.backend.signedIn.bind(t.backend);
      vi.spyOn(t.backend, "signedIn").mockImplementationOnce(async (...args) => {
        const get = t.backend.store.accounts.get.bind(t.backend.store.accounts);
        vi.spyOn(t.backend.store.accounts, "get").mockImplementationOnce(async (id) => { const value = await get(id); entered.release(); await blocked.promise; return value; });
        return signedIn(...args);
      });
    }
    t.answer({ refreshToken: "stale-refresh" }); const old = outcome(t.client.call("accounts.reconnect", { id: t.account.id })); await entered.promise;
    t.connect.mockImplementationOnce(async () => { newerAnswered.release(); return { ...who, refreshToken: "newer-refresh" }; });
    const newer = outcome(t.client.call("accounts.reconnect", { id: t.account.id })); await newerAnswered.promise;
    blocked.release(); expect(await old).toHaveProperty("error"); expect(await newer).toHaveProperty("value");
    expect(await t.backend.getSecret(t.name)).toBe("newer-refresh");
    expect((await t.backend.store.accounts.get(t.account.id))?.syncState.authRequired).toBe(false);
  });

  sqlite("stamp change during proof never saves rotation or claims owner", async () => {
    const t = await setup(kind); t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    t.inspect.mockImplementationOnce(async () => { await t.backend.store.accounts.remove(t.account.id); return { ...who }; });
    const before = await t.backend.store.owner.get();
    await expect(t.client.call("identity.changeOwner", { accountId: t.account.id })).rejects.toThrow();
    expect(await t.backend.store.secrets.get(t.name)).toBeNull(); expect(await t.backend.store.owner.get()).toEqual(before);
  });

  it("persistence failure after drop restores the existing provider generation without false sign-in", async () => {
    const t = await setup(kind); await t.mark(); t.answer({ refreshToken: "new-refresh" });
    vi.spyOn(t.backend.store.secrets, "commit").mockRejectedValueOnce(new Error("PRIVATE_DISK_SECRET"));
    const result = await outcome(t.client.call("accounts.reconnect", { id: t.account.id }));
    expect(result).toHaveProperty("error"); expect(String("error" in result ? result.error : result)).not.toContain("PRIVATE_DISK_SECRET");
    expect((await t.backend.store.accounts.get(t.account.id))?.syncState).toMatchObject({ authRequired: true, lastError: "preserved failure" });
    expect(await t.backend.provider(t.account.id)).not.toBeNull(); expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
  });

  sqlite("a malformed renewed registry credential cannot bypass normalization", async () => {
    const t = await setup(kind);
    for (const refreshToken of [undefined, "", 12]) {
      t.answer({ refreshToken } as Partial<GmailConnectResult>);
      await expect(t.client.call("accounts.reconnect", { id: t.account.id })).rejects.toThrow();
    }
    expect(await t.backend.getSecret(t.name)).toBe("old-refresh"); expect(t.begin).not.toHaveBeenCalled();
  });

  sqlite("a verified pending candidate cannot bless a different renewed subject", async () => {
    const t = await setup(kind); t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    vi.spyOn(t.backend.store.secrets, "commit").mockRejectedValueOnce(new Error("synthetic disk failure"));
    await expect(t.client.call("accounts.reconnect", { id: t.account.id })).rejects.toThrow();
    t.answer({ refreshToken: null, sub: "different-subject" });
    await expect(t.client.call("accounts.reconnect", { id: t.account.id })).rejects.toThrow();
    expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
  });

  sqlite("an expired known candidate may recover its credential but cannot partially claim owner", async () => {
    const t = await setup(kind); t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    const proof: GmailRenewalProof = { scopeSource: "resource-proof", refreshToken: "rotated-refresh", expiresAt: Date.now() + 3600_000, inspect: t.inspect };
    t.begin.mockResolvedValueOnce(proof);
    vi.spyOn(t.backend.store.secrets, "commit").mockRejectedValueOnce(new Error("synthetic disk failure"));
    await expect(t.client.call("accounts.reconnect", { id: t.account.id })).rejects.toThrow();
    Object.assign(proof, { expiresAt: 0 }); const owner = await t.backend.store.owner.get();
    await expect(t.client.call("identity.changeOwner", { accountId: t.account.id })).rejects.toThrow();
    expect(await t.backend.store.owner.get()).toEqual(owner); expect(await t.backend.getSecret(t.name)).toBe("rotated-refresh");
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.begin).toHaveBeenCalledTimes(2);
  });

  sqlite.each(["reconnect", "owner"] as const)("%s never returns private encryption exception text", async (method) => {
    const t = await setup(kind); t.answer({ refreshToken: "new-refresh" });
    t.encrypt.mockRejectedValueOnce(new Error("PRIVATE_REFRESH_ADDRESS_SUBJECT"));
    const result = await outcome<unknown>(method === "reconnect" ? t.client.call("accounts.reconnect", { id: t.account.id }) : t.client.call("identity.changeOwner", { accountId: t.account.id }));
    expect(result).toHaveProperty("error"); expect(String("error" in result ? result.error : result)).not.toContain("PRIVATE_REFRESH_ADDRESS_SUBJECT");
    expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
    expect(JSON.stringify(t.logs)).not.toContain("PRIVATE_REFRESH_ADDRESS_SUBJECT");
  });

  sqlite("raw credential snapshot failures never expose private store text", async () => {
    const t = await setup(kind); t.answer({ refreshToken: null });
    const get = t.backend.store.secrets.get.bind(t.backend.store.secrets);
    vi.spyOn(t.backend.store.secrets, "get").mockImplementation(async (name) => { if (name === t.name) throw new Error("PRIVATE_STORE_REFRESH"); return get(name); });
    const result = await outcome(t.client.call("accounts.reconnect", { id: t.account.id }));
    expect(result).toHaveProperty("error"); expect(String("error" in result ? result.error : result)).not.toContain("PRIVATE_STORE_REFRESH");
  });

  sqlite("a known exchange retries failed identity proof without spending the old grant twice", async () => {
    const t = await setup(kind); t.answer({ refreshToken: null }); t.rotate("rotated-refresh");
    t.inspect.mockRejectedValueOnce(new Error("PRIVATE_PROFILE_TOKEN"));
    const first = await outcome(t.client.call("accounts.reconnect", { id: t.account.id }));
    expect(first).toHaveProperty("error"); expect(String("error" in first ? first.error : first)).not.toContain("PRIVATE_PROFILE_TOKEN");
    expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
    await t.client.call("accounts.reconnect", { id: t.account.id });
    expect(t.begin).toHaveBeenCalledOnce(); expect(t.inspect).toHaveBeenCalledTimes(2); expect(await t.backend.getSecret(t.name)).toBe("rotated-refresh");
    expect(JSON.stringify(t.logs)).not.toContain("PRIVATE_PROFILE_TOKEN");
  });

  it("removal drains an admitted explicit commit and never leaves an orphan credential", async () => {
    const t = await setup(kind); t.answer({ refreshToken: "new-refresh" });
    const entered = t.gate(), blocked = t.gate();
    const commit = t.backend.store.secrets.commit.bind(t.backend.store.secrets);
    vi.spyOn(t.backend.store.secrets, "commit").mockImplementationOnce(async (...args) => { entered.release(); await blocked.promise; return commit(...args); });
    const old = outcome(t.client.call("accounts.reconnect", { id: t.account.id })); await entered.promise;
    const removing = outcome(t.client.call("accounts.remove", { id: t.account.id }));
    await new Promise<void>((r) => setImmediate(r));
    expect(await t.backend.store.accounts.get(t.account.id)).not.toBeNull();
    blocked.release(); expect(await old).toHaveProperty("error"); expect(await removing).toHaveProperty("value");
    expect(await t.backend.store.accounts.get(t.account.id)).toBeNull(); expect(await t.backend.store.secrets.get(t.name)).toBeNull();
  });

  it("a public owner change that loses its secret CAS cannot claim owner", async () => {
    const t = await setup(kind); t.answer({ refreshToken: "owner-replacement" }); const owner = await t.backend.store.owner.get();
    const change = t.backend.store.owner.change.bind(t.backend.store.owner);
    vi.spyOn(t.backend.store.owner, "change").mockImplementationOnce(async (request) => { await t.backend.store.secrets.put(t.name, await plaintextCipher.encrypt("newer-secret")); return change(request); });
    await expect(t.client.call("identity.changeOwner", { accountId: t.account.id })).rejects.toThrow();
    expect(await t.backend.store.owner.get()).toEqual(owner); expect(await t.backend.getSecret(t.name)).toBe("newer-secret");
  });

  it("stale owner secret expectation leaves owner, history and credential unchanged", async () => {
    const t = await setup(kind); const before = await t.backend.store.owner.get(), stamp = (await t.backend.store.accounts.stamp(t.account.id))!;
    const result = await t.backend.store.owner.change({ claim: { accountId: t.account.id, email: t.account.email, displayName: "Reader", provider: "gmail", verifiedBy: "google_oauth", evidence: { googleSub: who.sub, emailVerified: true } }, stamp, secret: { kind: "replace", name: t.name, expectedBlob: new TextEncoder().encode("stale"), blob: new TextEncoder().encode("newer") }, reason: "synthetic", now: 2 });
    expect(result).toBe(false); expect(await t.backend.store.owner.get()).toEqual(before); expect(await t.backend.getSecret(t.name)).toBe("old-refresh");
  });
});
