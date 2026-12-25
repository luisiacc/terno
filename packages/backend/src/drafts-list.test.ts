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
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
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
  return { backend, client, account, db, put };
}

describe("plan 562: drafts.list({ threadId })", () => {
  it("returns only unscheduled drafts for that thread, excludes scheduled/orphaned drafts, and never calls store.drafts.list()", async () => {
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

    const scoped = await client.call("drafts.list", { threadId: t1.threadId });
    expect(scoped.map((d) => d.id)).toEqual([active.id]);
    expect(listSpy).toHaveBeenCalledTimes(0);
    expect(listForThreadSpy).toHaveBeenCalledWith(t1.threadId);

    // Unscoped drafts.list({}) still returns all unscheduled drafts (active, orphaned-as-new, t2, standalone).
    const all = await client.call("drafts.list", {});
    expect(all.map((d) => d.id)).toHaveLength(4);
    expect(all.map((d) => d.id)).not.toContain(scheduled.id);
    expect(listSpy).toHaveBeenCalledTimes(1);

    listSpy.mockRestore();
    listForThreadSpy.mockRestore();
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
