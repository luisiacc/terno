/**
 * Plan 549: idle ordinary passes on healthy accounts emit 0 accounts events and write 0 status rows,
 * while errors, recoveries, backfills, stop, and phone background/away paths behave accurately and
 * agents/Settings read the live in-memory lastSyncAt.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { createRegistry, ProviderError, type MailProvider, type ProviderRegistry, type SyncSink } from "@terno/mail";
import { createGmailApiProvider } from "@terno/mail/portable";
import imapkit from "imapkit";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { BACKGROUND_IMAP_ACCOUNTS } from "./core";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const settle = () => new Promise<void>((r) => setTimeout(r, 60));

const IMAP_STORAGE = {
  INBOX: {},
  "": {
    separator: "/",
    folders: {
      Sent: { "special-use": "\\Sent" },
      Archive: { "special-use": "\\Archive" },
      Junk: { "special-use": "\\Junk" },
      Trash: { "special-use": "\\Trash" },
      Drafts: { "special-use": "\\Drafts" },
    },
  },
};

function readStoredSyncState(backend: Backend, accountId: number) {
  return JSON.parse(sqlDb(backend.store).get<{ s: string }>("SELECT sync_state s FROM accounts WHERE id = ?", accountId)!.s) as {
    status: string;
    lastSyncAt: number | null;
    syncedSince: number | null;
    lastError: string | null;
  };
}

function setupScripted(count = 1) {
  let now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const failNext = new Map<number, () => Error>();
  const hooks = new Map<number, (sink: SyncSink) => Promise<void>>();
  const synced: number[] = [];
  const statusesDuringPass: string[] = [];
  const providers: ProviderRegistry = {
    create(ctx): MailProvider {
      return {
        async verify() {},
        async sync(sink: SyncSink) {
          synced.push(ctx.account.id);
          const hook = hooks.get(ctx.account.id);
          if (hook) {
            hooks.delete(ctx.account.id);
            await hook(sink);
          }
          const fail = failNext.get(ctx.account.id);
          if (fail) {
            failNext.delete(ctx.account.id);
            throw fail();
          }
          if (sink.backfill) {
            await sink.backfillDone?.(sink.backfill);
          }
        },
        async execute() {},
        async close() {},
      };
    },
    async verifyImap() {},
    async connectGmail() {
      throw new Error("unused");
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "terno-idle-status-"));
  const backend = new Backend({
    dbPath: join(dir, "t.db"),
    version: "t",
    cipher: plaintextCipher,
    autoSync: false,
    now: () => now,
    providers,
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await backend.stop();
  };
  cleanups.push(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(() => client.close());
  let accountEvents = 0;
  client.on("accounts", (list) => {
    accountEvents++;
    for (const a of list) statusesDuringPass.push(a.syncState.status);
  });

  let statusWrites = 0;
  const ids: number[] = [];
  const init = async () => {
    await backend.store.ready;
    const origSetSyncState = backend.store.accounts.setSyncState.bind(backend.store.accounts);
    backend.store.accounts.setSyncState = (id, patch) => {
      statusWrites++;
      return origSetSyncState(id, patch);
    };
    for (let i = 0; i < count; i++) {
      ids.push(
        createAccount(sqlDb(backend.store), {
          kind: "imap",
          email: `a${i}@example.test`,
          displayName: `A${i}`,
          color: "brown",
          providerConfig: {},
        }).id,
      );
    }
  };
  return {
    backend,
    client,
    dir,
    ids,
    init,
    stop,
    failNext,
    hooks,
    synced,
    statusesDuringPass,
    now: () => now,
    advance: (ms: number) => { now += ms; },
    resetCounts: () => {
      accountEvents = 0;
      statusWrites = 0;
      statusesDuringPass.length = 0;
      synced.length = 0;
    },
    counts: () => ({ accountEvents, statusWrites }),
  };
}

describe("plan 549: idle pass status churn", () => {
  it("an idle ordinary pass emits 0 accounts events and 0 status writes, while bootstrap and accounts.list read the live lastSyncAt", async () => {
    const t = setupScripted(1);
    await t.init();
    const [id] = t.ids as [number];

    // First sync writes and publishes normally
    await t.backend.syncAccount(id);
    await settle();
    const firstSyncAt = t.now();
    expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(firstSyncAt);

    // Routine idle pass 40 s later: 0 accounts events, 0 status writes
    t.resetCounts();
    t.advance(40_000);
    await t.backend.syncAccount(id);
    await settle();
    expect(t.counts()).toEqual({ accountEvents: 0, statusWrites: 0 });
    expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(firstSyncAt);

    // app.bootstrap (used by MCP agents and mobile Settings details) reads the live in-memory timestamp
    const boot = await t.client.call("app.bootstrap", {});
    expect(boot.accounts.find((a) => a.id === id)?.syncState.lastSyncAt).toBe(t.now());
  });

  it("an error and its recovery both publish immediately", async () => {
    const t = setupScripted(1);
    await t.init();
    const [id] = t.ids as [number];
    await t.backend.syncAccount(id);
    await settle();

    // Error publishes immediately
    t.resetCounts();
    t.advance(40_000);
    t.failNext.set(id, () => new ProviderError("server error", false));
    await t.backend.syncAccount(id);
    await settle();
    expect(t.counts().accountEvents).toBeGreaterThanOrEqual(1);
    expect(readStoredSyncState(t.backend, id)).toMatchObject({ status: "error", lastError: "server error" });

    // Recovery publishes intermediate "syncing" while in flight, then "idle" when done (Codex review #10)
    t.resetCounts();
    t.advance(40_000);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    t.hooks.set(id, () => gate);
    const recovery = t.backend.syncAccount(id);
    await expect.poll(() => t.statusesDuringPass).toContain("syncing");
    release();
    await recovery;
    await expect.poll(() => t.statusesDuringPass.at(-1)).toBe("idle");
    expect(readStoredSyncState(t.backend, id)).toMatchObject({ status: "idle", lastError: null, lastSyncAt: t.now() });
  });

  it("policy recovery publishes syncing, aborted passes returning normally do not advance lastSyncAt, and offline completion while away flushes lastSyncAt (Codex review #3, #4, #7)", async () => {
    const t = setupScripted(1);
    await t.init();
    const [id] = t.ids as [number];
    await t.backend.syncAccount(id);
    await settle();
    const initialSyncAt = t.now();

    // #3: policy hold overlays an idle account; recoverPolicy + syncAccount must publish "syncing" while in flight
    const inside = t.backend as unknown as {
      accountStatus(accountId: number): Promise<{
        forbid(a: { generation: number; live(): boolean }, rev: number, f: { message: string }): Promise<void>;
        policyRevision: number;
        recoverPolicy(): boolean;
      }>;
    };
    const st = await inside.accountStatus(id);
    await st.forbid({ generation: 0, live: () => true }, st.policyRevision, { message: "Enable Gmail" });
    await settle();
    expect(st.recoverPolicy()).toBe(true);
    t.resetCounts();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    t.hooks.set(id, () => gate);
    const retry = t.backend.syncAccount(id);
    await expect.poll(() => t.statusesDuringPass).toContain("syncing");
    release();
    await retry;
    await expect.poll(() => t.statusesDuringPass.at(-1)).toBe("idle");

    // #4: a provider that returns normally after abort must NOT advance or persist lastSyncAt
    t.backend.away(true);
    await settle();
    const beforeAbort = readStoredSyncState(t.backend, id).lastSyncAt!;
    expect(beforeAbort).toBeGreaterThanOrEqual(initialSyncAt);
    t.advance(40_000);
    const abort = new AbortController();
    t.hooks.set(id, async () => { abort.abort(new DOMException("cut", "AbortError")); });
    await t.backend.syncAccount(id, undefined, { signal: abort.signal });
    expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(beforeAbort);
    expect((await t.client.call("app.bootstrap", {})).accounts[0]!.syncState.lastSyncAt).toBe(beforeAbort);

    // #7: a pass that goes offline mid-pass while away still flushes lastSyncAt immediately (even if wentOffline already wrote the same offline state)
    t.advance(40_000);
    t.hooks.set(id, async () => {
      t.backend.networkChanged(false, "offline");
      await settle();
    });
    await t.backend.syncAccount(id, undefined, { signal: new AbortController().signal });
    expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(t.now());
  });

  it("backgroundCheck persists lastSyncAt immediately before returning so cold restarts advance across more accounts than the cap (Codex review #10)", async () => {
    const total = BACKGROUND_IMAP_ACCOUNTS + 2;
    const t = setupScripted(total);
    await t.init();
    // Seed staggered initial lastSyncAt values so ordering is deterministic
    for (let i = 0; i < total; i++) {
      t.advance(1_000);
      await t.backend.syncAccount(t.ids[i]!);
    }
    await settle();

    // First cold background check picks the oldest BACKGROUND_IMAP_ACCOUNTS accounts and persists their new lastSyncAt before returning (no sleep!)
    t.backend.away(true);
    t.resetCounts();
    t.advance(60_000);
    const checkNow = t.now();
    await t.backend.backgroundCheck({ until: performance.now() + 5_000 });
    const firstBatch = [...t.synced];
    expect(firstBatch).toEqual(t.ids.slice(0, BACKGROUND_IMAP_ACCOUNTS));
    for (const id of firstBatch) {
      expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(checkNow);
    }

    // Stop and cold-reopen the same DB: next backgroundCheck must pick the remaining 2 accounts first
    await t.stop();
    const reopenedSynced: number[] = [];
    let reopenedNow = checkNow + 60_000;
    const reopened = new Backend({
      dbPath: join(t.dir, "t.db"),
      version: "t",
      cipher: plaintextCipher,
      autoSync: false,
      away: true,
      now: () => reopenedNow,
      providers: {
        create(ctx): MailProvider {
          return {
            async verify() {},
            async sync() { reopenedSynced.push(ctx.account.id); },
            async execute() {},
            async close() {},
          };
        },
        async verifyImap() {},
        async connectGmail() { throw new Error("unused"); },
      },
    });
    cleanups.push(() => reopened.stop());
    await reopened.store.ready;
    await reopened.backgroundCheck({ until: performance.now() + 5_000 });
    expect(reopenedSynced.slice(0, 2)).toEqual(t.ids.slice(BACKGROUND_IMAP_ACCOUNTS));
    for (const id of reopenedSynced) {
      expect(readStoredSyncState(reopened, id).lastSyncAt).toBe(reopenedNow);
    }
  });

  it("flushes deferred lastSyncAt on away(true), persists immediately while away, and flushes on stop()", async () => {
    const t = setupScripted(1);
    await t.init();
    const [id] = t.ids as [number];
    await t.backend.syncAccount(id);
    await settle();

    // Advance in-memory lastSyncAt while in front
    t.resetCounts();
    t.advance(40_000);
    await t.backend.syncAccount(id);
    await settle();
    const frontSyncAt = t.now();
    expect(readStoredSyncState(t.backend, id).lastSyncAt).not.toBe(frontSyncAt);

    // Going away flushes deferred lastSyncAt immediately with 0 accounts events
    t.backend.away(true);
    await settle();
    expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(frontSyncAt);
    expect(t.counts().accountEvents).toBe(0);

    // A background check pass while away persists lastSyncAt immediately (so a kill won't starve least-recently-checked accounts)
    t.resetCounts();
    t.advance(40_000);
    await t.backend.syncAccount(id, undefined, { signal: new AbortController().signal });
    await settle();
    expect(readStoredSyncState(t.backend, id).lastSyncAt).toBe(t.now());
    expect(t.counts().accountEvents).toBe(0);

    // Return to front, do another deferred pass, then stop(): stop() persists it before closing
    t.backend.away(false);
    t.advance(40_000);
    await t.backend.syncAccount(id);
    await settle();
    const finalSyncAt = t.now();
    expect(readStoredSyncState(t.backend, id).lastSyncAt).not.toBe(finalSyncAt);

    await t.stop();
    // Reopen the SQLite file to verify the flushed lastSyncAt survived stop
    const reopened = new Backend({
      dbPath: join(t.dir, "t.db"),
      version: "t",
      cipher: plaintextCipher,
      autoSync: false,
      providers: createRegistry({}),
    });
    cleanups.push(() => reopened.stop());
    await reopened.store.ready;
    expect(readStoredSyncState(reopened, id).lastSyncAt).toBe(finalSyncAt);
  });

  it("backfill still publishes syncing", async () => {
    const t = setupScripted(1);
    await t.init();
    const [id] = t.ids as [number];
    await t.backend.syncAccount(id);
    await settle();

    t.resetCounts();
    t.advance(40_000);
    await t.backend.store.accounts.update(id, { backfill: { merge: { since: t.now() - 60 * 86_400_000, until: t.now() - 30 * 86_400_000 } } });
    await t.backend.syncAccount(id);
    await settle();
    expect(t.statusesDuringPass).toContain("syncing");
  });

  it("real IMAP and Gmail idle passes emit 0 accounts events, 0 status writes, and IMAP does not write syncedSince", async () => {
    // Real IMAP via imapkit
    const imap = imapkit({ plugins: ["IDLE", "MOVE", "UIDPLUS", "SPECIAL-USE", "ENABLE", "CONDSTORE"], storage: structuredClone(IMAP_STORAGE) });
    const imapPort = await imap.start(0, "127.0.0.1");
    cleanups.push(() => imap.stop());
    const imapDir = mkdtempSync(join(tmpdir(), "terno-idle-imap-"));
    let imapNow = Date.UTC(2026, 11, 25, 12, 0, 0);
    const imapBackend = new Backend({
      dbPath: join(imapDir, "t.db"),
      version: "t",
      cipher: plaintextCipher,
      autoSync: false,
      now: () => imapNow,
      providers: createRegistry({ imap: { allowInsecure: true } }),
    });
    cleanups.push(async () => { await imapBackend.stop(); rmSync(imapDir, { recursive: true, force: true }); });
    await imapBackend.store.ready;
    const imapId = createAccount(sqlDb(imapBackend.store), {
      kind: "imap",
      email: "imap@test.local",
      displayName: "IMAP",
      color: "brown",
      providerConfig: {
        imap: { host: "127.0.0.1", port: imapPort, secure: false, user: "testuser" },
        smtp: { host: "127.0.0.1", port: 1, secure: false, user: "testuser" },
      },
    }).id;
    await imapBackend.store.secrets.put(`account:${imapId}:password`, await plaintextCipher.encrypt("testpass"));
    const [ic, is] = createMemoryTransportPair();
    imapBackend.connect(is, { clientId: "r", origin: "renderer" });
    const imapClient = new RpcClient(ic);
    cleanups.push(() => imapClient.close());
    let imapEvents = 0;
    imapClient.on("accounts", () => void imapEvents++);
    await imapBackend.syncAccount(imapId);
    await settle();
    expect(readStoredSyncState(imapBackend, imapId).syncedSince).toBeNull();

    let imapWrites = 0;
    const origImapWrite = imapBackend.store.accounts.setSyncState.bind(imapBackend.store.accounts);
    imapBackend.store.accounts.setSyncState = (id, patch) => { imapWrites++; return origImapWrite(id, patch); };
    imapEvents = 0;
    imapNow += 40_000;
    await imapBackend.syncAccount(imapId);
    await settle();
    expect({ imapEvents, imapWrites }).toEqual({ imapEvents: 0, imapWrites: 0 });
    expect((await imapClient.call("app.bootstrap", {})).accounts[0]!.syncState.lastSyncAt).toBe(imapNow);

    // Real Gmail via createGmailApiProvider
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Content-Type", "application/json");
      if (u.pathname === "/profile") res.end(JSON.stringify({ emailAddress: "gmail@gmail.com", historyId: "1000" }));
      else if (u.pathname === "/labels") res.end(JSON.stringify({ labels: [] }));
      else if (u.pathname === "/messages") res.end(JSON.stringify({ messages: [] }));
      else if (u.pathname === "/history") res.end(JSON.stringify({ historyId: "1000" }));
      else { res.statusCode = 404; res.end("{}"); }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const api = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    cleanups.push(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));
    const gmailDir = mkdtempSync(join(tmpdir(), "terno-idle-gmail-"));
    let gmailNow = Date.UTC(2026, 11, 25, 12, 0, 0);
    const gmailBackend = new Backend({
      dbPath: join(gmailDir, "t.db"),
      version: "t",
      cipher: plaintextCipher,
      autoSync: false,
      now: () => gmailNow,
      providers: {
        create: (ctx) => createGmailApiProvider(ctx, { endpoints: { api }, tokens: { get: async () => "tok", invalidate() {} }, buildRaw: async () => new Uint8Array() }),
        verifyImap: async () => {},
        connectGmail: async () => { throw new Error("unused"); },
      },
    });
    cleanups.push(async () => { await gmailBackend.stop(); rmSync(gmailDir, { recursive: true, force: true }); });
    await gmailBackend.store.ready;
    const gmailId = createAccount(sqlDb(gmailBackend.store), {
      kind: "gmail",
      email: "gmail@gmail.com",
      displayName: "Gmail",
      color: "brown",
      providerConfig: { email: "gmail@gmail.com" },
    }).id;
    const [gc, gs] = createMemoryTransportPair();
    gmailBackend.connect(gs, { clientId: "r", origin: "renderer" });
    const gmailClient = new RpcClient(gc);
    cleanups.push(() => gmailClient.close());
    let gmailEvents = 0;
    gmailClient.on("accounts", () => void gmailEvents++);
    await gmailBackend.syncAccount(gmailId);
    await settle();

    let gmailWrites = 0;
    const origGmailWrite = gmailBackend.store.accounts.setSyncState.bind(gmailBackend.store.accounts);
    gmailBackend.store.accounts.setSyncState = (id, patch) => { gmailWrites++; return origGmailWrite(id, patch); };
    gmailEvents = 0;
    gmailNow += 40_000;
    await gmailBackend.syncAccount(gmailId);
    await settle();
    expect({ gmailEvents, gmailWrites }).toEqual({ gmailEvents: 0, gmailWrites: 0 });
    expect((await gmailClient.call("app.bootstrap", {})).accounts[0]!.syncState.lastSyncAt).toBe(gmailNow);
  });
});
