import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import imapkit from "imapkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { createRegistry } from "@terno/mail";
import { AWAITING_IDENTITY, ImapIdentityError } from "@terno/store";
import { Backend, plaintextCipher } from "./backend";

const ROLE_BOXES = ["INBOX", "Sent", "Archive", "Junk", "Trash"] as const;
const START = Date.UTC(2026, 11, 20, 12, 0, 0);

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  const errors: unknown[] = [];
  for (const close of cleanups.splice(0).reverse()) {
    try { await close(); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, "Cleanup failed");
});

function raw(subject: string, opts: { id?: string; from?: string; date?: number; body?: string } = {}) {
  const date = opts.date ?? START - 86_400_000;
  return [
    `From: ${opts.from ?? "Ana <ana@example.test>"}`,
    "To: Test <test@example.test>",
    `Subject: ${subject}`,
    ...(opts.id !== "" ? [`Message-ID: <${opts.id ?? `${subject.replace(/\W+/g, "-")}@idle.example.test`}>`] : []),
    `Date: ${new Date(date).toUTCString()}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    opts.body ?? `Body for ${subject}`,
    "",
  ].join("\r\n");
}

interface RecordedCommand {
  command: string;
  mailbox: string | null;
  data: string;
}

async function setup(opts: { condstore?: boolean; withCustom?: boolean; clock?: () => number; seed?: (ctl: ReturnType<typeof imapkit>["control"]) => void } = {}) {
  const condstore = opts.condstore ?? true;
  const plugins = ["IDLE", "MOVE", "UIDPLUS", "SPECIAL-USE", "ENABLE", ...(condstore ? ["CONDSTORE"] : [])];
  const folders: Record<string, unknown> = {
    Sent: { "special-use": "\\Sent" },
    Archive: { "special-use": "\\Archive" },
    Junk: { "special-use": "\\Junk" },
    Trash: { "special-use": "\\Trash" },
    ...(opts.withCustom ? { Projects: {} } : {}),
  };
  const server = imapkit({
    plugins,
    storage: { INBOX: {}, "": { separator: "/", folders } },
  } as Parameters<typeof imapkit>[0]);
  const commands: RecordedCommand[] = [];
  const responses: string[] = [];
  server.script.add([
    {
      on: "command",
      run: true,
      when(ctx: { command?: string; mailbox?: string | null; data?: string }) {
        commands.push({ command: ctx.command ?? "", mailbox: ctx.mailbox ?? null, data: String(ctx.data ?? "") });
        return false;
      },
    },
    {
      on: "response",
      drop: true,
      when(ctx: { data?: string }) {
        responses.push(String(ctx.data ?? ""));
        return false;
      },
    },
  ] as never);
  const port = await server.start(0, "127.0.0.1");
  cleanups.push(() => server.stop());

  const ctl = server.control;
  for (const box of ROLE_BOXES) {
    ctl.addMessage(box, { raw: raw(`${box}-seed`, { id: `${box.toLowerCase()}-seed@idle.example.test` }), internaldate: new Date(START - 86_400_000), flags: [] });
  }
  if (opts.withCustom) {
    ctl.addMessage("Projects", { raw: raw("Projects-seed", { id: "projects-seed@idle.example.test" }), internaldate: new Date(START - 86_400_000), flags: [] });
  }
  opts.seed?.(ctl);

  const dir = mkdtempSync(join(tmpdir(), "terno-imap-idle-pass-"));
  cleanups.push(async () => { rmSync(dir, { recursive: true, force: true }); });
  const dbPath = join(dir, "test.db");

  async function open() {
    const backend = new Backend({
      dbPath,
      version: "test",
      cipher: plaintextCipher,
      providers: createRegistry({ imap: { allowInsecure: true, timeouts: { connectMs: 2000, socketMs: 3000 } } }),
      autoSync: false,
      instantSearch: false,
      now: opts.clock ?? (() => START),
      connectivity: { settleMs: 0 },
    });
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "idle-pass", origin: "renderer" });
    const client = new RpcClient(c);
    const progress: unknown[] = [];
    client.on("syncProgress" as never, (p: unknown) => { progress.push(p); });
    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      await backend.stop();
      client.close();
    };
    cleanups.push(stop);
    await backend.ready;
    return { backend, client, progress, stop };
  }

  const session = await open();
  const account = await session.client.call("accounts.addImap", {
    email: "test@example.test",
    displayName: "Idle Pass",
    verify: false,
    imap: { host: "127.0.0.1", port, secure: false, user: "testuser" },
    smtp: { host: "127.0.0.1", port: 1, secure: false, user: "testuser" },
    password: "testpass",
  });
  // Wait for initial sync + finish one explicit pass so launch full pass is settled.
  await session.backend.syncAccount(account.id);

  const capturePass = async (b = session.backend) => {
    const cmdStart = commands.length;
    const respStart = responses.length;
    await b.syncAccount(account.id);
    return {
      commands: commands.slice(cmdStart),
      responses: responses.slice(respStart),
    };
  };

  return { ...session, open, server, ctl, account, commands, responses, capturePass };
}

describe("plan 552: IMAP idle pass skips unchanged role-folder sweeps and reads", () => {
  it("skips FETCH and progress on back-to-back idle passes without STATUS on selected INBOX, and keeps pass-completion consumers intact", async () => {
    const t = await setup({ withCustom: true });
    t.progress.length = 0;

    const mailCheckedSpy = vi.spyOn(t.backend, "mailChecked");
    const forwardPassDone = vi.spyOn(t.backend.forwardHomes, "passDone");
    const evictionsPassDone = vi.spyOn(t.backend.evictions, "passDone");

    // First idle pass (after full launch pass) and second consecutive idle pass (INBOX stayed selected)
    for (let i = 0; i < 2; i++) {
      const { commands, responses } = await t.capturePass();
      expect(commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
      expect(commands.filter((c) => c.command === "UID SEARCH" && /ALL/i.test(c.data))).toEqual([]);
      // Must re-SELECT INBOX fresh and never issue STATUS on selected INBOX (no RFC CLIENTBUG)
      expect(commands.filter((c) => c.command === "SELECT")).toHaveLength(1);
      expect(commands.some((c) => c.command === "SELECT" && /INBOX/i.test(c.data))).toBe(true);
      expect(commands.some((c) => c.command === "STATUS" && /\bINBOX\b/i.test(c.data))).toBe(false);
      expect(responses.some((r) => /CLIENTBUG/i.test(r))).toBe(false);
      // Every non-Inbox role folder is checked via STATUS
      for (const box of ["Sent", "Archive", "Junk", "Trash"]) {
        expect(commands.some((c) => c.command === "STATUS" && c.data.includes(box) && /HIGHESTMODSEQ/i.test(c.data))).toBe(true);
      }
    }

    expect(t.progress).toEqual([]);
    expect(mailCheckedSpy).toHaveBeenCalledTimes(2);
    expect(forwardPassDone).toHaveBeenCalledTimes(2);
    expect(evictionsPassDone).toHaveBeenCalledTimes(2);
  });

  it.each(ROLE_BOXES)("sees an external flag change in %s after consecutive idle passes", async (box) => {
    const t = await setup();
    // Run two idle passes so INBOX stays selected on the command session.
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const [msg] = t.ctl.listMessages(box);
    expect(msg).toBeDefined();
    t.ctl.setFlags(box, [msg!.uid], ["\\Seen", "\\Flagged"], "set");

    const { commands } = await t.capturePass();
    expect(commands.some((c) => c.command === "UID FETCH")).toBe(true);

    const row = sqlDb(t.backend.store).get<{ is_read: number; is_starred: number }>(
      "SELECT is_read, is_starred FROM messages WHERE subject = ?",
      `${box}-seed`,
    );
    expect(row).toEqual({ is_read: 1, is_starred: 1 });
  });

  it.each(["INBOX", "Archive"] as const)("removes an expunged message's location from %s in the same pass", async (box) => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const row = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = ?", `${box}-seed`)!;
    const [msg] = t.ctl.listMessages(box);
    t.ctl.expungeMessages(box, [msg!.uid]);

    // Single pass: must not skip role folders, must drop the location and record the hold in the same full pass (no deferred fullCheck).
    const { commands } = await t.capturePass();
    expect(commands.some((c) => c.command === "UID FETCH")).toBe(true);

    const locs = t.backend.store.providerStore(t.account.id).locations;
    expect(await locs.of([row.id])).toEqual([]);
    expect(await locs.unresolved([row.id])).toEqual([row.id]);
    const cfg = JSON.parse(sqlDb(t.backend.store).get<{ provider_config: string }>("SELECT provider_config FROM accounts WHERE id = ?", t.account.id)!.provider_config);
    expect(cfg.cursor.fullCheck).toBeUndefined();
  });

  it.each(["INBOX", "Archive"] as const)("sees an equal-count swap (1 expunged + 1 added) in %s", async (box) => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const oldRow = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = ?", `${box}-seed`)!;
    const beforeCount = t.ctl.listMessages(box).length;
    const [oldMsg] = t.ctl.listMessages(box);
    t.ctl.expungeMessages(box, [oldMsg!.uid]);
    const added = t.ctl.addMessage(box, { raw: raw(`${box}-replacement`, { id: `${box.toLowerCase()}-swap@idle.example.test` }), internaldate: new Date(START), flags: [] });
    expect(t.ctl.listMessages(box).length).toBe(beforeCount);

    await t.capturePass();
    const locs = t.backend.store.providerStore(t.account.id).locations;
    expect(await locs.of([oldRow.id])).toEqual([]);
    const replacement = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = ?", `${box}-replacement`);
    expect(replacement).toBeDefined();
    expect(await locs.of([replacement!.id])).toEqual([expect.objectContaining({ mailbox: box, uid: added.uid })]);
  });

  it("forces a full pass (and runs resumeResolved) after a pass cut before its end", async () => {
    const t = await setup();
    // Settle an idle pass first.
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // Trigger a body fetch failure after saveCursor() and before resumeResolved() by adding a new message
    // and failing its BODY[] fetch once with a retryable error.
    t.ctl.addMessage("INBOX", { raw: raw("cut-pass-msg", { id: "cut-pass@idle.example.test" }), internaldate: new Date(START), flags: [] });
    const bodyFail = t.server.script.add({
      on: "command",
      command: "UID FETCH",
      mailbox: "INBOX",
      match: /BODY(?:\.PEEK)?\[\]/i,
      times: 1,
      send: "$TAG NO [UNAVAILABLE] Temporary body failure\r\n",
    });

    // Park a queued op on the seed message awaiting identity (its location is intact, so resumeResolved will wake it).
    const seed = sqlDb(t.backend.store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE subject = 'INBOX-seed'")!;
    await t.client.call("threads.act", { threadIds: [seed.thread_id], action: "markRead" });
    const [op] = await t.client.call("ops.list", {});
    sqlDb(t.backend.store).run("UPDATE ops SET next_attempt_at = ? WHERE id = ?", AWAITING_IDENTITY, op!.id);

    // This pass ingests cut-pass-msg and saves the cursor, then fails in syncBodies before resumeResolved().
    await t.backend.syncAccount(t.account.id);
    expect(bodyFail.hits).toBe(1);
    expect((await t.backend.store.ops.get(op!.id))?.next_attempt_at).toBe(AWAITING_IDENTITY);

    // Next pass has nothing new on the server (cursor already advanced), yet MUST run full because the prior pass was cut.
    const recovery = await t.capturePass();
    expect(recovery.commands.some((c) => c.command === "UID FETCH")).toBe(true);
    expect((await t.backend.store.ops.get(op!.id))?.next_attempt_at).toBe(0);

    // Once that full pass finishes cleanly, the following idle pass skips again.
    const afterRecovery = await t.capturePass();
    expect(afterRecovery.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
  });

  it("forces a full read once per launch and again after 15 minutes on a fake clock", async () => {
    let fakeNow = START;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    const t = await setup({ clock: () => fakeNow });

    // Within 15 minutes: idle pass skips.
    fakeNow += 14 * 60_000;
    const before15 = await t.capturePass();
    expect(before15.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // At 15 minutes since the last full pass: forces a full read.
    fakeNow += 60_000;
    const at15 = await t.capturePass();
    expect(at15.commands.some((c) => c.command === "UID FETCH")).toBe(true);

    // Immediately after the 15-minute full read: idle pass skips again.
    fakeNow += 40_000;
    const after15 = await t.capturePass();
    expect(after15.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // Reopen (new launch): the first pass MUST run full even with nothing changed and < 15 min elapsed.
    await t.stop();
    const reopened = await t.open();
    const launchPass = await t.capturePass(reopened.backend);
    expect(launchPass.commands.some((c) => c.command === "UID FETCH")).toBe(true);

    // Second pass after launch skips again.
    fakeNow += 40_000;
    const secondAfterLaunch = await t.capturePass(reopened.backend);
    expect(secondAfterLaunch.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
  });

  it("behaves as today on a server without CONDSTORE", async () => {
    const t = await setup({ condstore: false });

    const pass = await t.capturePass();
    expect(pass.commands.some((c) => c.command === "UID FETCH")).toBe(true);
    expect(pass.commands.some((c) => c.command === "UID SEARCH" && /ALL/i.test(c.data))).toBe(true);

    // External flag change in Archive is still seen immediately.
    const [msg] = t.ctl.listMessages("Archive");
    t.ctl.setFlags("Archive", [msg!.uid], ["\\Seen"], "set");
    await t.capturePass();
    const row = sqlDb(t.backend.store).get<{ is_read: number }>("SELECT is_read FROM messages WHERE subject = 'Archive-seed'");
    expect(row).toEqual({ is_read: 1 });
  });

  it("does not skip when a role folder matches HIGHESTMODSEQ 0 or SELECT reports NOMODSEQ (Codex review #11)", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // Case 1: Both stored cursor AND server STATUS report HIGHESTMODSEQ 0 (equality holds, yet modseq <= 0 must be rejected).
    const rawCfg = sqlDb(t.backend.store).get<{ provider_config: string }>("SELECT provider_config FROM accounts WHERE id = ?", t.account.id)!.provider_config;
    const parsedCfg = JSON.parse(rawCfg);
    parsedCfg.cursor.mailboxes.Archive.modseq = "0";
    sqlDb(t.backend.store).run("UPDATE accounts SET provider_config = ? WHERE id = ?", JSON.stringify(parsedCfg), t.account.id);

    const zeroModseq = t.server.script.add({
      on: "command",
      command: "STATUS",
      match: /Archive/i,
      times: 1,
      send: () => {
        const mb = t.ctl.getMailbox("Archive");
        return `* STATUS Archive (UIDVALIDITY ${mb.uidvalidity} UIDNEXT ${mb.uidnext} MESSAGES ${mb.messages} HIGHESTMODSEQ 0)\r\n$TAG OK STATUS completed\r\n`;
      },
    });
    const zeroPass = await t.capturePass();
    expect(zeroModseq.hits).toBe(1);
    expect(zeroPass.commands.some((c) => c.command === "UID FETCH")).toBe(true);

    // Settle back to idle, then test Case 2: SELECT INBOX reports [NOMODSEQ] instead of HIGHESTMODSEQ.
    const idle2 = await t.capturePass();
    expect(idle2.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
    const noModseq = t.server.script.add({
      on: "response",
      command: "SELECT",
      mailbox: "INBOX",
      match: /HIGHESTMODSEQ/i,
      times: 1,
      send: "* OK [NOMODSEQ] No mod-sequences\r\n",
    });
    const nomodPass = await t.capturePass();
    expect(noModseq.hits).toBe(1);
    expect(nomodPass.commands.some((c) => c.command === "UID FETCH")).toBe(true);
  });

  it("runs a full pass when the early Inbox read sets aside a stored twin (external move into Inbox)", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // Another client moves Archive-seed into INBOX: early Inbox read finds a stored twin and sets it aside.
    const [archiveMsg] = t.ctl.listMessages("Archive");
    const beforeId = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = 'Archive-seed'")!.id;
    t.ctl.moveMessages("Archive", [archiveMsg!.uid], "INBOX");

    const pass = await t.capturePass();
    expect(pass.commands.some((c) => c.command === "UID FETCH")).toBe(true);
    const after = sqlDb(t.backend.store).get<{ id: number; in_inbox: number }>("SELECT id, in_inbox FROM messages WHERE subject = 'Archive-seed'");
    expect(after).toEqual({ id: beforeId, in_inbox: 1 });
    expect(sqlDb(t.backend.store).all("SELECT 1 FROM imap_identity_holds")).toEqual([]);
  });

  it("overlapping execute() during sync cannot lose its invalidation (Codex review #1)", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const seed = sqlDb(t.backend.store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE subject = 'INBOX-seed'")!;
    await t.client.call("threads.act", { threadIds: [seed.thread_id], action: "markRead" });
    const [op] = await t.client.call("ops.list", {});

    // Make the first dispatch in execute() fail with ImapIdentityError (no server mutation), parking the op at AWAITING_IDENTITY.
    const locs = t.backend.store.providerStore(t.account.id).locations;
    const origDispatch = locs.dispatch.bind(locs);
    let failedOnce = false;
    vi.spyOn(locs, "dispatch").mockImplementation(async (...args) => {
      if (!failedOnce) {
        failedOnce = true;
        throw new ImapIdentityError();
      }
      return origDispatch(...args);
    });

    // Pause sync mid-pass (at syncBodies) and overlap execute() via runWorker().
    const pStore = t.backend.store.providerStore(t.account.id);
    const origPendingBodies = pStore.pendingBodies.bind(pStore);
    let releaseSync!: () => void;
    const syncPaused = new Promise<void>((r) => { releaseSync = r; });
    let syncReached!: () => void;
    const atSyncBodies = new Promise<void>((r) => { syncReached = r; });
    let pausedOnce = false;
    vi.spyOn(pStore, "pendingBodies").mockImplementation(async (...args) => {
      if (!pausedOnce) {
        pausedOnce = true;
        syncReached();
        await syncPaused;
      }
      return origPendingBodies(...args);
    });

    const syncPromise = t.backend.syncAccount(t.account.id);
    await atSyncBodies;
    await t.backend.runWorker();
    expect((await t.backend.store.ops.get(op!.id))?.next_attempt_at).toBe(AWAITING_IDENTITY);
    releaseSync();
    await syncPromise;

    // Next pass MUST NOT skip: overlapping execute() invalidated clean completion, so resumeResolved() runs.
    const recovery = await t.capturePass();
    expect(recovery.commands.some((c) => c.command === "UID FETCH")).toBe(true);
    expect((await t.backend.store.ops.get(op!.id))?.next_attempt_at).toBe(0);
  });

  it("rechecks live selected INBOX after STATUS calls so arrivals during STATUS are ingested in the same pass (Codex review #5)", async () => {
    const t = await setup({ withCustom: true });
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // Deliver a new message to INBOX while the server handles STATUS Projects (emits * 2 EXISTS on selected INBOX).
    let injected = false;
    t.server.script.add({
      on: "command",
      command: "STATUS",
      match: /Projects/i,
      run: true,
      when: () => {
        if (!injected) {
          injected = true;
          t.ctl.addMessage("INBOX", { raw: raw("Arrived-during-STATUS", { id: "during-status@idle.example.test" }), internaldate: new Date(START), flags: [] });
        }
        return false;
      },
    });

    const pass = await t.capturePass();
    expect(injected).toBe(true);
    expect(pass.commands.some((c) => c.command === "UID FETCH")).toBe(true);
    const row = sqlDb(t.backend.store).get<{ subject: string }>("SELECT subject FROM messages WHERE subject = 'Arrived-during-STATUS'");
    expect(row).toEqual({ subject: "Arrived-during-STATUS" });
  });

  it("undoing a folder move back to selected INBOX never sends STATUS INBOX or triggers CLIENTBUG (Codex review #6)", async () => {
    const t = await setup({ withCustom: true });
    const seed = sqlDb(t.backend.store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE subject = 'INBOX-seed'")!;
    const moved = await t.client.call("folders.moveThreads", { accountId: t.account.id, folder: "Projects", from: null, threadIds: [seed.thread_id] });
    await t.backend.runWorker();
    await t.backend.syncAccount(t.account.id);
    // Run an idle pass so INBOX stays selected on the command session.
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const cmdStart = t.commands.length;
    const respStart = t.responses.length;
    await t.client.call("threads.undo", { undoId: moved.undoId! });
    await t.backend.runWorker();

    const undoCommands = t.commands.slice(cmdStart);
    const undoResponses = t.responses.slice(respStart);
    // STATUS INBOX is only allowed once another mailbox (Projects) is selected, never while INBOX is selected.
    expect(undoCommands.some((c) => c.command === "STATUS" && /\bINBOX\b/i.test(c.data) && c.mailbox === "INBOX")).toBe(false);
    expect(undoResponses.some((r) => /CLIENTBUG/i.test(r))).toBe(false);
    expect(t.ctl.listMessages("INBOX").some((m) => m.uid > 0)).toBe(true);
  });

  it("clears obsolete cursor.backfill after a cancelled backfill so idle passes skip again (Codex review #8)", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    // Simulate a cancelled backfill: cursor.backfill remains while account.backfillSince is null.
    const rawCfg = sqlDb(t.backend.store).get<{ provider_config: string }>("SELECT provider_config FROM accounts WHERE id = ?", t.account.id)!.provider_config;
    const parsedCfg = JSON.parse(rawCfg);
    parsedCfg.cursor.backfill = { since: START - 365 * 86_400_000, until: START - 30 * 86_400_000, done: [], below: {} };
    sqlDb(t.backend.store).run("UPDATE accounts SET provider_config = ? WHERE id = ?", JSON.stringify(parsedCfg), t.account.id);

    // First pass runs full and cleans up cursor.backfill.
    const first = await t.capturePass();
    expect(first.commands.some((c) => c.command === "UID FETCH")).toBe(true);
    const afterCfg = JSON.parse(sqlDb(t.backend.store).get<{ provider_config: string }>("SELECT provider_config FROM accounts WHERE id = ?", t.account.id)!.provider_config);
    expect(afterCfg.cursor.backfill).toBeUndefined();

    // Next quiet pass skips again.
    const second = await t.capturePass();
    expect(second.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
  });

  it("defers on a temporary STATUS refusal instead of immediately hammering the server with full sweeps (Codex review #10)", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const busy = t.server.script.add({
      on: "command",
      command: "STATUS",
      match: /Sent/i,
      times: 1,
      send: "$TAG NO [UNAVAILABLE] Throttled\r\n",
    });

    const pass = await t.capturePass();
    expect(busy.hits).toBe(1);
    expect(pass.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
    const state = (await t.backend.store.accounts.get(t.account.id))!.syncState;
    expect(state.lastError).not.toBeNull();
  });

  it("lockFresh detects a UIDVALIDITY change on a retained INBOX session before execute() mutates (Codex review #11)", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const seed = sqlDb(t.backend.store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE subject = 'INBOX-seed'")!;
    await t.client.call("threads.act", { threadIds: [seed.thread_id], action: "markRead" });

    // Without disconnecting the retained session that already has INBOX selected, make the fresh SELECT report a new UIDVALIDITY.
    const fakeValidity = t.server.script.add({
      on: "response",
      command: "SELECT",
      mailbox: "INBOX",
      match: /UIDVALIDITY/i,
      times: 1,
      send: "* OK [UIDVALIDITY 999999] UIDs valid\r\n",
    });

    const cmdStart = t.commands.length;
    await t.backend.runWorker();
    const opCommands = t.commands.slice(cmdStart);
    expect(fakeValidity.hits).toBe(1);
    expect(opCommands.filter((c) => /^(?:UID )?STORE$/i.test(c.command))).toEqual([]);
    const [op] = await t.client.call("ops.list", {});
    expect(op).toMatchObject({ state: "queued", lastErrorI18n: { key: "errors.imap.identityUnavailable" } });
  });

  it("catches an equal-count INBOX swap (expunge + arrival) during a role-folder STATUS probe in the same pass", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const oldRow = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = 'INBOX-seed'")!;
    const [oldMsg] = t.ctl.listMessages("INBOX");
    const beforeCount = t.ctl.listMessages("INBOX").length;
    let swapped = false;
    let replacementUid = 0;

    // While probing STATUS Sent, expunge the existing INBOX message and deliver a replacement so EXISTS returns to its original count.
    t.server.script.add({
      on: "command",
      command: "STATUS",
      match: /Sent/i,
      times: 1,
      run: true,
      when: () => {
        if (!swapped) {
          swapped = true;
          t.ctl.expungeMessages("INBOX", [oldMsg!.uid]);
          replacementUid = t.ctl.addMessage("INBOX", {
            raw: raw("INBOX-swap-during-STATUS", { id: "inbox-swap-during-status@idle.example.test" }),
            internaldate: new Date(START),
            flags: [],
          }).uid;
        }
        return false;
      },
    });

    const pass = await t.capturePass();
    expect(swapped).toBe(true);
    expect(t.ctl.listMessages("INBOX")).toHaveLength(beforeCount);
    expect(pass.commands.some((c) => c.command === "UID FETCH")).toBe(true);

    const locs = t.backend.store.providerStore(t.account.id).locations;
    expect(await locs.of([oldRow.id])).toEqual([]);
    const replacement = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = 'INBOX-swap-during-STATUS'");
    expect(replacement).toBeDefined();
    expect(await locs.of([replacement!.id])).toEqual([expect.objectContaining({ mailbox: "INBOX", uid: replacementUid })]);
  });

  it("search() re-SELECTs a retained INBOX session so a UIDVALIDITY reset cannot suppress a reused UID", async () => {
    const olderDate = START - 400 * 86_400_000;
    let olderUid = 0;
    const t = await setup({
      seed: (ctl) => {
        olderUid = ctl.addMessage("INBOX", {
          raw: raw("Older-reused-UID-search", { id: "older-reused-search@idle.example.test", date: olderDate }),
          internaldate: new Date(olderDate),
          flags: [],
        }).uid;
      },
    });
    // Leave INBOX selected on the command session (older message is outside the 30-day window and not stored locally).
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
    expect(sqlDb(t.backend.store).get("SELECT id FROM messages WHERE subject = 'Older-reused-UID-search'")).toBeUndefined();

    // Simulate a previously stored location at the same UID under the old UIDVALIDITY before the reset.
    const oldUidValidity = t.ctl.getMailbox("INBOX").uidvalidity;
    const sentSeed = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = 'Sent-seed'")!;
    await t.backend.store.providerStore(t.account.id).locations.upsert(sentSeed.id, "INBOX", oldUidValidity, olderUid, []);

    // Without disconnecting the retained session, make a fresh SELECT INBOX report the new UIDVALIDITY.
    const fakeValidity = t.server.script.add({
      on: "response",
      command: "SELECT",
      mailbox: "INBOX",
      match: /UIDVALIDITY/i,
      times: 1,
      send: "* OK [UIDVALIDITY 999999] UIDs valid\r\n",
    });

    const provider = (await t.backend.provider(t.account.id))!;
    const result = await provider.search!({
      queries: [{ terms: ["Older-reused-UID-search"] }],
      before: START - 30 * 86_400_000,
      limit: 10,
      signal: new AbortController().signal,
    });

    expect(result.hits).toEqual([
      expect.objectContaining({
        id: "older-reused-search@idle.example.test",
        place: { mailbox: "INBOX", uidvalidity: 999999, uid: olderUid },
      }),
    ]);
    expect(fakeValidity.hits).toBe(1);
  });

  it("fetchHits() re-SELECTs a retained INBOX session so a UIDVALIDITY reset cannot store a reused UID under the old generation", async () => {
    const olderDate = START - 400 * 86_400_000;
    let olderUid = 0;
    const t = await setup({
      seed: (ctl) => {
        olderUid = ctl.addMessage("INBOX", {
          raw: raw("Wrong-reused-UID-fetch", { id: "wrong-reused-fetch@idle.example.test", date: olderDate }),
          internaldate: new Date(olderDate),
          flags: [],
        }).uid;
      },
    });
    // Leave INBOX selected on the command session (older message is outside the 30-day window and not stored locally).
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);
    expect(sqlDb(t.backend.store).get("SELECT id FROM messages WHERE subject = 'Wrong-reused-UID-fetch'")).toBeUndefined();

    const oldUidValidity = t.ctl.getMailbox("INBOX").uidvalidity;
    // Without disconnecting the retained session, make a fresh SELECT INBOX report the new UIDVALIDITY.
    const fakeValidity = t.server.script.add({
      on: "response",
      command: "SELECT",
      mailbox: "INBOX",
      match: /UIDVALIDITY/i,
      times: 1,
      send: "* OK [UIDVALIDITY 999999] UIDs valid\r\n",
    });

    const inserted: number[] = [];
    await t.backend.fetchHitsForAccount(
      t.account.id,
      [{ id: "original-old-hit@idle.example.test", date: olderDate, place: { mailbox: "INBOX", uidvalidity: oldUidValidity, uid: olderUid } }],
      new AbortController().signal,
      (ids) => inserted.push(...ids),
    );

    expect(inserted).toEqual([]);
    const wrong = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = 'Wrong-reused-UID-fetch'");
    expect(wrong).toBeUndefined();
    expect(fakeValidity.hits).toBe(1);
  });

  it("holds the INBOX lock across role-folder STATUS probes so an overlapping Archive operation cannot trigger CLIENTBUG", async () => {
    const t = await setup();
    const idle = await t.capturePass();
    expect(idle.commands.filter((c) => c.command === "UID FETCH")).toEqual([]);

    const archiveSeed = sqlDb(t.backend.store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE subject = 'Archive-seed'")!;
    await t.client.call("threads.act", { threadIds: [archiveSeed.thread_id], action: "markRead" });

    // Delay STATUS Sent while starting the worker so execute() attempts SELECT Archive mid-probe.
    let workerPromise: Promise<unknown> | null = null;
    const held = t.server.script.add({
      on: "command",
      command: "STATUS",
      match: /Sent/i,
      times: 1,
      run: true,
      delay: 80,
      when: () => {
        if (!workerPromise) workerPromise = t.backend.runWorker();
        return true;
      },
    });

    const cmdStart = t.commands.length;
    const respStart = t.responses.length;
    await t.backend.syncAccount(t.account.id);
    expect(held.hits).toBe(1);
    expect(workerPromise).not.toBeNull();
    await workerPromise;

    const passCommands = t.commands.slice(cmdStart);
    const passResponses = t.responses.slice(respStart);
    expect(passCommands.some((c) => c.command === "STATUS" && c.mailbox !== null && c.data.includes(c.mailbox))).toBe(false);
    expect(passResponses.some((r) => /CLIENTBUG/i.test(r))).toBe(false);
    expect(t.ctl.listMessages("Archive")[0]?.flags).toContain("\\Seen");

    // Next pass runs full because execute() overlapped the pass.
    const nextPass = await t.capturePass();
    expect(nextPass.commands.some((c) => c.command === "UID FETCH")).toBe(true);
  });
});
