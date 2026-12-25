/**
 * Plan 419 on the backend: a tab across accounts resolved to the accounts that separate it, the senders out of Newsletters
 * passed at read (Not a newsletter and its Undo move conversations at once, with the events the phone listens to), the
 * pills' counts, select-all in a part, and Not a newsletter by conversation naming the classified sender.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg, threadOf } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const NOW = Date.UTC(2026, 11, 11, 12);
const DAY = 86_400_000;
const PROMO = ["INBOX", "UNREAD", "CATEGORY_PROMOTIONS"];
const LIST = { listId: "<weekly.shop.com>" };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-parts-"));
  const backend = new Backend({ dbPath: join(dir, "p.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, now: () => NOW });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const create = async (kind: "gmail" | "imap", email: string) => (await backend.store.accounts.create({ kind, email, displayName: email, color: "brown", now: 0 })).account.id;
  const gmail = await create("gmail", "a@terno.test");
  const flat = await create("gmail", "b@terno.test");
  const imap = await create("imap", "c@terno.test");
  await backend.store.accounts.update(flat, { separateTabs: false });
  let at = NOW - 20 * DAY;
  const thread = async (pid: string, over: Partial<Parameters<typeof msg>[0]> = {}) => {
    at += DAY;
    await backend.store.sync.ingest([msg({ accountId: gmail, providerMsgId: pid, date: at, ...over })], { applyFilters: true, now: NOW, classifier: null });
    return threadOf(backend.store, pid);
  };
  const t = {
    news: await thread("news", { from: { name: "Shop", email: "News+Weekly@Shop.com" }, ...LIST }),
    other: await thread("other", { accountId: imap, from: { name: "Paper", email: "digest@paper.com" }, ...LIST }),
    person: await thread("person", { from: { name: "Ana", email: "ana@friends.com" } }),
    promo: await thread("promo", { from: { name: "", email: "deals@shop.com" }, gmailLabels: PROMO }),
    flatPromo: await thread("flatPromo", { accountId: flat, from: { name: "", email: "offers@mall.com" }, gmailLabels: PROMO, ...LIST }),
  };
  return { backend, client, gmail, flat, imap, t, thread };
}

const ids = (r: { items: { id: number }[] }) => r.items.map((x) => x.id);

describe("the Inbox's parts on the backend (plan 419)", () => {
  it("a tab without its account is every account's that separates it, in the list and select-all; one account's is checked as before", async () => {
    const { client, gmail, flat, imap, t } = await setup();
    expect(ids(await client.call("threads.list", { view: "inbox", tab: "promotions", limit: 10 }))).toEqual([t.promo]);
    expect(ids(await client.call("threads.list", { view: "inbox", tab: "promotions", accounts: [flat, imap], limit: 10 }))).toEqual([]);
    expect(ids(await client.call("threads.list", { view: "inbox", tab: "promotions", accounts: [gmail, flat], limit: 10 }))).toEqual([t.promo]);
    expect(await client.call("threads.scopeCount", { scope: { kind: "view", view: "inbox", tab: "promotions" } })).toEqual({ count: 1, capped: false });
    // the account that doesn't separate keeps its Promotion in its Inbox
    expect(ids(await client.call("threads.list", { view: "inbox", part: "main", accountId: flat, limit: 10 }))).toEqual([]);
    expect(ids(await client.call("threads.list", { view: "inbox", accountId: flat, limit: 10 }))).toEqual([t.flatPromo]);
    await expect(client.call("threads.list", { view: "inbox", accountId: imap, tab: "promotions", limit: 10 })).rejects.toMatchObject({ code: "BAD_REQUEST", i18n: { key: "errors.tab.notThisAccount" } });
  });

  it("the pills' counts, with Promotions only where an account separates it", async () => {
    const { client, gmail, flat, imap } = await setup();
    expect(await client.call("counts.inboxParts", {})).toEqual({ main: 1, newsletters: 3, promotions: 1, all: 5, promotionsShown: true });
    expect(await client.call("counts.inboxParts", { accountId: flat })).toEqual({ main: 0, newsletters: 1, promotions: 0, all: 1, promotionsShown: false });
    expect(await client.call("counts.inboxParts", { accounts: [gmail, imap] })).toEqual({ main: 1, newsletters: 2, promotions: 1, all: 4, promotionsShown: true });
    expect(await client.call("counts.inboxParts", { accounts: [] })).toEqual({ main: 0, newsletters: 0, promotions: 0, all: 0, promotionsShown: false });
    // Astra's code review 9: an account outside the space named reaches nothing, Promotions included
    expect(await client.call("counts.inboxParts", { accountId: gmail, accounts: [imap] })).toEqual({ main: 0, newsletters: 0, promotions: 0, all: 0, promotionsShown: false });
    expect(await client.call("counts.inboxParts", { accountId: gmail, accounts: [gmail, imap] })).toEqual(await client.call("counts.inboxParts", { accountId: gmail }));
  });

  it("Astra's code review 9: a list, a count or select-all for an account outside the space named reaches nothing", async () => {
    const { client, gmail, imap } = await setup();
    for (const where of [{ tab: "promotions" as const }, { part: "newsletters" as const }, { part: "main" as const }, { part: "all" as const }]) {
      expect(ids(await client.call("threads.list", { view: "inbox", accountId: gmail, accounts: [imap], limit: 10, ...where }))).toEqual([]);
      expect(await client.call("threads.scopeCount", { scope: { kind: "view", view: "inbox", accountId: gmail, accounts: [imap], ...where } })).toEqual({ count: 0, capped: false });
    }
    // an account that has no such tab, outside the space: nothing to refuse, nothing reached
    expect(ids(await client.call("threads.list", { view: "inbox", accountId: imap, accounts: [gmail], tab: "promotions", limit: 10 }))).toEqual([]);
  });

  it("Not a newsletter by conversation names its sender; the conversation moves at once, with events, and back on Undo", async () => {
    const { client, t } = await setup();
    const heard: string[] = [];
    client.on("changed", () => void heard.push("changed"));
    client.on("counts", () => void heard.push("counts"));
    const news = async () => ids(await client.call("threads.list", { view: "inbox", part: "newsletters", limit: 10 }));
    expect(await news()).toContain(t.news);
    const r = await client.call("today.notNewsletterThreads", { threadIds: [t.news, t.person] });
    expect(r.added.map((e) => [e.email, e.name])).toEqual([["news+weekly@shop.com", "Shop"]]);
    expect(await news()).not.toContain(t.news);
    expect(ids(await client.call("threads.list", { view: "inbox", part: "main", limit: 10 }))).toContain(t.news);
    expect((await client.call("counts.inboxParts", {})).newsletters).toBe(2);
    await vi.waitFor(() => expect(heard).toEqual(expect.arrayContaining(["changed", "counts"])));
    // none that's a newsletter: nothing added
    expect(await client.call("today.notNewsletterThreads", { threadIds: [t.person] })).toEqual({ added: [], evicted: [] });
    heard.length = 0;
    await client.call("today.notNewslettersUndo", { remove: r.added.map((e) => ({ email: e.email, id: e.id })), restore: r.evicted });
    expect(await news()).toContain(t.news);
    await vi.waitFor(() => expect(heard).toEqual(expect.arrayContaining(["changed", "counts"])));
  });

  it("plan 439: a newsletter in Promotions is in Newsletters, not the Promotions pill, until it's not a newsletter", async () => {
    const { backend, client, gmail, t } = await setup();
    await backend.store.sync.ingest([msg({ accountId: gmail, providerMsgId: "promoNews", date: NOW - DAY / 2, from: { name: "Hunter", email: "contact@mail.hunter.test" }, gmailLabels: PROMO, ...LIST })], { applyFilters: true, now: NOW, classifier: null });
    const promoNews = await threadOf(backend.store, "promoNews");
    const pill = { view: "inbox" as const, tab: "promotions" as const, part: "main" as const };
    expect(ids(await client.call("threads.list", { view: "inbox", part: "newsletters", limit: 10 }))).toContain(promoNews);
    expect(ids(await client.call("threads.list", { ...pill, limit: 10 }))).toEqual([t.promo]);
    expect(await client.call("threads.scopeCount", { scope: { kind: "view", ...pill } })).toEqual({ count: 1, capped: false });
    expect(await client.call("counts.inboxParts", {})).toEqual({ main: 1, newsletters: 4, promotions: 1, all: 6, promotionsShown: true });
    // the desktop's tab is unchanged
    expect(ids(await client.call("threads.list", { view: "inbox", tab: "promotions", limit: 10 }))).toEqual([promoNews, t.promo]);
    // Not a newsletter: back in Promotions
    const r = await client.call("today.notNewsletterThreads", { threadIds: [promoNews] });
    expect(ids(await client.call("threads.list", { ...pill, limit: 10 }))).toEqual([promoNews, t.promo]);
    expect(await client.call("counts.inboxParts", {})).toEqual({ main: 1, newsletters: 3, promotions: 2, all: 6, promotionsShown: true });
    await client.call("today.notNewslettersUndo", { remove: r.added.map((e) => ({ email: e.email, id: e.id })), restore: r.evicted });
    // select all in the pill archives its own rows, never the newsletters beside them
    await client.call("threads.actScope", { scope: { kind: "view", ...pill, filter: "unread" }, action: "archive" });
    expect(ids(await client.call("threads.list", { ...pill, limit: 10 }))).toEqual([]);
    expect(ids(await client.call("threads.list", { view: "inbox", part: "newsletters", limit: 10 }))).toContain(promoNews);
    expect(ids(await client.call("threads.list", { view: "inbox", part: "main", limit: 10 }))).toEqual([t.person]);
  });

  it("plan 440: one message reads as a newsletter by what it is (archived, starred, in Social), not once its sender is kept out or it has a reply", async () => {
    const { backend, client, gmail, t, thread } = await setup();
    const reads = async (id: number) => (await client.call("threads.get", { threadId: id })).newsletter;
    expect(await reads(t.news)).toBe(true);
    expect(await reads(t.other)).toBe(true);
    expect(await reads(t.person)).toBe(false);
    expect(await reads(t.promo)).toBe(false);
    await client.call("threads.act", { threadIds: [t.other], action: "archive" });
    await client.call("threads.act", { threadIds: [t.news], action: "star" });
    expect(await reads(t.other)).toBe(true);
    expect(await reads(t.news)).toBe(true);
    // Gmail's Social tab is where it is, before an archive and after (Codex's critique, 2)
    const social = await thread("social", { from: { name: "Club", email: "digest@club.com" }, gmailLabels: ["INBOX", "CATEGORY_SOCIAL"], ...LIST });
    expect(await reads(social)).toBe(true);
    await client.call("threads.act", { threadIds: [social], action: "archive" });
    expect(await reads(social)).toBe(true);
    // its sender kept out (Not a newsletter): not one, until the Undo
    const r = await client.call("today.notNewsletterThreads", { threadIds: [t.news] });
    expect(await reads(t.news)).toBe(false);
    await client.call("today.notNewslettersUndo", { remove: r.added.map((e) => ({ email: e.email, id: e.id })), restore: r.evicted });
    expect(await reads(t.news)).toBe(true);
    // a sender always shown in What matters is kept out of Newsletters too, until they aren't (Astra's code review, 9)
    await client.call("today.showSender", { email: "News+Weekly@Shop.com", name: "Shop" });
    expect(await reads(t.news)).toBe(false);
    await client.call("today.stopShowingSender", { email: "News+Weekly@Shop.com" });
    expect(await reads(t.news)).toBe(true);
    // a second message in it (your reply): a conversation, read as one
    const first = (await backend.store.threads.get(t.news))!.messages[0]!;
    await backend.store.sync.ingest([msg({ accountId: gmail, providerMsgId: "news-reply", date: NOW, inReplyTo: first.rfcMessageId, references: [first.rfcMessageId!], subject: `Re: ${first.subject}`, from: { name: "A", email: "a@terno.test" }, isSent: true, inInbox: false })], { applyFilters: true, now: NOW, classifier: null });
    const after = await client.call("threads.get", { threadId: t.news });
    expect(after.messages).toHaveLength(2);
    expect(after.newsletter).toBe(false);
  });

  it("select all in Newsletters acts on them alone, the senders named left out", async () => {
    const { client, t } = await setup();
    await client.call("today.notNewsletterThreads", { threadIds: [t.other] });
    const scope = { kind: "view" as const, view: "inbox" as const, part: "newsletters" as const };
    expect(await client.call("threads.scopeCount", { scope })).toEqual({ count: 2, capped: false });
    await client.call("threads.actScope", { scope, action: "archive" });
    expect(ids(await client.call("threads.list", { view: "inbox", part: "newsletters", limit: 10 }))).toEqual([]);
    expect(ids(await client.call("threads.list", { view: "inbox", part: "main", limit: 10 }))).toEqual([t.person, t.other]);
  });

  it("plan 561: threads.get reads newsletterFrom without calling newsletterSenders, never leaks it on RPC, and preserves edge cases", async () => {
    const { backend, client, gmail, t } = await setup();
    // Finish one-time backend startup before counting SQL statements
    await client.call("threads.list", { view: "inbox", limit: 10 });
    const db = sqlDb(backend.store);
    const nsSpy = vi.spyOn(backend.store.threads, "newsletterSenders");

    const countQueries = async <T,>(fn: () => Promise<T>): Promise<{ result: T; sqls: string[] }> => {
      const sqls: string[] = [];
      const origGet = db.get.bind(db);
      const origAll = db.all.bind(db);
      const origRun = db.run.bind(db);
      const origExec = db.exec.bind(db);
      const getSpy = vi.spyOn(db, "get").mockImplementation((sql, ...a) => { sqls.push(sql); return origGet(sql, ...a); });
      const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...a) => { sqls.push(sql); return origAll(sql, ...a); });
      const runSpy = vi.spyOn(db, "run").mockImplementation((sql, ...a) => { sqls.push(sql); return origRun(sql, ...a); });
      const execSpy = vi.spyOn(db, "exec").mockImplementation((sql) => { sqls.push(sql); return origExec(sql); });
      try {
        return { result: await fn(), sqls };
      } finally {
        getSpy.mockRestore();
        allSpy.mockRestore();
        runSpy.mockRestore();
        execSpy.mockRestore();
      }
    };

    try {
      // 1-message non-newsletter (uncached & cached): 0 newsletterSenders calls, no extra threads/messages re-query, no leaked newsletterFrom
      const nonNews = await countQueries(() => client.call("threads.get", { threadId: t.person }));
      expect(nonNews.result.newsletter).toBe(false);
      expect("newsletterFrom" in nonNews.result).toBe(false);
      expect(nsSpy).toHaveBeenCalledTimes(0);
      expect(nonNews.sqls.some((s) => s.includes("newsletter_from AS key"))).toBe(false);
      expect(nonNews.sqls.some((s) => s.includes("FROM shown_senders"))).toBe(false);
      const nonNewsCached = await countQueries(() => client.call("threads.get", { threadId: t.person }));
      expect(nonNewsCached.result.newsletter).toBe(false);
      expect(nonNewsCached.sqls.length).toBeLessThan(nonNews.sqls.length);
      expect(nsSpy).toHaveBeenCalledTimes(0);

      // 1-message newsletter (uncached & cached): 0 newsletterSenders calls, no messages sender re-query, no leaked newsletterFrom
      const newsUncached = await countQueries(() => client.call("threads.get", { threadId: t.news }));
      expect(newsUncached.result.newsletter).toBe(true);
      expect("newsletterFrom" in newsUncached.result).toBe(false);
      expect(nsSpy).toHaveBeenCalledTimes(0);
      expect(newsUncached.sqls.some((s) => s.includes("newsletter_from AS key"))).toBe(false);
      expect(newsUncached.sqls.some((s) => s.includes("SELECT from_email, from_name FROM messages"))).toBe(false);

      const newsCached = await countQueries(() => client.call("threads.get", { threadId: t.news }));
      expect(newsCached.result.newsletter).toBe(true);
      expect("newsletterFrom" in newsCached.result).toBe(false);
      expect(nsSpy).toHaveBeenCalledTimes(0);
      expect(newsCached.sqls.length).toBeLessThan(newsUncached.sqls.length);

      // Suppressed via Not a newsletter and What matters' shown senders: still 0 newsletterSenders calls and no re-queries
      const notRes = await client.call("today.notNewsletterThreads", { threadIds: [t.news] });
      nsSpy.mockClear();
      const suppressedNot = await countQueries(() => client.call("threads.get", { threadId: t.news }));
      expect(suppressedNot.result.newsletter).toBe(false);
      expect(nsSpy).toHaveBeenCalledTimes(0);
      expect(suppressedNot.sqls.some((s) => s.includes("newsletter_from AS key") || s.includes("SELECT from_email, from_name FROM messages"))).toBe(false);
      await client.call("today.notNewslettersUndo", { remove: notRes.added.map((e) => ({ email: e.email, id: e.id })), restore: notRes.evicted });
      await client.call("today.showSender", { email: "News+Weekly@Shop.com", name: "Shop" });
      const suppressedShown = await countQueries(() => client.call("threads.get", { threadId: t.news }));
      expect(suppressedShown.result.newsletter).toBe(false);
      expect(nsSpy).toHaveBeenCalledTimes(0);
      expect(suppressedShown.sqls.some((s) => s.includes("newsletter_from AS key") || s.includes("SELECT from_email, from_name FROM messages"))).toBe(false);
      await client.call("today.stopShowingSender", { email: "News+Weekly@Shop.com" });
      expect((await client.call("threads.get", { threadId: t.news })).newsletter).toBe(true);
      expect(nsSpy).toHaveBeenCalledTimes(0);

      // Edge cases matching newsletterSenders semantics:
      // (a) newsletter = 1 with newsletter_from = NULL -> false (and never hits notNewsletterKeys)
      db.run("UPDATE threads SET newsletter = 1, newsletter_from = NULL WHERE id = ?", t.other);
      const nullFrom = await countQueries(() => client.call("threads.get", { threadId: t.other }));
      expect(nullFrom.result.newsletter).toBe(false);
      expect(nullFrom.sqls.some((s) => s.includes("FROM shown_senders"))).toBe(false);

      // (b) newsletter = 1 with newsletter_from = "" (empty non-null string) -> true unless "" is suppressed
      db.run("UPDATE threads SET newsletter = 1, newsletter_from = '' WHERE id = ?", t.other);
      expect((await client.call("threads.get", { threadId: t.other })).newsletter).toBe(true);

      // (c) newsletter = 0 with non-null stale newsletter_from -> false
      db.run("UPDATE threads SET newsletter = 0, newsletter_from = 'digest@paper.com' WHERE id = ?", t.other);
      expect((await client.call("threads.get", { threadId: t.other })).newsletter).toBe(false);

      // (d) newsletter = NULL (unbackfilled) -> false
      db.run("UPDATE threads SET newsletter = NULL, newsletter_from = NULL WHERE id = ?", t.other);
      expect((await client.call("threads.get", { threadId: t.other })).newsletter).toBe(false);

      // (e) direct DB write with unnormalized newsletter_from still matches normalized shown_senders key (Codex review #2:
      // showSender first so requeueSender doesn't overwrite our injected unnormalized value)
      await client.call("today.showSender", { email: "digest@paper.com", name: "Paper" });
      db.run("UPDATE threads SET newsletter = 1, newsletter_from = 'Digest+Weekly@Paper.COM' WHERE id = ?", t.other);
      expect(db.get<{ newsletter_from: string }>("SELECT newsletter_from FROM threads WHERE id = ?", t.other)?.newsletter_from).toBe("Digest+Weekly@Paper.COM");
      expect((await client.call("threads.get", { threadId: t.other })).newsletter).toBe(false);
      await client.call("today.stopShowingSender", { email: "digest@paper.com" });
      db.run("UPDATE threads SET newsletter = 1, newsletter_from = 'Digest+Weekly@Paper.COM' WHERE id = ?", t.other);
      expect((await client.call("threads.get", { threadId: t.other })).newsletter).toBe(true);

      // 2-message newsletter thread: newsletter: false, 0 newsletterSenders calls, no extra newsletter SQL
      const first = (await backend.store.threads.get(t.news))!.messages[0]!;
      await backend.store.sync.ingest(
        [msg({ accountId: gmail, providerMsgId: "news-reply-561", date: NOW, inReplyTo: first.rfcMessageId, references: [first.rfcMessageId!], subject: `Re: ${first.subject}`, from: { name: "A", email: "a@terno.test" }, isSent: true, inInbox: false })],
        { applyFilters: true, now: NOW, classifier: null },
      );
      const twoMsg = await countQueries(() => client.call("threads.get", { threadId: t.news }));
      expect(twoMsg.result.messages).toHaveLength(2);
      expect(twoMsg.result.newsletter).toBe(false);
      expect("newsletterFrom" in twoMsg.result).toBe(false);
      expect(nsSpy).toHaveBeenCalledTimes(0);
      expect(twoMsg.sqls.some((s) => s.includes("newsletter_from AS key") || s.includes("SELECT from_email, from_name FROM messages") || s.includes("FROM shown_senders"))).toBe(false);
    } finally {
      nsSpy.mockRestore();
    }
  });
});
