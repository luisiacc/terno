import { CategorizerModel } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { ingest, msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
const addr = (email: string, name = "") => ({ name, email });

/**
 * Plan 326: a space's accounts (`accounts`) as a read's scope. A space's list is the union of its accounts' lists in the
 * list's order, page by page; its scopes and counts are its accounts'; an empty set reaches nothing; `accountId` inside
 * a set is that account, outside it nothing. An account out of the all-accounts Inbox is in its space's Inbox.
 */
export function defineSpacesConformance(fresh: () => Promise<MailStore>): void {
  describe("a space's accounts as a read's scope (plan 326)", () => {
    async function setup() {
      const store = await fresh();
      const [a, b, c] = await withAccounts(store, 3);
      const thread = async (pid: string, accountId: number, date: number, over: Partial<Parameters<typeof msg>[0]> = {}) => {
        await ingest(store, [msg({ accountId, providerMsgId: pid, from: addr(`${pid}@corp.io`), date, ...over })]);
        return threadOf(store, pid);
      };
      // c is the big account the space leaves out: its rows sit between the space's in the list's order
      const c1 = await thread("c1", c!, NOW - 9 * DAY);
      const a1 = await thread("a1", a!, NOW - 8 * DAY);
      const c2 = await thread("c2", c!, NOW - 7 * DAY);
      const b1 = await thread("b1", b!, NOW - 6 * DAY, { isRead: true });
      const c3 = await thread("c3", c!, NOW - 5 * DAY);
      const a2 = await thread("a2", a!, NOW - 4 * DAY, { isRead: true, isStarred: true });
      // the same moment in two accounts: the id decides, as in any list
      const b2 = await thread("b2", b!, NOW - 3 * DAY);
      const a3 = await thread("a3", a!, NOW - 3 * DAY);
      const c4 = await thread("c4", c!, NOW - 2 * DAY);
      return { store, a: a!, b: b!, c: c!, a1, a2, a3, b1, b2, c1, c2, c3, c4 };
    }
    const ids = async (store: MailStore, p: Parameters<MailStore["threads"]["list"]>[0]) => (await store.threads.list(p)).items.map((t) => t.id);
    /** every page of a list, one `limit` at a time */
    async function walk(store: MailStore, p: Omit<Parameters<MailStore["threads"]["list"]>[0], "cursor">): Promise<number[]> {
      const out: number[] = [];
      let cursor: Parameters<MailStore["threads"]["list"]>[0]["cursor"];
      for (let i = 0; i < 20; i++) {
        const page = await store.threads.list({ ...p, cursor });
        out.push(...page.items.map((t) => t.id));
        if (!page.nextCursor) return out;
        cursor = page.nextCursor;
      }
      throw new Error("the pages never ended");
    }
    const newest = (...xs: number[]) => xs;

    it("a space's list is its accounts' rows in the list's order, the same page by page as whole", async () => {
      const { store, a, b, a1, a2, a3, b1, b2 } = await setup();
      const order = newest(Math.max(a3, b2), Math.min(a3, b2), a2, b1, a1);
      expect(await ids(store, { view: "inbox", accounts: [a, b], limit: 10 })).toEqual(order);
      // in any order, repeated: the same space
      expect(await ids(store, { view: "inbox", accounts: [b, a, b], limit: 10 })).toEqual(order);
      for (const limit of [1, 2, 3]) expect(await walk(store, { view: "inbox", accounts: [a, b], limit })).toEqual(order);
      expect(await ids(store, { view: "all", accounts: [a, b], limit: 10 })).toEqual(order);
      expect(await ids(store, { view: "starred", accounts: [a, b], limit: 10 })).toEqual([a2]);
    });

    it("filters and the rows a filter keeps stay inside the space", async () => {
      const { store, a, b, a1, a2, a3, b1, b2, c4 } = await setup();
      expect(await ids(store, { view: "inbox", accounts: [a, b], filter: "unread", limit: 10 })).toEqual([Math.max(a3, b2), Math.min(a3, b2), a1]);
      expect(await walk(store, { view: "inbox", accounts: [a, b], filter: "unread", limit: 1 })).toEqual([Math.max(a3, b2), Math.min(a3, b2), a1]);
      // a kept row (just read) joins its page; one of another account never does
      expect(await ids(store, { view: "inbox", accounts: [a, b], filter: "unread", keepIds: [a2, b1, c4], limit: 10 })).toEqual([Math.max(a3, b2), Math.min(a3, b2), a2, b1, a1]);
      // a kept row past the page's end waits for its own page
      const first = await store.threads.list({ view: "inbox", accounts: [a, b], filter: "unread", keepIds: [b1], limit: 2 });
      expect(first.items.map((t) => t.id)).toEqual([Math.max(a3, b2), Math.min(a3, b2)]);
    });

    it("a scope's ids and count are the space's, ascending, page by page", async () => {
      const { store, a, b, a1, a2, a3, b1, b2 } = await setup();
      const all = [a1, a2, a3, b1, b2].sort((x, y) => x - y);
      expect(await store.threads.scopeIds({ view: "inbox", accounts: [a, b], limit: 10 })).toEqual(all);
      const first = await store.threads.scopeIds({ view: "inbox", accounts: [a, b], limit: 2 });
      expect(first).toEqual(all.slice(0, 2));
      expect(await store.threads.scopeIds({ view: "inbox", accounts: [a, b], after: first[1], limit: 10 })).toEqual(all.slice(2));
      expect(await store.threads.scopeCount({ view: "inbox", accounts: [a, b], limit: 10 })).toBe(5);
      expect(await store.threads.scopeCount({ view: "inbox", accounts: [a, b], limit: 3 })).toBe(3);
      expect(await store.threads.scopeIds({ view: "inbox", accounts: [a, b], filter: "unread", limit: 10 })).toEqual([a1, a3, b2].sort((x, y) => x - y));
    });

    it("an empty set reaches nothing; one account is that account's; accountId outside the set is nothing", async () => {
      const { store, a, b, c, a1, a2, a3 } = await setup();
      expect(await ids(store, { view: "inbox", accounts: [], limit: 10 })).toEqual([]);
      expect(await store.threads.scopeIds({ view: "inbox", accounts: [], limit: 10 })).toEqual([]);
      expect(await store.threads.scopeCount({ view: "inbox", accounts: [], limit: 10 })).toBe(0);
      expect(await ids(store, { view: "inbox", accounts: [a], limit: 10 })).toEqual([a3, a2, a1]);
      expect(await ids(store, { view: "inbox", accounts: [a, b], accountId: a, limit: 10 })).toEqual([a3, a2, a1]);
      expect(await ids(store, { view: "inbox", accounts: [a, b], accountId: c, limit: 10 })).toEqual([]);
      expect(await store.threads.scopeCount({ view: "inbox", accounts: [a, b], accountId: c, limit: 10 })).toBe(0);
    });

    it("a category in a space lists its accounts' members only", async () => {
      const { store, a, b, a1, b1, c2 } = await setup();
      const cat = (await store.categories.create("Clients", "emerald")).id;
      await store.categories.add({ categoryId: cat, threadIds: [a1, b1, c2], addedBy: "user", now: NOW });
      expect(await ids(store, { view: "all", categoryId: cat, accounts: [a, b], limit: 10 })).toEqual([b1, a1]);
      expect(await store.threads.scopeIds({ view: "all", categoryId: cat, accounts: [a, b], limit: 10 })).toEqual([a1, b1].sort((x, y) => x - y));
      const counts = await store.threads.counts(NOW, [a, b]);
      expect([counts.categoryTotal[cat], counts.categoryUnread[cat]]).toEqual([2, 1]);
      const whole = await store.threads.counts(NOW);
      expect([whole.categoryTotal[cat], whole.categoryUnread[cat]]).toEqual([3, 2]);
    });

    it("a space's counts are its accounts': Inbox, categories and To sort; each account's own stays", async () => {
      const { store, a, b, c, a1, b2, c3 } = await setup();
      const cat = (await store.categories.create("Receipts", "emerald")).id;
      const model = new CategorizerModel({ decayRef: NOW });
      for (const threadId of [a1, b2, c3]) await store.categorize.recordAiSuggestion({ threadId, categoryId: cat, p: 0.9, explain: [], sender: "x@corp.io", encoded: new Uint32Array(), model, now: NOW });
      const space = await store.threads.counts(NOW, [a, b]);
      expect(space.inboxUnread).toBe(3);
      expect(space.categorySuggestions[cat]).toBe(2);
      expect(space.inboxUnreadByAccount).toMatchObject({ [a]: 2, [b]: 1, [c]: 4 });
      expect((await store.threads.counts(NOW)).inboxUnread).toBe(7);
      expect((await store.threads.counts(NOW, [])).inboxUnread).toBe(0);
    });

    it("To sort in a space lists its accounts' suggestions, before the limit, an account out of the all-accounts Inbox too", async () => {
      const { store, a, b, c, a1, b2, c1, c2, c3, c4 } = await setup();
      const cat = (await store.categories.create("Receipts", "emerald")).id;
      const model = new CategorizerModel({ decayRef: NOW });
      for (const threadId of [a1, b2, c1, c2, c3, c4]) await store.categorize.recordAiSuggestion({ threadId, categoryId: cat, p: 0.9, explain: [], sender: "x@corp.io", encoded: new Uint32Array(), model, now: NOW });
      await store.accounts.update(b, { unified: false });
      const listed = async (accounts?: number[], limit = 2) => (await store.categorize.pendingSuggestions({ categoryId: cat, limit, inAllInbox: true, ...(accounts && { accounts }) })).map((p) => p.threadId);
      // the newest two of every account are the big account's; the space's come anyway
      expect(await listed()).toEqual([c4, c3]);
      expect(await listed([a, b])).toEqual([b2, a1]);
      expect(await listed([])).toEqual([]);
      expect(await listed([c], 10)).toEqual([c4, c3, c2, c1]);
    });

    it("an account out of the all-accounts Inbox is in its space's Inbox, pages and counts", async () => {
      const { store, a, b, a1, a2, a3, b1, b2 } = await setup();
      await store.accounts.update(b, { unified: false });
      expect(await ids(store, { view: "inbox", limit: 10 })).not.toContain(b1);
      expect(await ids(store, { view: "inbox", accounts: [a, b], limit: 10 })).toEqual([Math.max(a3, b2), Math.min(a3, b2), a2, b1, a1]);
      expect(await store.threads.scopeCount({ view: "inbox", accounts: [a, b], limit: 10 })).toBe(5);
      expect((await store.threads.counts(NOW, [a, b])).inboxUnread).toBe(3);
    });

    it("Waiting in a space: its page, scope and count", async () => {
      const store = await fresh();
      const [a, b, c] = await withAccounts(store, 3);
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "wa", rfcMessageId: "wa@x", from: addr("carlos@acme.com", "Carlos"), to: [addr("me0@example.com", "Me")], date: NOW - DAY }),
        msg({ accountId: b!, providerMsgId: "wb", rfcMessageId: "wb@x", from: addr("maria@acme.com", "María"), to: [addr("me1@example.com", "Me")], date: NOW - 2 * DAY }),
        msg({ accountId: c!, providerMsgId: "wc", rfcMessageId: "wc@x", from: addr("lu@acme.com", "Lu"), to: [addr("me2@example.com", "Me")], date: NOW - 3 * DAY }),
      ]);
      const [wa, wb] = [await threadOf(store, "wa"), await threadOf(store, "wb")];
      expect(await ids(store, { view: "inbox", filter: "waiting", accounts: [a!, b!], now: NOW, limit: 10 })).toEqual([wa, wb]);
      expect(await store.threads.scopeIds({ view: "inbox", filter: "waiting", accounts: [a!, b!], now: NOW, limit: 10 })).toEqual([wa, wb].sort((x, y) => x - y));
      expect((await store.threads.counts(NOW, [a!, b!])).inboxWaiting).toBe(2);
      expect((await store.threads.counts(NOW)).inboxWaiting).toBe(3);
    });
  });
}
