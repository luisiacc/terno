import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg, threadOf } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const NOW = new Date(2026, 10, 5, 12).getTime();
const ANA = { name: "Ana", email: "ana@acme.test" };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-drafts-list-"));
  const backend = new Backend({ dbPath: join(dir, "a.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, now: () => NOW });
  await backend.store.ready;
  const connect = (clientId: string, origin: "renderer" | "mcp" = "renderer") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId, origin });
    return new RpcClient(c);
  };
  const client = connect("renderer");
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: "me@terno.test", displayName: "Me", color: "brown", now: 0 });
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  let seq = 0;
  const db = sqlDb(backend.store);
  const put = async (providerThreadId?: string) => {
    const m = msg({ accountId: account.id, date: NOW - 3_600_000, from: ANA, to: [{ name: "Me", email: account.email }], subject: `Subject ${seq}`, bodyText: "Hello", providerMsgId: `m-${seq++}`, ...(providerThreadId ? { providerThreadId } : {}) });
    await backend.ingestSliced([m], true);
    const threadId = await threadOf(backend.store, m.providerMsgId!);
    const messageId = db.get<{ id: number }>("SELECT id FROM messages WHERE provider_msg_id = ?", m.providerMsgId!)!.id;
    return { threadId, messageId };
  };
  return { backend, client, connect, account, db, put };
}

describe("plan 562: drafts.list({ threadId })", () => {
  it("returns only unscheduled drafts for that thread, excludes scheduled/orphaned drafts, and reads in one snapshot without store.drafts.list() or store.scheduled.list()", async () => {
    const { backend, client, account, put } = await setup();
    const t1 = await put("t-1");
    const t1Second = await put("t-1");
    const t2 = await put("t-2");

    const active = (await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1.messageId, to: [ANA], cc: [], subject: "Re: 1", bodyText: "active" }))!;
    const scheduled = (await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1.messageId, to: [ANA], cc: [], subject: "Re: 1", bodyText: "scheduled" }))!;
    await client.call("compose.schedule", { accountId: account.id, to: [ANA], subject: scheduled.subject, bodyText: "scheduled", inReplyToMessageId: t1.messageId, draftId: scheduled.id, draftGeneration: scheduled.generation!, draftRevision: scheduled.revision, sendAt: NOW + 3_600_000 });
    await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1Second.messageId, to: [ANA], cc: [], subject: "Re: 1", bodyText: "orphan" });
    await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t2.threadId, inReplyToMessageId: t2.messageId, to: [ANA], cc: [], subject: "Re: 2", bodyText: "other thread" });
    await client.call("drafts.save", { accountId: account.id, mode: "new", to: [ANA], cc: [], subject: "Standalone", bodyText: "standalone" });

    // Deleting t1Second leaves t1 alive while making its reply draft an orphan.
    await backend.store.sync.remove([t1Second.messageId]);

    const listSpy = vi.spyOn(backend.store.drafts, "list");
    const listForThreadSpy = vi.spyOn(backend.store.drafts, "listForThread");
    const scheduledListSpy = vi.spyOn(backend.store.scheduled, "list");

    const scoped = await client.call("drafts.list", { threadId: t1.threadId });
    expect(scoped.map((d) => d.id)).toEqual([active.id]);
    expect(listSpy).toHaveBeenCalledTimes(0);
    expect(listForThreadSpy).toHaveBeenCalledWith(t1.threadId, { unscheduled: true });
    expect(scheduledListSpy).toHaveBeenCalledTimes(0);

    // Unscoped drafts.list({}) still returns all unscheduled drafts in one snapshot (active, orphaned-as-new, t2, standalone).
    const all = await client.call("drafts.list", {});
    expect(all.map((d) => d.id)).toHaveLength(4);
    expect(all.map((d) => d.id)).not.toContain(scheduled.id);
    expect(listSpy).toHaveBeenCalledWith({ unscheduled: true });
    expect(scheduledListSpy).toHaveBeenCalledTimes(0);

    listSpy.mockRestore();
    listForThreadSpy.mockRestore();
    scheduledListSpy.mockRestore();
  });

  it("enforces strict schema validation and strips dismissed checks for MCP callers (Codex review #6)", async () => {
    const { backend, client, connect, account, put } = await setup();
    const t1 = await put("t-mcp");
    await client.call("settings.update", { agents: { enabled: true, access: "read" } });
    const checks = { attachment: true as const };
    await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1.messageId, to: [ANA], cc: [], subject: "Re: 1", bodyText: "with checks", checks });

    // Strict schema rejects unknown keys and non-positive threadIds.
    await expect(client.call("drafts.list", { threadId: t1.threadId, extra: 1 } as never)).rejects.toThrow(/Unrecognized key/);
    await expect(client.call("drafts.list", { threadId: 0 })).rejects.toThrow();
    await expect(client.call("drafts.list", { threadId: -5 })).rejects.toThrow();

    // Renderer sees checks; MCP redacts checks on scoped drafts.list({ threadId }).
    const rendererDrafts = await client.call("drafts.list", { threadId: t1.threadId });
    expect(rendererDrafts).toHaveLength(1);
    expect(rendererDrafts[0]!.checks).toEqual(checks);

    const mcpClient = connect("mcp-agent", "mcp");
    const mcpDrafts = await mcpClient.call("drafts.list", { threadId: t1.threadId });
    expect(mcpDrafts).toHaveLength(1);
    expect(mcpDrafts[0]!.checks).toBeUndefined();
    expect(await backend.store.drafts.listForThread(t1.threadId)).toHaveLength(1);
  });

  it("never resurrects an already-sent scheduled draft or stale revision under concurrent send or edit (Codex review #1)", async () => {
    const { backend, client, account, put } = await setup();
    const t1 = await put("t-race");

    // Case 1: scheduled draft is sent right after drafts.list starts (atomic snapshot prevents resurrecting sent draft).
    const sched = (await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1.messageId, to: [ANA], cc: [], subject: "Re: race", bodyText: "will send" }))!;
    await client.call("compose.schedule", { accountId: account.id, to: [ANA], subject: sched.subject, bodyText: "will send", inReplyToMessageId: t1.messageId, draftId: sched.id, draftGeneration: sched.generation!, draftRevision: sched.revision, sendAt: NOW + 3_600_000 });

    const origListForThread = backend.store.drafts.listForThread.bind(backend.store.drafts);
    const sendSpy = vi.spyOn(backend.store.drafts, "listForThread").mockImplementationOnce(async (tid, opts) => {
      const rows = await origListForThread(tid, opts);
      // Simulate the scheduled send completing immediately after the store read.
      await backend.store.compose.queueSend({ accountId: account.id, to: [ANA], cc: [], bcc: [], subject: sched.subject, bodyText: "will send", draftId: sched.id, draftGeneration: sched.generation!, recordReply: false, now: NOW + 1 });
      return rows;
    });
    expect(await client.call("drafts.list", { threadId: t1.threadId })).toEqual([]);
    sendSpy.mockRestore();

    // Case 2: scheduled draft is edited (unscheduled with new revision) right after drafts.list starts (unscoped).
    const sched2 = (await client.call("drafts.save", { accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1.messageId, to: [ANA], cc: [], subject: "Re: race 2", bodyText: "v1" }))!;
    await client.call("compose.schedule", { accountId: account.id, to: [ANA], subject: sched2.subject, bodyText: "v1", inReplyToMessageId: t1.messageId, draftId: sched2.id, draftGeneration: sched2.generation!, draftRevision: sched2.revision, sendAt: NOW + 3_600_000 });

    const origList = backend.store.drafts.list.bind(backend.store.drafts);
    const editSpy = vi.spyOn(backend.store.drafts, "list").mockImplementationOnce(async (opts) => {
      const rows = await origList(opts);
      await backend.store.drafts.save({ id: sched2.id, generation: sched2.generation!, baseRevision: sched2.revision, accountId: account.id, mode: "reply", threadId: t1.threadId, inReplyToMessageId: t1.messageId, to: [ANA], cc: [], subject: "Re: race 2", bodyText: "v2" }, NOW + 2);
      return rows;
    });
    // Snapshot taken before the edit must not leak the scheduled v1 revision.
    expect(await client.call("drafts.list", {})).toEqual([]);
    editSpy.mockRestore();
    // Subsequent call sees the new v2 revision.
    expect((await client.call("drafts.list", { threadId: t1.threadId })).map((d) => d.bodyText)).toEqual(["v2"]);
  });

  it("reads and serializes only the opened thread's draft when 50 drafts exist", async () => {
    const { backend, client, account, db, put } = await setup();
    const body10k = "x".repeat(10 * 1024);
    const threads: { threadId: number; messageId: number }[] = [];
    for (let i = 0; i < 50; i++) {
      const t = await put();
      threads.push(t);
      await backend.store.drafts.save({
        accountId: account.id,
        mode: "reply",
        threadId: t.threadId,
        inReplyToMessageId: t.messageId,
        to: [ANA],
        cc: [],
        subject: `Re: Subject ${i}`,
        bodyText: body10k,
      }, NOW + i);
    }

    let sqlDraftRows = 0;
    const origAll = db.all.bind(db);
    const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...p) => {
      const rows = origAll(sql, ...p);
      if (sql.includes("FROM drafts d")) sqlDraftRows += rows.length;
      return rows;
    });

    const result = await client.call("drafts.list", { threadId: threads[0]!.threadId });
    allSpy.mockRestore();
    expect(sqlDraftRows).toBe(1);
    expect(result).toHaveLength(1);
    expect(result[0]!.threadId).toBe(threads[0]!.threadId);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(15 * 1024);
  });
});
