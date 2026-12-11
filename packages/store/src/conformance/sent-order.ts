import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { ListParams } from "../types";
import { ingest, msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 11, 12);
const DAY = 86_400_000;
const ana = { name: "Ana", email: "ana@corp.io" };
/** withAccounts' address of its i-th account */
const mine = (i: number) => ({ name: "Me", email: `me${i}@example.com` });

/**
 * Plan 391: Sent is ordered by the last message you sent in each conversation, not the newest of any kind, and its rows'
 * date is that one; every other view keeps the newest message's.
 */
export function defineSentOrderConformance(fresh: () => Promise<MailStore>): void {
  describe("Sent's order (plan 391)", () => {
    /**
     * `early`: you wrote on day -5, Ana answered on day -1 (newest of all, unread); `mid`: you wrote on day -3; `late`: you
     * wrote on day -2, unread reply on day -4 before it. In another account, `other`: you wrote on day -4.
     */
    async function setup() {
      const store = await fresh();
      const [, a, b] = await withAccounts(store, 3);
      const self = new Map([[a!, mine(1)], [b!, mine(2)]]);
      const conversation = async (key: string, accountId: number, ours: number[], theirs: number[]) => {
        const root = `${key}-root@x`;
        await ingest(store, [
          ...ours.map((d, i) => msg({ accountId, providerMsgId: `${key}-me${i}`, rfcMessageId: i ? `${key}-me${i}@x` : root, references: i ? [root] : [], inReplyTo: i ? root : null, from: self.get(accountId)!, to: [ana], isSent: true, inInbox: false, isRead: true, subject: key, date: NOW + d * DAY })),
          ...theirs.map((d, i) => msg({ accountId, providerMsgId: `${key}-ana${i}`, references: [root], inReplyTo: root, from: ana, to: [self.get(accountId)!], isRead: false, subject: `Re: ${key}`, date: NOW + d * DAY })),
        ]);
        return threadOf(store, `${key}-me0`);
      };
      const early = await conversation("early", a!, [-5], [-1]);
      const mid = await conversation("mid", a!, [-3], []);
      const late = await conversation("late", a!, [-6, -2], [-4]);
      const other = await conversation("other", b!, [-4], []);
      return { store, a: a!, b: b!, early, mid, late, other, conversation };
    }
    const page = (store: MailStore, p: Partial<ListParams>) => store.threads.list({ view: "sent", limit: 50, ...p });
    const ids = async (store: MailStore, p: Partial<ListParams> = {}) => (await page(store, p)).items.map((t) => t.id);

    it("lists by the last you sent, its date the row's, page after page; the Inbox and All Mail still by the newest message", async () => {
      const { store, early, mid, late, other } = await setup();
      const sent = await page(store, {});
      expect(sent.items.map((t) => t.id)).toEqual([late, mid, other, early]);
      expect(sent.items.map((t) => t.lastDate)).toEqual([NOW - 2 * DAY, NOW - 3 * DAY, NOW - 4 * DAY, NOW - 5 * DAY]);
      // a page at a time: the cursor is Sent's date
      const seen: number[] = [];
      let cursor: ListParams["cursor"];
      for (let i = 0; i < 5; i++) {
        const p = await page(store, { limit: 1, cursor });
        seen.push(...p.items.map((t) => t.id));
        if (!p.nextCursor) break;
        cursor = p.nextCursor;
      }
      expect(seen).toEqual([late, mid, other, early]);
      expect((await store.threads.list({ view: "all", limit: 50 })).items.map((t) => t.id)).toEqual([early, late, mid, other]);
      const all = (await store.threads.list({ view: "all", limit: 50 })).items.find((t) => t.id === early)!;
      expect(all.lastDate).toBe(NOW - DAY);
    });

    it("an account, a space and a quick filter keep Sent's order; a kept row joins by Sent's date", async () => {
      const { store, a, b, early, late, mid, other } = await setup();
      expect(await ids(store, { accountId: a })).toEqual([late, mid, early]);
      expect(await ids(store, { accounts: [a, b] })).toEqual([late, mid, other, early]);
      const twoPages = await page(store, { accounts: [a, b], limit: 2 });
      expect((await page(store, { accounts: [a, b], limit: 2, cursor: twoPages.nextCursor! })).items.map((t) => t.id)).toEqual([other, early]);
      // unread: the two with Ana's unread answers, in Sent's order (early's answer is the newest message of all)
      expect(await ids(store, { filter: "unread" })).toEqual([late, early]);
      // a kept row (read now) belongs after a cursor that lies between its sent date and its newest message
      await store.threads.act({ threadIds: [early], action: "markRead", signal: null, now: NOW });
      expect(await ids(store, { filter: "unread", keepIds: [early] })).toEqual([late, early]);
      expect(await ids(store, { filter: "unread", cursor: { lastDate: NOW - 2 * DAY, id: late }, keepIds: [early] })).toEqual([early]);
      expect(await ids(store, { filter: "unread", cursor: { lastDate: NOW - 6 * DAY, id: 0 }, keepIds: [early] })).toEqual([]);
    });

    it("Waiting in Sent finds a conversation after one whose newest mail is older than its window", async () => {
      const { store, a, early, conversation } = await setup();
      // in Sent's order `stale` (you wrote 35 days ago, nothing since) comes before `answered` (you wrote 40 days ago, Ana
      // answered yesterday and waits on you): the first is out of Waiting's window, the second in it
      const stale = await conversation("stale", a, [-35], []);
      const answered = await conversation("answered", a, [-40], [-1]);
      expect((await ids(store, { accountId: a })).slice(-3)).toEqual([early, stale, answered]);
      const waiting = await ids(store, { filter: "waiting", now: NOW });
      expect(waiting).toContain(answered);
      expect(waiting).not.toContain(stale);
    });

    it("trashing your newest message moves the conversation back to the one before; a draft of yours never moves it", async () => {
      const { store, a, late, mid } = await setup();
      // late's newest of yours (day -2) goes to Trash: late now sits at day -6, after mid
      await ingest(store, [msg({ accountId: a, providerMsgId: "late-me1", rfcMessageId: "late-me1@x", references: ["late-root@x"], inReplyTo: "late-root@x", from: mine(1), to: [ana], isSent: true, inInbox: false, isRead: true, isTrash: true, subject: "late", date: NOW - 2 * DAY })]);
      const after = await page(store, { accountId: a });
      expect(after.items.map((t) => t.id).indexOf(late)).toBeGreaterThan(after.items.map((t) => t.id).indexOf(mid));
      expect(after.items.find((t) => t.id === late)!.lastDate).toBe(NOW - 6 * DAY);
      // a server draft of yours, newer than everything, leaves it where it is
      await ingest(store, [msg({ accountId: a, providerMsgId: "mid-draft", references: ["mid-root@x"], inReplyTo: "mid-root@x", from: mine(1), isSent: true, isDraft: true, inInbox: false, isRead: true, subject: "mid", date: NOW })]);
      expect((await page(store, { accountId: a })).items.find((t) => t.id === mid)!.lastDate).toBe(NOW - 3 * DAY);
      await store.debug.verify();
    });

    // Codex code review: a conversation whose only mail of yours is a draft the server keeps as sent
    it("a conversation with only a sent draft of yours sits at the draft's date", async () => {
      const { store, a } = await setup();
      await ingest(store, [
        msg({ accountId: a, providerMsgId: "lone-ana", rfcMessageId: "lone-root@x", from: ana, to: [mine(1)], isRead: true, subject: "lone", date: NOW - DAY / 2 }),
        msg({ accountId: a, providerMsgId: "lone-draft", references: ["lone-root@x"], inReplyTo: "lone-root@x", from: mine(1), to: [ana], isSent: true, isDraft: true, inInbox: false, isRead: true, subject: "Re: lone", date: NOW - 3.5 * DAY }),
      ]);
      const lone = await threadOf(store, "lone-ana");
      expect((await page(store, { accountId: a })).items.find((t) => t.id === lone)!.lastDate).toBe(NOW - 3.5 * DAY);
      await store.debug.verify();
    });

    // Codex code review: the row's date is the last you sent, but a code's age is its own message's
    it("a code carries its own message's date in Sent, and only where the row's date differs", async () => {
      const { store, a, mid } = await setup();
      await ingest(store, [
        msg({ accountId: a, providerMsgId: "code-me", rfcMessageId: "code-root@x", from: mine(1), to: [ana], isSent: true, inInbox: false, isRead: true, subject: "sign-in", date: NOW - 5 * DAY }),
        msg({ accountId: a, providerMsgId: "code-ana", references: ["code-root@x"], inReplyTo: "code-root@x", from: ana, to: [mine(1)], subject: "Your sign-in code", bodyText: "Use this code to finish signing in: 048291", date: NOW - 60_000 }),
      ]);
      const thread = await threadOf(store, "code-me");
      const row = (await page(store, { accountId: a })).items.find((t) => t.id === thread)!;
      expect(row).toMatchObject({ code: "048291", lastDate: NOW - 5 * DAY, codeDate: NOW - 60_000 });
      expect((await page(store, { accountId: a })).items.find((t) => t.id === mid)!.codeDate).toBeUndefined();
      const all = (await store.threads.list({ view: "all", limit: 50 })).items.find((t) => t.id === thread)!;
      expect(all).toMatchObject({ code: "048291", lastDate: NOW - 60_000 });
      expect(all.codeDate).toBeUndefined();
    });
  });
}
