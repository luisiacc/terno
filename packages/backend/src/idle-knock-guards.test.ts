/**
 * Plan 567: idle sync knock guards — skip redundant DB reads, Keychain decrypts,
 * and Ed25519 verifications in codeMailKnock and hiddenJoinKnock while preserving
 * background-to-foreground pairing, late Pro sign-in, and Outlook hidden-join knocks.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { changeOwner, claimOwner, createAccount, sqlDb } from "@terno/db";
import type { JoinMailbox, MailProvider, ProviderRegistry, SyncSink } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { SECRET } from "./cloud/record";
import { STAND_IN_CODE_FROM } from "./cloud/stand-in";
import { startFakeCloud, type FakeCloud } from "./test/fake-cloud";

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const DAY = 24 * 60 * 60_000;
const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const settle = () => new Promise<void>((r) => setTimeout(r, 80));

interface KnockMetrics {
  proSessionGets: number;
  accountsGet: number;
  accountsList: number;
  latestCode: number;
  sqlStatements: number;
}

function createHarness(o: {
  cloud: FakeCloud;
  dir?: string;
  newestByAccount?: Map<number, () => number | null>;
  syncHooks?: Map<number, (sink: SyncSink) => Promise<void>>;
}) {
  let now = NOW;
  const newestCalls: number[] = [];
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "terno-idle-knock-"));
  const providers: ProviderRegistry = {
    create(ctx): MailProvider {
      const joinMailbox: JoinMailbox | undefined =
        ctx.account.kind === "outlook"
          ? {
              async write() { return null; },
              async newest() {
                newestCalls.push(ctx.account.id);
                return o.newestByAccount?.get(ctx.account.id)?.() ?? null;
              },
              async hide() {},
              async read() { return null; },
              async remove() {},
              async sweep() {},
            }
          : undefined;
      return {
        ...(joinMailbox ? { joinMailbox } : {}),
        async verify() {},
        async sync(sink: SyncSink) {
          const hook = o.syncHooks?.get(ctx.account.id);
          if (hook) {
            o.syncHooks!.delete(ctx.account.id);
            await hook(sink);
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
  const backend = new Backend({
    dbPath: join(dir, "t.db"),
    version: "t",
    cipher: plaintextCipher,
    autoSync: false,
    now: () => now,
    providers,
    cloudUrl: o.cloud.url,
    entitlementKeys: o.cloud.keys,
    openExternal: async () => {},
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await backend.stop();
  };
  cleanups.push(async () => {
    await stop();
    if (!o.dir) rmSync(dir, { recursive: true, force: true });
  });
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(() => client.close());

  const addAccount = (kind: "gmail" | "imap" | "outlook", email: string) =>
    createAccount(sqlDb(backend.store), {
      kind,
      email,
      displayName: email,
      color: "brown",
      providerConfig: {},
    }).id;

  const setOwner = (email: string, accountId: number, provider: "gmail" | "imap" | "outlook" = "outlook") => {
    claimOwner(
      sqlDb(backend.store),
      {
        email,
        displayName: email,
        provider,
        verifiedBy: provider === "gmail" ? "google_oauth" : provider === "imap" ? "imap_login" : "microsoft_oauth",
        evidence: {},
        accountId,
      },
      now,
    );
  };

  /**
   * Runs one real `syncAccount` pass per account and measures ONLY the knock tail
   * (`codeMailKnock` + `hiddenJoinKnock`) invoked with the exact arguments `syncAccount`
   * passes, after `syncAccount` itself settles so unrelated pass SQL does not mix in.
   */
  const measureKnockTail = async (accountIds: readonly number[]): Promise<KnockMetrics> => {
    const inside = backend as unknown as {
      codeMailKnock: (...args: unknown[]) => Promise<void>;
      hiddenJoinKnock: (...args: unknown[]) => Promise<void>;
    };
    const origCode = inside.codeMailKnock;
    const origHidden = inside.hiddenJoinKnock;
    const queued: Array<() => Promise<void>> = [];
    inside.codeMailKnock = (...args: unknown[]) => {
      queued.push(() => origCode.apply(backend, args));
      return Promise.resolve();
    };
    inside.hiddenJoinKnock = (...args: unknown[]) => {
      queued.push(() => origHidden.apply(backend, args));
      return Promise.resolve();
    };

    try {
      for (const id of accountIds) await backend.syncAccount(id);
    } finally {
      inside.codeMailKnock = origCode;
      inside.hiddenJoinKnock = origHidden;
    }
    await settle();

    const metrics: KnockMetrics = {
      proSessionGets: 0,
      accountsGet: 0,
      accountsList: 0,
      latestCode: 0,
      sqlStatements: 0,
    };
    const db = sqlDb(backend.store);
    const origSecretGet = backend.store.secrets.get.bind(backend.store.secrets);
    const origAccGet = backend.store.accounts.get.bind(backend.store.accounts);
    const origAccList = backend.store.accounts.list.bind(backend.store.accounts);
    const origLatestCode = backend.store.sync.latestCode.bind(backend.store.sync);
    const origDbGet = db.get.bind(db);
    const origDbAll = db.all.bind(db);
    const origDbRun = db.run.bind(db);
    const origDbExec = db.exec.bind(db);

    const spies = [
      vi.spyOn(backend.store.secrets, "get").mockImplementation((name) => {
        if (name === SECRET.session) metrics.proSessionGets++;
        return origSecretGet(name);
      }),
      vi.spyOn(backend.store.accounts, "get").mockImplementation((id) => {
        metrics.accountsGet++;
        return origAccGet(id);
      }),
      vi.spyOn(backend.store.accounts, "list").mockImplementation(() => {
        metrics.accountsList++;
        return origAccList();
      }),
      vi.spyOn(backend.store.sync, "latestCode").mockImplementation((p) => {
        metrics.latestCode++;
        return origLatestCode(p);
      }),
      vi.spyOn(db, "get").mockImplementation((sql, ...p) => {
        metrics.sqlStatements++;
        return origDbGet(sql, ...p);
      }),
      vi.spyOn(db, "all").mockImplementation((sql, ...p) => {
        metrics.sqlStatements++;
        return origDbAll(sql, ...p);
      }),
      vi.spyOn(db, "run").mockImplementation((sql, ...p) => {
        metrics.sqlStatements++;
        return origDbRun(sql, ...p);
      }),
      vi.spyOn(db, "exec").mockImplementation((sql) => {
        metrics.sqlStatements++;
        return origDbExec(sql);
      }),
    ];
    try {
      await Promise.all(queued.map((fn) => fn()));
    } finally {
      for (const sp of spies) sp.mockRestore();
    }
    return metrics;
  };

  /** Runs real un-intercepted `syncAccount` passes while counting store calls. */
  const runPassesAndCount = async (accountIds: readonly number[]): Promise<Omit<KnockMetrics, "sqlStatements">> => {
    const counts = { proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0 };
    const origSecretGet = backend.store.secrets.get.bind(backend.store.secrets);
    const origAccGet = backend.store.accounts.get.bind(backend.store.accounts);
    const origAccList = backend.store.accounts.list.bind(backend.store.accounts);
    const origLatestCode = backend.store.sync.latestCode.bind(backend.store.sync);
    const spies = [
      vi.spyOn(backend.store.secrets, "get").mockImplementation((name) => {
        if (name === SECRET.session) counts.proSessionGets++;
        return origSecretGet(name);
      }),
      vi.spyOn(backend.store.accounts, "get").mockImplementation((id) => {
        counts.accountsGet++;
        return origAccGet(id);
      }),
      vi.spyOn(backend.store.accounts, "list").mockImplementation(() => {
        counts.accountsList++;
        return origAccList();
      }),
      vi.spyOn(backend.store.sync, "latestCode").mockImplementation((p) => {
        counts.latestCode++;
        return origLatestCode(p);
      }),
    ];
    try {
      for (const id of accountIds) await backend.syncAccount(id);
      await settle();
    } finally {
      for (const sp of spies) sp.mockRestore();
    }
    return counts;
  };

  return {
    backend,
    client,
    dir,
    stop,
    newestCalls,
    addAccount,
    setOwner,
    measureKnockTail,
    runPassesAndCount,
    now: () => now,
    advance: (ms: number) => { now += ms; },
  };
}

async function activatePro(client: RpcClient, fake: FakeCloud) {
  await client.call("plan.checkout", {});
  fake.pay();
  const state = await client.call("plan.claimStatus", {});
  expect(state.plan.tier).toBe("pro");
}

describe("plan 567: idle sync knock guards", () => {
  it("non-Pro user (signed out and signed-in Free) with 3 accounts runs 0 session reads, 0 knock accounts.get, 0 accounts.list, 0 latestCode, and 0 knock SQL", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const gmail = t.addAccount("gmail", "g@example.test");
    const imap = t.addAccount("imap", "i@example.test");
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);

    // Settle initial syncs
    for (const id of [gmail, imap, outlook]) await t.backend.syncAccount(id);
    await settle();

    // Signed-out non-Pro idle pass across all 3 accounts
    t.advance(40_000);
    const signedOutTail = await t.measureKnockTail([gmail, imap, outlook]);
    expect(signedOutTail).toEqual({
      proSessionGets: 0,
      accountsGet: 0,
      accountsList: 0,
      latestCode: 0,
      sqlStatements: 0,
    });

    // Signed-in Free user (pro:session stored, no Pro entitlement)
    await t.backend.pro.ownerChanged();
    await t.client.call("plan.sendCode", {});
    await expect(t.client.call("plan.verifyCode", { code: fake.lastCode("o@example.test")! })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await t.backend.pro.shareAccess()).toMatchObject({ email: "o@example.test", pro: false });
    t.advance(40_000);
    const signedInFreeTail = await t.measureKnockTail([gmail, imap, outlook]);
    expect(signedInFreeTail).toEqual({
      proSessionGets: 0,
      accountsGet: 0,
      accountsList: 0,
      latestCode: 0,
      sqlStatements: 0,
    });
  });

  it("Pro user with 3 accounts (1 Pro Outlook + 2 non-Pro Gmail/IMAP): non-Pro mailboxes skip completely, Outlook hiddenJoinKnock skips within 60 s and runs after 60 s", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const newestByAccount = new Map<number, () => number | null>();
    const t = createHarness({ cloud: fake, newestByAccount });
    await t.backend.start();
    const gmail = t.addAccount("gmail", "g@example.test");
    const imap = t.addAccount("imap", "i@example.test");
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    // Initial pass populates hiddenLooks on Outlook
    newestByAccount.set(outlook, () => null);
    for (const id of [gmail, imap, outlook]) await t.backend.syncAccount(id);
    await settle();
    expect(t.newestCalls).toEqual([outlook]);
    t.newestCalls.length = 0;

    // Pass within 60 s (+40 s): non-Pro Gmail/IMAP do 0 knock work; Pro Outlook runs codeMailKnock ONLY
    t.advance(40_000);
    clock = t.now();
    const nonProWithin = await t.measureKnockTail([gmail, imap]);
    const proWithin = await t.measureKnockTail([outlook]);
    expect(nonProWithin).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    expect(proWithin).toEqual({ proSessionGets: 1, accountsGet: 0, accountsList: 1, latestCode: 1, sqlStatements: 6 });
    expect(t.newestCalls).toEqual([]);

    // Pass after 60 s (+40 s -> 80 s since initial look): Pro Outlook runs BOTH codeMailKnock and hiddenJoinKnock
    t.advance(40_000);
    clock = t.now();
    const knockSpy = vi.spyOn(t.backend.devices, "knock");
    newestByAccount.set(outlook, () => t.now() - 1_000);
    const nonProAfter = await t.measureKnockTail([gmail, imap]);
    const proAfter = await t.measureKnockTail([outlook]);
    expect(nonProAfter).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    expect(proAfter).toEqual({ proSessionGets: 2, accountsGet: 0, accountsList: 2, latestCode: 1, sqlStatements: 11 });
    expect(t.newestCalls).toEqual([outlook]);
    expect(knockSpy).toHaveBeenCalled();

    // Signing out of Pro immediately returns all 3 accounts to 0 knock work
    await t.client.call("plan.signOut", {});
    t.advance(70_000);
    clock = t.now();
    const afterSignOut = await t.measureKnockTail([gmail, imap, outlook]);
    expect(afterSignOut).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
  });

  it("Pro user with a non-Pro Outlook account skips hiddenJoinKnock with 0 shareAccess calls and 0 SQL", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const gmail = t.addAccount("gmail", "pro@example.test");
    const outlook = t.addAccount("outlook", "other@outlook.test");
    t.setOwner("pro@example.test", gmail, "gmail");
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    for (const id of [gmail, outlook]) await t.backend.syncAccount(id);
    await settle();
    t.newestCalls.length = 0;

    t.advance(70_000);
    const nonProOutlook = await t.measureKnockTail([outlook]);
    expect(nonProOutlook).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    expect(t.newestCalls).toEqual([]);
  });

  it("background-to-foreground pairing: code email arriving while away is caught on the next 0-arrival foreground pass", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const syncHooks = new Map<number, (sink: SyncSink) => Promise<void>>();
    const t = createHarness({ cloud: fake, syncHooks });
    await t.backend.start();
    const gmail = t.addAccount("gmail", "g@example.test");
    const imap = t.addAccount("imap", "i@example.test");
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    // Initial sync
    for (const id of [gmail, imap, outlook]) await t.backend.syncAccount(id);
    await settle();

    // Go away; sign-in code email arrives during a background pass
    t.backend.away(true);
    const codeSeen = vi.spyOn(t.backend.devices, "codeMailSeen");
    t.advance(40_000);
    clock = t.now();
    syncHooks.set(outlook, async (sink) => {
      await sink.ingest(
        [
          msg({
            accountId: outlook,
            providerMsgId: "code-msg-1",
            subject: "Your Terno code",
            from: { name: "Terno", email: STAND_IN_CODE_FROM },
            to: [{ name: "O", email: "o@example.test" }],
            date: t.now(),
            bodyText: "Your Terno code is 482910.\n\nIt works for 10 minutes.",
          }),
        ],
        { live: true },
      );
    });
    await t.backend.syncAccount(outlook);
    await settle();
    expect(codeSeen).not.toHaveBeenCalled();

    // Return to foreground; next idle pass has 0 new arrivals — MUST still catch the code mail!
    t.backend.away(false);
    t.advance(40_000);
    clock = t.now();
    await t.backend.syncAccount(outlook);
    await expect.poll(() => codeSeen.mock.calls.length).toBeGreaterThanOrEqual(1);
    const hit = await t.backend.store.sync.latestCode({ accountId: outlook, fromEmail: STAND_IN_CODE_FROM, since: t.now() - 24 * 60 * 60_000, includeTrash: true });
    expect(hit).not.toBeNull();
    expect(codeSeen).toHaveBeenCalledWith(hit!.messageId);
  });

  it("late Pro sign-in after non-Pro idle passes immediately enables codeMailKnock on the next 0-arrival pass", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const syncHooks = new Map<number, (sink: SyncSink) => Promise<void>>();
    const t = createHarness({ cloud: fake, syncHooks });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);

    // Code email arrives while user is NOT Pro
    syncHooks.set(outlook, async (sink) => {
      await sink.ingest(
        [
          msg({
            accountId: outlook,
            providerMsgId: "late-code-1",
            subject: "Your Terno code",
            from: { name: "Terno", email: STAND_IN_CODE_FROM },
            to: [{ name: "O", email: "o@example.test" }],
            date: t.now(),
            bodyText: "Your Terno code is 918273.\n\nIt works for 10 minutes.",
          }),
        ],
        { live: true },
      );
    });
    const codeSeen = vi.spyOn(t.backend.devices, "codeMailSeen");
    await t.backend.syncAccount(outlook);
    await settle();
    expect(codeSeen).not.toHaveBeenCalled();

    // Non-Pro idle pass does 0 session reads and 0 latestCode
    t.advance(40_000);
    clock = t.now();
    const beforeCounts = await t.runPassesAndCount([outlook]);
    expect(beforeCounts.proSessionGets).toBe(0);
    expect(beforeCounts.latestCode).toBe(0);
    expect(codeSeen).not.toHaveBeenCalled();

    // User signs into Pro; next 0-arrival pass immediately catches the existing code email
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);
    t.advance(40_000);
    clock = t.now();
    await t.backend.syncAccount(outlook);
    await expect.poll(() => codeSeen.mock.calls.length).toBeGreaterThanOrEqual(1);
    const hit = await t.backend.store.sync.latestCode({ accountId: outlook, fromEmail: STAND_IN_CODE_FROM, since: t.now() - 24 * 60 * 60_000, includeTrash: true });
    expect(codeSeen).toHaveBeenCalledWith(hit!.messageId);
  });

  it("expired Pro notifies listeners once on grace expiry, recovers on clock rollback, and resumes on renewal (Codex review #1, #2)", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    const changes: boolean[] = [];
    const off = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    const proChangedSpy = vi.spyOn(t.backend.devices, "proChanged");
    try {
      // Advance well past 30-day period + grace: first idle pass past grace notifies listeners (Devices -> lapsed) once and runs 0 latestCode
      t.advance(60 * DAY);
      clock = t.now();
      const transitionTail = await t.measureKnockTail([outlook]);
      await settle();
      expect(transitionTail.latestCode).toBe(0);
      expect(changes).toEqual([false]);
      expect(proChangedSpy).toHaveBeenCalledTimes(1);

      // Subsequent passes past grace (even after verify() recorded "expired"): 0 DB/Keychain/SQL and no duplicate notification
      t.advance(40_000);
      clock = t.now();
      expect(await t.measureKnockTail([outlook])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
      expect(changes).toEqual([false]);
      expect(proChangedSpy).toHaveBeenCalledTimes(1);

      // Explicit verify() while expired still leaves forward passes at 0 cost, while rolling the clock back recovers immediately
      expect((await t.backend.pro.state()).plan.tier).toBe("free");
      t.advance(40_000);
      clock = t.now();
      expect(await t.measureKnockTail([outlook])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
      t.advance(-60 * DAY - 80_000);
      clock = t.now();
      const recoveredTail = await t.measureKnockTail([outlook]);
      expect(recoveredTail.latestCode).toBe(1);
      expect(recoveredTail.proSessionGets).toBe(2);
      expect(t.backend.pro.isPro()).toBe(true);

      // Move back past grace (settling the one-time lapse notification), then verify steady-state expired is 0 cost and renewal resumes immediately
      t.advance(60 * DAY);
      clock = t.now();
      await t.measureKnockTail([outlook]);
      await settle();
      t.advance(40_000);
      clock = t.now();
      expect(await t.measureKnockTail([outlook])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
      fake.subscription("o@example.test", { status: "active", periodEnd: clock + 30 * DAY, interval: "month" });
      const refreshed = await t.client.call("plan.refresh", {});
      expect(refreshed.plan.tier).toBe("pro");
      t.advance(70_000);
      clock = t.now();
      const renewedTail = await t.measureKnockTail([outlook]);
      expect(renewedTail.latestCode).toBe(1);
      expect(renewedTail.proSessionGets).toBe(2);
    } finally {
      off();
    }
  });

  it("removing an Outlook account while joinMailbox.newest() is in flight does not repopulate hiddenLooks or knock (Codex review #3)", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    let releaseNewest!: (ts: number) => void;
    const dir = mkdtempSync(join(tmpdir(), "terno-idle-knock-rm-"));
    let newestPending: Promise<number | null> | null = null;
    const providers: ProviderRegistry = {
      create(ctx): MailProvider {
        return {
          ...(ctx.account.kind === "outlook"
            ? {
                joinMailbox: {
                  async write() { return null; },
                  newest() {
                    newestPending = new Promise<number | null>((resolve) => { releaseNewest = resolve; });
                    return newestPending;
                  },
                  async hide() {},
                  async read() { return null; },
                  async remove() {},
                  async sweep() {},
                },
              }
            : {}),
          async verify() {},
          async sync() {},
          async execute() {},
          async close() {},
        };
      },
      async verifyImap() {},
      async connectGmail() { throw new Error("unused"); },
    };
    const backend = new Backend({
      dbPath: join(dir, "t.db"),
      version: "t",
      cipher: plaintextCipher,
      autoSync: false,
      now: () => NOW,
      providers,
      cloudUrl: fake.url,
      entitlementKeys: fake.keys,
      openExternal: async () => {},
    });
    cleanups.push(async () => {
      await backend.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "r", origin: "renderer" });
    const client = new RpcClient(c);
    cleanups.push(() => client.close());
    await backend.start();
    const outlook = createAccount(sqlDb(backend.store), {
      kind: "outlook",
      email: "o@example.test",
      displayName: "O",
      color: "brown",
      providerConfig: {},
    }).id;
    claimOwner(
      sqlDb(backend.store),
      { email: "o@example.test", displayName: "O", provider: "outlook", verifiedBy: "microsoft_oauth", evidence: {}, accountId: outlook },
      NOW,
    );
    await backend.pro.ownerChanged();
    await activatePro(client, fake);

    const knockSpy = vi.spyOn(backend.devices, "knock");
    const inside = backend as unknown as {
      hiddenJoinKnock(accountId: number, account?: { kind: "outlook"; email: string } | null): Promise<void>;
      hiddenLooks: Map<number, { at: number; newest: number | null }>;
    };
    const inFlight = inside.hiddenJoinKnock(outlook, { kind: "outlook", email: "o@example.test" });
    await expect.poll(() => newestPending !== null).toBe(true);
    expect(inside.hiddenLooks.has(outlook)).toBe(true);

    // Account is removed while newest() is still awaiting
    await backend.dropAccount(outlook, { remove: true });
    backend.accountRemoved(outlook);
    expect(inside.hiddenLooks.has(outlook)).toBe(false);

    releaseNewest(NOW - 1_000);
    await inFlight;
    expect(inside.hiddenLooks.has(outlook)).toBe(false);
    expect(knockSpy).not.toHaveBeenCalled();
  });

  it("stale concurrent load/verify never clobbers a newer Pro save, normalized emails match, and omitted-account fallback works (Codex review #6)", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    // Mixed case + surrounding whitespace email on the account still matches normalized Pro email
    const outlook = t.addAccount("outlook", "  O@Example.Test ");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();

    // Hold one settings.get("cloud") read so a stale verify() finishes AFTER Pro is activated
    let releaseStale!: () => void;
    const staleGate = new Promise<void>((resolve) => { releaseStale = resolve; });
    let heldOnce = false;
    const origGet = t.backend.store.settings.get.bind(t.backend.store.settings);
    const getSpy = vi.spyOn(t.backend.store.settings, "get").mockImplementation(async (key, fallback) => {
      if (key === "cloud" && !heldOnce) {
        heldOnce = true;
        const staleValue = await origGet(key, fallback);
        await staleGate;
        return staleValue;
      }
      return origGet(key, fallback);
    });
    const staleState = t.backend.pro.state();
    await expect.poll(() => heldOnce).toBe(true);
    getSpy.mockRestore();

    // Activate Pro while staleState's load() is suspended
    await activatePro(t.client, fake);
    expect(t.backend.pro.cachedShareEmail()).toBe("o@example.test");

    // Release the stale load()/verify() — it must NOT overwrite the newer Pro record in memory
    releaseStale();
    await staleState;
    expect(t.backend.pro.cachedShareEmail()).toBe("o@example.test");

    // Normalized email ("  O@Example.Test " vs "o@example.test") matches in codeMailKnock and hiddenJoinKnock
    const normalizedTail = await t.measureKnockTail([outlook]);
    expect(normalizedTail.latestCode).toBe(1);
    expect(t.newestCalls).toEqual([outlook]);

    // Omitted-account fallback (calling codeMailKnock / hiddenJoinKnock without `before`) still works
    t.advance(70_000);
    t.newestCalls.length = 0;
    const inside = t.backend as unknown as {
      codeMailKnock(accountId: number): Promise<void>;
      hiddenJoinKnock(accountId: number): Promise<void>;
    };
    const latestSpy = vi.spyOn(t.backend.store.sync, "latestCode");
    const accGetSpy = vi.spyOn(t.backend.store.accounts, "get");
    await inside.codeMailKnock(outlook);
    await inside.hiddenJoinKnock(outlook);
    expect(latestSpy).toHaveBeenCalledTimes(1);
    expect(accGetSpy).toHaveBeenCalledTimes(1);
    expect(t.newestCalls).toEqual([outlook]);
  });

  it("overlapping hiddenJoinKnock calls reserve the 60 s window once and call joinMailbox.newest once", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    const account = await t.backend.store.accounts.get(outlook);
    const inside = t.backend as unknown as {
      hiddenJoinKnock(accountId: number, account?: { kind: "outlook"; email: string } | null): Promise<void>;
    };
    await Promise.all([
      inside.hiddenJoinKnock(outlook, account as { kind: "outlook"; email: string }),
      inside.hiddenJoinKnock(outlook, account as { kind: "outlook"; email: string }),
    ]);
    expect(t.newestCalls).toEqual([outlook]);
  });

  it("before pro.start() loads the record, cachedShareEmail returns undefined and knocks fall through safely", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const dir = mkdtempSync(join(tmpdir(), "terno-idle-knock-cold-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    // First run: activate Pro and persist to disk
    const first = createHarness({ cloud: fake, dir });
    await first.backend.start();
    const outlook = first.addAccount("outlook", "o@example.test");
    first.setOwner("o@example.test", outlook);
    await first.backend.pro.ownerChanged();
    await activatePro(first.client, fake);
    await first.stop();

    // Second run: do NOT call backend.start() yet — cachedShareEmail must return undefined, not null
    const cold = createHarness({ cloud: fake, dir });
    await cold.backend.store.ready;
    expect(cold.backend.pro.cachedShareEmail()).toBeUndefined();
    const counts = await cold.runPassesAndCount([outlook]);
    expect(counts.latestCode).toBe(1);
    // After the fallthrough loaded & verified the record, cachedShareEmail is now populated
    expect(cold.backend.pro.cachedShareEmail()).toBe("o@example.test");
  });

  it("Codex review round 2 #1: others() receiving no entitlement clears verified Pro state, cachedShareEmail, and notifies listeners", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);
    await settle();
    expect(t.backend.pro.isPro()).toBe(true);
    expect(t.backend.pro.cachedShareEmail()).toBe("o@example.test");

    // Simulate an older installation whose stored cloud record has others: null
    const stored = await t.backend.store.settings.get<Record<string, unknown>>("cloud", {});
    await t.backend.store.settings.set("cloud", { ...stored, others: null });
    expect((await t.backend.pro.state()).plan.tier).toBe("pro");
    expect(t.backend.pro.isPro()).toBe(true);

    // Server removes Pro entitlement; others() fetches /v1/entitlement without calling publish()
    fake.subscription("o@example.test", null);
    const changes: boolean[] = [];
    const off = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    try {
      await t.backend.pro.others();
      expect(t.backend.pro.isPro()).toBe(false);
      expect(t.backend.pro.cachedShareEmail()).toBeNull();
      expect(changes).toEqual([false]);
      const tail = await t.measureKnockTail([outlook]);
      expect(tail).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    } finally {
      off();
    }
  });

  it("Codex review round 2 #2a: revoked session retaining offline entitlement still notifies listeners once when grace expires", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    // Revoke session: signedIn becomes false while offline Pro entitlement stays active during grace
    fake.revokeSessions();
    const refreshed = await t.client.call("plan.refresh", {});
    expect(refreshed.plan.tier).toBe("pro");
    expect(refreshed.purchase?.signInAgain).toBe(true);
    expect(t.backend.pro.isPro()).toBe(true);

    // Steady state while still in grace: 0 DB/Keychain/SQL
    t.advance(40_000);
    clock = t.now();
    expect(await t.measureKnockTail([outlook])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });

    const changes: boolean[] = [];
    const off = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    try {
      // Cross grace expiry: listeners must be notified once (knock itself does 0 session/account/code work)
      t.advance(60 * DAY);
      clock = t.now();
      const transitionTail = await t.measureKnockTail([outlook]);
      await settle();
      expect(transitionTail).toMatchObject({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0 });
      expect(t.backend.pro.isPro()).toBe(false);
      expect(changes).toEqual([false]);

      // Subsequent passes past grace stay 0 cost with no duplicate notification
      t.advance(40_000);
      clock = t.now();
      expect(await t.measureKnockTail([outlook])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
      expect(changes).toEqual([false]);
    } finally {
      off();
    }
  });

  it("Codex review round 2 #2b: expired verification recovers on clock rollback even when the linked Pro email has no connected mailbox", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const work = t.addAccount("imap", "work@example.test");
    t.setOwner("work@example.test", work, "imap");
    await t.backend.pro.ownerChanged();

    // Link a Pro Terno account whose mailbox (pro@other.test) is NOT connected on this device
    fake.subscription("pro@other.test", { status: "active", periodEnd: NOW + 30 * DAY, interval: "month" });
    await t.client.call("plan.sendCode", { email: "pro@other.test" });
    const signed = await t.client.call("plan.verifyCode", { code: fake.lastCode("pro@other.test")!, email: "pro@other.test" });
    expect(signed.plan.tier).toBe("pro");
    expect(t.backend.pro.isPro()).toBe(true);
    expect(t.backend.pro.cachedShareEmail()).toBe("pro@other.test");

    // Advance past grace and verify() so verifiedExpired is recorded
    t.advance(60 * DAY);
    clock = t.now();
    expect((await t.backend.pro.state()).plan.tier).toBe("free");
    expect(t.backend.pro.isPro()).toBe(false);

    // Steady-state expired forward pass on work@example.test stays at 0 DB/Keychain/SQL
    t.advance(40_000);
    clock = t.now();
    expect(await t.measureKnockTail([work])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });

    // Roll clock back inside grace: next idle pass on work@example.test must re-verify and notify listeners
    const changes: boolean[] = [];
    const off = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    try {
      t.advance(-60 * DAY - 40_000);
      clock = t.now();
      await t.measureKnockTail([work]);
      expect(t.backend.pro.isPro()).toBe(true);
      expect(changes).toEqual([true]);

      // Subsequent steady-state passes on work@example.test return to 0 DB/Keychain/SQL
      t.advance(40_000);
      clock = t.now();
      expect(await t.measureKnockTail([work])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    } finally {
      off();
    }
  });

  it("Codex review round 2 #3: removing an Outlook account while accounts.list() is suspended leaves no stale cooldown reservation for a reused account ID", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    // Suspend accounts.list() inside mailboxOf() after capturing the old account list
    let listEntered!: () => void;
    const listStarted = new Promise<void>((resolve) => { listEntered = resolve; });
    let releaseList!: () => void;
    const listGate = new Promise<void>((resolve) => { releaseList = resolve; });
    let intercepted = false;
    const origList = t.backend.store.accounts.list.bind(t.backend.store.accounts);
    const listSpy = vi.spyOn(t.backend.store.accounts, "list").mockImplementation(async () => {
      const rows = await origList();
      if (!intercepted) {
        intercepted = true;
        listEntered();
        await listGate;
      }
      return rows;
    });

    const inside = t.backend as unknown as {
      hiddenJoinKnock(accountId: number, account?: { kind: "outlook"; email: string } | null): Promise<void>;
      hiddenLooks: Map<number, { at: number; newest: number | null }>;
    };
    const staleCall = inside.hiddenJoinKnock(outlook, { kind: "outlook", email: "o@example.test" });
    await listStarted;
    listSpy.mockRestore();

    // Remove account while mailboxOf()'s accounts.list() is still suspended
    await t.backend.dropAccount(outlook, { remove: true });
    t.backend.accountRemoved(outlook);
    expect(inside.hiddenLooks.has(outlook)).toBe(false);

    // Resume the suspended accounts.list() — must NOT recreate a cooldown entry
    releaseList();
    await staleCall;
    expect(inside.hiddenLooks.has(outlook)).toBe(false);
    expect(t.newestCalls).toEqual([]);

    // A fresh lifetime reusing the same account ID must proceed without being throttled
    await inside.hiddenJoinKnock(outlook, { kind: "outlook", email: "o@example.test" });
    expect(t.newestCalls).toEqual([outlook]);
  });

  it("Codex review round 2 #4: delayed owner lookup completing across an owner change does not overwrite ownerEmail or flip isPro to false", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const oldAcc = t.addAccount("outlook", "old@example.test");
    const newAcc = t.addAccount("outlook", "new@example.test");
    t.setOwner("old@example.test", oldAcc);
    await t.backend.pro.ownerChanged();

    // Suspend one store.owner.get() read inside verify() after capturing old@example.test
    let ownerEntered!: () => void;
    const ownerStarted = new Promise<void>((resolve) => { ownerEntered = resolve; });
    let releaseOwner!: () => void;
    const ownerGate = new Promise<void>((resolve) => { releaseOwner = resolve; });
    let intercepted = false;
    const origOwnerGet = t.backend.store.owner.get.bind(t.backend.store.owner);
    const ownerSpy = vi.spyOn(t.backend.store.owner, "get").mockImplementation(async () => {
      const value = await origOwnerGet();
      if (!intercepted) {
        intercepted = true;
        ownerEntered();
        await ownerGate;
      }
      return value;
    });

    const staleState = t.backend.pro.state();
    await ownerStarted;
    ownerSpy.mockRestore();

    // Change owner to new@example.test and activate Pro under the new owner
    changeOwner(
      sqlDb(t.backend.store),
      {
        email: "new@example.test",
        displayName: "new@example.test",
        provider: "outlook",
        verifiedBy: "microsoft_oauth",
        evidence: {},
        accountId: newAcc,
      },
      "test",
      t.now(),
    );
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);
    expect(t.backend.pro.isPro()).toBe(true);
    expect(t.backend.pro.cachedShareEmail()).toBe("new@example.test");

    const changes: boolean[] = [];
    const off = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    try {
      // Release the delayed owner lookup from before the owner change
      releaseOwner();
      await staleState;
      expect(t.backend.pro.isPro()).toBe(true);
      expect(t.backend.pro.cachedShareEmail()).toBe("new@example.test");
      expect(changes).toEqual([]);
    } finally {
      off();
    }
  });

  it("Codex review round 2 #5: backward clock jump after an Outlook cooldown reservation does not suppress hidden-folder pairing", async () => {
    let clock = NOW;
    const fake = await startFakeCloud({ now: () => clock });
    cleanups.push(() => fake.close());
    const newestByAccount = new Map<number, () => number | null>();
    const t = createHarness({ cloud: fake, newestByAccount });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();
    await activatePro(t.client, fake);

    // Initial pass installs a cooldown reservation at NOW
    newestByAccount.set(outlook, () => null);
    await t.backend.syncAccount(outlook);
    await settle();
    expect(t.newestCalls).toEqual([outlook]);
    t.newestCalls.length = 0;

    // Roll the clock backward by 5 minutes: hiddenJoinKnock must NOT be locked out
    t.advance(-5 * 60_000);
    clock = t.now();
    const knockSpy = vi.spyOn(t.backend.devices, "knock");
    newestByAccount.set(outlook, () => t.now() - 1_000);
    await t.measureKnockTail([outlook]);
    expect(t.newestCalls).toEqual([outlook]);
    expect(knockSpy).toHaveBeenCalled();

    // Forward pass within 60 s from the rolled-back timestamp respects cooldown again
    t.newestCalls.length = 0;
    t.advance(30_000);
    clock = t.now();
    await t.measureKnockTail([outlook]);
    expect(t.newestCalls).toEqual([]);
  });

  it("Codex review round 3 #1: suspended welcomeSeen() resuming after an upgrade to Pro never returns or emits a stale Free state", async () => {
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const outlook = t.addAccount("outlook", "o@example.test");
    t.setOwner("o@example.test", outlook);
    await t.backend.pro.ownerChanged();

    const emitted: string[] = [];
    const offPlan = t.client.on("plan", (s) => emitted.push(s.plan.tier));
    const changes: boolean[] = [];
    const offChange = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    try {
      // Suspend owner.get() inside welcomeSeen()'s publish() -> verify() while the record is still Free
      let verifyEntered!: () => void;
      const verifyStarted = new Promise<void>((resolve) => { verifyEntered = resolve; });
      let releaseVerify!: () => void;
      const verifyGate = new Promise<void>((resolve) => { releaseVerify = resolve; });
      let intercepted = false;
      const origOwnerGet = t.backend.store.owner.get.bind(t.backend.store.owner);
      const ownerSpy = vi.spyOn(t.backend.store.owner, "get").mockImplementation(async () => {
        const value = await origOwnerGet();
        if (!intercepted) {
          intercepted = true;
          verifyEntered();
          await verifyGate;
        }
        return value;
      });

      const staleWelcome = t.client.call("plan.welcomeSeen", { at: 0 });
      await verifyStarted;
      ownerSpy.mockRestore();

      // Upgrade to Pro completes and publishes Pro while welcomeSeen() is still suspended
      await activatePro(t.client, fake);
      expect(t.backend.pro.isPro()).toBe(true);
      await expect.poll(() => emitted.indexOf("pro")).toBeGreaterThanOrEqual(0);
      const firstPro = emitted.indexOf("pro");

      // Resume suspended welcomeSeen() — must retry against the latest record and never return or emit Free
      releaseVerify();
      const welcomeState = await staleWelcome;
      await settle();
      expect(welcomeState.plan.tier).toBe("pro");
      expect(t.backend.pro.isPro()).toBe(true);
      expect(emitted.slice(firstPro)).not.toContain("free");
      expect(changes.indexOf(true)).toBeGreaterThanOrEqual(0);
      expect(changes.slice(changes.indexOf(true))).not.toContain(false);
    } finally {
      offPlan();
      offChange();
    }
  });

  it("Codex review round 3 #2: fromTheFuture verification recovers on clock correction even when the linked Pro email has no connected mailbox", async () => {
    // Server clock stays at real time (NOW); only the local device clock skews behind and then recovers
    const fake = await startFakeCloud({ now: () => NOW });
    cleanups.push(() => fake.close());
    const t = createHarness({ cloud: fake });
    await t.backend.start();
    const work = t.addAccount("imap", "work@example.test");
    t.setOwner("work@example.test", work, "imap");
    await t.backend.pro.ownerChanged();

    // Link a Pro Terno account whose mailbox (pro@other.test) is NOT connected on this device
    fake.subscription("pro@other.test", { status: "active", periodEnd: NOW + 30 * DAY, interval: "month" });
    await t.client.call("plan.sendCode", { email: "pro@other.test" });
    const signed = await t.client.call("plan.verifyCode", { code: fake.lastCode("pro@other.test")!, email: "pro@other.test" });
    expect(signed.plan.tier).toBe("pro");
    expect(t.backend.pro.isPro()).toBe(true);
    expect(t.backend.pro.cachedShareEmail()).toBe("pro@other.test");
    await settle();

    // Set local clock 3 days behind issuedAt (beyond CLOCK_SKEW_MS) and verify() -> fromTheFuture refusal
    t.advance(-3 * DAY);
    expect((await t.backend.pro.state()).plan.tier).toBe("free");
    expect(t.backend.pro.isPro()).toBe(false);
    await settle();

    // Steady-state idle pass while still before the token's valid window stays at 0 DB/Keychain/SQL
    t.advance(40_000);
    expect(t.backend.pro.cachedShareEmail()).toBeNull();
    expect(await t.measureKnockTail([work])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    expect(t.backend.pro.isPro()).toBe(false);

    // Correct local clock forward into the token's valid window: next idle pass on work@example.test recovers Pro and notifies listeners
    const changes: boolean[] = [];
    const off = t.backend.pro.onChange(() => changes.push(t.backend.pro.isPro()));
    try {
      t.advance(3 * DAY - 40_000);
      expect(t.backend.pro.cachedShareEmail()).toBeUndefined();
      await t.measureKnockTail([work]);
      expect(t.backend.pro.isPro()).toBe(true);
      expect(changes).toEqual([true]);

      // Subsequent steady-state passes on work@example.test return to 0 DB/Keychain/SQL
      t.advance(40_000);
      expect(await t.measureKnockTail([work])).toEqual({ proSessionGets: 0, accountsGet: 0, accountsList: 0, latestCode: 0, sqlStatements: 0 });
    } finally {
      off();
    }
  });
});
