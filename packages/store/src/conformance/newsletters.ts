import { addressKey, type InboxPart } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { ListParams } from "../types";
import { backfillFacts, ingest, msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 11, 12);
const DAY = 86_400_000;
const addr = (email: string, name = "") => ({ name, email });
const PROMO = ["INBOX", "UNREAD", "CATEGORY_PROMOTIONS"];
const SOCIAL = ["INBOX", "UNREAD", "CATEGORY_SOCIAL"];
const UPDATES = ["INBOX", "UNREAD", "CATEGORY_UPDATES"];
const LIST = { listId: "<weekly.shop.com>" };

/**
 * Plan 419: the phone's Inbox pills. Newsletters are the Inbox's conversations whose newest visible inbound message is
 * bulk or a list's, from no person, not Updates, no code and no impersonating sender (the fact, `threads.newsletter`);
 * starred, answered, Social and the senders the backend names stay in Inbox (at read). Plan 439: whatever tab they're in,
 * so the Promotions pill (the tab with the main part) is the tab less them. Main is the plain Inbox less them, All the Inbox
 * without tab hiding, a tab across accounts the accounts the backend resolved. Counts, scopes and lists agree.
 */
export function defineNewslettersConformance(fresh: () => Promise<MailStore>): void {
  describe("the Inbox's parts: Inbox, Newsletters, All (plan 419)", () => {
    async function setup() {
      const store = await fresh();
      // gmail (separates tabs), imap, a second gmail that doesn't
      const [gmail, imap, flat] = (await withAccounts(store, 3)) as [number, number, number];
      await store.accounts.update(flat, { separateTabs: false });
      let at = NOW - 30 * DAY;
      const thread = async (pid: string, over: Partial<Parameters<typeof msg>[0]> = {}) => {
        at += DAY;
        await ingest(store, [msg({ accountId: gmail, providerMsgId: pid, date: at, ...over })], NOW);
        return threadOf(store, pid);
      };
      const t = {
        news: await thread("news", { from: addr("news@shop.com", "Shop"), ...LIST }),
        bulk: await thread("bulk", { accountId: imap, from: addr("digest@paper.com", "Paper"), bulk: true }),
        person: await thread("person", { from: addr("ana@friends.com") }),
        promo: await thread("promo", { from: addr("deals@shop.com"), gmailLabels: PROMO, ...LIST }),
        social: await thread("social", { from: addr("notify@social.com"), gmailLabels: SOCIAL, ...LIST }),
        updates: await thread("updates", { from: addr("orders@store.com"), gmailLabels: UPDATES, ...LIST }),
        code: await thread("code", { from: addr("login@service.com"), subject: "Your sign-in code", bodyText: "Please verify your email address by entering this code: 391372", ...LIST }),
        desk: await thread("desk", { from: addr("alerts@bank-security.com"), ...LIST }),
        starred: await thread("starred", { from: addr("letters@club.com"), isStarred: true, ...LIST }),
        flatPromo: await thread("flatPromo", { accountId: flat, from: addr("offers@mall.com"), gmailLabels: PROMO, ...LIST }),
        read: await thread("read", { from: addr("weekly@blog.com"), isRead: true, ...LIST }),
        // a Promotion that's no newsletter (no list, no bulk headers)
        offer: await thread("offer", { from: addr("sales@outlet.com"), gmailLabels: PROMO }),
      };
      return { store, gmail, imap, flat, t };
    }
    const ids = async (store: MailStore, p: Omit<ListParams, "limit">) => (await store.threads.list({ now: NOW, limit: 50, ...p })).items.map((x) => x.id);
    const sorted = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);
    const part = (p: InboxPart, over: Omit<ListParams, "limit" | "view"> = {}): Omit<ListParams, "limit"> => ({ view: "inbox", part: p, ...over });

    it("the fact: lists and lists' newest first, each part's own", async () => {
      const { store, gmail, t } = await setup();
      // plan 439: a newsletter in a tab its account separates (Promotions) is one too; Social never is
      const newsletters = [t.read, t.flatPromo, t.promo, t.bulk, t.news].sort((a, b) => b - a);
      expect(await ids(store, part("newsletters"))).toEqual(newsletters);
      // everything else of the plain Inbox, newest first; a tabbed Promotion that's no newsletter stays in its tab, Social too
      const plain = await ids(store, { view: "inbox" });
      expect(await ids(store, part("main"))).toEqual(plain.filter((id) => !newsletters.includes(id)));
      expect(await ids(store, part("main"))).toEqual(expect.arrayContaining([t.person, t.updates, t.code, t.desk, t.starred]));
      // All: the tabs too
      expect(sorted(await ids(store, part("all")))).toEqual(sorted(Object.values(t)));
      // absent: today's plain Inbox (its newsletters are those outside the tabs)
      expect(await ids(store, { view: "inbox" })).toEqual(await ids(store, part("main")).then((m) => [...m, ...newsletters.filter((id) => id !== t.promo)].sort((a, b) => b - a)));
      // the reader's single account and a space read the same parts
      expect(await ids(store, part("newsletters", { accountId: gmail }))).toEqual([t.read, t.promo, t.news]);
      expect(await ids(store, part("newsletters", { accounts: [gmail] }))).toEqual([t.read, t.promo, t.news]);
      // the Promotions pill: the tab less its newsletters; the tab itself (the desktop's) keeps them
      expect(await ids(store, { view: "inbox", tab: "promotions", accounts: [gmail], part: "main" })).toEqual([t.offer]);
      expect(await ids(store, { view: "inbox", tab: "promotions", accountId: gmail, part: "main" })).toEqual([t.offer]);
      expect(await ids(store, { view: "inbox", tab: "promotions", accountId: gmail })).toEqual([t.offer, t.promo]);
      expect(await store.threads.scopeIds({ view: "inbox", tab: "promotions", accounts: [gmail], part: "main", limit: 10 })).toEqual([t.offer]);
      // a row kept while it's open stays in the pill only while it's one of its rows (a newsletter never is)
      const pillUnread = { view: "inbox" as const, tab: "promotions" as const, part: "main" as const, filter: "unread" as const };
      for (const where of [{ accountId: gmail }, { accounts: [gmail] }]) expect(await ids(store, { ...pillUnread, ...where, keepIds: [t.promo, t.offer] }), JSON.stringify(where)).toEqual([t.offer]);
    });

    it("starred and answered leave Newsletters at once; the senders named stay in Inbox", async () => {
      const { store, gmail, t } = await setup();
      await store.threads.act({ threadIds: [t.news], action: "star", signal: null, now: NOW });
      expect(await ids(store, part("newsletters"))).not.toContain(t.news);
      expect(await ids(store, part("main"))).toContain(t.news);
      await store.threads.act({ threadIds: [t.news], action: "unstar", signal: null, now: NOW });
      expect(await ids(store, part("newsletters"))).toContain(t.news);
      // answered: you wrote in it
      const snap = await store.debug.snapshot();
      const rfc = snap.messages.find((m) => m.threadId === t.read)!.rfcMessageId!;
      await ingest(store, [msg({ accountId: gmail, providerMsgId: "answer", from: addr("me0@example.com"), to: [addr("weekly@blog.com")], isSent: true, inInbox: false, isRead: true, inReplyTo: rfc, references: [rfc], subject: "Re: hi", date: NOW - DAY })], NOW);
      expect(await threadOf(store, "answer")).toBe(t.read);
      expect(await ids(store, part("newsletters"))).not.toContain(t.read);
      expect(await ids(store, part("main"))).toContain(t.read);
      // Not a newsletter (and the shown senders): out at read, back when no longer named (an Undo)
      const keys = [addressKey("NEWS@shop.com")];
      expect(await ids(store, part("newsletters", { notNewsletters: keys }))).not.toContain(t.news);
      expect(await ids(store, part("main", { notNewsletters: keys }))).toContain(t.news);
      expect(await ids(store, part("newsletters", { notNewsletters: [] }))).toContain(t.news);
      expect(await ids(store, part("main", { notNewsletters: [] }))).not.toContain(t.news);
    });

    it("a tab across accounts is the accounts named; counts are each part's unread, as its list and scope", async () => {
      const { store, gmail, imap, flat, t } = await setup();
      expect(await ids(store, { view: "inbox", tab: "promotions", accounts: [gmail] })).toEqual([t.offer, t.promo]);
      expect(await ids(store, { view: "inbox", tab: "promotions", accounts: [] })).toEqual([]);
      expect(await store.threads.scopeIds({ view: "inbox", tab: "promotions", accounts: [gmail], limit: 10 })).toEqual([t.promo, t.offer]);
      // the senders kept in the Inbox keep their Promotions there too
      const deals = [addressKey("deals@shop.com")];
      expect(await ids(store, { view: "inbox", tab: "promotions", accounts: [gmail], part: "main", notNewsletters: deals })).toEqual([t.offer, t.promo]);
      expect(await ids(store, part("newsletters", { notNewsletters: deals }))).not.toContain(t.promo);
      const keys = [addressKey("weekly@blog.com")];
      for (const [scope, tabAccounts] of [
        [{}, [gmail]],
        [{ accountId: gmail }, [gmail]],
        [{ accountId: flat }, []],
        [{ accounts: [gmail, imap] }, [gmail]],
      ] as const) {
        const counts = await store.threads.inboxPartCounts({ ...scope, tabAccounts, notNewsletters: keys });
        const unread = async (p: Omit<ListParams, "limit">) => (await ids(store, { ...p, filter: "unread" })).length;
        const scoped = async (p: Omit<ListParams, "limit">) => store.threads.scopeCount({ ...p, filter: "unread", now: NOW, limit: 100 });
        const expected = {
          main: await unread(part("main", { ...scope, notNewsletters: keys })),
          newsletters: await unread(part("newsletters", { ...scope, notNewsletters: keys })),
          promotions: tabAccounts.length ? await unread({ view: "inbox", tab: "promotions", accounts: tabAccounts, part: "main", notNewsletters: keys }) : 0,
          all: await unread(part("all", scope)),
        };
        expect(counts, JSON.stringify(scope)).toEqual(expected);
        expect(await scoped(part("main", { ...scope, notNewsletters: keys }))).toBe(expected.main);
        expect(await scoped(part("newsletters", { ...scope, notNewsletters: keys }))).toBe(expected.newsletters);
        expect(await scoped(part("all", scope))).toBe(expected.all);
        if (tabAccounts.length) expect(await scoped({ view: "inbox", tab: "promotions", accounts: tabAccounts, part: "main", notNewsletters: keys })).toBe(expected.promotions);
      }
      expect(await store.threads.inboxPartCounts({ tabAccounts: [gmail] })).toEqual({ main: 5, newsletters: 4, promotions: 1, all: 11 });
      expect(await store.threads.inboxPartCounts({ tabAccounts: [gmail], notNewsletters: [addressKey("deals@shop.com")] })).toEqual({ main: 5, newsletters: 3, promotions: 2, all: 11 });
      // Astra's code review 9: an empty scope reaches nothing, whatever Promotions' accounts say
      expect(await store.threads.inboxPartCounts({ accountId: gmail, accounts: [imap], tabAccounts: [gmail] })).toEqual({ main: 0, newsletters: 0, promotions: 0, all: 0 });
    });

    it("a hidden category's and a kept-out account's: as their lists", async () => {
      const { store, gmail, imap, t } = await setup();
      const quiet = await store.categories.create("Quiet", "slate", { showInInbox: false });
      await store.categories.add({ categoryId: quiet.id, threadIds: [t.news, t.promo], addedBy: "user", now: NOW });
      expect(await ids(store, part("newsletters"))).not.toContain(t.news);
      expect(await ids(store, part("all"))).not.toContain(t.news);
      // the tab's list keeps what it kept before (plan 86); the pill's count is its list's
      expect(await ids(store, { view: "inbox", tab: "promotions", accounts: [gmail] })).toContain(t.promo);
      // plan 439: a newsletter in a hidden category is in the category alone, as in All (Newsletters hide it, the pill too)
      expect(await ids(store, { view: "inbox", tab: "promotions", accounts: [gmail], part: "main" })).not.toContain(t.promo);
      const promo = await ids(store, { view: "inbox", tab: "promotions", accounts: [gmail], part: "main", filter: "unread" });
      expect((await store.threads.inboxPartCounts({ tabAccounts: [gmail] })).promotions).toBe(promo.length);
      // plan 238: an account kept out of all accounts' Inbox is out of every part there, in a space that names it
      await store.accounts.update(imap, { unified: false });
      expect(await ids(store, part("newsletters"))).not.toContain(t.bulk);
      expect(await ids(store, part("all"))).not.toContain(t.bulk);
      expect(await ids(store, part("newsletters", { accounts: [gmail, imap] }))).toContain(t.bulk);
      expect((await store.threads.inboxPartCounts({ tabAccounts: [gmail] })).newsletters).toBe((await ids(store, part("newsletters", { filter: "unread" }))).length);
      expect((await store.threads.inboxPartCounts({ accounts: [gmail, imap], tabAccounts: [gmail] })).newsletters).toBe((await ids(store, part("newsletters", { accounts: [gmail, imap], filter: "unread" }))).length);
      // select all in Newsletters acts on them alone: the rest of the Inbox stays
      const all = await store.threads.scopeIds({ view: "inbox", part: "newsletters", limit: 100 });
      await store.threads.act({ threadIds: all, action: "archive", signal: null, now: NOW });
      expect(await ids(store, part("newsletters"))).toEqual([]);
      expect(await ids(store, part("main"))).toEqual(expect.arrayContaining([t.person, t.code, t.desk]));
    });

    it("a code that arrives with the body takes a conversation out until it's worked out again", async () => {
      const { store, gmail } = await setup();
      await ingest(store, [msg({ accountId: gmail, providerMsgId: "late", from: addr("hello@app.com"), subject: "Welcome", snippet: "", bodyText: null, bodyState: "none", date: NOW - DAY, ...LIST })], NOW);
      const late = await threadOf(store, "late");
      expect(await ids(store, part("newsletters"))).toContain(late);
      const id = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === "late")!.id;
      // Astra's code review 1: the store says so, so the lists that don't show the conversation (Inbox) look again
      expect((await store.sync.setBody(id, "Please verify your email address by entering this code: 391372", null, { now: NOW, classifier: null })).newsletterChanged).toBe(true);
      expect(await ids(store, part("newsletters"))).not.toContain(late);
      expect(await ids(store, part("main"))).toContain(late);
      await backfillFacts(store);
      expect(await ids(store, part("newsletters"))).not.toContain(late);
      expect(await ids(store, part("main"))).toContain(late);
      // a body that leaves the conversation where it was says nothing of the kind
      await ingest(store, [msg({ accountId: gmail, providerMsgId: "plain", from: addr("hello@app.com"), subject: "Tips", snippet: "", bodyText: null, bodyState: "none", date: NOW - DAY / 2, ...LIST })], NOW);
      const plain = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === "plain")!.id;
      expect((await store.sync.setBody(plain, "Five tips for your week", null, { now: NOW, classifier: null })).newsletterChanged).toBe(false);
      expect(await ids(store, part("newsletters"))).toContain(await threadOf(store, "plain"));
    });

    it("mail from before the fact is in Inbox until the backfill, in slices, works it out", async () => {
      const { store, t } = await setup();
      const before = await ids(store, part("newsletters"));
      await store.debug.resetFacts();
      expect(await store.facts.idle()).toBe(false);
      expect(await ids(store, part("newsletters"))).toEqual([]);
      expect(await ids(store, part("main"))).toEqual(await ids(store, { view: "inbox" }));
      expect(await backfillFacts(store, 2)).toBeGreaterThan(3);
      expect(await store.facts.idle()).toBe(true);
      expect(await ids(store, part("newsletters"))).toEqual(before);
      expect(before).toContain(t.news);
    });

    it("names each conversation's classified sender as their message wrote it; none for one that's no newsletter", async () => {
      const { store, gmail, t } = await setup();
      // a +tag address: the fact keeps its key (tag dropped), the list gets the address and name the message has
      await ingest(store, [msg({ accountId: gmail, providerMsgId: "news+tag", from: addr("News+Weekly@Shop.com", "Shop Weekly"), date: NOW - DAY / 2, ...LIST })], NOW);
      const tagged = await threadOf(store, "news+tag");
      expect(await store.threads.newsletterSenders([t.news, t.person, tagged, 999_999])).toEqual([
        { threadId: t.news, email: "news@shop.com", name: "Shop" },
        { threadId: tagged, email: "news+weekly@shop.com", name: "Shop Weekly" },
      ]);
      // plan 561: threads.get carries the normalized newsletterFrom key directly, matching both engines before and after backfill
      expect((await store.threads.get(t.news))!.newsletterFrom).toBe("news@shop.com");
      expect((await store.threads.get(tagged))!.newsletterFrom).toBe("news@shop.com");
      expect((await store.threads.get(t.person))!.newsletterFrom).toBeNull();
      await store.debug.resetFacts();
      expect((await store.threads.get(t.news))!.newsletterFrom).toBeNull();
      await backfillFacts(store);
      expect((await store.threads.get(t.news))!.newsletterFrom).toBe("news@shop.com");
      expect((await store.threads.get(t.person))!.newsletterFrom).toBeNull();
    });
  });
}
