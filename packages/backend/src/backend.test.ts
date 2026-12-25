import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient, type Events } from "@terno/core/rpc";
import { claimReadyOps, createAccount, enqueueOp, getOp, type IncomingMessage, sqlDb } from "@terno/db";
import { ProviderAuthError, ProviderError, type MailProvider, type ProviderOp, type ProviderRegistry, type SyncSink } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const NOW = Date.UTC(2026, 9, 22, 12);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

interface ScriptedProvider extends MailProvider {
  executed: ProviderOp[];
  failNext: ProviderError | null;
  beforeExecute?: (op: ProviderOp) => void;
  /** a provider call that hasn't answered yet (a slow SMTP server) */
  gate?: Promise<void>;
  sink: SyncSink | null;
}

function scriptedRegistry() {
  const providers = new Map<number, ScriptedProvider>();
  const registry: ProviderRegistry = {
    create(ctx) {
      const p: ScriptedProvider = {
        executed: [],
        failNext: null,
        sink: null,
        async verify() {},
        async sync(sink) {
          p.sink = sink;
        },
        async execute(op) {
          p.beforeExecute?.(op);
          if (p.gate) await p.gate;
          if (p.failNext) {
            const e = p.failNext;
            p.failNext = null;
            throw e;
          }
          p.executed.push(op);
          if (op.kind === "send") return { providerMsgId: `srv-${op.id}` };
        },
        async close() {},
      };
      providers.set(ctx.account.id, p);
      return p;
    },
    async verifyImap(_config, password) {
      if (password !== "correct") throw new Error("AUTHENTICATIONFAILED");
    },
    async connectGmail() {
      throw new Error("not in tests");
    },
  };
  return { registry, providers };
}

async function setup(options: { dir?: string; now?: () => number } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), "terno-backend-"));
  const { registry, providers } = scriptedRegistry();
  const backend = new Backend({
    dbPath: join(dir, "terno.db"),
    version: "test",
    cipher: plaintextCipher,
    providers: registry,
    demoAi: true,
    now: options.now ?? (() => NOW),
    autoSync: false,
    sentCheckMs: 300,
  });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  const events: { name: keyof Events; payload: unknown }[] = [];
  for (const name of ["changed", "counts", "op"] as const) client.on(name, (payload) => events.push({ name, payload }));
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    if (!options.dir) rmSync(dir, { recursive: true, force: true });
  });
  const accountId = createAccount(sqlDb(backend.store), { kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", providerConfig: { senderName: "Luis" } }).id;
  return { backend, client, events, providers, accountId, dir };
}

let n = 0;
function incoming(accountId: number, over: Partial<IncomingMessage> = {}): IncomingMessage {
  n++;
  return {
    accountId,
    providerMsgId: `p${n}`,
    providerThreadId: null,
    rfcMessageId: `m${n}@x`,
    inReplyTo: null,
    references: [],
    from: { name: "Morning Brew", email: "crew@morningbrew.com" },
    to: [{ name: "Me", email: "me@example.com" }],
    cc: [],
    bcc: [],
    subject: `Brief ${n}`,
    date: NOW - n * 60_000,
    snippet: "",
    bodyText: "Markets today",
    bodyHtml: null,
    bodyState: "full",
    listId: "daily.morningbrew.com",
    isRead: false,
    isStarred: false,
    inInbox: true,
    isSent: false,
    isDraft: false,
    isTrash: false,
    isSpam: false,
    hasAttachments: false,
    size: 10,
    ...over,
  };
}

const tick = () => new Promise((r) => setImmediate(r));

describe("opening", () => {
  it("bootstrap's reads go together: one slow read holds up nothing beside it, and agents never read the owner", async () => {
    const { backend, client } = await setup();
    // the startup reads first (plan 211: the account gate reads the accounts): what's held below is bootstrap's own
    await backend.ready;
    const accounts = backend.store.accounts.list.bind(backend.store.accounts);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // released by the last read the snapshot makes: read after the accounts, this would never answer
    vi.spyOn(backend.store.accounts, "list").mockImplementationOnce(async () => { await held; return accounts(); });
    const owner = vi.spyOn(backend.store.owner, "get").mockImplementationOnce(async () => { release(); return null; });
    const boot = await client.call("app.bootstrap", {});
    expect(owner).toHaveBeenCalledTimes(1);
    expect(boot).toMatchObject({ owner: null, version: expect.any(String), filters: expect.any(Array), settings: expect.any(Object), counts: expect.any(Object) });
    expect(boot.accounts.length).toBeGreaterThan(0);
    expect(boot.accounts[0]!.syncState).toBeDefined();
    owner.mockClear();
    await backend.server.invoke("settings.update", { agents: { enabled: true, access: "read" } }, { clientId: "setup", origin: "dev" });
    const [agent, remote] = createMemoryTransportPair();
    backend.connect(remote, { clientId: "agent", origin: "mcp" });
    const mcp = new RpcClient(agent);
    expect((await mcp.call("app.bootstrap", {})).owner).toBeNull();
    expect(owner).not.toHaveBeenCalled();
    mcp.close();
  });
});

describe("local-first actions", () => {
  it("archive updates the inbox immediately, queues one op, and the worker settles it", async () => {
    const { backend, client, providers, accountId, events } = await setup();
    await backend.ingestSliced([incoming(accountId), incoming(accountId)]);
    const inbox = await client.call("threads.list", { view: "inbox" });
    expect(inbox.items).toHaveLength(2);
    await backend.provider(accountId);

    await client.call("threads.act", { threadIds: [inbox.items[0]!.id], action: "archive" });
    expect((await client.call("threads.list", { view: "inbox" })).items).toHaveLength(1);
    expect(providers.get(accountId)!.executed).toEqual([]); // provider not touched yet

    expect(await backend.runWorker()).toBe(1);
    const [op] = providers.get(accountId)!.executed;
    expect(op).toMatchObject({ kind: "archive", target: { messageIds: [expect.any(Number)] } });
    await tick();
    expect(events.some((e) => e.name === "changed")).toBe(true);
    expect(events.find((e) => e.name === "op")?.payload).toMatchObject({ state: "succeeded", kind: "archive" });
  });

  it("plan 195: live mail says which threads it came to (`arrived`); a first sync's or a backfill's ingestion doesn't", async () => {
    const { backend, events, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId, { providerMsgId: "old-1", rfcMessageId: "<old-1@x>" })]);
    await tick();
    const quiet = events.filter((e) => e.name === "changed").map((e) => e.payload as { arrived?: number[] });
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet.every((p) => p.arrived === undefined)).toBe(true);
    events.length = 0;
    await backend.ingestSliced([incoming(accountId, { providerMsgId: "new-1", rfcMessageId: "<new-1@x>" })], true, undefined, undefined, undefined, undefined, undefined, true);
    await tick();
    const live = events.filter((e) => e.name === "changed").map((e) => e.payload as { threadIds: number[]; arrived?: number[] });
    expect(live.some((p) => p.arrived?.length === 1 && p.threadIds.includes(p.arrived[0]!))).toBe(true);
  });

  it("plan 425: only a first sync's or a backfill's slices say `background`; live mail and the user's acts don't, nor a flush they share", async () => {
    const { backend, client, events, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId, { providerMsgId: "old-1", rfcMessageId: "<old-1@x>" })]);
    await tick();
    const download = events.filter((e) => e.name === "changed").map((e) => e.payload as { background?: true });
    expect(download.length).toBeGreaterThan(0);
    expect(download.every((p) => p.background === true)).toBe(true);
    events.length = 0;
    await backend.ingestSliced([incoming(accountId, { providerMsgId: "new-1", rfcMessageId: "<new-1@x>" })], true, undefined, undefined, undefined, undefined, undefined, true);
    await tick();
    const live = events.filter((e) => e.name === "changed").map((e) => e.payload as { background?: true });
    expect(live.length).toBeGreaterThan(0);
    expect(live.some((p) => p.background)).toBe(false);
    events.length = 0;
    const [first] = (await client.call("threads.list", { view: "inbox" })).items;
    await client.call("threads.act", { threadIds: [first!.id], action: "star" });
    await tick();
    const act = events.filter((e) => e.name === "changed").map((e) => e.payload as { background?: true });
    expect(act.length).toBeGreaterThan(0);
    expect(act.some((p) => p.background)).toBe(false);
    // a download's change and an act's in one flush: the act's, heard at once
    events.length = 0;
    backend.notifyChanged([1], true, [], true);
    backend.notifyChanged([2], true);
    await tick();
    const shared = events.filter((e) => e.name === "changed").map((e) => e.payload as { background?: true });
    expect(shared).toHaveLength(1);
    expect(shared[0]!.background).toBeUndefined();
  });

  it("plan 547: a download's bodies say `background` (a pass's, and older mail's a person asked for); one of live mail in its pass, one retried, or one opened, doesn't", async () => {
    const { backend, client, providers, events, accountId } = await setup();
    const bare = (id: string) => incoming(accountId, { providerMsgId: id, rfcMessageId: `<${id}@x>`, bodyText: null, bodyState: "none", listId: null });
    await backend.ingestSliced(["pass", "hit", "retried", "opened"].map(bare));
    await backend.syncAccount(accountId);
    const provider = providers.get(accountId)!;
    const sink = provider.sink!;
    await sink.ingest([bare("live")], { live: true });
    const message = (id: string) => sqlDb(backend.store).get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = ?", id)!;
    const heard = async (write: () => Promise<unknown>) => {
      await tick();
      events.length = 0;
      await write();
      await tick();
      return events.filter((e) => e.name === "changed").map((e) => e.payload as Events["changed"]);
    };
    expect(await heard(() => sink.setBody(message("pass").id, "Hello", null))).toEqual([{ threadIds: [message("pass").thread_id], views: false, background: true }]);
    expect(await heard(() => sink.setBody(message("live").id, "Hello", null))).toEqual([{ threadIds: [message("live").thread_id], views: false }]);
    provider.fetchHits = async (_hits, hitSink) => hitSink.setBody(message("hit").id, "Hello", null);
    expect(await heard(() => backend.fetchHitsForAccount(accountId, [], new AbortController().signal, () => {}))).toEqual([{ threadIds: [message("hit").thread_id], views: false, background: true }]);
    // asked for again from its repair: that pass is the person's (Codex code review 2)
    await backend.syncAccount(accountId, { locator: { kind: "imap", messageId: message("retried").id, mailbox: "INBOX", uid: 1, uidvalidity: 1 }, revision: 0, check() {} });
    expect(await heard(() => provider.sink!.setBody(message("retried").id, "Hello", null))).toEqual([{ threadIds: [message("retried").thread_id], views: false }]);
    const opened = message("opened");
    provider.readBody = async () => ({ parsed: { text: "Hello", html: null, attachments: [] } as never, release() {} });
    expect(await heard(() => client.call("reader.hydrate", { threadId: opened.thread_id, messageId: opened.id }))).toEqual([{ threadIds: [opened.thread_id], views: false }]);
  });

  it("plan 238: taking an account out of the all-accounts Inbox tells the lists and counts, and the total leaves it out", async () => {
    const { backend, client, accountId, events } = await setup();
    const other = createAccount(sqlDb(backend.store), { kind: "imap", email: "work@example.com", displayName: "Work", color: "teal", providerConfig: {} }).id;
    await backend.ingestSliced([incoming(accountId), incoming(other)]);
    expect((await client.call("counts.get", {})).inboxUnread).toBe(2);
    await tick();
    events.length = 0;
    expect(await client.call("accounts.update", { id: other, unified: false })).toMatchObject({ id: other, unified: false });
    await tick();
    expect(events.some((e) => e.name === "changed")).toBe(true);
    const counts = await client.call("counts.get", {});
    expect(counts.inboxUnread).toBe(1);
    expect(counts.inboxUnreadByAccount[other]).toBe(1);
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.accountId)).toEqual([accountId]);
  });

  it("retryable provider failures back off; non-retryable ones fail", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId)]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    await backend.provider(accountId);
    providers.get(accountId)!.failNext = new ProviderError("ETIMEDOUT", true);
    await client.call("threads.act", { threadIds: [t!.id], action: "star" });
    await backend.runWorker();
    const [info] = await client.call("ops.list", {});
    expect(info).toMatchObject({ state: "queued", attempts: 1, lastError: "ETIMEDOUT" });
  });
});

describe("sending", () => {
  it.each(["before commit", "after commit"] as const)("an accepted send is never submitted again when completion fails %s", async (failure) => {
    let now = NOW;
    const { backend, client, providers, accountId } = await setup({ now: () => now });
    await backend.provider(accountId);
    const complete = backend.store.ops.complete;
    vi.spyOn(backend.store.ops, "complete").mockImplementationOnce(async (...args) => {
      if (failure === "after commit") await complete(...args);
      throw new Error("storage completion unavailable");
    });
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    await backend.runWorker();
    const state = (await backend.store.ops.get(sent.opId))?.state;
    now += 3_600_000;
    await backend.runWorker();
    expect(providers.get(accountId)!.executed.filter((o) => o.kind === "send")).toHaveLength(1);
    expect(state).toBe(failure === "before commit" ? "unknown" : "succeeded");
  });

  it("an accepted send stays unknown when recording its ambiguous outcome fails once", async () => {
    let now = NOW;
    const { backend, client, providers, accountId, events } = await setup({ now: () => now });
    await backend.provider(accountId);
    const p = providers.get(accountId)!;
    p.execute = async (op) => {
      p.executed.push(op);
      throw new ProviderError("acceptance acknowledgement lost", false, true);
    };
    vi.spyOn(backend.store.ops, "markUnknown").mockRejectedValueOnce(new Error("storage unavailable"));
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    await backend.runWorker();
    now += 3_600_000;
    await backend.runWorker();
    expect(p.executed).toHaveLength(1);
    expect((await client.call("ops.list", {})).find((o) => o.id === sent.opId)?.state).toBe("unknown");
    await tick();
    expect(events.filter((e) => e.name === "op").map((e) => e.payload)).toContainEqual(expect.objectContaining({ id: sent.opId, state: "unknown" }));
  });

  it.each(["network", "authentication", "permanent"] as const)("a definitively unsubmitted send retains its %s outcome after a failed state write", async (failure) => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    providers.get(accountId)!.failNext = failure === "network" ? ProviderError.network("connection refused") : failure === "authentication" ? new ProviderAuthError("sign in") : new ProviderError("recipient refused", false);
    if (failure === "authentication") vi.spyOn(backend.store.ops, "awaitAuth").mockRejectedValueOnce(new Error("recording failed"));
    else vi.spyOn(backend.store.ops, "fail").mockRejectedValueOnce(new Error("recording failed"));
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    await backend.runWorker();
    expect((await backend.store.ops.get(sent.opId))?.state).toBe(failure === "permanent" ? "failed" : "queued");
    expect(await backend.store.ops.nextAttemptAt()).toBeNull();
    expect(providers.get(accountId)!.executed).toEqual([]);
    if (failure === "authentication") expect((await backend.store.accounts.get(accountId))?.syncState).toMatchObject({ authRequired: true, authScope: "send" });
  });

  it("a transaction rollback after submission cannot send again, including after reopening storage", async () => {
    let now = NOW;
    const first = await setup({ now: () => now });
    await first.backend.provider(first.accountId);
    const p = first.providers.get(first.accountId)!;
    let failCommit = false;
    sqlDb(first.backend.store).onBeforeCommit(() => {
      if (!failCommit) return;
      failCommit = false;
      throw new Error("commit failed");
    });
    p.beforeExecute = () => { failCommit = true; };
    const sent = await first.client.call("compose.send", { accountId: first.accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    await first.backend.runWorker();
    expect((await first.backend.store.ops.get(sent.opId))?.state).toBe("unknown");
    await first.backend.stop();
    const second = await setup({ dir: first.dir, now: () => now });
    await second.backend.provider(first.accountId);
    second.providers.get(first.accountId)!.executed = p.executed;
    now += 3_600_000;
    await second.backend.retryNow(first.accountId, "user");
    await second.backend.runWorker();
    expect(p.executed).toHaveLength(1);
    expect((await second.backend.store.ops.get(sent.opId))?.state).toBe("unknown");
  });

  it("quiesce waits until fallback recovery records the uncertain send", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    providers.get(accountId)!.failNext = new ProviderError("acknowledgement lost", false, true);
    let entered!: () => void;
    let release!: () => void;
    const fallback = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    cleanups.push(() => release());
    const markUnknown = backend.store.ops.markUnknown;
    vi.spyOn(backend.store.ops, "markUnknown").mockRejectedValueOnce(new Error("first write failed")).mockImplementationOnce(async (...args) => {
      entered();
      await gate;
      await markUnknown(...args);
    });
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    const worker = backend.runWorker();
    await fallback;
    let idle = false;
    const quiesce = backend.quiesce(5000).then((result) => { idle = true; return result; });
    await tick();
    expect(idle).toBe(false);
    release();
    await worker;
    expect(await quiesce).toBe("idle");
    expect((await backend.store.ops.get(sent.opId))?.state).toBe("unknown");
  });

  it("repeated recovery write failures leave a send noneligible and the rest of its batch still runs", async () => {
    let now = NOW;
    const { backend, client, providers, accountId } = await setup({ now: () => now });
    await backend.provider(accountId);
    vi.spyOn(backend.store.ops, "complete").mockRejectedValueOnce(new Error("completion failed"));
    vi.spyOn(backend.store.ops, "markUnknown").mockRejectedValueOnce(new Error("recording failed")).mockRejectedValueOnce(new Error("recovery failed"));
    const first = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    const second = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "next", bodyText: "hello" });
    await backend.runWorker();
    now += 3_600_000;
    await backend.runWorker();
    expect(providers.get(accountId)!.executed.map((op) => op.id)).toEqual([first.opId, second.opId]);
    expect((await backend.store.ops.get(second.opId))?.state).toBe("succeeded");
    expect((await backend.store.ops.get(first.opId))?.state).toBe("running");
    expect(await backend.store.ops.nextAttemptAt()).toBeNull();
  });

  it("retains the synchronous acceptance latch when the provider throws before returning a result", async () => {
    const { backend, client, providers, accountId } = await setup(); await backend.provider(accountId);
    let acknowledgements = 0;
    providers.get(accountId)!.beforeExecute = (op) => { op.submissionAccepted?.(); acknowledgements++; throw new Error("Synthetic post-acceptance result failure"); };
    const { opId } = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "Accepted once", bodyText: "Synthetic" });
    await backend.runWorker();
    expect((await backend.store.ops.get(opId))?.state).toBe("unknown");
    await expect(client.call("ops.resolveUnknown", { opId, resolution: "retry" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await backend.runWorker(); expect(acknowledgements).toBe(1);
  });

  it.each(["retry", "markSent"] as const)("a proven accepted send permits markSent but refuses whole-send %s after local completion failed", async (resolution) => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    vi.spyOn(backend.store.ops, "complete").mockRejectedValueOnce(new Error("completion failed"));
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "receiver@example.com" }], subject: "once", bodyText: "hello" });
    await backend.runWorker();
    if (resolution === "retry") await expect(client.call("ops.resolveUnknown", { opId: sent.opId, resolution })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    else await client.call("ops.resolveUnknown", { opId: sent.opId, resolution });
    await backend.runWorker();
    expect(providers.get(accountId)!.executed).toHaveLength(1);
    expect((await backend.store.ops.get(sent.opId))?.state).toBe(resolution === "retry" ? "unknown" : "succeeded");
    if (resolution === "markSent") await expect(client.call("ops.resolveUnknown", { opId: sent.opId, resolution })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("shows the reply in the thread instantly and adopts the provider id after sending", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId, { from: { name: "Ana", email: "ana@corp.io" }, listId: null })]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    const original = (await client.call("threads.get", { threadId: t!.id })).messages[0]!;
    await backend.provider(accountId);

    const sent = await client.call("compose.send", {
      accountId,
      to: [{ name: "Ana", email: "ana@corp.io" }],
      subject: "Re: hola",
      bodyText: "¡Gracias!",
      inReplyToMessageId: original.id,
    });
    expect(sent.threadId).toBe(t!.id);
    const thread = await client.call("threads.get", { threadId: t!.id });
    expect(thread.messages.map((m) => m.isSent)).toEqual([false, true]);
    expect(thread.messages[1]!.from).toEqual({ name: "Luis", email: "me@example.com" });

    await backend.runWorker();
    const payload = providers.get(accountId)!.executed[0]!.payload as { inReplyTo: string; references: string[] };
    expect(payload.inReplyTo).toBe(original.rfcMessageId);
    expect(payload.references).toContain(original.rfcMessageId);
    expect(sqlDb(backend.store).get("SELECT provider_msg_id FROM messages WHERE is_sent = 1")).toEqual({ provider_msg_id: `srv-${sent.opId}` });
  });

  it("a reply whose send fails for good puts the conversation back among those waiting, and the lists and counts are told (plan 17, Codex review 1, #6)", async () => {
    const { backend, client, providers, accountId, events } = await setup();
    await backend.ingestSliced([incoming(accountId, { from: { name: "Ana", email: "ana@corp.io" }, listId: null })]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    const original = (await client.call("threads.get", { threadId: t!.id })).messages[0]!;
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(1);
    await backend.provider(accountId);
    providers.get(accountId)!.failNext = new ProviderError("550 mailbox unavailable", false);
    await client.call("compose.send", { accountId, to: [{ name: "Ana", email: "ana@corp.io" }], subject: "Re: hola", bodyText: "¡Gracias!", inReplyToMessageId: original.id });
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(0);
    await tick();
    events.length = 0;
    await backend.runWorker();
    await tick();
    expect((await client.call("ops.list", {}))[0]).toMatchObject({ state: "failed" });
    expect(events.some((e) => e.name === "changed")).toBe(true);
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(1);
  });

  it("a send that runs out of attempts on network errors tells the lists and counts too (plan 17, Codex review 2, #6)", async () => {
    const { backend, client, providers, accountId, events } = await setup();
    await backend.ingestSliced([incoming(accountId, { from: { name: "Ana", email: "ana@corp.io" }, listId: null })]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    const original = (await client.call("threads.get", { threadId: t!.id })).messages[0]!;
    await backend.provider(accountId);
    const sent = await client.call("compose.send", { accountId, to: [{ name: "Ana", email: "ana@corp.io" }], subject: "Re: hola", bodyText: "¡Gracias!", inReplyToMessageId: original.id });
    // its last attempt: the server can't be reached once more
    sqlDb(backend.store).run("UPDATE ops SET attempts = 99 WHERE id = ?", sent.opId);
    providers.get(accountId)!.failNext = ProviderError.network("SMTP: connect ECONNREFUSED");
    await tick();
    events.length = 0;
    await backend.runWorker();
    await tick();
    expect((await client.call("ops.list", {})).find((o) => o.id === sent.opId)).toMatchObject({ state: "failed" });
    expect(events.some((e) => e.name === "changed")).toBe(true);
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(1);
  });

  it("adding an account wakes its rescan: without any mail to sync, the waiting count is known again (plan 17, Codex review 1, #7)", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId, { from: { name: "Ana", email: "ana@corp.io" }, listId: null })]);
    await backend.facts.idle();
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(1);
    await backend.store.accounts.create({ kind: "imap", email: "second@example.com", displayName: "Second", color: "brown", now: NOW });
    expect(await backend.store.facts.idle()).toBe(false);
    await backend.emitAccounts();
    await backend.facts.idle();
    expect(await backend.store.facts.idle()).toBe(true);
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(1);
  });

  it("discarding an unknown send leaves no empty thread behind", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    providers.get(accountId)!.failNext = new ProviderError("connection closed after DATA", false, true);
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "x@y.com" }], subject: "Solo", bodyText: "." });
    await backend.runWorker();
    await client.call("ops.resolveUnknown", { opId: sent.opId, resolution: "discard" });
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM threads")).toEqual({ c: 0 });
    expect((await client.call("threads.list", { view: "sent" })).items).toEqual([]);
  });

  it("an ambiguous send failure becomes unknown; discarding removes the optimistic copy", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    providers.get(accountId)!.failNext = new ProviderError("connection closed after DATA", false, true);
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "x@y.com" }], subject: "Hi", bodyText: "." });
    await backend.runWorker();
    expect(getOp(sqlDb(backend.store), sent.opId)!.state).toBe("unknown");
    await backend.runWorker();
    expect(providers.get(accountId)!.executed).toEqual([]); // never retried automatically
    await client.call("ops.resolveUnknown", { opId: sent.opId, resolution: "discard" });
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM messages")).toEqual({ c: 0 });
  });

  describe("plan 392: retrying an unknown send looks for it first", () => {
    async function unknownSend() {
      const t = await setup();
      await t.backend.provider(t.accountId);
      const p = t.providers.get(t.accountId)!;
      p.failNext = new ProviderError("connection closed after DATA", false, true);
      const sent = await t.client.call("compose.send", { accountId: t.accountId, to: [{ name: "", email: "x@y.com" }], subject: "Once", bodyText: "." });
      await t.backend.runWorker();
      expect(getOp(sqlDb(t.backend.store), sent.opId)!.state).toBe("unknown");
      const messageId = (JSON.parse(getOp(sqlDb(t.backend.store), sent.opId)!.payload_json) as { messageId: string }).messageId;
      return { ...t, p, opId: sent.opId, messageId };
    }

    it("a copy synced already marks it sent without asking the server or sending again", async () => {
      const { backend, client, p, accountId, opId, messageId } = await unknownSend();
      const asked = vi.fn(async () => false);
      p.sentMessage = asked;
      await backend.ingestSliced([incoming(accountId, { rfcMessageId: messageId, isSent: true, inInbox: false, isRead: true, from: { name: "Me", email: "me@example.com" } })]);
      expect(await client.call("ops.resolveUnknown", { opId, resolution: "retry" })).toEqual({ ok: true, sent: true });
      await backend.runWorker();
      expect(asked).not.toHaveBeenCalled();
      expect(p.executed).toEqual([]);
      expect(getOp(sqlDb(backend.store), opId)!.state).toBe("succeeded");
    });

    it("the server's copy marks it sent; none found sends it again", async () => {
      const found = await unknownSend();
      found.p.sentMessage = vi.fn(async (id: string) => id === found.messageId);
      expect(await found.client.call("ops.resolveUnknown", { opId: found.opId, resolution: "retry" })).toEqual({ ok: true, sent: true });
      await found.backend.runWorker();
      expect(found.p.executed).toEqual([]);
      expect(getOp(sqlDb(found.backend.store), found.opId)!.state).toBe("succeeded");

      const missing = await unknownSend();
      missing.p.sentMessage = vi.fn(async () => false);
      expect(await missing.client.call("ops.resolveUnknown", { opId: missing.opId, resolution: "retry" })).toEqual({ ok: true });
      await missing.backend.runWorker();
      expect(missing.p.executed.map((op) => op.id)).toEqual([missing.opId]);
    });

    it("a check that fails says so and leaves the send unknown, never sent twice", async () => {
      const { backend, client, p, opId } = await unknownSend();
      p.sentMessage = vi.fn(async () => { throw ProviderError.network("offline"); });
      await expect(client.call("ops.resolveUnknown", { opId, resolution: "retry" })).rejects.toMatchObject({ code: "UNAVAILABLE" });
      await backend.runWorker();
      expect(p.executed).toEqual([]);
      expect(getOp(sqlDb(backend.store), opId)!.state).toBe("unknown");
      // discard and markSent never ask
      await client.call("ops.resolveUnknown", { opId, resolution: "markSent" });
      expect(p.sentMessage).toHaveBeenCalledTimes(1);
    });

    it("a lookup past its time refuses the retry, and its late answer sends nothing (Codex code review #4)", async () => {
      const { backend, client, p, opId } = await unknownSend();
      let late!: (found: boolean) => void;
      // a provider that doesn't heed the signal
      p.sentMessage = () => new Promise<boolean>((r) => { late = r; });
      await expect(client.call("ops.resolveUnknown", { opId, resolution: "retry" })).rejects.toMatchObject({ code: "UNAVAILABLE" });
      late(false);
      await tick();
      await backend.runWorker();
      expect(p.executed).toEqual([]);
      expect(getOp(sqlDb(backend.store), opId)!.state).toBe("unknown");
    });

    it("the whole check is bounded: a provider that can't be made in time refuses the retry (round 2 #5)", async () => {
      const { backend, client, p, opId } = await unknownSend();
      p.sentMessage = async () => false;
      const made = vi.spyOn(backend, "provider").mockImplementation(() => new Promise(() => {}));
      await expect(client.call("ops.resolveUnknown", { opId, resolution: "retry" })).rejects.toMatchObject({ code: "UNAVAILABLE" });
      made.mockRestore();
      await backend.runWorker();
      expect(p.executed).toEqual([]);
      expect(getOp(sqlDb(backend.store), opId)!.state).toBe("unknown");
    });

    it("a copy synced while the server was asked marks it sent (Codex code review #3)", async () => {
      const { backend, client, p, accountId, opId, messageId } = await unknownSend();
      p.sentMessage = async () => {
        await backend.ingestSliced([incoming(accountId, { rfcMessageId: messageId, isSent: true, inInbox: false, isRead: true, from: { name: "Me", email: "me@example.com" } })]);
        return false;
      };
      expect(await client.call("ops.resolveUnknown", { opId, resolution: "retry" })).toEqual({ ok: true, sent: true });
      await backend.runWorker();
      expect(p.executed).toEqual([]);
    });
  });

  it("plan 392: a reply marks the conversation read up to the message it answers, through a flag op", async () => {
    const { backend, client, events, accountId } = await setup();
    await backend.provider(accountId);
    const from = { name: "Ana", email: "ana@corp.io" };
    await backend.ingestSliced([
      incoming(accountId, { rfcMessageId: "<r1@x>", subject: "Plans", from, listId: null, date: NOW - 3_000 }),
      incoming(accountId, { rfcMessageId: "<r2@x>", subject: "Re: Plans", inReplyTo: "<r1@x>", references: ["<r1@x>"], from, listId: null, date: NOW - 2_000 }),
      incoming(accountId, { rfcMessageId: "<r3@x>", subject: "Re: Plans", inReplyTo: "<r2@x>", references: ["<r1@x>", "<r2@x>"], from, listId: null, date: NOW - 1_000 }),
    ]);
    const row = (rfc: string) => sqlDb(backend.store).get<{ id: number; is_read: number }>("SELECT id, is_read FROM messages WHERE subject LIKE '%Plans' AND rfc_message_id IN (?, ?)", rfc, rfc.slice(1, -1))!;
    events.length = 0;
    await client.call("compose.send", { accountId, to: [from], subject: "Re: Plans", bodyText: "Yes", inReplyToMessageId: row("<r2@x>").id });
    expect(row("<r1@x>").is_read).toBe(1);
    expect(row("<r2@x>").is_read).toBe(1);
    expect(row("<r3@x>").is_read).toBe(0);
    expect(sqlDb(backend.store).all<{ kind: string }>("SELECT kind FROM ops WHERE kind = 'markRead'")).toHaveLength(1);
    await tick();
    expect(events.some((e) => e.name === "changed")).toBe(true);
  });

  it("plan 335: a code copied from its notification reads its conversation, unless newer mail came after it (Codex critique #10)", async () => {
    const { backend, accountId } = await setup();
    const code = (o: Partial<IncomingMessage> = {}) => incoming(accountId, { listId: null, from: { name: "GitHub", email: "noreply@github.com" }, subject: "Your sign-in code", bodyText: "Your code is 482913.", ...o });
    // a conversation's unread count, by one of its messages' subjects
    const unread = async (subject: string) => sqlDb(backend.store).get<{ n: number }>("SELECT t.unread_count n FROM threads t JOIN messages m ON m.thread_id = t.id WHERE m.subject = ?", subject)!.n > 0;
    const idOf = (subject: string) => sqlDb(backend.store).get<{ id: number }>("SELECT id FROM messages WHERE subject = ?", subject)!.id;

    await backend.ingestSliced([code({ rfcMessageId: "<a@x>" })]);
    await backend.codeCopied(idOf("Your sign-in code"));
    expect(await unread("Your sign-in code")).toBe(false);

    // a reply came after the code: copying the older code leaves it unread
    await backend.ingestSliced([code({ rfcMessageId: "<b@x>", subject: "Login code", date: NOW - 120_000 })]);
    await backend.ingestSliced([code({ rfcMessageId: "<c@x>", subject: "Re: Login code", inReplyTo: "<b@x>", references: ["<b@x>"], bodyText: "Did it work?", date: NOW - 60_000 })]);
    const thread = (subject: string) => sqlDb(backend.store).get<{ t: number }>("SELECT thread_id t FROM messages WHERE subject = ?", subject)!.t;
    expect(thread("Re: Login code")).toBe(thread("Login code"));
    await backend.codeCopied(idOf("Login code"));
    expect(await unread("Re: Login code")).toBe(true);
    // no such message, or none with a code: nothing, and nothing thrown
    await backend.codeCopied(999_999);
    await backend.codeCopied(idOf("Re: Login code"));
    expect(await unread("Re: Login code")).toBe(true);
  });

  it("an op superseded while its batch runs is skipped and the rest of the batch still runs", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId, { listId: null, from: { name: "A", email: "a@x.io" } })]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    await backend.provider(accountId);
    const p = providers.get(accountId)!;
    await client.call("threads.act", { threadIds: [t!.id], action: "markRead" });
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "b@y.com" }], subject: "s", bodyText: "t" });
    const markRead = sqlDb(backend.store).get<{ id: string }>("SELECT id FROM ops WHERE kind = 'markRead'")!.id;
    p.beforeExecute = (op) => {
      if (op.kind !== "markRead") return;
      // the user flips it back while the provider call is in flight, then the call fails
      enqueueOp(sqlDb(backend.store), { accountId, kind: "markUnread", target: { messageIds: op.target.messageIds! } });
      p.failNext = new ProviderError("ETIMEDOUT", true);
    };
    await backend.runWorker();
    expect(getOp(sqlDb(backend.store), markRead)).toBeNull(); // superseded, never retried
    expect(getOp(sqlDb(backend.store), sent.opId)!.state).toBe("succeeded"); // not stranded in running
  });

  it("a send interrupted by a crash is reported as unknown after restart, not resent", async () => {
    const first = await setup();
    sqlDb(first.backend.store).run("DELETE FROM accounts"); // keep this test's account list clean
    const accountId = createAccount(sqlDb(first.backend.store), { kind: "imap", email: "a@b.c", displayName: "A", color: "brown" }).id;
    enqueueOp(sqlDb(first.backend.store), { accountId, kind: "send", target: {}, payload: { subject: "x" } });
    claimReadyOps(sqlDb(first.backend.store)); // running when the process dies
    await first.backend.stop();
    const second = await setup({ dir: first.dir });
    const [op] = await second.client.call("ops.list", {});
    expect(op).toMatchObject({ kind: "send", state: "unknown" });
  });
});

describe("quitting and updating (quiesce)", () => {
  it("with nothing sending it is idle at once, and an op claimed afterwards goes back untouched", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId)]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    await backend.provider(accountId);
    await client.call("threads.act", { threadIds: [t!.id], action: "archive" });
    expect(await backend.quiesce(1000)).toBe("idle");
    // the worker claims nothing while draining
    expect(await backend.runWorker()).toBe(0);
    expect(providers.get(accountId)!.executed).toEqual([]);
    const [op] = await client.call("ops.list", {});
    expect(op).toMatchObject({ state: "queued", attempts: 0 });
    backend.resume();
    expect(await backend.runWorker()).toBe(1);
    expect(providers.get(accountId)!.executed.map((o) => o.kind)).toEqual(["archive"]);
  });

  it("waits for a send in flight to be recorded, then reports idle", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    const p = providers.get(accountId)!;
    let answer!: () => void;
    p.gate = new Promise((r) => (answer = r));
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "x@y.com" }], subject: "s", bodyText: "." });
    const worker = backend.runWorker();
    await new Promise((r) => setTimeout(r, 20));
    const quiet = backend.quiesce(5000);
    setTimeout(answer, 30);
    expect(await quiet).toBe("idle");
    // recorded before quiesce answered: the database can close now
    expect(getOp(sqlDb(backend.store), sent.opId)!.state).toBe("succeeded");
    await worker;
  });

  it("a send still in flight at the deadline is 'sending'; resume lets it finish and sendsIdle tells when", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.provider(accountId);
    const p = providers.get(accountId)!;
    let answer!: () => void;
    p.gate = new Promise((r) => (answer = r));
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "x@y.com" }], subject: "s", bodyText: "." });
    const worker = backend.runWorker();
    await new Promise((r) => setTimeout(r, 20));
    expect(await backend.quiesce(30)).toBe("sending");
    backend.resume();
    const idle = backend.sendsIdle();
    answer();
    await idle;
    expect(getOp(sqlDb(backend.store), sent.opId)!.state).toBe("succeeded");
    await worker;
  });

  it("a send claimed in the same batch but not started when quitting begins goes back to the queue, never 'unknown'", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId)]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    await backend.provider(accountId);
    const p = providers.get(accountId)!;
    let answer!: () => void;
    p.gate = new Promise((r) => (answer = r));
    await client.call("threads.act", { threadIds: [t!.id], action: "archive" });
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "x@y.com" }], subject: "s", bodyText: "." });
    const worker = backend.runWorker();
    await new Promise((r) => setTimeout(r, 20));
    // the archive is at its server; the send waits behind it in the batch
    const quiet = backend.quiesce(5000);
    answer();
    expect(await quiet).toBe("idle");
    await worker;
    expect(p.executed.map((o) => o.kind)).toEqual(["archive"]);
    expect(getOp(sqlDb(backend.store), sent.opId)).toMatchObject({ state: "queued", attempts: 0 });
  });

  it("a send waiting behind a slow op is back in the queue the moment quiesce answers, before that op ever finishes", async () => {
    const { backend, client, providers, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId)]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    await backend.provider(accountId);
    const p = providers.get(accountId)!;
    let answer!: () => void;
    p.gate = new Promise((r) => (answer = r));
    await client.call("threads.act", { threadIds: [t!.id], action: "archive" });
    const sent = await client.call("compose.send", { accountId, to: [{ name: "", email: "x@y.com" }], subject: "s", bodyText: "." });
    const worker = backend.runWorker();
    await new Promise((r) => setTimeout(r, 20));
    // the archive hangs at its server (a slow Gmail): nothing is sending, so quiesce answers at once
    expect(await backend.quiesce(5000)).toBe("idle");
    // and the send behind it is already safe: the database may close right now
    expect(getOp(sqlDb(backend.store), sent.opId)).toMatchObject({ state: "queued", attempts: 0 });
    answer();
    await worker;
    expect(p.executed.map((o) => o.kind)).toEqual(["archive"]);
  });
});

describe("categories.create", () => {
  it("keeps a new category's mail out of the Inbox unless asked; seeded ones are shown", async () => {
    const { backend, client } = await setup();
    expect((await backend.store.categories.list()).every((c) => c.showInInbox)).toBe(true);
    expect(await client.call("categories.create", { name: "Nueva", color: "violet" })).toMatchObject({ showInInbox: false });
    expect(await client.call("categories.create", { name: "Visible", color: "lime", showInInbox: true })).toMatchObject({ showInInbox: true });
    expect((await backend.store.categories.list()).filter((c) => !c.showInInbox).map((c) => c.name)).toEqual(["Nueva"]);
  });
});

describe("filters on incoming mail", () => {
  it("applies enabled filters once, and they are not learning signals", async () => {
    const { backend, client, accountId } = await setup();
    const cat = await client.call("categories.create", { name: "Lecturas", color: "violet" });
    await client.call("filters.save", {
      name: "Brew",
      enabled: true,
      source: "manual",
      rule: { match: "all", conditions: [{ field: "listId", op: "equals", value: "daily.morningbrew.com" }], actions: [{ type: "archive" }, { type: "addCategory", categoryId: cat.id }] },
    });
    await backend.ingestSliced([incoming(accountId), incoming(accountId), incoming(accountId, { listId: null, from: { name: "Ana", email: "ana@x.io" } })]);
    expect((await client.call("threads.list", { view: "inbox" })).items.map((t) => t.fromEmail)).toEqual(["ana@x.io"]);
    expect((await client.call("threads.list", { view: "all", categoryId: cat.id })).items).toHaveLength(2);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM user_actions")).toEqual({ c: 0 });
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM ops WHERE kind = 'archive'")).toEqual({ c: 1 }); // one op for both messages
    const [filter] = await client.call("filters.list", {});
    expect(filter!.hits).toBe(2);
  });

  it("re-evaluates body filters when a body arrives later", async () => {
    const { backend, client, accountId, providers } = await setup();
    await client.call("filters.save", {
      name: "Baja",
      enabled: true,
      source: "manual",
      rule: { match: "all", conditions: [{ field: "body", op: "contains", value: "darse de baja" }], actions: [{ type: "trash" }] },
    });
    await backend.ingestSliced([incoming(accountId, { bodyText: null, bodyState: "none", listId: null })]);
    expect((await client.call("threads.list", { view: "inbox" })).items).toHaveLength(1);
    await backend.syncAccount(accountId);
    const id = sqlDb(backend.store).get<{ id: number }>("SELECT id FROM messages")!.id;
    await providers.get(accountId)!.sink!.setBody(id, "Para darse de baja haz clic", null);
    expect((await client.call("threads.list", { view: "trash" })).items).toHaveLength(1);
    await providers.get(accountId)!.sink!.setBody(id, "Para darse de baja haz clic", null);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM ops WHERE kind = 'trash'")).toEqual({ c: 1 }); // applied once
  });

  it("plan 419 (Astra's code review 1): a body that brings a sign-in code moves its conversation out of Newsletters and tells the lists that lack it", async () => {
    const { backend, client, accountId, providers, events } = await setup();
    await backend.ingestSliced([incoming(accountId, { bodyText: null, bodyState: "none", subject: "Welcome" }), incoming(accountId, { bodyText: null, bodyState: "none", subject: "Tips" })]);
    const [code, tips] = (await client.call("threads.list", { view: "inbox", part: "newsletters" })).items.map((t) => t.id);
    expect(tips).toBeDefined();
    expect((await client.call("threads.list", { view: "inbox", part: "main" })).items).toEqual([]);
    await backend.syncAccount(accountId);
    const message = (threadId: number) => sqlDb(backend.store).get<{ id: number }>("SELECT id FROM messages WHERE thread_id = ?", threadId)!.id;
    const views = async (write: () => Promise<void>) => {
      await tick();
      events.length = 0;
      await write();
      await tick();
      return events.filter((e) => e.name === "changed").map((e) => (e.payload as Events["changed"]).views);
    };
    // Inbox, mounted without the conversation, must look again: the change names it, so it says the views changed
    expect(await views(() => providers.get(accountId)!.sink!.setBody(message(code!), "Please verify your email address by entering this code: 391372", null))).toContain(true);
    expect((await client.call("threads.list", { view: "inbox", part: "main" })).items.map((t) => t.id)).toEqual([code]);
    // a body that leaves its conversation where it was changes that conversation alone
    expect(await views(() => providers.get(accountId)!.sink!.setBody(message(tips!), "Five tips for your week", null))).toEqual([false]);
  });

  it("re-evaluates body filters when the body arrives through an upsert of the same message", async () => {
    const { backend, client, accountId } = await setup();
    await client.call("filters.save", {
      name: "Baja",
      enabled: true,
      source: "manual",
      rule: { match: "all", conditions: [{ field: "body", op: "contains", value: "darse de baja" }], actions: [{ type: "trash" }] },
    });
    const first = incoming(accountId, { bodyText: null, bodyState: "none", listId: null });
    await backend.ingestSliced([first]);
    await backend.ingestSliced([{ ...first, bodyText: "Para darse de baja", bodyState: "full" }]);
    expect((await client.call("threads.list", { view: "trash" })).items).toHaveLength(1);
  });

  it("a filter pointing at a deleted category doesn't block ingestion", async () => {
    const { backend, client, accountId } = await setup();
    const cat = await client.call("categories.create", { name: "Temp", color: "rose" });
    await client.call("filters.save", { name: "c", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "brief" }], actions: [{ type: "addCategory", categoryId: cat.id }] } });
    sqlDb(backend.store).run("PRAGMA foreign_keys = OFF");
    sqlDb(backend.store).run("DELETE FROM categories WHERE id = ?", cat.id);
    sqlDb(backend.store).run("PRAGMA foreign_keys = ON");
    await backend.ingestSliced([incoming(accountId)]);
    expect((await client.call("threads.list", { view: "inbox" })).items).toHaveLength(1);
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM filter_applications")).toEqual({ c: 0 }); // claim rolled back with the failed action
  });

  it("editing a filter while it's being bulk-applied leaves no stale claims", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 1500 }, () => incoming(accountId)));
    const rule = { match: "all" as const, conditions: [{ field: "fromDomain" as const, op: "equals" as const, value: "morningbrew.com" }], actions: [{ type: "markRead" as const }] };
    const f = await client.call("filters.save", { name: "r", enabled: true, source: "manual", rule });
    const applying = client.call("filters.apply", { id: f.id }).catch((e) => e);
    await new Promise((r) => setTimeout(r, 5));
    await client.call("filters.save", { id: f.id, name: "r", enabled: true, source: "manual", rule: { ...rule, actions: [{ type: "star" as const }] } });
    await applying;
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM filter_applications")).toEqual({ c: 0 });
  });

  it("previews and bulk-applies a filter to existing mail", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 30 }, () => incoming(accountId)));
    const rule = { match: "all" as const, conditions: [{ field: "fromDomain" as const, op: "equals" as const, value: "morningbrew.com" }], actions: [{ type: "markRead" as const }] };
    const preview = await client.call("filters.preview", { rule, limit: 5 });
    expect(preview.count).toBe(30);
    expect(preview.sample).toHaveLength(5);
    const f = await client.call("filters.save", { name: "read", enabled: true, source: "manual", rule });
    expect(await client.call("filters.apply", { id: f.id })).toEqual({ matchedMessages: 30, affectedThreads: 30 });
    expect(await client.call("filters.apply", { id: f.id })).toEqual({ matchedMessages: 0, affectedThreads: 0 });
    expect((await client.call("counts.get", {})).inboxUnread).toBe(0);
  });
});

describe("pattern and word filters (plan 89)", () => {
  it("applies in the background with progress, one apply per filter at a time", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 40 }, () => incoming(accountId)));
    const rule = { match: "all" as const, conditions: [{ field: "fromDomain" as const, op: "matches" as const, value: "^morning(brew)?\\.com$" }], actions: [{ type: "markRead" as const }] };
    const f = await client.call("filters.save", { name: "p", enabled: true, source: "manual", rule });
    const progress: { done: number; total: number }[] = [];
    client.on("bulkProgress", (p) => p.jobId === "job-p" && progress.push(p));
    const first = client.call("filters.apply", { id: f.id, jobId: "job-p" });
    // a second apply of the same filter while the first runs is refused, never queued
    await expect(client.call("filters.apply", { id: f.id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await first).toEqual({ matchedMessages: 40, affectedThreads: 40 });
    expect(progress.length).toBeGreaterThan(0);
    // released: it can run again (nothing left to do)
    expect(await client.call("filters.apply", { id: f.id })).toEqual({ matchedMessages: 0, affectedThreads: 0 });
  });

  it("a word filter fires at ingest on the subject, and its pattern can't stall the backend", async () => {
    const { backend, client, accountId } = await setup();
    await client.call("filters.save", { name: "w", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "text", op: "contains", value: "brief" }], actions: [{ type: "star" }] } });
    await client.call("filters.save", { name: "slow", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "matches", value: "(a|aa)+$" }], actions: [{ type: "markRead" }] } });
    const start = performance.now();
    await backend.ingestSliced([{ ...incoming(accountId), subject: `${"a".repeat(3000)}! Morning brief` }]);
    expect(performance.now() - start).toBeLessThan(2000);
    expect((await client.call("threads.list", { view: "inbox" })).items[0]).toMatchObject({ starred: true });
  });
});

describe("learned filters", () => {
  it("proposes a rule after repeated explicit archives and turns it into a filter", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 6 }, () => incoming(accountId)));
    const ids = (await client.call("threads.list", { view: "inbox" })).items.map((t) => t.id);
    for (const id of ids.slice(0, 5)) await client.call("threads.act", { threadIds: [id], action: "archive" });
    const [proposal] = await client.call("learning.proposals", {});
    expect(proposal).toMatchObject({ scope: "list", value: "daily.morningbrew.com", action: "archive", support: 5 });
    const filter = await client.call("learning.accept", { key: proposal!.key });
    // the backend has no language: without a name from the renderer it names the filter in English
    expect(filter).toMatchObject({ source: "learned", enabled: true, name: "Archive: daily.morningbrew.com" });
    expect(await client.call("learning.proposals", {})).toEqual([]);
  });

  it("says the offers may have changed when an explicit action is kept, even one that moves no count (plan 234)", async () => {
    const { backend, client, accountId } = await setup();
    const learned: unknown[] = [];
    client.on("learningChanged", (p) => learned.push(p));
    await backend.ingestSliced([incoming(accountId), incoming(accountId)]);
    const [a, b] = (await client.call("threads.list", { view: "inbox" })).items.map((t) => t.id);
    await client.call("threads.act", { threadIds: [a!, b!], action: "markRead" });
    await tick();
    expect(learned).toHaveLength(0); // not a learning signal
    const counts = await client.call("counts.get", {});
    // a read conversation archived: the numbers stay, the kept actions don't
    await client.call("threads.act", { threadIds: [a!], action: "archive" });
    await tick();
    expect(learned).toEqual([{}]);
    expect(await client.call("counts.get", {})).toEqual(counts);
    // only the user's own window teaches: a dev tool's action (which hears the event) says nothing
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "dev", origin: "dev" });
    const dev = new RpcClient(c);
    const heard: unknown[] = [];
    dev.on("learningChanged", (p) => heard.push(p));
    await dev.call("threads.act", { threadIds: [b!], action: "archive" });
    await tick();
    expect(learned).toHaveLength(1);
    expect(heard).toHaveLength(0);
  });

  it("a reply from the window is kept as a signal, and says so (plan 234)", async () => {
    const { backend, client, accountId } = await setup();
    let learned = 0;
    client.on("learningChanged", () => learned++);
    await backend.ingestSliced([incoming(accountId, { from: { name: "Ana", email: "ana@corp.io" }, listId: null })]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    const original = (await client.call("threads.get", { threadId: t!.id })).messages[0]!;
    await client.call("compose.send", { accountId, to: [{ name: "Ana", email: "ana@corp.io" }], subject: "Re: hola", bodyText: "¡Gracias!", inReplyToMessageId: original.id });
    await tick();
    expect(learned).toBe(1);
    // a new message (no reply) teaches nothing
    await client.call("compose.send", { accountId, to: [{ name: "Ana", email: "ana@corp.io" }], subject: "Hola", bodyText: "Otra cosa" });
    await tick();
    expect(learned).toBe(1);
  });

  it("an offer answered or a learned filter deleted says the offers changed too (plan 234)", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 6 }, () => incoming(accountId)));
    const ids = (await client.call("threads.list", { view: "inbox" })).items.map((t) => t.id);
    for (const id of ids.slice(0, 5)) await client.call("threads.act", { threadIds: [id], action: "archive" });
    let learned = 0;
    client.on("learningChanged", () => learned++);
    const [proposal] = await client.call("learning.proposals", {});
    const filter = await client.call("learning.accept", { key: proposal!.key });
    await tick();
    expect(learned).toBe(1);
    await client.call("filters.delete", { id: filter.id });
    await tick();
    expect(learned).toBe(2);
    expect(await client.call("learning.proposals", {})).toHaveLength(1);
    await client.call("learning.dismiss", { key: proposal!.key });
    await tick();
    expect(learned).toBe(3);
  });

  it("names the filter in the user's language when the renderer says how", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 6 }, () => incoming(accountId)));
    const ids = (await client.call("threads.list", { view: "inbox" })).items.map((t) => t.id);
    for (const id of ids.slice(0, 5)) await client.call("threads.act", { threadIds: [id], action: "archive" });
    const [proposal] = await client.call("learning.proposals", {});
    expect(await client.call("learning.accept", { key: proposal!.key, name: "Archivar: daily.morningbrew.com" })).toMatchObject({ name: "Archivar: daily.morningbrew.com" });
  });

  it("repeated or no-op actions don't manufacture support", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId)]);
    const [t] = (await client.call("threads.list", { view: "inbox" })).items;
    await client.call("threads.act", { threadIds: [t!.id, t!.id, t!.id, t!.id, t!.id], action: "archive" });
    await client.call("threads.act", { threadIds: [t!.id], action: "archive" }); // already archived
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM user_actions")).toEqual({ c: 1 });
  });

  it("ignores actions taken by agents (MCP)", async () => {
    const { backend, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 6 }, () => incoming(accountId)));
    await backend.server.invoke("settings.update", { agents: { enabled: true, access: "organize" } }, { clientId: "setup", origin: "dev" });
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "agent", origin: "mcp" });
    const agent = new RpcClient(c);
    const ids = (await agent.call("threads.list", { view: "inbox" })).items.map((t) => t.id);
    for (const id of ids) await agent.call("threads.act", { threadIds: [id], action: "archive" });
    expect(await agent.call("threads.list", { view: "inbox" })).toMatchObject({ items: [] });
    expect(sqlDb(backend.store).get("SELECT count(*) c FROM user_actions")).toEqual({ c: 0 });
  });
});

describe("search", () => {
  it("drops a superseded query from the same client (latest wins)", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId)]);
    const first = client.call("threads.search", { query: "mark" });
    const second = client.call("threads.search", { query: "markets" });
    await expect(first).rejects.toMatchObject({ code: "CANCELLED" });
    await expect(second).resolves.toMatchObject({ items: [expect.any(Object)], complete: true });
  });

  it("pages with the cursor it returns; a keyset-only cursor still pages; another query's or an outdated cursor is STALE", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced(Array.from({ length: 5 }, (_, i) => incoming(accountId, { subject: `Factura ${i}`, date: NOW - i * 1000 })));
    const first = await client.call("threads.search", { query: "factura", limit: 2 });
    expect(first.nextCursor).toMatchObject({ queryKey: expect.any(String), revision: { epoch: expect.any(String), seq: expect.any(Number) } });
    const second = await client.call("threads.search", { query: "factura", limit: 2, cursor: first.nextCursor! });
    const legacy = await client.call("threads.search", { query: "factura", limit: 2, cursor: { lastDate: first.nextCursor!.lastDate, id: first.nextCursor!.id } });
    expect(legacy.items.map((t) => t.id)).toEqual(second.items.map((t) => t.id));
    expect(second.items.map((t) => t.subject)).toEqual(["Factura 2", "Factura 3"]);
    await expect(client.call("threads.search", { query: "otra", limit: 2, cursor: first.nextCursor! })).rejects.toMatchObject({ code: "STALE" });
    // any commit between pages: the renderer must restart from the top
    await backend.ingestSliced([incoming(accountId, { subject: "Factura nueva", date: NOW })]);
    await expect(client.call("threads.search", { query: "factura", limit: 2, cursor: first.nextCursor! })).rejects.toMatchObject({ code: "STALE", details: { reason: "revision" } });
  });

  it("reports bodies still to download as an incomplete search", async () => {
    const { backend, client, accountId } = await setup();
    await backend.ingestSliced([incoming(accountId, { bodyState: "none", bodyText: null })]);
    expect(await client.call("threads.search", { query: "x" })).toMatchObject({ complete: false });
  });
});

describe("AI filters", () => {
  it("generates with the configured provider and explains when none is configured", async () => {
    const { client } = await setup();
    await expect(client.call("filters.generate", { prompt: "archiva lo de uber.com" })).rejects.toMatchObject({ code: "UNAVAILABLE" });
    await client.call("settings.update", { ai: { provider: "fake" } });
    const out = await client.call("filters.generate", { prompt: "archiva lo de uber.com" });
    expect(out.rule.conditions).toEqual([{ field: "fromDomain", op: "equals", value: "uber.com" }]);
  });
});

describe("accounts", () => {
  it("rejects bad IMAP credentials and stores secrets encrypted-at-rest for good ones", async () => {
    const { client, backend } = await setup();
    const base = {
      email: "hola@luiscordero.dev",
      displayName: "Freelance",
      imap: { host: "imap.fastmail.com", port: 993, secure: true, user: "hola@luiscordero.dev" },
      smtp: { host: "smtp.fastmail.com", port: 465, secure: true, user: "hola@luiscordero.dev" },
    };
    await expect(client.call("accounts.addImap", { ...base, password: "wrong" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const account = await client.call("accounts.addImap", { ...base, password: "correct" });
    expect(await backend.getSecret(`account:${account.id}:password`)).toBe("correct");
    // plan 237: the next color after the last account's (the fixture's brown)
    expect(account.color).toBe("violet");
    // never exposed through bootstrap
    expect(JSON.stringify(await client.call("app.bootstrap", {}))).not.toContain("correct");
  });

  it("two IMAP accounts given the same name show their full addresses", async () => {
    const { client } = await setup();
    const add = (email: string, displayName: string) => client.call("accounts.addImap", {
      email, displayName, password: "correct",
      imap: { host: "imap.example.test", port: 993, secure: true, user: email },
      smtp: { host: "smtp.example.test", port: 465, secure: true, user: email },
    });
    await add("luis@a.example", "Luis");
    await add("ana@a.example", "Ana");
    await add("luis@b.example", "luis");
    expect((await client.call("app.bootstrap", {})).accounts.map((a) => a.displayName)).toEqual(["Me", "luis@a.example", "Ana", "luis@b.example"]);
  });
});


describe("plan 400: sync.now with wait (the phone's pull to refresh, Astra's code review 2)", () => {
  it("answers once the pass it started has ended, not as it starts", async () => {
    const { backend, client, accountId, providers } = await setup();
    await backend.syncAccount(accountId);
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    providers.get(accountId)!.sync = async () => gate;
    let answered = false;
    const asked = client.call("sync.now", { reason: "user", wait: true }).then((r) => {
      answered = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(answered).toBe(false);
    release();
    expect(await asked).toEqual({ ok: true, failed: 0 });
  });

  it("an explicit refresh waits for paired decisions even when the mailbox is quiet", async () => {
    const { backend, client, accountId } = await setup();
    await backend.syncAccount(accountId);
    let release = () => {};
    const gate = new Promise<boolean>((done) => (release = () => done(true)));
    const pull = vi.fn(() => gate);
    vi.spyOn(backend.devices, "records").mockReturnValue({ pull } as unknown as NonNullable<ReturnType<typeof backend.devices.records>>);
    let answered = false;
    const asked = client.call("sync.now", { reason: "user", wait: true }).then((result) => { answered = true; return result; });
    await vi.waitFor(() => expect(pull).toHaveBeenCalled());
    expect(answered).toBe(false);
    release();
    expect(await asked).toEqual({ ok: true, failed: 0 });
    pull.mockResolvedValueOnce(false);
    expect(await client.call("sync.now", { reason: "user", wait: true })).toEqual({ ok: true, failed: 1 });
  });

  it("a paired decisions pull still pending at the refresh deadline counts as a failure", async () => {
    const { backend, accountId } = await setup();
    await backend.syncAccount(accountId);
    expect(await backend.passesEnded(null, new Promise(() => {}), 0)).toBe(1);
  });

  it("counts an account whose pass ended in an error", async () => {
    const { backend, client, accountId, providers } = await setup();
    await backend.syncAccount(accountId);
    providers.get(accountId)!.sync = async () => {
      throw new ProviderError("The server didn't answer", true);
    };
    const r = await client.call("sync.now", { reason: "user", wait: true });
    expect(r).toEqual({ ok: true, failed: 1 });
    // without wait, the answer is as before
    expect(await client.call("sync.now", { reason: "user" })).toEqual({ ok: true });
  });
});
