/**
 * Plan 566: idle sync tail skips per-pass forwardHomes.passDone and import:pending DB reads
 * when this device holds no forward homes and no imported items wait to be restored.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HomeView, HomesSetResponse } from "@terno/cloud-protocol";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import type { MailProvider, ProviderRegistry, SyncSink } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { restorePending } from "./import";
import type { HomesSetBody } from "./sync/engine";
import { ForwardHomes, HOME_SETTLE_MS, RECEIVE_SLACK_MS, type HomesEngine } from "./sync/homes";
import type { ShareResult } from "./sync/transport";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const turn = () => new Promise<void>((r) => setImmediate(r));
async function settle() {
  for (let i = 0; i < 15; i++) await turn();
}

function setupBackend(accountCount = 1) {
  let now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const providers: ProviderRegistry = {
    create(): MailProvider {
      return {
        async verify() {},
        async sync(sink: SyncSink) {
          if (sink.backfill) await sink.backfillDone?.(sink.backfill);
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
  const dir = mkdtempSync(join(tmpdir(), "terno-idle-tail-"));
  const dbPath = join(dir, "t.db");
  const backend = new Backend({
    dbPath,
    version: "t",
    cipher: plaintextCipher,
    autoSync: false,
    instantSearch: false,
    iconTransport: null,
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

  const ids: number[] = [];
  const init = async () => {
    await backend.store.ready;
    for (let i = 0; i < accountCount; i++) {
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
    dbPath,
    ids,
    init,
    stop,
    now: () => now,
    advance: (ms: number) => { now += ms; },
  };
}

class FakeHomesLink implements HomesEngine {
  readonly installId = "mac-studio";
  readonly views = new Map<string, HomeView>();
  readonly calls: HomesSetBody[] = [];
  constructor(private readonly nowFn: () => number) {}
  homes(): readonly HomeView[] {
    return [...this.views.values()];
  }
  addressToken(address: string): string {
    return `token:${address.trim().toLowerCase()}`;
  }
  serverNow(): number {
    return this.nowFn();
  }
  async settled(): Promise<void> {}
  setSelfHome(address: string, patch: Partial<HomeView> = {}): void {
    const token = this.addressToken(address);
    this.views.set(token, {
      token,
      installId: this.installId,
      released: false,
      homeSeenAt: this.nowFn(),
      sentThrough: null,
      activeAfter: 0,
      ...patch,
    });
  }
  async setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null> {
    this.calls.push(req);
    const v = this.views.get(req.token);
    if (req.op === "confirm" && v) {
      this.views.set(req.token, { ...v, homeSeenAt: this.nowFn(), sentThrough: req.sentThrough });
    }
    const home = this.views.get(req.token) ?? {
      token: req.token,
      installId: null,
      released: false,
      homeSeenAt: null,
      sentThrough: null,
      activeAfter: this.nowFn(),
    };
    return { ok: true, value: { time: this.nowFn(), seq: 0, epoch: 1, gen: 0, home, previous: null, activeAfter: home.activeAfter } };
  }
}

function instrumentSql(backend: Backend) {
  const db = sqlDb(backend.store);
  let sqlCount = 0;
  let accountsGet = 0;
  let pendingSettingsGet = 0;
  let syncStateReads = 0;

  const origGet = db.get.bind(db);
  const origAll = db.all.bind(db);
  const origRun = db.run.bind(db);
  const sDbGet = vi.spyOn(db, "get").mockImplementation((...args) => {
    sqlCount++;
    return origGet(...args);
  });
  const sDbAll = vi.spyOn(db, "all").mockImplementation((...args) => {
    sqlCount++;
    return origAll(...args);
  });
  const sDbRun = vi.spyOn(db, "run").mockImplementation((...args) => {
    sqlCount++;
    return origRun(...args);
  });

  const origAccGet = backend.store.accounts.get.bind(backend.store.accounts);
  const sAccGet = vi.spyOn(backend.store.accounts, "get").mockImplementation((id) => {
    accountsGet++;
    return origAccGet(id);
  });

  const origSetGet = backend.store.settings.get.bind(backend.store.settings);
  const sSetGet = vi.spyOn(backend.store.settings, "get").mockImplementation((k, fb) => {
    if (k === "import:pending") pendingSettingsGet++;
    return origSetGet(k, fb);
  });

  const origStateAll = backend.store.syncRecords.state.all.bind(backend.store.syncRecords.state);
  const sStateAll = vi.spyOn(backend.store.syncRecords.state, "all").mockImplementation((scope) => {
    syncStateReads++;
    return origStateAll(scope);
  });

  return {
    reset() {
      sqlCount = 0;
      accountsGet = 0;
      pendingSettingsGet = 0;
      syncStateReads = 0;
    },
    counts() {
      return { sqlCount, accountsGet, pendingSettingsGet, syncStateReads };
    },
    restore() {
      sDbGet.mockRestore();
      sDbAll.mockRestore();
      sDbRun.mockRestore();
      sAccGet.mockRestore();
      sSetGet.mockRestore();
      sStateAll.mockRestore();
    },
  };
}

describe("plan 566: idle sync tail forwardHomes.passDone and import:pending", () => {
  it("steady-state idle passes with no forward homes and no pending import execute 0 passDone accounts.get/sync_state reads and 0 import:pending reads", async () => {
    const measured: {
      accountCount: number;
      tailCounts: ReturnType<ReturnType<typeof instrumentSql>["counts"]>;
      fullCounts: ReturnType<ReturnType<typeof instrumentSql>["counts"]>;
      passDoneAccountsGet: number;
      passDoneSyncStateReads: number;
    }[] = [];
    for (const accountCount of [1, 4]) {
      const t = setupBackend(accountCount);
      await t.init();

      // Warm up: initial sync + one steady-state pass per account so load() and import:pending have settled
      for (const id of t.ids) await t.backend.syncAccount(id);
      await settle();

      const spy = instrumentSql(t.backend);
      try {
        // 1) Measure isolated sync tail: forwardHomes.passDone + sync-tail restorePending across 10 passes
        spy.reset();
        for (let pass = 0; pass < 10; pass++) {
          t.advance(40_000);
          for (const id of t.ids) {
            await t.backend.forwardHomes.passDone(id, t.now(), false);
            await restorePending(t.backend, id, { fromSync: true });
          }
        }
        const tailCounts = spy.counts();

        // 2) Measure full syncAccount across 10 steady-state idle passes
        spy.reset();
        let passDoneAccountsGet = 0;
        const sAddressOf = vi.spyOn(t.backend.forwardHomes as unknown as { addressOf(id: number): Promise<string | null> }, "addressOf");
        try {
          for (let pass = 0; pass < 10; pass++) {
            t.advance(40_000);
            for (const id of t.ids) await t.backend.syncAccount(id);
          }
          await settle();
          passDoneAccountsGet = sAddressOf.mock.calls.length;
        } finally {
          sAddressOf.mockRestore();
        }
        const fullCounts = spy.counts();

        measured.push({ accountCount, tailCounts, fullCounts, passDoneAccountsGet, passDoneSyncStateReads: fullCounts.syncStateReads });
      } finally {
        spy.restore();
      }
    }
    for (const { accountCount, tailCounts, fullCounts, passDoneAccountsGet, passDoneSyncStateReads } of measured) {
      expect(tailCounts, `tail (${accountCount} acct × 10 passes)`).toEqual({
        sqlCount: 0,
        accountsGet: 0,
        pendingSettingsGet: 0,
        syncStateReads: 0,
      });
      expect(passDoneAccountsGet, `syncAccount passDone accounts.get (${accountCount} acct × 10 passes)`).toBe(0);
      expect(passDoneSyncStateReads, `syncAccount passDone sync_state reads (${accountCount} acct × 10 passes)`).toBe(0);
      // plan 567 removed 1 accounts.get per IMAP pass from hiddenJoinKnock (30 -> 20 accounts.get, -10 SQL/10 passes)
      expect(fullCounts.accountsGet, `full syncAccount accounts.get (${accountCount} acct × 10 passes)`).toBe(20 * accountCount);
      expect(fullCounts.pendingSettingsGet, `full syncAccount (${accountCount} acct × 10 passes)`).toBe(0);
      // plan 570 (-40 SQL/10 passes) + plan 567 (-10 SQL/10 passes): 144 -> 94 SQL per 10 passes
      expect(fullCounts.sqlCount, `full syncAccount db.get/all/run (${accountCount} acct × 10 passes)`).toBe(94 * accountCount);
    }
  });

  it("cold-start lapsed-Pro forward home: passDone loads persisted state first and records pending/sentThrough on the first pass", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];
    const address = "a0@example.test";
    const start = t.now();

    // Persist a forward home in sync_state as left by a previous session before Pro lapsed
    const persisted = {
      homes: {
        [address]: {
          self: true,
          installId: "mac-studio",
          released: false,
          homeSeenAt: start - 60_000,
          sentThrough: null,
          activeAfter: 0,
          rev: 1,
        },
      },
      through: {},
      managed: [address],
      pending: {},
      unswept: [],
      takes: {},
      moves: {},
      revs: { [address]: 1 },
      heard: { [address]: start - 60_000 },
      gone: {},
    };
    await t.backend.store.syncRecords.state.set("~device", [{ k: "forwardHomes", v: JSON.stringify(persisted) }]);

    const link = new FakeHomesLink(() => t.now());
    link.setSelfHome(address, { homeSeenAt: start - 60_000, rev: 1 });

    // Fresh ForwardHomes simulating cold start with Pro lapsed (engine() is null, light link available)
    const homes = new ForwardHomes({
      store: t.backend.store,
      engine: () => null,
      link: async () => link,
      standing: () => "lapsed",
      bodiesRead: async () => false,
      forwardsPlanned: async () => {},
      drained: async () => {},
      resumed: async () => {},
      dropped: () => {},
      now: () => t.now(),
      log: () => {},
    });
    cleanups.push(() => homes.stop());

    // First call after cold start is passDone (without calling load() or ready() first)
    await homes.passDone(accountId, start, true);
    expect(homes.nextAt).toBe(start + HOME_SETTLE_MS);

    // Advance past settle window and trigger due(): must confirm sentThrough through the light link
    t.advance(HOME_SETTLE_MS);
    await homes.due();
    expect(link.calls).toEqual([
      { op: "confirm", token: link.addressToken(address), sentThrough: start - RECEIVE_SLACK_MS },
    ]);
  });

  it("becoming a forward home mid-session resumes passDone; losing the home returns to 0 DB reads", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];
    const address = "a0@example.test";
    const engine = new FakeHomesLink(() => t.now());

    const homes = new ForwardHomes({
      store: t.backend.store,
      engine: () => engine,
      standing: () => "paired",
      bodiesRead: async () => false,
      forwardsPlanned: async () => {},
      drained: async () => {},
      resumed: async () => {},
      dropped: () => {},
      now: () => t.now(),
      log: () => {},
    });
    homes.useSyncedForwards(() => true);
    cleanups.push(() => homes.stop());
    await homes.ready();

    const spy = instrumentSql(t.backend);
    try {
      // No forward homes yet: 0 DB reads
      spy.reset();
      await homes.passDone(accountId, t.now(), true);
      expect(spy.counts()).toEqual({ sqlCount: 0, accountsGet: 0, pendingSettingsGet: 0, syncStateReads: 0 });
      expect(homes.nextAt).toBeNull();

      // Become the forward home mid-session
      engine.setSelfHome(address);
      await homes.refresh();

      await homes.passDone(accountId, t.now(), true);
      expect(homes.nextAt).toBe(t.now() + HOME_SETTLE_MS);

      // Lose the forward home mid-session (another device takes it)
      engine.views.set(engine.addressToken(address), {
        token: engine.addressToken(address),
        installId: "other-mac",
        released: false,
        homeSeenAt: t.now(),
        sentThrough: null,
        activeAfter: 0,
        rev: 2,
      });
      await homes.refresh();

      spy.reset();
      await homes.passDone(accountId, t.now(), true);
      expect(spy.counts()).toEqual({ sqlCount: 0, accountsGet: 0, pendingSettingsGet: 0, syncStateReads: 0 });
    } finally {
      spy.restore();
    }
  });

  it("mid-session app.import with pending items clears empty cache so syncAccount restores them, then returns to 0 reads", async () => {
    const t = setupBackend(1);
    await t.init();
    const [firstId] = t.ids as [number];

    // Establish steady-state empty import:pending cache
    await t.backend.syncAccount(firstId);
    await settle();

    const spy = instrumentSql(t.backend);
    try {
      spy.reset();
      t.advance(40_000);
      await t.backend.syncAccount(firstId);
      await settle();
      expect(spy.counts().pendingSettingsGet).toBe(0);

      // Import a draft for a mailbox not connected yet
      const imported = await t.client.call("app.import", {
        data: {
          format: "terno-export",
          version: 2,
          accounts: [{ id: 99, email: "later@example.test", kind: "imap", displayName: "Later" }],
          categories: [],
          filters: [],
          settings: {},
          drafts: [
            {
              accountEmail: "later@example.test",
              mode: "new",
              to: [{ name: "Bob", email: "bob@example.test" }],
              cc: [],
              bcc: [],
              subject: "Waiting draft",
              subjectEdited: true,
              bodyText: "Hello later",
              bodyHtml: "",
              attachments: [],
              quotedText: "",
              includeQuote: false,
              inReplyTo: null,
              forwardOf: null,
              uiState: "open",
              updatedAt: t.now(),
            },
          ],
          snippets: [],
          signatures: [],
          signatureImages: {},
          signatureDefaults: [],
        },
      });
      expect(imported.pending.drafts).toBe(1);

      // Connect the mailbox directly in store (bypassing accounts.addImap's direct restorePending)
      const laterAccount = createAccount(sqlDb(t.backend.store), {
        kind: "imap",
        email: "later@example.test",
        displayName: "Later",
        color: "amber",
        providerConfig: {},
      });

      // Next syncAccount tail must read import:pending and restore the waiting draft
      spy.reset();
      t.advance(40_000);
      await t.backend.syncAccount(laterAccount.id);
      await settle();
      expect(spy.counts().pendingSettingsGet).toBe(1);
      const drafts = await t.backend.store.drafts.list();
      expect(drafts.map((d) => d.subject)).toContain("Waiting draft");

      // Once emptied by savePending, subsequent idle sync passes return to 0 import:pending reads
      spy.reset();
      t.advance(40_000);
      await t.backend.syncAccount(laterAccount.id);
      await settle();
      expect(spy.counts().pendingSettingsGet).toBe(0);
    } finally {
      spy.restore();
    }
  });

  it("direct restorePending(b) still reads directly seeded import:pending even after pendingEmpty was set", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];

    // Prime pendingEmpty via syncAccount
    await t.backend.syncAccount(accountId);
    await settle();

    // Seed import:pending directly in store.settings (bypassing savePending, as tests may do)
    await t.backend.store.settings.set("import:pending", {
      drafts: [
        {
          accountEmail: "a0@example.test",
          mode: "new",
          to: [{ name: "Carol", email: "carol@example.test" }],
          cc: [],
          bcc: [],
          subject: "Seeded draft",
          subjectEdited: true,
          bodyText: "Direct seed",
          bodyHtml: "",
          attachments: [],
          quotedText: "",
          includeQuote: false,
          inReplyTo: null,
          forwardOf: null,
          uiState: "open",
          updatedAt: t.now(),
        },
      ],
      filters: [],
    });

    // Direct restorePending(b) must bypass the sync-only empty cache and restore it
    await restorePending(t.backend);
    const drafts = await t.backend.store.drafts.list();
    expect(drafts.map((d) => d.subject)).toContain("Seeded draft");
  });

  it("stale in-flight empty pendingOf read does not poison cache when savePending writes concurrently", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];

    // Delay the first import:pending read so app.import writes while restorePending(fromSync) is awaiting it
    let releaseRead!: () => void;
    const readStarted = new Promise<void>((r) => { releaseRead = r; });
    let finishRead!: () => void;
    const readGate = new Promise<void>((r) => { finishRead = r; });

    const origGet = t.backend.store.settings.get.bind(t.backend.store.settings);
    let intercepted = false;
    const spyGet = vi.spyOn(t.backend.store.settings, "get").mockImplementation(async (k, fb) => {
      if (k === "import:pending" && !intercepted) {
        intercepted = true;
        const val = await origGet(k, fb);
        releaseRead();
        await readGate;
        return val;
      }
      return origGet(k, fb);
    });

    const staleSyncRestore = restorePending(t.backend, accountId, { fromSync: true });
    await readStarted;

    // While the stale empty read is paused, importMailbox starts and queues behind serialPending
    const importJob = t.client.call("app.import", {
      data: {
        format: "terno-export",
        version: 2,
        accounts: [{ id: 99, email: "race@example.test", kind: "imap", displayName: "Race" }],
        categories: [],
        filters: [],
        settings: {},
        drafts: [
          {
            accountEmail: "race@example.test",
            mode: "new",
            to: [{ name: "Dan", email: "dan@example.test" }],
            cc: [],
            bcc: [],
            subject: "Race draft",
            subjectEdited: true,
            bodyText: "Must not be lost",
            bodyHtml: "",
            attachments: [],
            quotedText: "",
            includeQuote: false,
            inReplyTo: null,
            forwardOf: null,
            uiState: "open",
            updatedAt: t.now(),
          },
        ],
        snippets: [],
        signatures: [],
        signatureImages: {},
        signatureDefaults: [],
      },
    });
    await turn();

    // Release the empty read; importMailbox then runs and saves the pending draft without poisoning pendingEmpty
    finishRead();
    await Promise.all([staleSyncRestore, importJob]);
    spyGet.mockRestore();

    // Connect the account and run sync-tail restorePending: must NOT skip reading!
    const raceAccount = createAccount(sqlDb(t.backend.store), {
      kind: "imap",
      email: "race@example.test",
      displayName: "Race",
      color: "green",
      providerConfig: {},
    });
    await restorePending(t.backend, raceAccount.id, { fromSync: true });
    const drafts = await t.backend.store.drafts.list();
    expect(drafts.map((d) => d.subject)).toContain("Race draft");
  });

  it("Codex review #1: concurrent restorePending and app.import serialize so newly imported pending drafts are never dropped", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];

    // Seed pending draft A for the connected account (waiting on restore)
    await t.backend.store.settings.set("import:pending", {
      drafts: [
        {
          accountEmail: "a0@example.test",
          mode: "new",
          to: [{ name: "Alice", email: "alice@example.test" }],
          cc: [],
          bcc: [],
          subject: "Draft A",
          subjectEdited: true,
          bodyText: "Body A",
          bodyHtml: "",
          attachments: [],
          quotedText: "",
          includeQuote: false,
          inReplyTo: null,
          forwardOf: null,
          uiState: "open",
        },
      ],
      filters: [],
    });

    // Pause restorePending partway through restoreInto (while saving Draft A)
    let hitSave!: () => void;
    const saveStarted = new Promise<void>((r) => { hitSave = r; });
    let resumeSave!: () => void;
    const saveGate = new Promise<void>((r) => { resumeSave = r; });
    const origDraftSave = t.backend.store.drafts.save.bind(t.backend.store.drafts);
    const spyDraftSave = vi.spyOn(t.backend.store.drafts, "save").mockImplementation(async (d, now) => {
      if (d.subject === "Draft A") {
        hitSave();
        await saveGate;
      }
      return origDraftSave(d, now);
    });

    const restoreJob = restorePending(t.backend, accountId);
    await saveStarted;

    // Concurrent app.import adds pending Draft B for an unconnected mailbox
    const importJob = t.client.call("app.import", {
      data: {
        format: "terno-export",
        version: 2,
        accounts: [{ id: 99, email: "second@example.test", kind: "imap", displayName: "Second" }],
        categories: [],
        filters: [],
        settings: {},
        drafts: [
          {
            accountEmail: "second@example.test",
            mode: "new",
            to: [{ name: "Bob", email: "bob@example.test" }],
            cc: [],
            bcc: [],
            subject: "Draft B",
            subjectEdited: true,
            bodyText: "Body B",
            bodyHtml: "",
            attachments: [],
            quotedText: "",
            includeQuote: false,
            inReplyTo: null,
            forwardOf: null,
            uiState: "open",
          },
        ],
        snippets: [],
        signatures: [],
        signatureImages: {},
        signatureDefaults: [],
      },
    });

    resumeSave();
    await Promise.all([restoreJob, importJob]);
    spyDraftSave.mockRestore();

    // Draft A is restored and Draft B must still wait in import:pending (not overwritten by restoreJob's empty left)
    const pendingAfter = await t.backend.store.settings.get<{ drafts: { subject: string }[] }>("import:pending", { drafts: [] });
    expect(pendingAfter.drafts.map((d) => d.subject)).toEqual(["Draft B"]);

    // Connecting second@example.test and syncing restores Draft B cleanly
    const second = createAccount(sqlDb(t.backend.store), {
      kind: "imap",
      email: "second@example.test",
      displayName: "Second",
      color: "amber",
      providerConfig: {},
    });
    await t.backend.syncAccount(second.id);
    await settle();
    expect((await t.backend.store.drafts.list()).map((d) => d.subject)).toEqual(expect.arrayContaining(["Draft A", "Draft B"]));
  });

  it("Codex review #2: sync-tail restorePending started while savePending is in flight waits for the write instead of caching stale empty state", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];

    // Prime empty cache first
    await t.backend.syncAccount(accountId);
    await settle();

    // Simulate IndexedDB queued write: delay settings.set("import:pending") before writing to DB
    let writeEntered!: () => void;
    const writeStarted = new Promise<void>((r) => { writeEntered = r; });
    let commitWrite!: () => void;
    const writeGate = new Promise<void>((r) => { commitWrite = r; });

    const origSet = t.backend.store.settings.set.bind(t.backend.store.settings);
    const spySet = vi.spyOn(t.backend.store.settings, "set").mockImplementation(async (k, v) => {
      if (k === "import:pending") {
        writeEntered();
        await writeGate;
      }
      return origSet(k, v);
    });

    const importJob = t.client.call("app.import", {
      data: {
        format: "terno-export",
        version: 2,
        accounts: [{ id: 99, email: "idb@example.test", kind: "imap", displayName: "IDB" }],
        categories: [],
        filters: [],
        settings: {},
        drafts: [
          {
            accountEmail: "idb@example.test",
            mode: "new",
            to: [{ name: "Eve", email: "eve@example.test" }],
            cc: [],
            bcc: [],
            subject: "Queued write draft",
            subjectEdited: true,
            bodyText: "Must wait for commit",
            bodyHtml: "",
            attachments: [],
            quotedText: "",
            includeQuote: false,
            inReplyTo: null,
            forwardOf: null,
            uiState: "open",
          },
        ],
        snippets: [],
        signatures: [],
        signatureImages: {},
        signatureDefaults: [],
      },
    });
    await writeStarted;

    // While savePending has cleared pendingEmpty and is still awaiting settings.set, a sync-tail restorePending starts
    const idbAccount = createAccount(sqlDb(t.backend.store), {
      kind: "imap",
      email: "idb@example.test",
      displayName: "IDB",
      color: "green",
      providerConfig: {},
    });
    const syncRestore = restorePending(t.backend, idbAccount.id, { fromSync: true });
    await turn();

    // Commit the write and await both
    commitWrite();
    await Promise.all([importJob, syncRestore]);
    spySet.mockRestore();

    // The sync-tail restorePending waited for savePending to commit, never cached empty, and restored the draft
    expect((await t.backend.store.drafts.list()).map((d) => d.subject)).toContain("Queued write draft");
  });

  it("Codex review #3: losing forward-home ownership while passDone awaits link() does not repopulate pending or arm a timer", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];
    const address = "a0@example.test";
    const start = t.now();

    const persisted = {
      homes: {
        [address]: {
          self: true,
          installId: "mac-studio",
          released: false,
          homeSeenAt: start - 60_000,
          sentThrough: null,
          activeAfter: 0,
          rev: 1,
        },
      },
      through: {},
      managed: [address],
      pending: {},
      unswept: [],
      takes: {},
      moves: {},
      revs: { [address]: 1 },
      heard: { [address]: start - 60_000 },
      gone: {},
    };
    await t.backend.store.syncRecords.state.set("~device", [{ k: "forwardHomes", v: JSON.stringify(persisted) }]);

    const link = new FakeHomesLink(() => t.now());
    let linkCalled!: () => void;
    const linkStarted = new Promise<void>((r) => { linkCalled = r; });
    let releaseLink!: () => void;
    const linkGate = new Promise<void>((r) => { releaseLink = r; });
    let standing: "lapsed" | "removed" = "lapsed";

    const homes = new ForwardHomes({
      store: t.backend.store,
      engine: () => null,
      link: async () => {
        linkCalled();
        await linkGate;
        return link;
      },
      standing: () => standing,
      bodiesRead: async () => false,
      forwardsPlanned: async () => {},
      drained: async () => {},
      resumed: async () => {},
      dropped: () => {},
      now: () => t.now(),
      log: () => {},
    });
    cleanups.push(() => homes.stop());

    const doneJob = homes.passDone(accountId, start, true);
    await linkStarted;

    // Lose ownership while passDone is suspended inside link()
    standing = "removed";
    homes.standingChanged();
    await settle();
    expect(homes.home(address)?.self).toBe(false);

    releaseLink();
    await doneJob;
    await settle();

    // Must not repopulate pending or arm a settle timer after losing ownership
    expect(homes.nextAt).toBeNull();
    const raw = (await t.backend.store.syncRecords.state.all("~device")).get("forwardHomes");
    const saved = JSON.parse(raw!) as { pending: Record<string, number> };
    expect(saved.pending).toEqual({});
  });

  it("Codex review #5: malformed import:pending payload is not cached as empty", async () => {
    const t = setupBackend(1);
    await t.init();
    const [accountId] = t.ids as [number];

    // Seed a malformed object missing drafts/filters arrays
    await t.backend.store.settings.set("import:pending", {});

    // Must reject rather than silently treating {} as empty and caching pendingEmpty
    await expect(restorePending(t.backend, accountId, { fromSync: true })).rejects.toThrow();

    // Replacing the row with a valid pending draft must still be read by the next fromSync pass
    await t.backend.store.settings.set("import:pending", {
      drafts: [
        {
          accountEmail: "a0@example.test",
          mode: "new",
          to: [{ name: "Frank", email: "frank@example.test" }],
          cc: [],
          bcc: [],
          subject: "After malformed",
          subjectEdited: true,
          bodyText: "Recovered",
          bodyHtml: "",
          attachments: [],
          quotedText: "",
          includeQuote: false,
          inReplyTo: null,
          forwardOf: null,
          uiState: "open",
        },
      ],
      filters: [],
    });
    await restorePending(t.backend, accountId, { fromSync: true });
    expect((await t.backend.store.drafts.list()).map((d) => d.subject)).toContain("After malformed");
  });
});
