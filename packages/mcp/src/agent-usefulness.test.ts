/**
 * Plan 299: what the evaluation with Claude Code and Codex found, each fixed through the MCP as an agent calls it: the
 * real backend (origin mcp, through the gate), a demo mailbox, an MCP client.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Backend, plaintextCipher, seedDemo } from "@terno/backend";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMcpServer } from "./server";
import { localTime, syncWords } from "./session";

let dir: string;
let backend: Backend;
let app: RpcClient;
let client: Client;
let accounts: { id: number; email: string }[];
const renderer = { clientId: "renderer", origin: "renderer" as const };

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const raw = r.content[0]!.text;
  let json: any = null;
  try {
    json = JSON.parse(raw);
  } catch {
    /* a sentence */
  }
  return { isError: Boolean(r.isError), json, raw };
}

const access = (level: "read" | "organize" | "send") => backend.server.invoke("settings.update", { agents: { enabled: true, access: level } }, renderer);

/** a new conversation (or a message of one), ingested as sync would */
async function ingest(o: Partial<Parameters<typeof msg>[0]> & { accountId: number }) {
  const now = Date.now();
  const m = msg({ date: now - 60_000, ...o });
  await backend.store.sync.ingest([m], { applyFilters: false, now, classifier: null });
  return sqlDb(backend.store).get<{ thread_id: number; id: number }>("SELECT thread_id, id FROM messages WHERE provider_msg_id = ?", m.providerMsgId)!;
}

beforeAll(async () => {
  dir = mkdtempSync(join("/tmp", "u299-"));
  backend = new Backend({ dbPath: join(dir, "u.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false });
  await seedDemo(backend.store, { threads: 300, accounts: 2 });
  await backend.start();
  await access("send");
  const [ours, theirs] = createMemoryTransportPair();
  backend.connect(theirs, { clientId: "mcp-299", origin: "mcp" });
  app = new RpcClient(ours);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(app).connect(a);
  client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  accounts = (await call("list_accounts")).json.accounts;
});

afterAll(async () => {
  app.close();
  await backend.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("plan 299: searching as agents do", () => {
  it("several searches asked at once are all answered (none supersedes another), each in compact JSON", async () => {
    const answers = await Promise.all(["factura", "reunión", "hola", "pago", "proyecto", "viaje"].map((query) => call("search_emails", { query, limit: 3 })));
    expect(answers.map((a) => a.isError)).toEqual(Array(6).fill(false));
    expect(answers[0]!.raw).not.toMatch(/\n/);
  });

  it("pages go on with a cursor until there's none; a page after a change says to search again", async () => {
    const first = await call("search_emails", { query: "factura", limit: 5, brief: true });
    expect(first.json.cursor).toEqual(expect.any(String));
    expect(first.json.results[0].snippet).toBeUndefined();
    const second = await call("search_emails", { query: "factura", limit: 5, cursor: first.json.cursor });
    const ids = (p: typeof first) => p.json.results.map((r: { threadId: number }) => r.threadId);
    expect(ids(second).length).toBeGreaterThan(0);
    expect(ids(second).some((id: number) => ids(first).includes(id))).toBe(false);
    const listed = await call("list_threads", { view: "all", limit: 5 });
    const next = await call("list_threads", { view: "all", limit: 5, cursor: listed.json.cursor });
    expect(ids({ ...next, json: { results: next.json.threads } }).some((id: number) => listed.json.threads.some((t: { threadId: number }) => t.threadId === id))).toBe(false);
    await ingest({ accountId: accounts[0]!.id, providerMsgId: "stale-1", subject: "factura nueva" });
    const stale = await call("search_emails", { query: "factura", limit: 5, cursor: first.json.cursor });
    expect(stale).toMatchObject({ isError: true, raw: expect.stringMatching(/mailbox changed.*from the top/) });
    expect((await call("search_emails", { query: "factura", cursor: "not-a-cursor" })).raw).toMatch(/isn't one Terno gave/);
  });

  it("words are whole words for agents, while the search box still finds what's being typed", async () => {
    const { thread_id } = await ingest({ accountId: accounts[0]!.id, providerMsgId: "words-1", subject: "Your sidestreetrides receipt" });
    expect((await call("search_emails", { query: "sidestreet" })).json.results.map((r: { threadId: number }) => r.threadId)).not.toContain(thread_id);
    expect((await call("search_emails", { query: "sidestreetrides" })).json.results.map((r: { threadId: number }) => r.threadId)).toContain(thread_id);
    const typed = await backend.server.invoke("threads.search", { query: "sidestreet", limit: 10 }, renderer);
    expect(typed.items.map((t) => t.id)).toContain(thread_id);
  });

  it("notes say how a query was read: a category that isn't there, OR, nothing at all", async () => {
    const { json } = await call("search_emails", { query: "category:newsletters" });
    expect(json.results).toEqual([]);
    expect(json.notes[0]).toMatch(/No category matches 'newsletters'.*the categories are/);
    expect((await call("search_emails", { query: "factura OR recibo" })).json.notes[0]).toMatch(/^OR isn't an operator/);
    expect((await call("search_emails", { query: "zzqxjvnothing" })).json.notes[0]).toMatch(/^Nothing matched/);
  });

  it("filters (unread, waiting…) and is:bulk reach agents", async () => {
    const unread = (await call("list_threads", { view: "all", filter: "unread", limit: 20 })).json.threads;
    expect(unread.length).toBeGreaterThan(0);
    expect(unread.every((t: { unread?: boolean }) => t.unread)).toBe(true);
    const { thread_id } = await ingest({ accountId: accounts[0]!.id, providerMsgId: "bulk-1", subject: "Weekly bulkletter", listId: "<weekly.example>" });
    expect((await call("search_emails", { query: "bulkletter is:bulk" })).json.results.map((r: { threadId: number }) => r.threadId)).toEqual([thread_id]);
    expect((await call("search_emails", { query: "bulkletter -is:bulk" })).json.results).toEqual([]);
  });

  it("summaries name the other party as with and leave out what's false; dates are the user's local time", async () => {
    const { json } = await call("list_threads", { view: "inbox", limit: 5 });
    for (const t of json.threads) {
      expect(t.with).toEqual(expect.any(String));
      expect(t.from).toBeUndefined();
      expect(t.link).toBeUndefined();
      expect(t.starred).not.toBe(false);
      expect(t.date).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    }
    const listed = (await call("list_accounts")).json;
    expect(listed).toMatchObject({ now: expect.stringMatching(/[+-]\d\d:\d\d$/), timeZone: expect.any(String) });
    expect(listed.accounts[0]).toMatchObject({ signatureNew: expect.any(Boolean), signatureReply: expect.any(Boolean), sync: expect.any(String) });
  });
});

describe("plan 299: reading", () => {
  it("reads several conversations at once, leaving a reply's quoted history out unless asked", async () => {
    const accountId = accounts[0]!.id;
    const first = await ingest({ accountId, providerMsgId: "q-1", providerThreadId: "quoted", subject: "Quoted thing", bodyText: "Can you send the plan by Friday?" });
    await ingest({ accountId, providerMsgId: "q-2", providerThreadId: "quoted", subject: "Re: Quoted thing", bodyText: "Yes, attached.\n\nOn Mon, Ana wrote:\n> Can you send the plan by Friday?" });
    const other = (await call("list_threads", { view: "inbox", limit: 5 })).json.threads.map((t: { threadId: number }) => t.threadId).find((id: number) => id !== first.thread_id);
    const { json } = await call("get_thread", { threadIds: [first.thread_id, other] });
    expect(json.threads.map((t: { threadId: number }) => t.threadId)).toEqual([first.thread_id, other]);
    const reply = json.threads[0].messages[1];
    expect(reply).toMatchObject({ body: "Yes, attached.", quotedLeftOut: true });
    expect(json.threads[0].messages[0].quotedLeftOut).toBeUndefined();
    const full = await call("get_thread", { threadId: first.thread_id, full: true });
    expect(full.json.messages[1].body).toContain("> Can you send the plan by Friday?");
  });

  it("says what needs the user, and that What matters is off rather than an empty list as if nothing did", async () => {
    const { json } = await call("needs_you");
    expect(json.items).toEqual([]);
    expect(json.notes[0]).toMatch(/What matters is off.*filter: waiting/);
  });

  it("says where an unsubscribe is (the user's click), never the sender's address, and only from a message it shows", async () => {
    const accountId = accounts[0]!.id;
    const one = await ingest({ accountId, providerMsgId: "unsub-1", subject: "Deals weekly", listId: "<deals.example>", unsubscribe: { oneClick: "https://deals.example/u?x=1", url: "https://deals.example/u?x=1" } });
    expect((await call("get_thread", { threadId: one.thread_id })).json.unsubscribe).toMatchObject({ how: expect.stringMatching(/^one click/), note: expect.stringMatching(/can't unsubscribe/) });
    // a page: Terno opens it on the user's click; the agent gets the message's Terno link, never the page
    const page = await ingest({ accountId, providerMsgId: "unsub-2", rfcMessageId: "<page.1@deals.example>", subject: "Deals monthly", listId: "<deals.example>", unsubscribe: { url: "https://deals.example/page?who=me" } });
    const { json } = await call("get_thread", { threadId: page.thread_id });
    expect(json.unsubscribe).toMatchObject({ how: expect.stringMatching(/web page/), link: "terno://message/page.1%40deals.example" });
    expect(JSON.stringify(json)).not.toContain("deals.example/page");
    // the offer's message in Trash, the conversation not: nothing about it
    await ingest({ accountId, providerMsgId: "unsub-3", providerThreadId: "unsub-mixed", subject: "Hello there", bodyText: "Just a note." });
    const mixed = await ingest({ accountId, providerMsgId: "unsub-4", providerThreadId: "unsub-mixed", subject: "Re: Hello there", listId: "<deals.example>", unsubscribe: { url: "https://deals.example/page?who=me" }, isTrash: true, inInbox: false });
    const hidden = (await call("get_thread", { threadId: mixed.thread_id })).json;
    expect(hidden.leftOut).toBeTruthy();
    expect(hidden.unsubscribe).toBeUndefined();
  });
});

describe("plan 299: drafts and sending", () => {
  it("a reply goes from its original's account without naming one; another account is refused", async () => {
    const theirs = await ingest({ accountId: accounts[1]!.id, providerMsgId: "reply-1", subject: "Question for you", from: { name: "Ana", email: "ana@x.test" } });
    const d = await call("create_draft", { to: [{ name: "Ana", email: "ana@x.test" }], subject: "Re: Question for you", body: "Yes.", inReplyToMessageId: theirs.id });
    expect(d.json).toMatchObject({ draftId: expect.any(Number), account: accounts[1]!.email, threadId: theirs.thread_id });
    const wrong = await call("create_draft", { account: accounts[0]!.email, to: [{ name: "Ana", email: "ana@x.test" }], subject: "Re", body: "Yes.", inReplyToMessageId: theirs.id });
    expect(wrong).toMatchObject({ isError: true, raw: expect.stringContaining(`in ${accounts[1]!.email}`) });
    expect((await call("create_draft", { to: [{ name: "", email: "a@x.test" }], subject: "x", body: "y" })).raw).toMatch(/Name the account/);
    expect((await call("create_draft", { account: "nobody@x.test", to: [{ name: "", email: "a@x.test" }], subject: "x", body: "y" })).raw).toMatch(/The accounts are/);
  });

  it("changes and deletes only its own drafts, and only while the user hasn't touched them", async () => {
    const made = (await call("create_draft", { account: accounts[0]!.email, to: [{ name: "", email: "b@x.test" }], subject: "Plan", body: "First go" })).json;
    expect((await call("list_drafts")).json.drafts.find((d: { draftId: number }) => d.draftId === made.draftId)).toMatchObject({ yours: true, firstLines: "First go" });
    const changed = (await call("update_draft", { draftId: made.draftId, account: accounts[0]!.email, to: [{ name: "", email: "b@x.test" }], subject: "Plan", body: "Second go" })).json;
    expect(changed).toMatchObject({ replaced: made.draftId, draftId: expect.any(Number) });
    const drafts = await backend.server.invoke("drafts.list", {}, renderer);
    expect(drafts.some((d) => d.id === made.draftId)).toBe(false);
    // the user edits it in Terno: it's theirs now
    const mine = drafts.find((d) => d.id === changed.draftId)!;
    await backend.server.invoke("drafts.save", { id: mine.id, generation: mine.generation, baseRevision: mine.revision, accountId: mine.accountId, to: mine.to, subject: mine.subject, bodyText: "The user's words" }, renderer);
    expect((await call("delete_draft", { draftId: changed.draftId })).raw).toMatch(/The user has changed this draft/);
    // a draft the user wrote isn't the agent's
    const users = (await backend.server.invoke("drafts.save", { accountId: accounts[0]!.id, to: [], subject: "Mine", bodyText: "private" }, renderer))!;
    expect((await call("delete_draft", { draftId: users.id })).raw).toMatch(/isn't one you made/);
    const gone = (await call("create_draft", { account: accounts[0]!.email, to: [{ name: "", email: "c@x.test" }], subject: "Bye", body: "x" })).json;
    expect((await call("delete_draft", { draftId: gone.draftId })).json).toEqual({ deleted: gone.draftId });
  });

  it("a send carries the account's signature, as the composer's does, and says where it went", async () => {
    // plan 351: the backend adds the account's own to an agent's send (plan 504: no other account's)
    await backend.server.invoke("signatures.save", { id: "g_luisacme", base: null, name: "Work", html: "<div>Luis</div><div>Acme</div>", text: "Luis\nAcme", forAccount: accounts[0]!.id }, renderer);
    expect((await call("list_accounts", {})).json.accounts.map((a: { signatureNew: boolean; signatureReply: boolean }) => [a.signatureNew, a.signatureReply])).toEqual(accounts.map((_, i) => [i === 0, i === 0]));
    const sent = await call("send_email", { account: accounts[0]!.id, to: [{ name: "Ana", email: "ana@x.test" }], subject: "Signed", body: "Hello.\n", userAskedToSend: "send Ana a hello" });
    expect(sent.json).toMatchObject({ sent: "queued", account: accounts[0]!.email, signatureAdded: true, threadId: expect.any(Number) });
    expect((await backend.store.threads.get(sent.json.threadId))!.messages.at(-1)!.bodyText).toBe("Hello.\n\n-- \nLuis\nAcme");
  });
});

describe("plan 299: organizing", () => {
  it("undoes only what this session did", async () => {
    const ids = (await call("list_threads", { view: "inbox", limit: 2 })).json.threads.map((t: { threadId: number }) => t.threadId);
    const done = (await call("update_threads", { threadIds: ids, action: "archive" })).json;
    expect(done).toMatchObject({ affected: 2, undoId: expect.any(Number), note: expect.stringMatching(/last 16/) });
    expect((await call("undo", { undoId: done.undoId })).json).toEqual({ restored: expect.any(Number) });
    expect((await call("list_threads", { view: "inbox", limit: 10 })).json.threads.map((t: { threadId: number }) => t.threadId)).toEqual(expect.arrayContaining(ids));
    expect((await call("undo", { undoId: done.undoId })).raw).toMatch(/isn't one update_threads gave/);
    const users = await backend.server.invoke("threads.act", { threadIds: [ids[0]], action: "star" }, renderer);
    expect((await call("undo", { undoId: users.undoId })).raw).toMatch(/only your own actions/);
    const filed = (await call("categorize", { threadIds: ids, categoryName: "Undoable" })).json;
    // (the second evaluation) a category's list is everywhere unless a view is named: an archived filing shows
    await call("update_threads", { threadIds: ids, action: "archive" });
    expect((await call("list_threads", { categoryId: filed.categoryId })).json.threads).toHaveLength(2);
    expect((await call("list_threads", { categoryId: filed.categoryId, view: "inbox" })).json.threads).toHaveLength(0);
    expect((await call("undo", { batchId: filed.batchId })).json).toEqual({ removed: 2 });
  });

  it("applies a filter it just made to the mail already there, and only its own", async () => {
    const accountId = accounts[0]!.id;
    const { thread_id } = await ingest({ accountId, providerMsgId: "rule-1", subject: "Ride receipt", from: { name: "Rides", email: "receipts@rides.example" } });
    await ingest({ accountId, providerMsgId: "rule-2", subject: "Older ride receipt", from: { name: "Rides", email: "receipts@rides.example" }, inInbox: false });
    // (the second evaluation) the dry run counts the Inbox among every match, not a sample's
    const dry = (await call("create_filter", { name: "Rides", rule: { match: "all", conditions: [{ field: "from", op: "equals", value: "receipts@rides.example" }], actions: [{ type: "archive" }] }, dryRun: true })).json;
    expect(dry).toMatchObject({ wouldMatch: 2, inInbox: 1 });
    const made = (await call("create_filter", { name: "Rides", rule: { match: "all", conditions: [{ field: "from", op: "equals", value: "receipts@rides.example" }], actions: [{ type: "archive" }] }, applyToExisting: true })).json;
    expect(made).toMatchObject({ filterId: expect.any(Number), applied: { affectedThreads: 1 } });
    expect((await backend.store.threads.get(thread_id))!.thread.inInbox).toBe(false);
    const users = await backend.server.invoke("filters.save", { name: "Mine", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "zzz" }], actions: [{ type: "star" }] } }, renderer);
    expect((await call("apply_filter", { filterId: users.id })).raw).toMatch(/isn't one you created/);
    // (Codex code review #2) the agent's own filter, changed by the user since, is theirs now
    const own = (await call("create_filter", { name: "Later", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "later-rule" }], actions: [{ type: "markRead" }] } })).json;
    await backend.server.invoke("filters.save", { id: own.filterId, name: "Later", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "later-rule" }], actions: [{ type: "trash" }] } }, renderer);
    expect((await call("apply_filter", { filterId: own.filterId })).raw).toMatch(/deleted or changed in Terno/);
  });

  it("a filing whose category went can't be undone (its batch id may be someone else's by then)", async () => {
    const ids = (await call("list_threads", { view: "inbox", limit: 1 })).json.threads.map((t: { threadId: number }) => t.threadId);
    const filed = (await call("categorize", { threadIds: ids, categoryName: "Shortlived" })).json;
    await backend.server.invoke("categories.delete", { id: filed.categoryId }, renderer);
    expect((await call("undo", { batchId: filed.batchId })).raw).toMatch(/category \('Shortlived'\) was deleted or renamed/);
  });
});

describe("plan 299: the session's words", () => {
  it("a moment in the user's zone, and an account's state in words", () => {
    expect(localTime(Date.UTC(2026, 0, 2, 3, 4, 5))).toMatch(/^2026-01-0\dT\d\d:04:05[+-]\d\d:\d\d$/);
    const base = { status: "idle" as const, syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: null };
    expect(syncWords(base, 0)).toBe("it hasn't been checked yet");
    expect(syncWords({ ...base, lastSyncAt: 0 }, 3 * 60_000)).toMatch(/^it was last checked 3 minutes ago/);
    expect(syncWords({ ...base, status: "error", lastError: "IMAP login failed" }, 0)).toBe("its last check failed: IMAP login failed");
    expect(syncWords({ ...base, authRequired: true }, 0)).toMatch(/sign in again/);
  });
});
