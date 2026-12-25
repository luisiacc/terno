import { CategorizerModel, categoryRule, encodeFeatures, extractFeatures, senderHash, evaluateRule, normalizeText, subjectGeneralizes, subjectPattern, termsQuery, tokenize, VIEWS, waitingCutoff, type FilterRule, type RuleMessage, type SimilarAction, type SimilarScope, type ThreadAction, type CategoryColor } from "@terno/core";
import { generateDataset } from "@terno/mock-data";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MailStore, SnapshotMessage, StoreSnapshot } from "../mail-store";
import type { Revision, SearchMessageDoc } from "../search";
import type { Cursor, SuggestionKey } from "../types";
import type { Reason } from "@terno/core";
import { DEFERRED_RETRY_MS } from "../types";
import { backfillFacts, ingest, msg, seedThroughCommands, threadOf, withAccounts } from "./fixtures";
import { byRecency, listOrder, VIEW_TEST, type SearchCorpus } from "./oracle";
import { SearchReplica } from "./replica";
import { defineSearchConformance } from "./search";
import { defineSearchStateConformance } from "./search-state";
import { defineDraftRecoveryConformance } from "./draft-recovery";
import { defineAttachmentConformance } from "./attachments";
import { defineSentFilesConformance } from "./sent-files";
import { defineFactsConformance } from "./facts";
import { defineReminderConformance } from "./reminders";
import { definePinConformance } from "./pins";
import { defineSyncRecordsConformance } from "./sync-records";
import { defineChoicesSyncConformance } from "./choices-sync";
import { defineThreadSyncConformance } from "./thread-sync";
import { defineAiActsConformance } from "./ai-acts";
import { defineCategorySyncConformance } from "./category-sync";
import { defineScheduledConformance } from "./scheduled";
import { defineSharedSendsConformance } from "./shared-sends";
import { defineForwardsConformance } from "./forwards";
import { defineAiSummariesConformance } from "./ai-summaries";
import { defineSmartCategorizationConformance } from "./smart-categorization";
import { defineAskConformance } from "./ask";
import { defineActionsConformance } from "./actions";
import { defineRepliesConformance } from "./replies";
import { defineSendReadsConformance } from "./send-reads";
import { defineSpamConformance } from "./spam";
import { defineTodayConformance } from "./today";
import { defineWaitingActsConformance } from "./waiting-acts";
import { defineFollowupsConformance } from "./followups";
import { defineOwedConformance } from "./owed";
import { defineRoutesConformance } from "./routes";
import { defineDatedConformance } from "./dated";
import { defineScheduleConformance } from "./schedule";
import { defineHandoffConformance } from "./handoff";
import { defineDatedMutesConformance } from "./dated-mutes";
import { defineShownSendersConformance } from "./shown-senders";
import { definePersonRulesConformance } from "./person-rules";
import { definePutAwayConformance } from "./put-away";
import { defineWhatMattersConformance } from "./what-matters";
import { defineWritingConformance } from "./writing";
import { defineUnsubscribeConformance } from "./unsubscribe";
import { defineInvitationsConformance } from "./invitations";
import { defineCalendarConformance } from "./calendar";
import { defineHiddenInboxConformance } from "./hidden-inbox";
import { defineAccountOutOfInboxConformance } from "./account-out-of-inbox";
import { defineSpacesConformance } from "./spaces";
import { defineSentOrderConformance } from "./sent-order";
import { defineTabsConformance } from "./tabs";
import { defineNewslettersConformance } from "./newsletters";
import { defineCodesConformance } from "./codes";
import { defineJoinDropConformance } from "./join-drop";
import { defineImapAdoptConformance } from "./imap-adopt";
import { defineViewUnreadConformance } from "./view-unread";
import { defineFlagIntentConformance } from "./flag-intents";
import { defineDurableFlagIntentConformance } from "./durable-flag-intents";
import { defineFolderConformance } from "./folders";
import { defineFolderMoveConformance } from "./folder-move";
import { defineFolderExportConformance } from "./folder-export";
import { defineStorageConformance } from "./storage";

export interface StoreHarness {
  /** a fresh, empty, migrated store */
  open(): Promise<MailStore>;
  /** closes `store` and opens the same storage again (durability, crash recovery) */
  reopen(store: MailStore): Promise<MailStore>;
  /** a store opened on data written by the previous schema version, and what that data was */
  upgraded?(): Promise<{ store: MailStore; before: StoreSnapshot }>;
  /** the FTS5 planner's strategies are part of the SQL adapters' contract */
  strategies?: boolean;
  /** a scan has one paging path whatever the query, and each page scans the mailbox again: a bigger page, a few queries at the small one */
  searchPageSize?: number;
  /** a store that runs core's evaluator on each message has no compiler to disagree with it: every Nth generated rule */
  ruleSample?: number;
  /** false: an engine running the same SQL as one that holds the volumes; the limits are shared code, and small cases hold the bytes */
  attachmentVolumes?: boolean;
}

const NOW = Date.UTC(2026, 9, 22, 15, 30);
const DAY = 86_400_000;

function corpusOf(s: StoreSnapshot): SearchCorpus {
  return { messages: s.search.messages, threads: s.search.threads, accounts: s.accounts, categories: s.categories };
}

/**
 * The MailStore contract, adapter-independent: only store commands and
 * debug.snapshot()/verify() are used. Ported from packages/db's suites
 * (threading, derived state, actions, ops, search, rules, pagination,
 * counts, categorization, migrations).
 */
export function defineStoreConformance(name: string, harness: StoreHarness): void {
  defineAttachmentConformance(name, harness);
  defineSentFilesConformance(name, harness);
  defineDraftRecoveryConformance(name, harness);
  defineFlagIntentConformance(name, harness);
  defineDurableFlagIntentConformance(name, harness);
  defineFolderConformance(name, harness);
  defineFolderMoveConformance(name, harness);
  defineFolderExportConformance(name, harness);
  defineStorageConformance(name, harness);
  const open: MailStore[] = [];
  const fresh = async () => {
    const s = await harness.open();
    open.push(s);
    return s;
  };
  afterEach(async () => {
    for (const s of open.splice(0)) if (s.isOpen) await s.close();
  });

  describe(`store conformance: ${name}`, () => {
    defineFactsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineHiddenInboxConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineReminderConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineSyncRecordsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    definePinConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineUnsubscribeConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineInvitationsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineCalendarConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineTabsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineAccountOutOfInboxConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineSpacesConformance(fresh);
    defineNewslettersConformance(fresh);
    defineSentOrderConformance(fresh);
    defineCodesConformance(fresh);
    defineJoinDropConformance(fresh);
    defineViewUnreadConformance(fresh);
    defineImapAdoptConformance(fresh);
    defineScheduledConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineSharedSendsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineForwardsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineAiSummariesConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineSmartCategorizationConformance(fresh);
    defineActionsConformance(fresh);
    defineRepliesConformance(fresh);
    defineSendReadsConformance(fresh);
    defineTodayConformance(fresh);
    defineWaitingActsConformance(fresh);
    defineSpamConformance(fresh);
    defineFollowupsConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineOwedConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineRoutesConformance(fresh);
    defineDatedConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineHandoffConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineScheduleConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });

    defineDatedMutesConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineShownSendersConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineChoicesSyncConformance(fresh);
    defineThreadSyncConformance(fresh);
    defineAiActsConformance(fresh);
    defineCategorySyncConformance(fresh);
    definePersonRulesConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    definePutAwayConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineWhatMattersConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineAskConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });
    defineWritingConformance(fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });

    describe("reply destinations", () => {
      it("retains Reply-To through ingest, refresh and reopen without replacing it on partial updates", async () => {
        let store = await fresh();
        const [accountId] = await withAccounts(store);
        const replyTo = [{ name: "Support, Session", email: "session@help.test" }, { name: "List", email: "list@help.test" }];
        const incoming = msg({ accountId: accountId!, providerMsgId: "helpdesk", from: { name: "No reply", email: "noreply@help.test" }, replyTo });
        await ingest(store, [incoming]);
        const threadId = await threadOf(store, "helpdesk");
        expect((await store.threads.get(threadId))!.messages[0]).toMatchObject({ replyTo });
        await ingest(store, [msg({ ...incoming, replyTo: undefined, isRead: true })]);
        expect((await store.threads.get(threadId))!.messages[0]).toMatchObject({ replyTo, isRead: true });
        store = await harness.reopen(store);
        open.push(store);
        expect((await store.threads.get(threadId))!.messages[0]).toMatchObject({ replyTo });
        const changed = [{ name: "New destination", email: "new@help.test" }];
        await ingest(store, [{ ...incoming, replyTo: changed }]);
        expect((await store.threads.get(threadId))!.messages[0]).toMatchObject({ replyTo: changed });
        await ingest(store, [{ ...incoming, replyTo: [] }]);
        expect((await store.threads.get(threadId))!.messages[0]).toMatchObject({ replyTo: [] });
      });

      it("defaults missing Reply-To to an empty list", async () => {
        const store = await fresh();
        const [accountId] = await withAccounts(store);
        await ingest(store, [msg({ accountId: accountId!, providerMsgId: "legacy" })]);
        expect((await store.threads.get(await threadOf(store, "legacy")))!.messages[0]).toMatchObject({ replyTo: [] });
      });
    });

    describe("addresses repaired at read (plan 34)", () => {
      it("a recipient list an older parser stored mangled reads right (the user's report), and so does the list's From name", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [
          msg({
            accountId: a!,
            providerMsgId: "mangled",
            from: { name: "'Björn Peña'", email: "bjorn@acme.studio" },
            cc: [{ name: "_David_Sucre_L.?= <david@sucre.net> , Luis Alberto Medina", email: "lmedina@sucre.net" }],
          }),
        ]);
        const t = (await store.threads.get(await threadOf(store, "mangled")))!;
        expect(t.messages[0]!.cc).toEqual([
          { name: "David Sucre L.", email: "david@sucre.net" },
          { name: "Luis Alberto Medina", email: "lmedina@sucre.net" },
        ]);
        expect(t.messages[0]!.from).toEqual({ name: "Björn Peña", email: "bjorn@acme.studio" });
        expect(t.thread.fromName).toBe("Björn Peña");
      });

      it("a stored Reply-To is repaired at read but never split, and an address valid as stored is kept exactly (reconciliation review)", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const replyTo = [{ name: "Support <audit@thirdparty.test>, Helpdesk", email: "session@help.test" }, { name: "'Support'", email: "'support@example.com" }];
        await ingest(store, [msg({ accountId: a!, providerMsgId: "rt-repair", replyTo, cc: [{ name: "", email: "o'brien@x.ie" }] })]);
        const m = (await store.threads.get(await threadOf(store, "rt-repair")))!.messages[0]!;
        expect(m.replyTo).toEqual([
          { name: "Support, Helpdesk", email: "session@help.test" },
          { name: "Support", email: "'support@example.com" },
        ]);
        expect(m.cc).toEqual([{ name: "", email: "o'brien@x.ie" }]);
      });
    });

    describe("threading", () => {
      it("joins replies to their parent via In-Reply-To / References", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "root", rfcMessageId: "<root@x>" })]);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "r1", inReplyTo: "<ROOT@x>", references: ["<root@x>"] })]);
        expect(await threadOf(store, "r1")).toBe(await threadOf(store, "root"));
      });

      it("threads a parent that arrives after its reply (out-of-order sync)", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "child", references: ["parent@x"] })]);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "parent", rfcMessageId: "parent@x" })]);
        expect(await threadOf(store, "parent")).toBe(await threadOf(store, "child"));
        expect((await store.debug.snapshot()).threads).toHaveLength(1);
      });

      it("merges two threads bridged by a later message and keeps both threads' categories", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "x", rfcMessageId: "x@x" }), msg({ accountId: a!, providerMsgId: "y", rfcMessageId: "y@x" })]);
        const [tx, ty] = [await threadOf(store, "x"), await threadOf(store, "y")];
        expect(tx).not.toBe(ty);
        const work = await store.categories.create("Work", "brown");
        const travel = await store.categories.create("Travel", "cyan");
        await store.categories.add({ categoryId: work.id, threadIds: [tx], addedBy: "user", now: NOW });
        await store.categories.add({ categoryId: travel.id, threadIds: [ty], addedBy: "user", now: NOW });
        await ingest(store, [msg({ accountId: a!, providerMsgId: "bridge", references: ["x@x", "y@x"] })]);
        const merged = await threadOf(store, "bridge");
        expect(await threadOf(store, "x")).toBe(merged);
        expect(await threadOf(store, "y")).toBe(merged);
        const t = (await store.debug.snapshot()).threads.find((x) => x.id === merged)!;
        expect(t.categoryIds.sort((p, q) => p - q)).toEqual([work.id, travel.id]);
        expect(t.messageCount).toBe(3);
        await store.debug.verify();
      });

      it("plan 391: two replies to an original neither store holds are one conversation, in either order and in one batch", async () => {
        const store = await fresh();
        const [, a] = await withAccounts(store);
        // apart, one after the other
        await ingest(store, [msg({ accountId: a!, providerMsgId: "sib1", inReplyTo: "<gone@x>", references: ["<gone@x>"] })]);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "sib2", inReplyTo: "gone@x", references: ["gone@x"] })]);
        expect(await threadOf(store, "sib2")).toBe(await threadOf(store, "sib1"));
        // a reply naming only one sibling, and one sharing only an ancestor nobody holds, join the same conversation
        await ingest(store, [msg({ accountId: a!, providerMsgId: "nephew", rfcMessageId: "nephew@x", inReplyTo: "sib2-id@x", references: [] })]);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "sib2b", rfcMessageId: "sib2-id@x", inReplyTo: "gone@x", references: ["gone@x"] })]);
        expect(await threadOf(store, "nephew")).toBe(await threadOf(store, "sib1"));
        await ingest(store, [msg({ accountId: a!, providerMsgId: "cousin", inReplyTo: "also-gone@x", references: ["gone@x", "also-gone@x"] })]);
        expect(await threadOf(store, "cousin")).toBe(await threadOf(store, "sib1"));
        // in one batch, the root shared past a long References list (beyond the probe's tail)
        const chain = Array.from({ length: 40 }, (_, i) => `hop${i}@x`);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "far1", inReplyTo: "hop39@x", references: ["lost-root@x", ...chain] }),
          msg({ accountId: a!, providerMsgId: "far2", inReplyTo: "other@x", references: ["lost-root@x", "other@x"] }),
        ]);
        expect(await threadOf(store, "far2")).toBe(await threadOf(store, "far1"));
        expect(await threadOf(store, "far1")).not.toBe(await threadOf(store, "sib1"));
        expect((await store.debug.snapshot()).threads).toHaveLength(2);
        await store.debug.verify();
      });

      // Codex code review: a reply being written to one half of a conversation follows it when the halves join
      it("plan 391: a draft on a conversation that joins another moves with it", async () => {
        const store = await fresh();
        const [, a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "sib1", inReplyTo: "gone@x", references: ["gone@x"] })]);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "nephew", rfcMessageId: "nephew@x", inReplyTo: "sib2-id@x", references: [] })]);
        const nephew = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === "nephew")!;
        expect(nephew.threadId).not.toBe(await threadOf(store, "sib1"));
        const draft = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: nephew.threadId, inReplyToMessageId: nephew.id, to: [], cc: [], subject: "Re", bodyText: "half written" }, 0))!;
        // the message both answer arrives: the two halves are one conversation, and the draft is on it
        await ingest(store, [msg({ accountId: a!, providerMsgId: "sib2", rfcMessageId: "sib2-id@x", inReplyTo: "gone@x", references: ["gone@x"] })]);
        const joined = await threadOf(store, "sib1");
        expect(await threadOf(store, "nephew")).toBe(joined);
        expect((await store.drafts.list()).find((d) => d.id === draft.id)).toMatchObject({ thread_id: joined, body_text: "half written" });
        await store.debug.verify();
      });

      it("plan 391: a shared reference never joins conversations a provider names, nor another account's", async () => {
        const store = await fresh();
        const [g, i] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: g!, providerMsgId: "g1", providerThreadId: "T1", inReplyTo: "gone@x", references: ["gone@x"] }),
          msg({ accountId: g!, providerMsgId: "g2", providerThreadId: "T2", inReplyTo: "gone@x", references: ["gone@x"] }),
          msg({ accountId: i!, providerMsgId: "i1", inReplyTo: "gone@x", references: ["gone@x"] }),
        ]);
        // a message of the Gmail account that came without its thread id never merges Gmail's two conversations
        await ingest(store, [msg({ accountId: g!, providerMsgId: "g3", inReplyTo: "gone@x", references: ["gone@x"] })]);
        const [t1, t2, t3] = [await threadOf(store, "g1"), await threadOf(store, "g2"), await threadOf(store, "g3")];
        expect(new Set([t1, t2, t3]).size).toBe(3);
        expect(await threadOf(store, "i1")).not.toBe(t1);
        expect(await threadOf(store, "i1")).not.toBe(t2);
        await store.debug.verify();
      });

      it("never merges on subject alone, nor across accounts", async () => {
        const store = await fresh();
        const [a, b] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "s1", subject: "Factura marzo" }),
          msg({ accountId: a!, providerMsgId: "s2", subject: "RE: Factura marzo" }),
          msg({ accountId: a!, providerMsgId: "acct-a", rfcMessageId: "shared@x" }),
          msg({ accountId: b!, providerMsgId: "acct-b", inReplyTo: "shared@x" }),
        ]);
        expect(await threadOf(store, "s1")).not.toBe(await threadOf(store, "s2"));
        expect(await threadOf(store, "acct-a")).not.toBe(await threadOf(store, "acct-b"));
      });

      it("uses the provider thread id (Gmail) when present", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "g1", providerThreadId: "T1" }),
          msg({ accountId: a!, providerMsgId: "g2", providerThreadId: "T1", subject: "unrelated" }),
          msg({ accountId: a!, providerMsgId: "g3", providerThreadId: "T2" }),
        ]);
        expect(await threadOf(store, "g1")).toBe(await threadOf(store, "g2"));
        expect(await threadOf(store, "g3")).not.toBe(await threadOf(store, "g1"));
      });

      it("upserts by provider id: flags refresh, no duplicate rows", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "u", isRead: false })]);
        const r = await ingest(store, [msg({ accountId: a!, providerMsgId: "u", isRead: true })]);
        expect(r.inserted).toEqual([]);
        expect((await store.debug.snapshot()).messages.map((m) => m.isRead)).toEqual([true]);
      });

      it("adopts the optimistic local copy when the server copy of a sent message syncs", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "local:op1", rfcMessageId: "<abc@me>", isSent: true, inInbox: false })]);
        const r = await ingest(store, [msg({ accountId: a!, providerMsgId: "imap-77", rfcMessageId: "abc@me", isSent: true, inInbox: false, isRead: true })]);
        expect(r.inserted).toEqual([]);
        expect((await store.debug.snapshot()).messages.map((m) => m.providerMsgId)).toEqual(["imap-77"]);
      });
    });

    describe("derived thread state", () => {
      it("an archived conversation returns to the inbox when a new reply arrives, keeping its categories", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "root", rfcMessageId: "r@x" })]);
        const t = await threadOf(store, "root");
        const cat = await store.categories.create("Clientes", "emerald");
        await store.categories.add({ categoryId: cat.id, threadIds: [t], addedBy: "user", now: NOW });
        await store.threads.act({ threadIds: [t], action: "archive", signal: null, now: NOW });
        expect((await store.debug.snapshot()).threads[0]!.inInbox).toBe(false);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "reply", inReplyTo: "r@x", date: 1_900_000_000_000 })]);
        expect((await store.debug.snapshot()).threads[0]).toMatchObject({ id: t, inInbox: true, messageCount: 2, lastDate: 1_900_000_000_000, categoryIds: [cat.id] });
      });

      it("never reuses a message id, even after deleting the newest message", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const first = await ingest(store, [msg({ accountId: a! }), msg({ accountId: a! })]);
        await store.sync.remove([first.inserted[1]!]);
        const next = await ingest(store, [msg({ accountId: a! })]);
        expect(next.inserted[0]).toBeGreaterThan(first.inserted[1]!);
      });

      it("deleting the last message of a thread deletes the thread", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const r = await ingest(store, [msg({ accountId: a!, providerMsgId: "only" })]);
        expect((await store.sync.remove(r.inserted)).touched).toHaveLength(1);
        expect((await store.debug.snapshot()).threads).toEqual([]);
        await store.debug.verify();
      });

      // after any random sequence of ingests, actions and deletes, thread aggregates equal a from-scratch recomputation
      it("stays consistent with an independent recomputation under random operations", async () => {
        const store = await fresh();
        const accounts = await withAccounts(store, 2);
        let seed = 7;
        const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
        const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
        const actions: ThreadAction[] = ["archive", "trash", "spam", "notSpam", "moveToInbox", "markRead", "markUnread", "star", "unstar"];
        const rfcIds: string[] = [];
        for (let step = 0; step < 400; step++) {
          const r = rand();
          if (r < 0.5 || rfcIds.length === 0) {
            const id = `rnd${step}@x`;
            const parent = rfcIds.length && rand() < 0.6 ? pick(rfcIds) : null;
            await ingest(store, [
              msg({
                accountId: pick(accounts),
                rfcMessageId: id,
                inReplyTo: parent,
                date: 1_700_000_000_000 + Math.floor(rand() * 1e9),
                isRead: rand() < 0.5,
                isSent: rand() < 0.2,
                inInbox: rand() < 0.7,
                isSpam: rand() < 0.05,
                isTrash: rand() < 0.05,
                isStarred: rand() < 0.1,
                hasAttachments: rand() < 0.2,
              }),
            ]);
            rfcIds.push(id);
          } else if (r < 0.9) {
            const threads = (await store.debug.snapshot()).threads.map((t) => t.id);
            if (threads.length) await store.threads.act({ threadIds: [pick(threads), pick(threads)], action: pick(actions), signal: null, now: NOW });
          } else {
            const ids = (await store.debug.snapshot()).messages.map((m) => m.id);
            if (ids.length) await store.sync.remove([pick(ids)]);
          }
        }
        const snap = await store.debug.snapshot();
        const byThread = new Map<number, SnapshotMessage[]>();
        for (const m of snap.messages) byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m]);
        expect(snap.threads.length).toBe(byThread.size);
        for (const t of snap.threads) {
          const ms = byThread.get(t.id)!;
          const live = ms.filter((m) => !m.isTrash);
          expect({ messageCount: t.messageCount, unreadCount: t.unreadCount, inInbox: t.inInbox, inTrash: t.inTrash, inSpam: t.inSpam, hasSent: t.hasSent, isStarred: t.isStarred, hasAttachments: t.hasAttachments }).toEqual({
            messageCount: ms.length,
            unreadCount: live.some((m) => !m.isSpam) ? live.filter((m) => !m.isRead && !m.isSpam).length : live.filter((m) => !m.isRead).length,
            inInbox: ms.some((m) => m.inInbox && !m.isTrash && !m.isSpam),
            inTrash: ms.every((m) => m.isTrash),
            inSpam: live.length > 0 && live.every((m) => m.isSpam),
            hasSent: ms.some((m) => m.isSent && !m.isTrash && !m.isSpam),
            isStarred: ms.some((m) => m.isStarred && !m.isTrash),
            hasAttachments: ms.some((m) => m.hasAttachments),
          });
        }
        await store.debug.verify();
      });
    });

    describe("actions", () => {
      it("archive: Gmail hears it for the whole conversation it changes, IMAP for the messages that were in the inbox (plan 229)", async () => {
        const store = await fresh();
        const [gmail, imap] = await withAccounts(store);
        for (const [a, p] of [[gmail!, "g"], [imap!, "i"]] as const) {
          await ingest(store, [
            msg({ accountId: a, providerMsgId: `${p}-in`, rfcMessageId: `${p}@x`, inInbox: true, date: 1000 }),
            // your reply, as this copy stored it: Gmail may have put it in your Inbox since
            msg({ accountId: a, providerMsgId: `${p}-sent`, inReplyTo: `${p}@x`, inInbox: false, isSent: true, date: 2000 }),
            msg({ accountId: a, providerMsgId: `${p}-trash`, inReplyTo: `${p}@x`, inInbox: false, isTrash: true, date: 3000 }),
          ]);
        }
        const rows = (await store.debug.snapshot()).messages;
        const idOf = (p: string) => rows.find((m) => m.providerMsgId === p)!.id;
        for (const [a, p, named] of [[gmail!, "g", ["g-in", "g-sent", "g-trash"]], [imap!, "i", ["i-in"]]] as const) {
          const t = await threadOf(store, `${p}-in`);
          const r = await store.threads.act({ threadIds: [t], action: "archive", signal: null, now: NOW });
          expect(r.opIds).toHaveLength(1);
          expect((await store.ops.get(r.opIds[0]!))!).toMatchObject({ account_id: a, kind: "archive", target_json: JSON.stringify({ messageIds: named.map(idOf) }) });
          // only what changed here is journaled (an undo puts back what Terno showed)
          expect(r.before.map((m) => m.id)).toEqual([idOf(`${p}-in`)]);
          // a second archive is a no-op: nothing changes here, nothing is sent
          expect(await store.threads.act({ threadIds: [t], action: "archive", signal: null, now: NOW })).toEqual({ threadIds: [], opIds: [], before: [] });
        }
      });

      it("Gmail's whole conversation keeps each action's own reach: unread and star the latest, Not spam its spam, Move to Inbox the mail received (plan 229)", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store, 1);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "m1", rfcMessageId: "m@x", date: 1000, isRead: true, inInbox: false }),
          msg({ accountId: a!, providerMsgId: "m2", inReplyTo: "m@x", date: 2000, isRead: false, inInbox: false, isSent: true }),
          msg({ accountId: a!, providerMsgId: "m3", inReplyTo: "m@x", date: 3000, isRead: true, inInbox: false }),
        ]);
        const rows = (await store.debug.snapshot()).messages;
        const idOf = (p: string) => rows.find((m) => m.providerMsgId === p)!.id;
        const t = await threadOf(store, "m1");
        const named = async (action: Parameters<MailStore["threads"]["act"]>[0]["action"]) => {
          const r = await store.threads.act({ threadIds: [t], action, signal: null, now: NOW });
          return Promise.all(r.opIds.map(async (id) => (JSON.parse((await store.ops.get(id))!.target_json) as { messageIds: number[] }).messageIds));
        };
        expect(await named("markRead")).toEqual([["m1", "m2", "m3"].map(idOf)]);
        expect(await named("markUnread")).toEqual([[idOf("m3")]]);
        expect(await named("star")).toEqual([[idOf("m3")]]);
        expect(await named("moveToInbox")).toEqual([["m1", "m3"].map(idOf)]);
        await store.threads.act({ threadIds: [t], action: "spam", signal: null, now: NOW });
        await store.threads.restore({ messages: [{ id: idOf("m1"), isRead: true, isStarred: false, inInbox: false, isTrash: false, isSpam: false }], now: NOW });
        // m1 is out of Spam here: Not spam moves to the Inbox only what's in Spam
        expect(await named("notSpam")).toEqual([["m2", "m3"].map(idOf)]);
      });

      it("Trash names only what isn't in Trash yet, and a long conversation only its newest messages besides what changed (plan 229, Codex code review)", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store, 1);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "x0", rfcMessageId: "x@x", date: 1000, isTrash: true, inInbox: false, isRead: true }),
          ...Array.from({ length: 30 }, (_, i) => msg({ accountId: a!, providerMsgId: `x${i + 1}`, inReplyTo: "x@x", date: 1001 + i, isRead: i !== 0 })),
        ]);
        const rows = (await store.debug.snapshot()).messages;
        const idOf = (p: string) => rows.find((m) => m.providerMsgId === p)!.id;
        const t = await threadOf(store, "x1");
        const target = async (action: "markRead" | "trash") => {
          const r = await store.threads.act({ threadIds: [t], action, signal: null, now: NOW });
          return [...(await store.debug.snapshot()).ops.find((o) => o.id === r.opIds[0])!.messageIds].sort((x, y) => x - y);
        };
        // x1 is the one unread (and the oldest after x0): it, and the 20 newest besides it
        expect(await target("markRead")).toEqual([idOf("x1"), ...Array.from({ length: 20 }, (_, i) => idOf(`x${11 + i}`))].sort((x, y) => x - y));
        // each Trash is its own request, and one Gmail no longer has stops the rest: x0 (in Trash already) isn't named
        expect(await target("trash")).toEqual(Array.from({ length: 30 }, (_, i) => idOf(`x${i + 1}`)).sort((x, y) => x - y));
      });

      describe("undo puts each message back exactly", () => {
        const state = (m: { id: number; isRead: boolean; isStarred: boolean; inInbox: boolean; isTrash: boolean; isSpam: boolean }) => ({ id: m.id, isRead: m.isRead, isStarred: m.isStarred, inInbox: m.inInbox, isTrash: m.isTrash, isSpam: m.isSpam });
        const states = async (store: MailStore) => (await store.debug.snapshot()).messages.map(state).sort((x, y) => x.id - y.id);

        it("mixed read states: marking read and restoring leaves the read ones read", async () => {
          const store = await fresh();
          const [a] = await withAccounts(store);
          await ingest(store, [
            msg({ accountId: a!, providerMsgId: "a1", rfcMessageId: "a@x", date: 1000, isRead: true }),
            msg({ accountId: a!, providerMsgId: "a2", inReplyTo: "a@x", date: 2000, isRead: false }),
            msg({ accountId: a!, providerMsgId: "b1", rfcMessageId: "b@x", date: 3000, isRead: true }),
          ]);
          const before = await states(store);
          const ts = [await threadOf(store, "a1"), await threadOf(store, "b1")];
          const r = await store.threads.act({ threadIds: ts, action: "markRead", signal: null, now: NOW });
          // only the message that changed is journaled, as it was
          expect(r.before).toEqual(before.filter((m) => !m.isRead).map((m) => ({ ...m, only: "read" })));
          const back = await store.threads.restore({ messages: r.before, now: NOW + 1 });
          expect(await states(store)).toEqual(before);
          expect(back.threadIds).toEqual([ts[0]]);
          const ops = (await store.debug.snapshot()).ops;
          // plan 229: the read named the whole conversation; the undo's unread takes back its changed message: Gmail
          // hears each message as Terno shows it, whatever it held
          const ids = new Map((await store.debug.snapshot()).messages.map((m) => [m.providerMsgId, m.id]));
          expect(ops.filter((o) => o.kind === "markRead" || o.kind === "markUnread").map((o) => [o.kind, o.messageIds])).toEqual([["markRead", [ids.get("a1")]], ["markUnread", [ids.get("a2")]]]);
        });

        it("archived then trashed: the undo returns them to the archive, not the inbox, with ops in order", async () => {
          const store = await fresh();
          const [a] = await withAccounts(store);
          await ingest(store, [msg({ accountId: a!, providerMsgId: "arch", inInbox: false }), msg({ accountId: a!, providerMsgId: "inb", inInbox: true })]);
          const before = await states(store);
          const ts = [await threadOf(store, "arch"), await threadOf(store, "inb")];
          const r = await store.threads.act({ threadIds: ts, action: "trash", signal: null, now: NOW });
          expect(r.before).toHaveLength(2);
          await store.threads.restore({ messages: r.before, now: NOW + 1 });
          expect(await states(store)).toEqual(before);
          const snap = await store.debug.snapshot();
          const arch = snap.messages.find((m) => m.providerMsgId === "arch")!.id;
          const inb = snap.messages.find((m) => m.providerMsgId === "inb")!.id;
          expect(snap.threads.find((t) => t.id === ts[0])).toMatchObject({ inInbox: false, inTrash: false });
          // the provider: the trash, then out of it through the inbox; the archived one goes on to the archive
          const restoring = snap.ops.filter((o) => o.kind !== "trash");
          expect(restoring.map((o) => [o.kind, [...o.messageIds].sort()])).toEqual([
            ["moveToInbox", [arch, inb].sort()],
            ["archive", [arch]],
          ]);
        });

        it("starred messages: every one that was starred is starred again, the others aren't", async () => {
          const store = await fresh();
          const [a] = await withAccounts(store);
          await ingest(store, [
            msg({ accountId: a!, providerMsgId: "s1", rfcMessageId: "s@x", date: 1000, isStarred: true }),
            msg({ accountId: a!, providerMsgId: "s2", inReplyTo: "s@x", date: 2000, isStarred: false }),
            msg({ accountId: a!, providerMsgId: "s3", inReplyTo: "s@x", date: 3000, isStarred: true }),
          ]);
          const before = await states(store);
          const t = await threadOf(store, "s1");
          const r = await store.threads.act({ threadIds: [t], action: "unstar", signal: null, now: NOW });
          expect(r.before.map((m) => m.isStarred)).toEqual([true, true]);
          await store.threads.restore({ messages: r.before, now: NOW + 1 });
          expect(await states(store)).toEqual(before);
          expect((await store.debug.snapshot()).threads.find((x) => x.id === t)!.isStarred).toBe(true);
          // a message deleted meanwhile is skipped
          expect(await store.threads.restore({ messages: [{ id: 987_654, isRead: true, isStarred: true, inInbox: true, isTrash: false, isSpam: false }], now: NOW })).toEqual({ threadIds: [], opIds: [] });
        });
      });

      it("markUnread and star act on the latest message only; unstar clears all", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "old", rfcMessageId: "o@x", date: 1000, isRead: true, isStarred: true }),
          msg({ accountId: a!, providerMsgId: "new", inReplyTo: "o@x", date: 2000, isRead: true }),
        ]);
        const t = await threadOf(store, "old");
        const ids = new Map((await store.debug.snapshot()).messages.map((m) => [m.providerMsgId, m.id]));
        const targets = async (action: ThreadAction) => {
          const r = await store.threads.act({ threadIds: [t], action, signal: null, now: NOW });
          return (JSON.parse((await store.ops.get(r.opIds[0]!))!.target_json) as { messageIds: number[] }).messageIds.sort();
        };
        expect(await targets("markUnread")).toEqual([ids.get("new")]);
        expect(await targets("star")).toEqual([ids.get("new")]);
        expect(await targets("unstar")).toEqual([ids.get("old")!, ids.get("new")!].sort());
      });

      it("moveToInbox restores received mail but leaves my sent replies out of the inbox", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "recv", rfcMessageId: "q@x", inInbox: false, isTrash: true }),
          msg({ accountId: a!, providerMsgId: "mine", inReplyTo: "q@x", inInbox: false, isSent: true, isTrash: true }),
        ]);
        const t = await threadOf(store, "recv");
        await store.threads.act({ threadIds: [t], action: "moveToInbox", signal: null, now: NOW });
        const snap = await store.debug.snapshot();
        expect(snap.messages.map((m) => [m.providerMsgId, m.inInbox, m.isTrash]).sort()).toEqual([
          ["mine", false, true],
          ["recv", true, false],
        ]);
        expect(snap.threads[0]).toMatchObject({ inInbox: true, inTrash: false });
      });

      it("explicit user signals are logged only when the action changed something", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "n", from: { name: "News", email: "news@brew.com" } })]);
        const t = await threadOf(store, "n");
        await store.threads.act({ threadIds: [t], action: "archive", signal: "archive", now: NOW });
        await store.threads.act({ threadIds: [t], action: "archive", signal: "archive", now: NOW });
        expect(await store.learning.actionsSince(0)).toEqual([{ action: "archive", fromEmail: "news@brew.com", fromDomain: "brew.com", listId: null, at: NOW }]);
      });

      it("filters act on every matched message, at most once each, and their ops commit with the slice", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "promo" }], actions: [{ type: "star" }] };
        await store.filters.save({ name: "promos", enabled: true, source: "manual", rule }, NOW);
        const r = await ingest(store, [msg({ accountId: a!, rfcMessageId: "s1@x", subject: "Promo 1", date: 1 }), msg({ accountId: a!, inReplyTo: "s1@x", subject: "Re: Promo 1", date: 2 })]);
        expect(r.opIds).toHaveLength(1);
        expect((await store.debug.snapshot()).messages.every((m) => m.isStarred)).toBe(true);
        const f = (await store.filters.list())[0]!;
        const again = await store.filters.applyChunk(f.id, JSON.stringify(f.rule), r.inserted, NOW);
        expect(again).toEqual({ applied: 0, touched: [], opIds: [], placed: [] });
        await expect(store.filters.applyChunk(f.id, JSON.stringify({ ...f.rule, actions: [] }), r.inserted, NOW)).rejects.toThrow(/changed/);
        // editing the rule forgets what the old definition was applied to
        await store.filters.save({ id: f.id, name: f.name, enabled: true, source: "manual", rule: { ...rule, actions: [{ type: "markRead" }] } }, NOW);
        const edited = (await store.filters.get(f.id))!;
        expect((await store.filters.applyChunk(f.id, JSON.stringify(edited.rule), r.inserted, NOW)).applied).toBe(2);
      });

      it("plan 393: domains take their subdomains on a label boundary and recipients match one by one, in every query path, as core says", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const senders = ["x@example.com", "x@news.example.com", "x@badexample.com", "x@example.com.evil.test", "x@localhost", "x@a.localhost"];
        const lists = [
          [{ name: "Ana Ruiz", email: "ana@example.com" }, { name: "", email: "bob@news.example.com" }, { name: "Carla Gómez", email: "carla@badexample.com" }],
          [{ name: "", email: "dan@other.test" }, { name: "Eva", email: "eva@a.example.com" }],
          [{ name: "", email: "x@badexample.com" }],
        ];
        await ingest(store, [
          ...senders.map((email) => msg({ accountId: a!, from: { name: "Shop example.com", email } })),
          ...lists.map((to) => msg({ accountId: a!, from: { name: "N", email: "n@other.test" }, to: to.slice(0, 1), cc: to.slice(1) })),
        ]);
        const live = (await store.debug.snapshot()).messages;
        const range = (await store.filters.messageIdRange())!;
        const conditions: FilterRule["conditions"] = [
          ...["example.com", "@example.com", ".example.com", "localhost"].flatMap((value) => [
            { field: "fromDomain" as const, op: "equals" as const, value },
            { field: "fromDomain" as const, op: "endsWith" as const, value },
            { field: "from" as const, op: "endsWith" as const, value },
            { field: "recipients" as const, op: "endsWith" as const, value },
          ]),
          { field: "fromDomain", op: "equals", value: "example.com", negate: true },
          { field: "recipients", op: "endsWith", value: "example.com", negate: true },
          { field: "recipients", op: "startsWith", value: "bob@" },
          { field: "recipients", op: "startsWith", value: "carla" },
          { field: "recipients", op: "equals", value: "eva@a.example.com" },
          { field: "recipients", op: "equals", value: "Ana Ruiz" },
          { field: "recipients", op: "endsWith", value: "gómez carla@badexample.com" },
          { field: "recipients", op: "startsWith", value: "ruiz" },
        ];
        const rules: FilterRule[] = [
          ...conditions.map((c): FilterRule => ({ match: "all", conditions: [c], actions: [{ type: "archive" }] })),
          // a domain beside another condition, and in an "any" rule: the index walk only where every match needs it
          { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "example.com" }, { field: "from", op: "contains", value: "x@" }], actions: [{ type: "archive" }] },
          { match: "any", conditions: [{ field: "fromDomain", op: "equals", value: "example.com" }, { field: "recipients", op: "endsWith", value: "other.test" }], actions: [{ type: "archive" }] },
        ];
        const ids = live.map((m) => m.id);
        let nonTrivial = 0;
        for (const rule of rules) {
          const expected = live.filter((m) => evaluateRule(rule, { accountId: m.accountId, fromName: m.fromName, fromEmail: m.fromEmail, recipients: m.recipients, subject: m.subject, bodyText: m.bodyText, listId: m.listId, hasAttachments: m.hasAttachments, date: m.date }, NOW));
          const want = expected.map((m) => m.id).sort((p, q) => p - q);
          if (want.length > 0 && want.length < live.length) nonTrivial++;
          expect((await store.filters.matchWindow(rule, NOW, { from: range.lo, to: range.hi })).sort((p, q) => p - q), JSON.stringify(rule)).toEqual(want);
          expect((await store.filters.matchMessages(rule, NOW, ids)).sort((p, q) => p - q), JSON.stringify(rule)).toEqual(want);
          const preview = await store.filters.preview(rule, NOW, 50);
          expect(preview.sample.map((t) => t.id).sort((p, q) => p - q), JSON.stringify(rule)).toEqual([...new Set(expected.map((m) => m.threadId))].sort((p, q) => p - q));
        }
        // all but the deliberate misses ("starts with ruiz", "ends with localhost" among the recipients) pick some, not all
        expect(nonTrivial).toBe(rules.length - 2);
      });

      it("plan 393: a domain whose rule would reach one of your own (its parent) is never offered as a scope", async () => {
        const store = await fresh();
        const { account } = await store.accounts.create({ kind: "imap", email: "me@staff.shop.test", displayName: "Work", color: "brown", now: 0 });
        await ingest(store, [
          msg({ accountId: account.id, providerMsgId: "parent", from: { name: "Shop", email: "promo@shop.test" }, subject: "Oferta" }),
          msg({ accountId: account.id, providerMsgId: "sibling", from: { name: "Shop", email: "promo@news.shop.test" }, subject: "Oferta" }),
        ]);
        const kinds = async (id: string) => (await store.similar.scopes([await threadOf(store, id)])).scopes.map((sc) => sc.kind === "domain" ? `domain:${sc.domain}` : sc.kind);
        expect(await kinds("parent")).toEqual(["sender", "subject"]);
        expect(await kinds("sibling")).toEqual(["sender", "subject", "domain:news.shop.test"]);
        // filing two senders of it: neither the domain chip nor a filter for it
        await ingest(store, [msg({ accountId: account.id, providerMsgId: "parent2", from: { name: "Shop", email: "deals@shop.test" }, subject: "Más" })]);
        const cat = (await store.categories.create("Compras", "amber")).id;
        const quick = await store.categorize.quickActions(cat, [await threadOf(store, "parent"), await threadOf(store, "parent2")], null);
        expect(quick.domain).toBeNull();
        expect(quick.filterDraft).toBeNull();
      });
    });

    describe("ops state machine", () => {
      it.each(["succeeded", "unknown", "failed", "queued", "auth", "network"] as const)("late failure callbacks cannot change a %s send", async (state) => {
        let store = await fresh();
        const [accountId] = await withAccounts(store);
        const send = await store.compose.queueSend({ accountId: accountId!, to: [{ name: "", email: "receiver@example.com" }], cc: [], bcc: [], subject: "once", bodyText: "hello", recordReply: false, now: 0 });
        await store.ops.claimReady(0, 20);
        if (state === "succeeded") await store.ops.complete(send.opId, { providerMsgId: "accepted" }, 1);
        else if (state === "unknown") await store.ops.markUnknown(send.opId, "acknowledgement lost", 1);
        else if (state === "failed") await store.ops.fail(send.opId, "rejected", false, 1);
        else if (state === "queued") await store.ops.release(send.opId, 1);
        else if (state === "auth") await store.ops.awaitAuth(send.opId, "sign in", 1);
        else await store.ops.fail(send.opId, "offline", true, 1, { network: true, keepAttempt: true });
        const settled = await store.ops.get(send.opId);
        expect(await store.ops.fail(send.opId, "late storage failure", true, 2)).toBe(settled!.state);
        await store.ops.markUnknown(send.opId, "late recovery", 3);
        expect(await store.ops.get(send.opId)).toEqual(settled);
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.ops.get(send.opId)).toEqual(settled);
        if (state !== "queued") {
          expect(await store.ops.claimReady(3_600_000, 20)).toEqual([]);
          expect(await store.ops.nextAttemptAt()).toBeNull();
        }
      });

      async function mailbox(n = 2) {
        const store = await fresh();
        const [a, b] = await withAccounts(store);
        const threads: number[] = [];
        for (let i = 0; i < n; i++) {
          const m = msg({ accountId: a!, isRead: false });
          await ingest(store, [m]);
          threads.push(await threadOf(store, m.providerMsgId!));
        }
        const act = async (thread: number, action: ThreadAction, now = 0) => (await store.threads.act({ threadIds: [thread], action, signal: null, now })).opIds[0] ?? null;
        return { store, a: a!, b: b!, threads, act };
      }
      const targetOf = async (store: MailStore, id: string) => (JSON.parse((await store.ops.get(id))!.target_json) as { messageIds?: number[] }).messageIds;

      it("claims in sequence order, retries with exponential backoff, then fails terminally", async () => {
        const { store, threads, act } = await mailbox();
        const first = (await act(threads[0]!, "archive"))!;
        const second = (await act(threads[1]!, "trash"))!;
        expect((await store.ops.claimReady(0, 20)).map((o) => o.id)).toEqual([first, second]);
        await store.ops.complete(second, undefined, 0);
        let now = 0;
        const delays: number[] = [];
        for (let attempt = 1; attempt <= 8; attempt++) {
          const state = await store.ops.fail(first, "ECONNRESET", true, now);
          const op = (await store.ops.get(first))!;
          if (attempt < 8) {
            expect(state).toBe("queued");
            delays.push(op.next_attempt_at - now);
            expect(await store.ops.claimReady(op.next_attempt_at - 1, 20)).toEqual([]);
            now = op.next_attempt_at;
            expect((await store.ops.claimReady(now, 20)).map((o) => o.id)).toEqual([first]);
          } else {
            expect(state).toBe("failed");
          }
        }
        expect(delays.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
        expect(Math.max(...delays)).toBeLessThanOrEqual(300_000);
      });

      it("an op the server keeps deferring (SMTP 4xx, IMAP throttling) is retried for a day, 5 min apart at most, then fails", async () => {
        const { store, threads, act } = await mailbox();
        const id = (await act(threads[0]!, "archive"))!;
        const created = (await store.ops.get(id))!.created_at;
        let now = created, tries = 0;
        for (;;) {
          expect((await store.ops.claimReady(now, 20)).map((o) => o.id)).toEqual([id]);
          tries++;
          const state = await store.ops.fail(id, "421 4.7.0 Try again later", true, now, { deferred: true });
          if (state === "failed") break;
          expect(state).toBe("queued");
          const next = (await store.ops.get(id))!.next_attempt_at;
          expect(next - now).toBeLessThanOrEqual(300_000);
          now = next;
        }
        // far more than eight tries, and the last one only once a day had passed
        expect(tries).toBeGreaterThan(200);
        expect(now - created).toBeGreaterThanOrEqual(DEFERRED_RETRY_MS);
      });

      it("an op waiting for the user to sign in again keeps its attempts, schedules nothing, and resumes at once for its account", async () => {
        const { store, a, b, threads, act } = await mailbox(2);
        const first = (await act(threads[0]!, "archive"))!;
        const second = (await act(threads[1]!, "star"))!;
        for (let round = 0; round < 12; round++) {
          const claimed = (await store.ops.claimReady(round * 600_000, 20)).map((o) => o.id);
          expect(claimed, `round ${round}`).toEqual(round === 0 ? [first, second] : []);
          for (const id of claimed) await store.ops.awaitAuth(id, "Vuelve a conectar la cuenta", round * 600_000);
        }
        for (const id of [first, second]) expect(await store.ops.get(id)).toMatchObject({ state: "queued", attempts: 0, last_error: "Vuelve a conectar la cuenta" });
        // nothing to schedule: a timer would spin on it
        expect(await store.ops.nextAttemptAt()).toBeNull();
        expect(await store.ops.resumeAuth(b, 10_000_000)).toEqual([]);
        expect((await store.ops.resumeAuth(a, 10_000_000)).sort()).toEqual([first, second].sort());
        expect((await store.ops.claimReady(10_000_000, 20)).map((o) => o.id)).toEqual([first, second]);
      });

      it("plan 20: an op that couldn't reach its server waits for the network; an outage never uses up its attempts", async () => {
        const { store, a, b, threads, act } = await mailbox(2);
        const send = (await act(threads[0]!, "archive"))!;
        // ten network changes during one outage: each resume, a claim, the same failure, parked again with the attempt given back
        for (let round = 0; round < 10; round++) {
          const now = round * 60_000;
          expect((await store.ops.claimReady(now, 20)).map((o) => o.id), `round ${round}`).toEqual([send]);
          expect(await store.ops.fail(send, "ECONNREFUSED", true, now, { network: true, keepAttempt: true })).toBe("queued");
          // parked: nothing to schedule (a timer would spin) and nothing claimable
          expect(await store.ops.nextAttemptAt()).toBeNull();
          expect(await store.ops.claimReady(now + 3_600_000, 20)).toEqual([]);
          expect(await store.ops.resumeNetwork(b, now)).toEqual([]);
          expect(await store.ops.resumeNetwork(a, now)).toEqual([send]);
        }
        expect(await store.ops.get(send)).toMatchObject({ state: "queued", attempts: 0, last_error: "ECONNREFUSED" });
        // the account syncs fine but its server stays unreachable: real tries, the 8th fails
        for (let attempt = 1; attempt <= 8; attempt++) {
          expect((await store.ops.claimReady(10_000_000, 20)).map((o) => o.id)).toEqual([send]);
          const state = await store.ops.fail(send, "ENOTFOUND", true, 10_000_000, { network: true, keepAttempt: false });
          expect(state).toBe(attempt < 8 ? "queued" : "failed");
          if (attempt < 8) expect((await store.ops.resumeNetwork(null, 10_000_000)).length).toBe(1);
        }
      });

      it("plan 20: a location op blocked behind a parked one isn't due (the worker never spins on it)", async () => {
        const { store, threads, act } = await mailbox(1);
        const archive = (await act(threads[0]!, "archive"))!;
        expect((await store.ops.claimReady(0, 20)).map((o) => o.id)).toEqual([archive]);
        await store.ops.fail(archive, "ECONNRESET", true, 0, { network: true, keepAttempt: true });
        // the user then trashes the same thread: due now, but it must wait for the archive
        const trash = (await act(threads[0]!, "trash", 1))!;
        expect(await store.ops.claimReady(5, 20)).toEqual([]);
        expect(await store.ops.nextAttemptAt()).toBeNull();
        // the same with a plain backoff: the next wake is the blocker's, not the blocked op's (already due)
        await store.ops.resumeNetwork(null, 10);
        expect((await store.ops.claimReady(10, 20)).map((o) => o.id)).toEqual([archive]);
        await store.ops.fail(archive, "HTTP 503", true, 10);
        expect(await store.ops.nextAttemptAt()).toBe((await store.ops.get(archive))!.next_attempt_at);
        expect((await store.ops.get(trash))!.state).toBe("queued");
      });

      it("plan 20 (Codex review): scheduling with thousands of location ops queued on one thread stays fast", async () => {
        const { store, threads, act } = await mailbox(1);
        const first = (await act(threads[0]!, "archive"))!;
        await store.ops.claimReady(0, 20);
        await store.ops.fail(first, "ECONNRESET", true, 0, { network: true, keepAttempt: true });
        // the user keeps moving the same thread while its first move waits for the network
        for (let i = 0; i < 3000; i++) await act(threads[0]!, i % 2 ? "archive" : "moveToInbox", i + 1);
        const started = performance.now();
        expect(await store.ops.nextAttemptAt()).toBeNull();
        expect(await store.ops.claimReady(10_000, 25)).toEqual([]);
        const took = performance.now() - started;
        // one pass over the targets, not one per op (3,000 ops cost 0.3 s that way, 10,000 cost 3 s)
        expect(took).toBeLessThan(100);
      });

      it("non-retryable failures fail immediately", async () => {
        const { store, threads, act } = await mailbox(1);
        const id = (await act(threads[0]!, "archive"))!;
        await store.ops.claimReady(0, 20);
        expect(await store.ops.fail(id, "Mailbox does not exist", false, 0)).toBe("failed");
      });

      it("a queued flag op undone before sync is superseded by the newest (read → unread), as is one in backoff, never one running (plan 229)", async () => {
        const { store, threads, act } = await mailbox(2);
        expect(await act(threads[0]!, "markRead")).toBeTruthy();
        const unread = await act(threads[0]!, "markUnread");
        expect(unread).toBeTruthy();
        expect((await store.debug.snapshot()).ops.map((o) => o.kind)).toEqual(["markUnread"]);
        await store.ops.claimReady(0, 20);
        await store.ops.complete(unread!, undefined, 0);
        const star = (await act(threads[1]!, "star"))!;
        await store.ops.claimReady(0, 20);
        expect(await act(threads[1]!, "unstar", 1)).toBeTruthy(); // running: the server may already be starred
        await store.ops.fail(star, "response lost", true, 2);
        expect((await store.debug.snapshot()).ops.filter((o) => o.state !== "succeeded").map((o) => o.kind)).toEqual(["unstar"]); // the retry yields to the newer intent
      });

      it("a newer op supersedes the overlapping part of an older op waiting in backoff", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "t1" }), msg({ accountId: a!, providerMsgId: "t2" })]);
        const [t1, t2] = [await threadOf(store, "t1"), await threadOf(store, "t2")];
        const ids = new Map((await store.debug.snapshot()).messages.map((m) => [m.threadId, m.id]));
        const older = (await store.threads.act({ threadIds: [t1, t2], action: "markRead", signal: null, now: 0 })).opIds[0]!;
        await store.ops.claimReady(0, 20);
        await store.ops.fail(older, "ETIMEDOUT", true, 0);
        await store.threads.act({ threadIds: [t2], action: "markUnread", signal: null, now: 1 });
        expect(await targetOf(store, older)).toEqual([ids.get(t1)]);
        await store.threads.act({ threadIds: [t1], action: "markUnread", signal: null, now: 2 });
        expect(await store.ops.get(older)).toBeNull();
      });

      it("location ops are never superseded and run in order per message", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "s", isSpam: true, inInbox: false })]);
        const t = await threadOf(store, "s");
        const notSpam = (await store.threads.act({ threadIds: [t], action: "notSpam", signal: null, now: 0 })).opIds[0]!;
        await store.ops.claimReady(0, 20);
        await store.ops.fail(notSpam, "ETIMEDOUT", true, 0);
        const archive = (await store.threads.act({ threadIds: [t], action: "archive", signal: null, now: 1 })).opIds[0]!;
        expect(await store.ops.get(notSpam)).not.toBeNull();
        expect(await store.ops.claimReady(1, 20)).toEqual([]); // archive waits behind notSpam
        const ready = await store.ops.claimReady((await store.ops.get(notSpam))!.next_attempt_at, 20);
        expect(ready.map((o) => o.id)).toEqual([notSpam]);
        await store.ops.complete(notSpam, undefined, 0);
        expect((await store.ops.claimReady(10 ** 13, 20)).map((o) => o.id)).toEqual([archive]);
      });

      it("deleting messages removes them from unsettled ops", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const r = await ingest(store, [msg({ accountId: a!, providerMsgId: "d1", rfcMessageId: "d@x" }), msg({ accountId: a!, providerMsgId: "d2", inReplyTo: "d@x" })]);
        const op = (await store.threads.act({ threadIds: [await threadOf(store, "d1")], action: "trash", signal: null, now: 0 })).opIds[0]!;
        await store.sync.remove([r.inserted[1]!]);
        expect(await targetOf(store, op)).toEqual([r.inserted[0]]);
        await store.sync.remove([r.inserted[0]!]);
        expect(await store.ops.get(op)).toBeNull();
      });

      it("crash recovery: running sends become unknown (never resent), other running ops requeue, across a reopen", async () => {
        const box = await mailbox(1);
        const { a, threads, act } = box;
        let store = box.store;
        const send = await store.compose.queueSend({ accountId: a, to: [{ name: "", email: "x@y.com" }], cc: [], bcc: [], subject: "hi", bodyText: ".", recordReply: false, now: 0 });
        const archive = (await act(threads[0]!, "archive"))!;
        expect((await store.ops.claimReady(0, 20)).map((o) => o.id).sort()).toEqual([send.opId, archive].sort());
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.ops.recover(1)).toEqual({ requeued: 1, unknown: 1 });
        expect((await store.ops.get(send.opId))!.state).toBe("unknown");
        expect((await store.ops.claimReady(10 ** 13, 20)).map((o) => o.id)).toEqual([archive]);
        // unknown is never claimed again; discarding removes the optimistic copy and its empty thread
        expect((await store.ops.resolveUnknown(send.opId, "discard", 2)).touched).toEqual([send.threadId]);
        expect((await store.debug.snapshot()).threads.map((t) => t.id)).toEqual(threads);
      });

      it("a claimed op released before it started goes back as it was: queued, its attempt given back, never 'unknown' after a reopen", async () => {
        const box = await mailbox(1);
        const { a, act, threads } = box;
        let store = box.store;
        const send = await store.compose.queueSend({ accountId: a, to: [{ name: "", email: "x@y.com" }], cc: [], bcc: [], subject: "hi", bodyText: ".", recordReply: false, now: 0 });
        const archive = (await act(threads[0]!, "archive"))!;
        expect((await store.ops.claimReady(0, 20)).map((o) => o.id).sort()).toEqual([send.opId, archive].sort());
        await store.ops.release(send.opId, 5);
        expect(await store.ops.get(send.opId)).toMatchObject({ state: "queued", attempts: 0 });
        // a settled op is left alone
        await store.ops.complete(archive, undefined, 6);
        await store.ops.release(archive, 7);
        expect((await store.ops.get(archive))!.state).toBe("succeeded");
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.ops.recover(8)).toEqual({ requeued: 0, unknown: 0 });
        expect((await store.ops.claimReady(9, 20)).map((o) => o.id)).toEqual([send.opId]);
      });

      it("reports messages with unsettled ops per account, and sync doesn't clobber their optimistic state", async () => {
        const { store, a, threads, act } = await mailbox(2);
        const done = (await act(threads[0]!, "archive"))!;
        await act(threads[1]!, "markRead");
        await store.ops.claimReady(0, 20);
        await store.ops.complete(done, undefined, 0);
        const snap = await store.debug.snapshot();
        const pendingMsg = snap.messages.find((m) => m.threadId === threads[1])!.id;
        expect([...(await store.sync.pendingMessageIds(a))]).toEqual([pendingMsg]);
        const settled = snap.messages.find((m) => m.threadId === threads[0])!.id;
        await store.sync.updateFlags(a, [{ messageId: pendingMsg, flags: { isRead: false } }, { messageId: settled, flags: { inInbox: true } }]);
        const after = await store.debug.snapshot();
        expect(after.messages.find((m) => m.id === pendingMsg)!.isRead).toBe(true);
        expect(after.threads.find((t) => t.id === threads[0])!.inInbox).toBe(true);
      });

      it("plan 16: a rich send queues its HTML with the text, and the sent copy reads as HTML at once", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const html = "<!DOCTYPE html><html><body><div><b>Hola</b></div></body></html>";
        const send = await store.compose.queueSend({ accountId: a!, to: [{ name: "", email: "x@y.com" }], cc: [], bcc: [], subject: "rico", bodyText: "Hola", bodyHtml: html, recordReply: false, now: 0 });
        const [op] = await store.ops.claimReady(0, 20);
        expect(JSON.parse(op!.payload_json)).toMatchObject({ text: "Hola", html });
        const detail = (await store.threads.get(send.threadId))!;
        expect(detail.messages.at(-1)).toMatchObject({ bodyText: "Hola", bodyHtml: html });
        // a plain send stays plain: no html in the payload
        await store.compose.queueSend({ accountId: a!, to: [{ name: "", email: "x@y.com" }], cc: [], bcc: [], subject: "plano", bodyText: "texto", recordReply: false, now: 0 });
        const [plain] = await store.ops.claimReady(0, 20);
        expect(JSON.parse(plain!.payload_json)).not.toHaveProperty("html");
      });

      it("op completion adopts the provider's ids for a sent message (and its thread)", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const send = await store.compose.queueSend({ accountId: a!, to: [{ name: "", email: "x@y.com" }], cc: [], bcc: [], subject: "hi", bodyText: ".", recordReply: false, now: 0 });
        await store.ops.claimReady(0, 20);
        const done = await store.ops.complete(send.opId, { providerMsgId: "srv-1", providerThreadId: "T-NEW" }, 1);
        expect(done.touched).toEqual([send.threadId]);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "g-reply", providerThreadId: "T-NEW" })]);
        expect(await threadOf(store, "g-reply")).toBe(send.threadId);
        expect((await store.debug.snapshot()).messages.map((m) => m.providerMsgId).sort()).toEqual(["g-reply", "srv-1"]);
      });
    });

    describe("on the seeded mailbox", () => {
      let store: MailStore;
      let snap: StoreSnapshot;
      beforeAll(async () => {
        store = await harness.open();
        await seedThroughCommands(store, generateDataset({ threads: 2500, accounts: 4, seed: 11, now: NOW }), NOW);
        snap = await store.debug.snapshot();
      }, 120_000);
      afterAll(async () => {
        await store.debug.verify();
        await store.close();
      });

      defineSearchConformance(
        `${name} (threads.search)`,
        async () => ({
          now: NOW,
          corpus: async () => corpusOf(await store.debug.snapshot()),
          search: async (query, scope, cursor, limit) => {
            const page = await store.threads.searchText({ query, ...scope, cursor, limit, now: NOW });
            return { threadIds: page.items.map((t) => t.id), nextCursor: page.nextCursor, strategy: page.strategy };
          },
        }),
        { strategies: harness.strategies, pageSize: harness.searchPageSize },
      );

      it("a search narrowed to conversations with attachments (plan 15) keeps exactly those threads, page by page, the same in both stores", async () => {
        const docs = snap.search.threads;
        const attach = new Set(snap.threads.filter((t) => t.hasAttachments).map((t) => t.id));
        for (const [query, keep] of [
          ["in:all", (t: (typeof docs)[number]) => !t.inTrash && !t.inSpam],
          ["in:inbox", (t: (typeof docs)[number]) => t.inInbox],
        ] as const) {
          const ids: number[] = [];
          let cursor: Parameters<typeof store.threads.searchText>[0]["cursor"];
          do {
            const page = await store.threads.searchText({ query, threadAttachments: true, limit: 97, cursor, now: NOW });
            ids.push(...page.items.map((t) => t.id));
            expect(page.items.every((t) => t.hasAttachments), query).toBe(true);
            cursor = page.nextCursor ?? undefined;
          } while (cursor);
          const expected = docs.filter((t) => keep(t) && attach.has(t.threadId)).sort(byRecency).map((t) => t.threadId);
          expect(ids, query).toEqual(expected);
        }
      });

      it("keyset pagination returns every thread exactly once, in order, for every view, account and category", async () => {
        const docs = snap.search.threads;
        expect(new Set(docs.map((t) => t.lastDate)).size).toBeLessThan(docs.length); // the fixture has ties
        const scopes: { accountId?: number; categoryId?: number }[] = [{}, { accountId: snap.accounts[1]!.id }, { categoryId: snap.categories[0]!.id }];
        for (const view of VIEWS) {
          for (const scope of scopes) {
            // and the quick filters' pages (plan 12's unread, plan 15's attachments and starred): the same walk, the rest left out
            const attach = new Set(snap.threads.filter((t) => t.hasAttachments).map((t) => t.id));
            const keeps = { none: () => true, unread: (t: (typeof docs)[number]) => t.unreadCount > 0, attachments: (t: (typeof docs)[number]) => attach.has(t.threadId), starred: (t: (typeof docs)[number]) => t.isStarred };
            for (const filter of ["none", "unread", "attachments", "starred"] as const) {
              const ids: number[] = [];
              let cursor: Cursor | undefined;
              do {
                const page = await store.threads.list({ view, limit: 53, cursor, ...scope, ...(filter === "none" ? {} : { filter }) });
                ids.push(...page.items.map((t) => t.id));
                cursor = page.nextCursor ?? undefined;
              } while (cursor);
              const expected = docs
                .filter((t) => VIEW_TEST[view](t) && (scope.accountId === undefined || t.accountId === scope.accountId) && (scope.categoryId === undefined || t.categoryIds.includes(scope.categoryId)) && keeps[filter](t))
                .sort(listOrder(view, snap.messages))
                .map((t) => t.threadId);
              expect(ids, `${view} ${JSON.stringify(scope)} filter=${filter}`).toEqual(expected);
              if (filter !== "none") {
                expect(await store.threads.scopeCount({ view, ...scope, filter, limit: 100_000 }), `${view} ${JSON.stringify(scope)} ${filter} count`).toBe(expected.length);
                const scoped = await store.threads.scopeIds({ view, ...scope, filter, limit: 100_000 });
                expect(scoped, `${view} ${JSON.stringify(scope)} ${filter} scope ids`).toEqual([...expected].sort((a, b) => a - b));
              }
              // plan 12's unreadOnly is the same as filter "unread"
              if (filter === "unread") {
                const legacy = await store.threads.list({ view, limit: 500, ...scope, unreadOnly: true });
                expect(legacy.items.map((t) => t.id)).toEqual(expected.slice(0, 500));
              }
            }
          }
        }
      });

      it("sidebar counts equal a brute-force count of unread threads", async () => {
        const counts = await store.threads.counts(NOW);
        const inbox = snap.threads.filter((t) => t.inInbox && t.unreadCount > 0);
        expect(counts.inboxUnread).toBe(inbox.length);
        for (const [accountId, n] of Object.entries(counts.inboxUnreadByAccount)) expect(n).toBe(inbox.filter((t) => t.accountId === Number(accountId)).length);
        for (const c of snap.categories) {
          const members = snap.threads.filter((t) => t.categoryIds.includes(c.id) && !t.inTrash && !t.inSpam);
          expect(counts.categoryTotal[c.id] ?? 0, c.name).toBe(members.length);
          // plan 483: a category's unread is its Inbox's (the category's list)
          expect(counts.categoryUnread[c.id] ?? 0, c.name).toBe(members.filter((t) => t.unreadCount > 0 && t.inInbox).length);
        }
      });

      it("filter rules: matching (SQL compiler or not) agrees with core's evaluator on every message, 120+ generated rules", async () => {
        const toRule = (m: SnapshotMessage): RuleMessage => ({
          accountId: m.accountId,
          fromName: m.fromName,
          fromEmail: m.fromEmail,
          recipients: m.recipients,
          subject: m.subject,
          bodyText: m.bodyText,
          bodyComplete: m.bodyState === "full",
          listId: m.listId,
          hasAttachments: m.hasAttachments,
          date: m.date,
        });
        const live = snap.messages.filter((m) => !m.isTrash && !m.isSpam);
        const range = (await store.filters.messageIdRange())!;
        let nonTrivial = 0;
        const every = harness.ruleSample ?? 1;
        const rules = generateRules(snap.messages).filter((_, i) => i % every === 0);
        expect(new Set(rules.flatMap((rule) => rule.conditions.map((c) => c.field))).size).toBeGreaterThanOrEqual(10); // each field still reaches the store's mapping
        for (const rule of rules) {
          const expected = live.filter((m) => evaluateRule(rule, toRule(m), NOW)).map((m) => m.id).sort((p, q) => p - q);
          const actual = (await store.filters.matchWindow(rule, NOW, { from: range.lo, to: range.hi })).sort((p, q) => p - q);
          expect(actual, JSON.stringify(rule)).toEqual(expected);
          if (expected.length > 0 && expected.length < live.length) nonTrivial++;
          const preview = await store.filters.preview(rule, NOW, 5);
          expect(preview.count).toBe(new Set(live.filter((m) => expected.includes(m.id)).map((m) => m.threadId)).size);
        }
        expect(nonTrivial).toBeGreaterThan(60 / every);
        // 160+ rules, each a full scan (a text rule reads every complete body in IDB)
      }, 30_000);
    });

    describe("categorization", () => {
      async function setup() {
        const store = await fresh();
        const [acct] = await withAccounts(store, 1);
        const cat = (await store.categories.create("Facturas", "amber")).id;
        const other = (await store.categories.create("Lecturas", "violet")).id;
        const thread = async (over: Partial<Parameters<typeof msg>[0]> = {}) => {
          const m = msg({ accountId: acct!, from: { name: "Uber Receipts", email: "uber.receipts@uber.com" }, subject: "Tu recibo · $10.00", bodyText: "Total $10.00 MXN. Factura 12.", date: NOW - 10 * DAY, ...over });
          await ingest(store, [m]);
          return threadOf(store, m.providerMsgId!);
        };
        const examples = async () => (await store.debug.snapshot()).examples;
        return { store, acct: acct!, cat, other, thread, examples };
      }

      it("explicit adds record a positive example in the same command; filter and auto adds never train", async () => {
        const { store, cat, thread, examples } = await setup();
        const [a, b, c, d] = [await thread(), await thread(), await thread(), await thread()];
        const user = await store.categories.add({ categoryId: cat, threadIds: [a, a], addedBy: "user", now: NOW });
        expect(user.added).toEqual([a]);
        expect(user.deltas.map((x) => x.op)).toEqual(["unbackground", "train"]);
        await store.categories.add({ categoryId: cat, threadIds: [b], addedBy: "agent", now: NOW });
        await store.categories.add({ categoryId: cat, threadIds: [c], addedBy: "filter", now: NOW });
        expect((await store.categories.add({ categoryId: cat, threadIds: [d], addedBy: "auto", now: NOW })).deltas.map((x) => x.op)).toEqual(["unbackground"]);
        expect(await examples()).toEqual([
          { threadId: a, categoryId: cat, label: 1, weight: 1, source: "user", content: true, sender: "uber.receipts@uber.com", batchId: null },
          { threadId: b, categoryId: cat, label: 1, weight: 0.5, source: "agent", content: true, sender: "uber.receipts@uber.com", batchId: null },
        ]);
        expect(await store.categories.add({ categoryId: cat, threadIds: [a], addedBy: "user", now: NOW })).toEqual({ added: [], deltas: [] });
      });

      it("bulk adds weigh half and stop teaching content after 50 per sender and category", async () => {
        const { store, cat, other, thread, examples } = await setup();
        const ids: number[] = [];
        for (let i = 0; i < 53; i++) ids.push(await thread());
        await store.categories.add({ categoryId: cat, threadIds: ids, addedBy: "bulk", now: NOW, batchId: 1 });
        const rows = (await examples()).filter((e) => e.categoryId === cat);
        expect(rows.every((e) => e.weight === 0.5 && e.source === "bulk")).toBe(true);
        expect(rows.filter((e) => e.content)).toHaveLength(50);
        await store.categories.add({ categoryId: other, threadIds: ids.slice(0, 3), addedBy: "bulk", now: NOW });
        expect((await examples()).filter((e) => e.categoryId === other && e.content)).toHaveLength(3);
      });

      it("a user removal is a strong negative and replaces the positive; filing again lifts it", async () => {
        const { store, cat, thread, examples } = await setup();
        const a = await thread();
        await store.categories.add({ categoryId: cat, threadIds: [a], addedBy: "user", now: NOW });
        const r = await store.categories.remove({ categoryId: cat, threadIds: [a, 999_999], reason: "user", now: NOW + 1 });
        expect(r.removed).toEqual([a]);
        expect(r.deltas.map((d) => [d.op, d.op === "train" || d.op === "untrain" ? d.example.label : null])).toEqual([["untrain", 1], ["train", -1], ["background", null]]);
        expect(await examples()).toMatchObject([{ threadId: a, label: -1, weight: 3, source: "removal" }]);
        const back = await store.categories.add({ categoryId: cat, threadIds: [a], addedBy: "user", now: NOW + 2 });
        expect(back.deltas.filter((d) => d.op !== "unbackground").map((d) => d.op)).toEqual(["untrain", "train"]);
        expect(await examples()).toMatchObject([{ threadId: a, label: 1, source: "user" }]);
      });

      it("undo takes back the user's own add without learning a negative", async () => {
        const { store, cat, thread, examples } = await setup();
        const a = await thread();
        await store.categories.add({ categoryId: cat, threadIds: [a], addedBy: "user", now: NOW });
        const r = await store.categories.remove({ categoryId: cat, threadIds: [a], reason: "undo", now: NOW });
        expect(r.deltas.map((d) => d.op)).toEqual(["untrain", "background"]);
        expect(await examples()).toEqual([]);
        expect((await store.debug.snapshot()).memberships).toEqual([]);
      });

      it("batch undo removes exactly the batch's rows and examples, once", async () => {
        const { store, cat, thread, examples } = await setup();
        const [before, a, b] = [await thread(), await thread(), await thread()];
        await store.categories.add({ categoryId: cat, threadIds: [before], addedBy: "user", now: NOW });
        const batch = await store.categories.createBatch(cat, "snackbar", { kind: "sender", email: "uber.receipts@uber.com" }, NOW);
        expect((await store.categories.add({ categoryId: cat, threadIds: [before, a, b], addedBy: "bulk", now: NOW, batchId: batch })).added).toEqual([a, b]);
        const undo = await store.categories.undoBatchPart(batch, await store.categories.batchThreads(batch), NOW + 1);
        await store.categories.finishUndo(batch, NOW + 1);
        expect(undo.removed.sort()).toEqual([a, b].sort());
        expect(undo.deltas.map((d) => d.op)).toEqual(["untrain", "untrain", "background", "background"]);
        expect((await store.debug.snapshot()).memberships.map((m) => m.threadId)).toEqual([before]);
        expect((await examples()).map((e) => e.threadId)).toEqual([before]);
        expect((await store.categories.undoBatchPart(batch, [a, b], NOW + 2)).removed).toEqual([]);
      });

      it("a merge honors the newest explicit decision per category: a removal is not undone by the other half", async () => {
        const { store, acct, cat } = await setup();
        const ana = { name: "Ana", email: "ana@cafealtura.mx" };
        const a = msg({ accountId: acct, rfcMessageId: "ma@x", from: ana });
        const c = msg({ accountId: acct, rfcMessageId: "mc@x", references: ["mb@x"], from: ana });
        await ingest(store, [a, c]);
        const [ta, tc] = [await threadOf(store, a.providerMsgId!), await threadOf(store, c.providerMsgId!)];
        await store.categories.add({ categoryId: cat, threadIds: [tc], addedBy: "user", now: NOW - 10 * DAY });
        await store.categories.add({ categoryId: cat, threadIds: [ta], addedBy: "user", now: NOW - 5 * DAY });
        await store.categories.remove({ categoryId: cat, threadIds: [ta], reason: "user", now: NOW - DAY });
        const r = await ingest(store, [msg({ accountId: acct, rfcMessageId: "mb@x", references: ["ma@x"], from: ana })]);
        const snap = await store.debug.snapshot();
        expect(Math.min(ta, tc)).toBe(ta);
        expect(snap.memberships).toEqual([]);
        expect(snap.examples.map((e) => [e.threadId, e.label])).toEqual([[ta, -1]]);
        expect(r.deltas.map((d) => [d.op, "example" in d ? d.example.label : null])).toEqual([["untrain", 1]]);
      });

      it("a merge keeps the category when the newest decision is a filing", async () => {
        const { store, acct, cat } = await setup();
        const ana = { name: "Ana", email: "ana@cafealtura.mx" };
        const a = msg({ accountId: acct, rfcMessageId: "na@x", from: ana });
        const c = msg({ accountId: acct, rfcMessageId: "nc@x", references: ["nb@x"], from: ana });
        await ingest(store, [a, c]);
        const [ta, tc] = [await threadOf(store, a.providerMsgId!), await threadOf(store, c.providerMsgId!)];
        await store.categories.add({ categoryId: cat, threadIds: [ta], addedBy: "user", now: NOW - 10 * DAY });
        await store.categories.remove({ categoryId: cat, threadIds: [ta], reason: "user", now: NOW - 9 * DAY });
        await store.categories.add({ categoryId: cat, threadIds: [tc], addedBy: "user", now: NOW - DAY });
        const r = await ingest(store, [msg({ accountId: acct, rfcMessageId: "nb@x", references: ["na@x"], from: ana })]);
        const snap = await store.debug.snapshot();
        expect(snap.memberships).toMatchObject([{ threadId: ta, addedBy: "user" }]);
        expect(snap.examples.map((e) => [e.threadId, e.label])).toEqual([[ta, 1]]);
        expect(r.deltas.map((d) => [d.op, "example" in d ? d.example.label : null])).toEqual([["untrain", -1]]);
      });

      it("a command that fails records nothing", async () => {
        const { store, cat, thread, examples } = await setup();
        // e.g. the category was deleted meanwhile
        const a = await thread();
        await expect(store.categories.add({ categoryId: cat + 987_654, threadIds: [a], addedBy: "user", now: NOW })).rejects.toThrow();
        expect(await examples()).toEqual([]);
        expect((await store.debug.snapshot()).memberships).toEqual([]);
      });

      /** A move as the backend runs it: recorded, applied in slices, then trained. */
      const applyAll = async (store: MailStore, batchId: number) => {
        for (const t of await store.categories.movePending(batchId)) await store.categories.applyMoveSlice(batchId, [t], NOW);
      };
      /** Its undo: started, memberships back in slices; returns what those slices removed and restored. */
      const undoAll = async (store: MailStore, batchId: number) => {
        expect(await store.categories.undoMoveBegin(batchId, NOW + 1)).toBe(true);
        const out = { removed: [] as number[], restored: [] as number[] };
        for (const t of await store.categories.movePending(batchId)) {
          const r = await store.categories.undoMoveSlice(batchId, [t], NOW + 1);
          out.removed.push(...r.removed);
          out.restored.push(...r.restored);
        }
        return out;
      };

      it("a move is applied in slices (one unit each) and trained in slices; its undo restores the source", async () => {
        const { store, cat, other, thread } = await setup();
        const [t1, t2] = [await thread(), await thread()];
        await store.categories.add({ categoryId: cat, threadIds: [t1, t2], addedBy: "user", now: NOW });
        const m = await store.categories.beginMove({ to: other, threadIds: [t1, t2], addedBy: "user", now: NOW, source: "dnd" });
        expect(await store.categories.movePhase(m.batchId)).toBe("moving");
        // nothing moved yet; one slice moves exactly its threads
        expect((await store.debug.snapshot()).memberships.map((x) => x.categoryId)).toEqual([cat, cat]);
        const first = await store.categories.applyMoveSlice(m.batchId, [t1], NOW);
        expect(first.touched).toEqual([t1]);
        expect((await store.debug.snapshot()).memberships.map((x) => [x.threadId, x.categoryId]).sort()).toEqual([[t1, other], [t2, cat]].sort());
        await applyAll(store, m.batchId);
        expect((await store.debug.snapshot()).memberships.map((x) => x.categoryId)).toEqual([other, other]);
        const outcome = await store.categories.moveOutcome(m.batchId);
        expect([outcome.added, outcome.moved]).toEqual([[t1, t2].sort((a, b) => a - b), [t1, t2].sort((a, b) => a - b)]);
        expect(await store.categories.movePhase(m.batchId)).toBe("training");
        await store.categories.trainMoveSlice(m.batchId, await store.categories.movePending(m.batchId), NOW);
        expect(await store.categories.movePhase(m.batchId)).toBe("done");
        const undo = await undoAll(store, m.batchId);
        expect([undo.removed.sort(), undo.restored.sort()]).toEqual([[t1, t2].sort(), [t1, t2].sort()]);
        expect(await store.categories.movePhase(m.batchId)).toBe("restoring");
        await store.categories.restoreMoveSlice(m.batchId, await store.categories.movePending(m.batchId));
        const snap = await store.debug.snapshot();
        expect(snap.memberships.map((x) => x.categoryId)).toEqual([cat, cat]);
        expect(snap.examples.map((e) => [e.categoryId, e.label])).toEqual([[cat, 1], [cat, 1]]);
      });

      it("a move is exclusive: every other category is left, each gets a removal example, undo restores every source exactly", async () => {
        const { store, cat, other, thread, examples } = await setup();
        const third = (await store.categories.create("Viajes", "cyan")).id;
        // t1 in cat + other (two batches, two origins), t2 only in the destination already, t3 in cat + the destination
        const [t1, t2, t3] = [await thread(), await thread(), await thread()];
        const bulk = await store.categories.createBatch(cat, "snackbar", { kind: "sender", email: "uber.receipts@uber.com" }, NOW - DAY);
        await store.categories.add({ categoryId: cat, threadIds: [t1, t3], addedBy: "bulk", now: NOW - DAY, batchId: bulk });
        await store.categories.add({ categoryId: other, threadIds: [t1], addedBy: "user", now: NOW - 2 * DAY });
        await store.categories.add({ categoryId: third, threadIds: [t2, t3], addedBy: "user", now: NOW - 3 * DAY });
        const before = await store.debug.snapshot();
        const m = await store.categories.beginMove({ to: third, threadIds: [t1, t2, t3], addedBy: "user", now: NOW, source: "dnd" });
        await applyAll(store, m.batchId);
        expect(await store.categories.moveOutcome(m.batchId)).toEqual({ added: [t1], moved: [t1, t3].sort((a, b) => a - b) });
        const after = (await store.debug.snapshot()).memberships.map((x) => [x.threadId, x.categoryId]).sort((a, b) => a[0]! - b[0]!);
        expect(after).toEqual([[t1, third], [t2, third], [t3, third]].sort((a, b) => a[0]! - b[0]!));
        await store.categories.trainMoveSlice(m.batchId, await store.categories.movePending(m.batchId), NOW);
        const trained = (await examples()).map((e) => [e.threadId, e.categoryId, e.label]).sort();
        // a positive in the destination for the thread it added; a removal example in each category left
        expect(trained).toEqual(
          [
            [t1, third, 1],
            [t1, cat, -1],
            [t1, other, -1],
            [t2, third, 1],
            [t3, cat, -1],
            [t3, third, 1],
          ].sort(),
        );
        const undo = await undoAll(store, m.batchId);
        expect(undo.removed).toEqual([t1]);
        expect(undo.restored).toEqual([t1, t3].sort((a, b) => a - b));
        await store.categories.restoreMoveSlice(m.batchId, await store.categories.movePending(m.batchId));
        const back = await store.debug.snapshot();
        const key = (x: { threadId: number; categoryId: number }) => `${x.threadId}:${x.categoryId}`;
        // every source row with its origin and batch, so undoing the earlier bulk batch still works
        expect([...back.memberships].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...before.memberships].sort((a, b) => key(a).localeCompare(key(b))));
        expect([...back.examples].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...before.examples].sort((a, b) => key(a).localeCompare(key(b))));
        expect((await store.categories.undoBatchPart(bulk, await store.categories.batchThreads(bulk), NOW + 2)).removed.sort()).toEqual([t1, t3].sort());
      });

      it("plan 77: a leave takes threads out of one category only (a removal example each); its undo restores rows and examples exactly", async () => {
        const { store, cat, other, thread, examples } = await setup();
        // t1 in cat (a bulk batch) and other, t2 in cat (filed by a filter: no example), t3 in neither
        const [t1, t2, t3] = [await thread(), await thread(), await thread()];
        const bulk = await store.categories.createBatch(cat, "snackbar", { kind: "sender", email: "uber.receipts@uber.com" }, NOW - DAY);
        await store.categories.add({ categoryId: cat, threadIds: [t1], addedBy: "bulk", now: NOW - DAY, batchId: bulk });
        await store.categories.add({ categoryId: cat, threadIds: [t2], addedBy: "filter", now: NOW - DAY });
        await store.categories.add({ categoryId: other, threadIds: [t1], addedBy: "user", now: NOW - 2 * DAY });
        const before = await store.debug.snapshot();
        const m = await store.categories.beginMove({ to: cat, threadIds: [t1, t2, t3], addedBy: "user", now: NOW, source: "sender", leave: true });
        await applyAll(store, m.batchId);
        expect(await store.categories.moveOutcome(m.batchId)).toEqual({ added: [], moved: [t1, t2].sort((a, b) => a - b) });
        expect((await store.debug.snapshot()).memberships.map((x) => [x.threadId, x.categoryId])).toEqual([[t1, other]]);
        await store.categories.trainMoveSlice(m.batchId, await store.categories.movePending(m.batchId), NOW);
        expect((await examples()).map((e) => [e.threadId, e.categoryId, e.label]).sort()).toEqual(
          [
            [t1, cat, -1],
            [t1, other, 1],
            [t2, cat, -1],
          ].sort(),
        );
        const undo = await undoAll(store, m.batchId);
        expect([undo.removed, undo.restored]).toEqual([[], [t1, t2].sort((a, b) => a - b)]);
        await store.categories.restoreMoveSlice(m.batchId, await store.categories.movePending(m.batchId));
        const back = await store.debug.snapshot();
        const key = (x: { threadId: number; categoryId: number }) => `${x.threadId}:${x.categoryId}`;
        // the filter's row is a filter's again, the bulk row still in its batch, the examples as they were
        expect([...back.memberships].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...before.memberships].sort((a, b) => key(a).localeCompare(key(b))));
        expect([...back.examples].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...before.examples].sort((a, b) => key(a).localeCompare(key(b))));
        expect((await store.categories.undoBatchPart(bulk, await store.categories.batchThreads(bulk), NOW + 2)).removed).toEqual([t1]);
      });

      it("a move older than a day can't be undone any more", async () => {
        const { store, cat, other, thread } = await setup();
        const t = await thread();
        await store.categories.add({ categoryId: cat, threadIds: [t], addedBy: "user", now: NOW });
        const m = await store.categories.beginMove({ to: other, threadIds: [t], addedBy: "user", now: NOW, source: "dnd" });
        await applyAll(store, m.batchId);
        await store.categories.trainMoveSlice(m.batchId, await store.categories.movePending(m.batchId), NOW);
        expect(await store.categories.movePhase(m.batchId)).toBe("done");
        // the next move, two days later, prunes it
        await store.categories.beginMove({ to: cat, threadIds: [t], addedBy: "user", now: NOW + 2 * DAY, source: "dnd" });
        expect(await store.categories.movePhase(m.batchId)).toBe("expired");
        await expect(store.categories.undoMoveBegin(m.batchId, NOW + 2 * DAY)).rejects.toThrow(/can no longer be undone/);
      });

      it("a thread already only in the destination is not moved; a multi-filed one dropped on one of its categories leaves the others", async () => {
        const { store, cat, other, thread } = await setup();
        const [only, multi] = [await thread(), await thread()];
        await store.categories.add({ categoryId: cat, threadIds: [only, multi], addedBy: "user", now: NOW });
        await store.categories.add({ categoryId: other, threadIds: [multi], addedBy: "user", now: NOW });
        const m = await store.categories.beginMove({ to: cat, threadIds: [only, multi], addedBy: "user", now: NOW, source: "dnd" });
        await applyAll(store, m.batchId);
        expect(await store.categories.moveOutcome(m.batchId)).toEqual({ added: [], moved: [multi] });
        expect((await store.debug.snapshot()).memberships.map((x) => [x.threadId, x.categoryId]).sort()).toEqual([[only, cat], [multi, cat]].sort());
      });

      it("a move interrupted by a crash resumes (moving, training, unmoving, restoring) after a reopen and comes back exactly", async () => {
        let store = await fresh();
        const a = (await store.categories.create("A", "rose")).id;
        const b = (await store.categories.create("B", "lime")).id;
        const c = (await store.categories.create("C", "cyan")).id;
        const [acct] = await withAccounts(store, 1);
        const ids: number[] = [];
        for (let i = 0; i < 4; i++) {
          const m = msg({ accountId: acct!, from: { name: "Ana", email: "ana@cafealtura.mx" }, subject: `Pedido ${i}`, bodyText: "Café de Veracruz, pedido semanal.", date: NOW - 10 * DAY });
          await ingest(store, [m]);
          ids.push(await threadOf(store, m.providerMsgId!));
        }
        await store.categories.add({ categoryId: a, threadIds: ids, addedBy: "user", now: NOW - DAY });
        await store.categories.add({ categoryId: b, threadIds: ids.slice(0, 2), addedBy: "user", now: NOW - DAY });
        const before = (await store.debug.snapshot()).memberships;
        const m = await store.categories.beginMove({ to: c, threadIds: ids, addedBy: "user", now: NOW, source: "dnd" });
        await store.categories.applyMoveSlice(m.batchId, ids.slice(0, 2), NOW);
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.categories.unfinishedMoves()).toEqual([{ batchId: m.batchId, phase: "moving" }]);
        expect((await store.categories.movePending(m.batchId)).sort()).toEqual(ids.slice(2).sort());
        await applyAll(store, m.batchId);
        expect((await store.debug.snapshot()).memberships.map((x) => x.categoryId)).toEqual(ids.map(() => c));
        await store.categories.trainMoveSlice(m.batchId, ids.slice(0, 1), NOW);
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.categories.unfinishedMoves()).toEqual([{ batchId: m.batchId, phase: "training" }]);
        expect((await store.categories.movePending(m.batchId)).sort()).toEqual(ids.slice(1).sort());
        await store.categories.trainMoveSlice(m.batchId, await store.categories.movePending(m.batchId), NOW);
        expect(await store.categories.unfinishedMoves()).toEqual([]);
        const removals = (await store.debug.snapshot()).examples.filter((e) => e.label === -1).map((e) => `${e.threadId}:${e.categoryId}`).sort();
        expect(removals).toEqual([...ids.map((t) => `${t}:${a}`), ...ids.slice(0, 2).map((t) => `${t}:${b}`)].sort());
        expect(await store.categories.undoMoveBegin(m.batchId, NOW + 1)).toBe(true);
        await store.categories.undoMoveSlice(m.batchId, ids.slice(0, 1), NOW + 1);
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.categories.unfinishedMoves()).toEqual([{ batchId: m.batchId, phase: "unmoving" }]);
        await store.categories.undoMoveSlice(m.batchId, await store.categories.movePending(m.batchId), NOW + 1);
        expect(await store.categories.unfinishedMoves()).toEqual([{ batchId: m.batchId, phase: "restoring" }]);
        store = await harness.reopen(store);
        open.push(store);
        await store.categories.restoreMoveSlice(m.batchId, await store.categories.movePending(m.batchId));
        expect(await store.categories.movePhase(m.batchId)).toBe("undone");
        const key = (x: { threadId: number; categoryId: number }) => `${x.threadId}:${x.categoryId}`;
        expect((await store.debug.snapshot()).memberships.map(key).sort()).toEqual(before.map(key).sort());
      });

      it("a view's scope ids and count are exactly its list, by account and by category, up to a limit", async () => {
        const { store, acct, cat, thread } = await setup();
        const ts = [await thread(), await thread(), await thread(), await thread({ subject: "otro" })];
        await store.categories.add({ categoryId: cat, threadIds: ts.slice(0, 3), addedBy: "user", now: NOW });
        await store.threads.act({ threadIds: [ts[0]!], action: "archive", signal: null, now: NOW });
        await store.threads.act({ threadIds: [ts[1]!], action: "trash", signal: null, now: NOW });
        const listed = async (p: { view: "inbox" | "all" | "trash"; accountId?: number; categoryId?: number }) => (await store.threads.list({ ...p, limit: 500 })).items.map((t) => t.id).sort((a, b) => a - b);
        for (const p of [{ view: "inbox" as const }, { view: "all" as const, categoryId: cat }, { view: "inbox" as const, accountId: acct }, { view: "trash" as const, categoryId: cat }, { view: "all" as const, accountId: acct + 999 }]) {
          const want = await listed(p);
          expect((await store.threads.scopeIds({ ...p, limit: 1000 })).sort((a, b) => a - b), JSON.stringify(p)).toEqual(want);
          expect(await store.threads.scopeCount({ ...p, limit: 1000 }), JSON.stringify(p)).toBe(want.length);
        }
        expect(await store.threads.scopeIds({ view: "all", limit: 2 })).toHaveLength(2);
        // keyset pages of one walk the whole view, ascending
        const walked: number[] = [];
        for (let after = 0; ; ) {
          const page = await store.threads.scopeIds({ view: "all", categoryId: cat, after, limit: 1 });
          if (page.length === 0) break;
          walked.push(...page);
          after = page[0]!;
        }
        expect(walked).toEqual(await listed({ view: "all", categoryId: cat }));
        expect(await store.threads.scopeCount({ view: "all", limit: 2 })).toBe(2);
      });

      it("the unread filter: lists, scope ids and counts hold the unread threads only, and follow reads, unreads and new mail", async () => {
        const { store, acct, cat, thread } = await setup();
        // newest first: t0 (unread), t1 (read), t2 (unread, archived), t3 (unread, in the category), t4 (read, in the category)
        const ts: number[] = [];
        for (const [i, isRead] of [false, true, false, false, true].entries()) ts.push(await thread({ isRead, date: NOW - (i + 1) * DAY, subject: `hilo ${i}` }));
        await store.categories.add({ categoryId: cat, threadIds: [ts[3]!, ts[4]!], addedBy: "user", now: NOW });
        await store.threads.act({ threadIds: [ts[2]!], action: "archive", signal: null, now: NOW });
        const list = async (p: { view: "inbox" | "all" | "archive"; accountId?: number; categoryId?: number; keepIds?: number[] }) => {
          const ids: number[] = [];
          let cursor: Cursor | undefined;
          do {
            const page = await store.threads.list({ ...p, unreadOnly: true, limit: 1, cursor });
            expect(page.items.every((t) => t.unread || p.keepIds?.includes(t.id)), JSON.stringify(p)).toBe(true);
            ids.push(...page.items.map((t) => t.id));
            cursor = page.nextCursor ?? undefined;
          } while (cursor);
          return ids;
        };
        const scope = async (p: { view: "inbox" | "all" | "archive"; accountId?: number; categoryId?: number }) => {
          const ids = await store.threads.scopeIds({ ...p, unreadOnly: true, limit: 1000 });
          expect(await store.threads.scopeCount({ ...p, unreadOnly: true, limit: 1000 }), JSON.stringify(p)).toBe(ids.length);
          return ids;
        };
        expect(await list({ view: "inbox" })).toEqual([ts[0], ts[3]]);
        expect(await list({ view: "archive" })).toEqual([ts[2]]);
        expect(await list({ view: "all" })).toEqual([ts[0], ts[2], ts[3]]);
        expect(await list({ view: "all", categoryId: cat })).toEqual([ts[3]]);
        expect(await list({ view: "inbox", accountId: acct })).toEqual([ts[0], ts[3]]);
        expect(await list({ view: "inbox", accountId: acct + 999 })).toEqual([]);
        expect(await scope({ view: "inbox" })).toEqual([ts[0], ts[3]].sort((a, b) => a! - b!));
        expect(await scope({ view: "all", categoryId: cat })).toEqual([ts[3]]);
        expect(await store.threads.scopeCount({ view: "all", unreadOnly: true, limit: 2 })).toBe(2);
        // a read leaves, an unread enters at its place, new mail comes in at the top
        await store.threads.act({ threadIds: [ts[0]!], action: "markRead", signal: null, now: NOW });
        await store.threads.act({ threadIds: [ts[1]!], action: "markUnread", signal: null, now: NOW });
        const fresh = await thread({ isRead: false, date: NOW, subject: "nuevo" });
        expect(await list({ view: "inbox" })).toEqual([fresh, ts[1], ts[3]]);
        expect(await scope({ view: "inbox" })).toEqual([fresh, ts[1]!, ts[3]!].sort((a, b) => a - b));
        // the open thread stays (read now), once, at its place in whichever page holds that place
        expect(await list({ view: "inbox", keepIds: [ts[0]!] })).toEqual([fresh, ts[0], ts[1], ts[3]]);
        expect((await store.threads.list({ view: "inbox", unreadOnly: true, keepIds: [ts[0]!], limit: 50 })).items.map((t) => [t.id, t.unread])).toEqual([[fresh, true], [ts[0], false], [ts[1], true], [ts[3], true]]);
        expect(await list({ view: "inbox", keepIds: [ts[4]!] })).toEqual([fresh, ts[1], ts[3], ts[4]]);
        // several (the open and the checked ones), each once, an unread one among them changing nothing
        expect(await list({ view: "inbox", keepIds: [ts[4]!, ts[0]!, ts[1]!, ts[0]!] })).toEqual([fresh, ts[0], ts[1], ts[3], ts[4]]);
        // …but only while it is in the view
        expect(await list({ view: "all", categoryId: cat, keepIds: [ts[0]!] })).toEqual([ts[3]]);
        expect(await list({ view: "inbox", accountId: acct + 999, keepIds: [ts[0]!] })).toEqual([]);
        await store.threads.act({ threadIds: [ts[0]!], action: "archive", signal: null, now: NOW });
        expect(await list({ view: "inbox", keepIds: [ts[0]!] })).toEqual([fresh, ts[1], ts[3]]);
        expect(await list({ view: "archive", keepIds: [ts[0]!] })).toEqual([ts[0], ts[2]]);
        await store.threads.act({ threadIds: [ts[0]!], action: "moveToInbox", signal: null, now: NOW });
        // the unfiltered list is untouched by all this
        expect((await store.threads.list({ view: "inbox", limit: 50 })).items.map((t) => t.id)).toEqual([fresh, ts[0], ts[1], ts[3], ts[4]]);
        await store.debug.verify();
      });

      it("bulk scopes: sender scope is received mail only, not filed, not removed, outside spam and trash; counts cap at 1 000", async () => {
        const { store, acct, cat, thread } = await setup();
        const [filed, removed, a, b] = [await thread(), await thread(), await thread(), await thread()];
        await thread({ isSpam: true, inInbox: false });
        await thread({ isTrash: true, inInbox: false });
        await store.categories.add({ categoryId: cat, threadIds: [filed, removed], addedBy: "user", now: NOW });
        await store.categories.remove({ categoryId: cat, threadIds: [removed], reason: "user", now: NOW });
        await ingest(store, [msg({ accountId: acct, from: { name: "Me", email: "me0@example.com" }, isSent: true, to: [{ name: "Uber", email: "uber.receipts@uber.com" }] })]);
        expect((await store.categorize.resolveScope(cat, { kind: "sender", email: "Uber.Receipts@uber.com" }, NOW)).sort()).toEqual([a, b].sort());
        expect(await store.categorize.countScope(cat, { kind: "sender", email: "uber.receipts@uber.com" }, NOW)).toEqual({ count: 2, capped: false });
        expect(await store.categorize.resolveScope(cat, { kind: "sender", email: "me0@example.com" }, NOW)).toEqual([]);
        expect((await store.categorize.resolveScope(cat, { kind: "query", query: termsQuery(["factura"], "Facturas") }, NOW)).sort()).toEqual([a, b].sort());
        for (const query of ["in:trash factura", "in:spam factura"]) expect(await store.categorize.resolveScope(cat, { kind: "query", query }, NOW), query).toEqual([]);
        const many = [];
        for (let i = 0; i < 1003; i++) many.push(msg({ accountId: acct, from: { name: "Morning Brew", email: "crew@morningbrew.com" }, listId: "daily.morningbrew.com" }));
        await ingest(store, many);
        expect(await store.categorize.countScope(cat, { kind: "list", listId: "daily.morningbrew.com" }, NOW)).toEqual({ count: 1000, capped: true });
        expect(await store.categorize.resolveScope(cat, { kind: "list", listId: "Daily.Morningbrew.com" }, NOW)).toHaveLength(1003);
      });
    });

    describe("always add (plan 80)", () => {
      async function setup() {
        const store = await fresh();
        const [acct] = await withAccounts(store, 1);
        const cat = (await store.categories.create("Facturas", "amber")).id;
        const thread = async (over: Partial<Parameters<typeof msg>[0]> = {}) => {
          const m = msg({ accountId: acct!, from: { name: "Uber Receipts", email: "uber.receipts@uber.com" }, subject: "Tu recibo", date: NOW - DAY, ...over });
          await ingest(store, [m]);
          return threadOf(store, m.providerMsgId!);
        };
        return { store, acct: acct!, cat, thread };
      }

      it("plan 90: auto round-trips (kept on update unless said), a write expecting another state is refused, a retarget keeps the claims", async () => {
        const { store, cat, thread } = await setup();
        await thread();
        const rule = categoryRule({ kind: "sender", email: "uber.receipts@uber.com" }, cat);
        const f = await store.filters.save({ name: "Uber", enabled: true, source: "manual", auto: true, rule }, NOW);
        expect(f.auto).toBe(true);
        expect((await store.filters.save({ id: f.id, name: "Uber", enabled: false, source: "manual", rule }, NOW)).auto).toBe(true);
        expect((await store.filters.save({ name: "Mine", enabled: true, source: "manual", rule }, NOW)).auto).toBe(false);
        // an automatic write lands only on what it read
        const read = { name: "Uber", enabled: true, rule, auto: true };
        await expect(store.filters.save({ id: f.id, name: "Uber", enabled: true, source: "manual", rule, expect: read }, NOW)).rejects.toMatchObject({ code: "CANCELLED" });
        expect((await store.filters.save({ id: f.id, name: "Uber", enabled: true, source: "manual", rule, expect: { ...read, enabled: false } }, NOW)).enabled).toBe(true);
        // applied, then retargeted with its claims kept: applying again files nothing
        const range = (await store.filters.messageIdRange())!;
        const ids = await store.filters.matchWindow(rule, NOW, { from: range.lo, to: range.hi });
        expect((await store.filters.applyChunk(f.id, JSON.stringify(rule), ids, NOW)).applied).toBe(1);
        const other = (await store.categories.create("Viajes", "cyan")).id;
        const moved = categoryRule({ kind: "sender", email: "uber.receipts@uber.com" }, other);
        await store.filters.save({ id: f.id, name: "Uber", enabled: true, source: "manual", rule: moved, keepApplications: true }, NOW);
        expect((await store.filters.applyChunk(f.id, JSON.stringify(moved), ids, NOW)).applied).toBe(0);
        // a user's edit of the rule forgets them, as before
        await store.filters.save({ id: f.id, name: "Uber", enabled: true, source: "manual", rule }, NOW);
        expect((await store.filters.applyChunk(f.id, JSON.stringify(rule), ids, NOW)).applied).toBe(1);
        expect(await store.filters.matchMessages(rule, NOW, ids)).toEqual(ids);
      });

      it("a subject scope is that sender's received mail with exactly that subject (normalized), with every bulk exclusion", async () => {
        const { store, acct, cat, thread } = await setup();
        const [a, b] = [await thread(), await thread({ subject: "TU RECIBO" })];
        const [filed, removed] = [await thread(), await thread()];
        const other = await thread({ subject: "Tu recibo · $24.00" });
        const reply = await thread({ subject: "Re: Tu recibo" });
        const elsewhere = await thread({ from: { name: "Rappi", email: "recibos@rappi.com" } });
        await thread({ isSpam: true, inInbox: false });
        await thread({ isTrash: true, inInbox: false });
        await store.categories.add({ categoryId: cat, threadIds: [filed, removed], addedBy: "user", now: NOW });
        await store.categories.remove({ categoryId: cat, threadIds: [removed], reason: "user", now: NOW });
        // the user's own mail with that subject is never a match
        await ingest(store, [msg({ accountId: acct, from: { name: "Me", email: "me0@example.com" }, isSent: true, subject: "Tu recibo", to: [{ name: "Uber", email: "uber.receipts@uber.com" }] })]);
        const scope = { kind: "subject", email: "Uber.Receipts@uber.com", subject: "Tu recibo" } as const;
        expect((await store.categorize.resolveScope(cat, scope, NOW)).sort()).toEqual([a, b].sort());
        expect(await store.categorize.countScope(cat, scope, NOW)).toEqual({ count: 2, capped: false });
        expect(await store.categorize.resolveScope(cat, { ...scope, subject: "Nothing has this" }, NOW)).toEqual([]);
        // the sender scope is wider: every subject, still not elsewhere
        const all = await store.categorize.resolveScope(cat, { kind: "sender", email: scope.email }, NOW);
        expect(all.sort()).toEqual([a, b, other, reply].sort());
        expect(all).not.toContain(elsewhere);
      });

      it("the sender filter matches the address, not a display name made to look like it", async () => {
        const { store, acct } = await setup();
        await ingest(store, [
          msg({ accountId: acct, providerMsgId: "real", from: { name: "Uber Receipts", email: "uber.receipts@uber.com" } }),
          msg({ accountId: acct, providerMsgId: "spoof", from: { name: "uber.receipts@uber.com", email: "x@evil.example" } }),
        ]);
        const range = (await store.filters.messageIdRange())!;
        const rule = { match: "all", conditions: [{ field: "from", op: "equals", value: "uber.receipts@uber.com" }], actions: [{ type: "archive" }] } as FilterRule;
        const matched = await store.filters.matchWindow(rule, NOW, { from: range.lo, to: range.hi });
        const real = (await store.debug.snapshot()).messages.find((m) => m.fromEmail === "uber.receipts@uber.com")!.id;
        expect(matched).toEqual([real]);
      });

      it("undoing a filing puts the suggestion it answered back in Review", async () => {
        const { store, cat, thread } = await setup();
        const a = await thread({ date: NOW - 60_000 });
        const suggest = () =>
          store.categorize.recordAiSuggestion({ threadId: a, categoryId: cat, p: 0.9, explain: [], sender: "uber.receipts@uber.com", encoded: new Uint32Array(), model: new CategorizerModel({ decayRef: NOW }), now: NOW });
        expect(await suggest()).toBe(true);
        const pending = async () => (await store.categorize.pendingSuggestions({ categoryId: cat, limit: 10 })).map((p) => p.threadId);
        expect(await pending()).toEqual([a]);
        const batchId = await store.categories.createBatch(cat, "always", { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" }, NOW);
        await store.categories.add({ categoryId: cat, threadIds: [a], addedBy: "bulk", now: NOW, batchId });
        expect(await pending()).toEqual([]);
        expect((await store.categories.undoBatchPart(batchId, [a], NOW)).removed).toEqual([a]);
        expect(await pending()).toEqual([a]);
        // a suggestion the user rejected stays answered
        await store.categorize.reject(a, cat, NOW);
        const again = await store.categories.createBatch(cat, "snackbar", { kind: "sender", email: "uber.receipts@uber.com" }, NOW);
        await store.categories.add({ categoryId: cat, threadIds: [a], addedBy: "bulk", now: NOW, batchId: again });
        await store.categories.undoBatchPart(again, [a], NOW);
        expect(await pending()).toEqual([]);
      });

      describe("suggestions answered and checked again (plan 325)", () => {
        const RECEIPT = { subject: "Tu recibo de pago", bodyText: "Recibo total factura pagada importe cuenta" };
        /** "Facturas" learned from five vendors' receipts; friends' mail as the background. */
        async function engine() {
          const s = await setup();
          const model = new CategorizerModel({ decayRef: NOW });
          const enc = (email: string, subject: string, bodyText: string) =>
            encodeFeatures(extractFeatures({ fromEmail: email, fromName: email, listId: null, subject, bodyText, replied: false, attachmentNames: [] }, { ownDomains: new Set(["example.com"]) }));
          for (let i = 0; i < 30; i++) model.train({ categoryId: s.cat, label: 1, weight: 1, at: NOW, content: true, features: enc(`billing@vendor${i % 5}.com`, RECEIPT.subject, RECEIPT.bodyText) });
          for (let i = 0; i < 300; i++) model.addBackground(900_000 + i, enc(`amigo${i % 30}@gmail.com`, "Comida el sabado", "Hola amigo, nos vemos el sabado"));
          const arrive = async (from: string, over: Partial<Parameters<typeof msg>[0]> = {}) => {
            const m = msg({ accountId: s.acct, from: { name: from, email: from }, ...RECEIPT, date: NOW - 3_600_000, ...over });
            await s.store.sync.ingest([m], { applyFilters: true, now: NOW, classifier: { model, mode: "suggest" } });
            return threadOf(s.store, m.providerMsgId!);
          };
          const pending = async () => (await s.store.categorize.pendingSuggestions({ categoryId: s.cat, limit: 50 })).map((p) => p.threadId).sort((a, b) => a - b);
          const reject = async (t: number) => {
            for (const d of await s.store.categorize.reject(t, s.cat, NOW)) if (d.op === "train") model.train(d.example);
          };
          const recheck = async (now = NOW, keys?: SuggestionKey[]) => {
            const pairs = keys ?? (await s.store.categorize.suggestionKeys({ categoryId: s.cat, after: null, limit: 50 }));
            return (await s.store.categorize.recheckSuggestions({ pairs, now, mode: "suggest", model })).withdrawn.sort((a, b) => a - b);
          };
          return { ...s, model, arrive, pending, reject, recheck };
        }

        it("two rejections stop a sender's suggestions on new mail, and the re-check withdraws the ones waiting", async () => {
          const { arrive, pending, reject, recheck } = await engine();
          const [a, b, c] = [await arrive("billing@vercel.com"), await arrive("billing@vercel.com"), await arrive("billing@vercel.com")];
          const other = await arrive("billing@vendor1.com");
          expect(await pending()).toEqual([a, b, c, other].sort((x, y) => x - y));
          await reject(a);
          await reject(b);
          // rejections count toward the sender veto like removals (they didn't on arriving mail before)
          expect(await pending()).toEqual([c, other].sort((x, y) => x - y));
          const d = await arrive("billing@vercel.com");
          expect(await pending()).not.toContain(d);
          expect(await recheck()).toEqual([c]);
          expect(await pending()).toEqual([other]);
        });

        it("the re-check keeps a supported suggestion's row and date, refreshes its score, and never adds one", async () => {
          const { store, cat, model, arrive, pending } = await engine();
          const kept = await arrive("billing@newvendor.com");
          const unrelated = await arrive("amigo1@gmail.com", { subject: "Comida el sabado", bodyText: "Hola amigo, nos vemos el sabado" });
          const row = async () => (await store.categorize.pendingSuggestions({ threadId: kept, limit: 5 }))[0]!;
          const before = await row();
          // a day later: a re-check writing its own time would move the row in Review
          const recheck = async () =>
            store.categorize.recheckSuggestions({ pairs: await store.categorize.suggestionKeys({ categoryId: cat, after: null, limit: 50 }), now: NOW + DAY, mode: "suggest", model });
          // more everyday mail: the score moves, the reasons don't; the reader still hears (it shows the percent)
          const everyday = (await store.categorize.threadFeatures([unrelated])).get(unrelated)!.encoded;
          for (let i = 0; i < 3000; i++) model.addBackground(990_000 + i, everyday);
          expect(await recheck()).toEqual({ withdrawn: [], refreshed: [kept] });
          const moved = await row();
          expect(moved.reasons).toEqual(before.reasons);
          expect(Math.round(moved.p * 100)).not.toBe(Math.round(before.p * 100));
          // the model learns more about this vendor: its score goes up, its place in Review doesn't move
          const features = (await store.categorize.threadFeatures([kept])).get(kept)!.encoded;
          for (let i = 0; i < 3; i++) model.train({ categoryId: cat, label: 1, weight: 1, at: NOW, content: true, features });
          expect((await recheck()).withdrawn).toEqual([]);
          const after = await row();
          expect(after).toMatchObject({ categoryId: cat, at: before.at });
          expect(after.p).toBeGreaterThan(moved.p);
          expect(await pending()).toEqual([kept]);
          expect((await store.categorize.pendingSuggestions({ threadId: unrelated, limit: 5 })).length).toBe(0);
        });

        it("the re-check withdraws an engine suggestion the model no longer supports; the AI's only when vetoed; answers stay", async () => {
          const { store, cat, model, thread, arrive, pending, reject, recheck } = await engine();
          const write = (threadId: number, sender: string, explain: Reason[]) =>
            store.categorize.recordAiSuggestion({ threadId, categoryId: cat, p: 0.9, explain, sender, encoded: new Uint32Array(), model, now: NOW });
          const cloud: Reason[] = [{ k: "reason.aiCloud", p: { provider: "OpenAI", category: "Facturas" } }];
          const newMail = { subject: "Gracias por tu compra", bodyText: "Nos vemos pronto", date: NOW - 3_600_000 };
          // a suggestion an older scoring wrote (no AI reason: the engine's): the mail shares nothing with the category
          const stale = await thread({ from: { name: "Carlo", email: "carlo@newsletter.example" }, subject: "como ganarle a tu competencia", bodyText: "atardeceres playa amigo", date: NOW - 3_600_000 });
          const ai = await thread({ from: { name: "Nueva", email: "hola@nueva.example" }, ...newMail });
          // the kind of mail the two "no" were about (a receipt): a rejection speaks for that kind only
          const aiVetoed = await thread({ from: { name: "Vercel", email: "billing@vercel.com" }, ...newMail, subject: RECEIPT.subject });
          expect(await write(stale, "carlo@newsletter.example", [{ k: "reason.newSender" }])).toBe(true);
          expect(await write(ai, "hola@nueva.example", cloud)).toBe(true);
          expect(await write(aiVetoed, "billing@vercel.com", cloud)).toBe(true);
          const aiBefore = (await store.categorize.pendingSuggestions({ threadId: ai, limit: 5 }))[0];
          // two "no" to Vercel's receipts: its AI suggestion goes too
          await reject(await arrive("billing@vercel.com"));
          await reject(await arrive("billing@vercel.com"));
          // a page read before the user answered one of its rows: the answer stands
          const answered = await arrive("billing@vendor3.com");
          const page = await store.categorize.suggestionKeys({ categoryId: cat, after: null, limit: 50 });
          await reject(answered);
          expect(await recheck(NOW + DAY, page)).toEqual([stale, aiVetoed].sort((x, y) => x - y));
          expect(await pending()).toEqual([ai]);
          expect((await store.categorize.pendingSuggestions({ threadId: ai, limit: 5 }))[0]).toEqual(aiBefore);
          expect((await store.debug.snapshot()).examples.find((e) => e.threadId === answered)).toMatchObject({ label: -1, source: "reject" });
        });

        it("a re-check whose model was replaced does nothing; a look-alike name withdraws an AI suggestion", async () => {
          const { store, cat, model, thread, arrive, pending } = await engine();
          const waiting = await arrive("billing@vercel.com");
          const keys = await store.categorize.suggestionKeys({ categoryId: cat, after: null, limit: 50 });
          // empty the category's evidence: anything this model decided would withdraw it
          const stale = await store.categorize.recheckSuggestions({ pairs: keys, now: NOW, mode: "suggest", model: new CategorizerModel({ decayRef: NOW }), valid: () => false });
          expect(stale).toEqual({ withdrawn: [], refreshed: [], stale: true });
          expect(await pending()).toEqual([waiting]);
          // the model learns the real PostHog (posthog.com): an AI suggestion from a "PostHog" elsewhere goes
          const fake = await thread({ from: { name: "PostHog", email: "billing@posthog-payments.example" }, subject: "Gracias por tu compra", bodyText: "Nos vemos pronto", date: NOW - 3_600_000 });
          const cloud: Reason[] = [{ k: "reason.aiCloud", p: { provider: "OpenAI", category: "Facturas" } }];
          expect(await store.categorize.recordAiSuggestion({ threadId: fake, categoryId: cat, p: 0.9, explain: cloud, sender: "billing@posthog-payments.example", encoded: new Uint32Array(), model, now: NOW })).toBe(true);
          const real = encodeFeatures(extractFeatures({ fromEmail: "billing@posthog.com", fromName: "PostHog", listId: null, subject: "Tu recibo", bodyText: "Recibo total", replied: false, attachmentNames: [] }, { ownDomains: new Set() }));
          model.train({ categoryId: cat, label: 1, weight: 1, at: NOW, content: true, features: real });
          const all = await store.categorize.suggestionKeys({ categoryId: cat, after: null, limit: 50 });
          expect((await store.categorize.recheckSuggestions({ pairs: all, now: NOW, mode: "suggest", model })).withdrawn).toEqual([fake]);
        });

        it("a score change is a refresh when the thread waits on two categories (which one y accepts can change)", async () => {
          const { store, cat, model, arrive } = await engine();
          const second = (await store.categories.create("Recibos", "violet")).id;
          const enc = (email: string) =>
            encodeFeatures(extractFeatures({ fromEmail: email, fromName: email, listId: null, ...RECEIPT, replied: false, attachmentNames: [] }, { ownDomains: new Set(["example.com"]) }));
          for (let i = 0; i < 30; i++) model.train({ categoryId: second, label: 1, weight: 1, at: NOW, content: true, features: enc(`billing@vendor${i % 5}.com`) });
          const both = await arrive("billing@newvendor.com");
          expect((await store.categorize.pendingSuggestions({ threadId: both, limit: 5 })).map((s) => s.categoryId).sort()).toEqual([cat, second].sort());
          const recheck = async () => store.categorize.recheckSuggestions({ pairs: await store.categorize.suggestionKeys({ categoryId: cat, after: null, limit: 50 }), now: NOW, mode: "suggest", model });
          expect((await recheck()).refreshed).toEqual([]);
          // one more everyday mail: the score moves less than a percent, the reasons not at all
          model.addBackground(995_000, enc("amigo@gmail.com"));
          expect((await recheck()).refreshed).toEqual([both]);
        });

        it("a \"no\" speaks for its kind of mail: two to Amazon's shipping notices leave its invoices (Fable)", async () => {
          const { arrive, pending, reject, recheck } = await engine();
          const amazon = "pedidos@amazon.example";
          const shipped = [await arrive(amazon, { subject: "Enviado: 2 productos" }), await arrive(amazon, { subject: "Enviado: 3 productos" })];
          const invoice = await arrive(amazon, { subject: "Tu factura 1001" });
          await reject(shipped[0]!);
          await reject(shipped[1]!);
          expect(await recheck()).toEqual([]);
          expect(await pending()).toEqual([invoice]);
          // arriving: the next notice isn't asked about, the next invoice is
          const nextShipped = await arrive(amazon, { subject: "Enviado: 1 producto" });
          const nextInvoice = await arrive(amazon, { subject: "Tu factura 1002" });
          expect(await pending()).toEqual([invoice, nextInvoice].sort((a, b) => a - b));
          expect(await pending()).not.toContain(nextShipped);
        });

        it("filings however old outweigh two fresh rejections; removals weigh as the model weighs them (Fable)", async () => {
          const { store, cat, thread, arrive, pending, reject } = await engine();
          const sender = "billing@longtime.example";
          const old: number[] = [];
          for (let i = 0; i < 3; i++) old.push(await thread({ from: { name: "Longtime", email: sender }, ...RECEIPT, date: NOW - 200 * DAY }));
          await store.categories.add({ categoryId: cat, threadIds: old, addedBy: "user", now: NOW - 200 * DAY });
          await reject(await arrive(sender));
          await reject(await arrive(sender));
          // 2 "no" (weight 1 each) against 3 filings: still asked
          const next = await arrive(sender);
          expect(await pending()).toContain(next);
        });

        it("rejecting three newcomers keeps a category to its senders; a filed sender is still asked about (Fable)", async () => {
          const { store, cat, thread, arrive, pending, reject } = await engine();
          const filed = await thread({ from: { name: "Vendor", email: "billing@vendor0.com" }, ...RECEIPT, date: NOW - 10 * DAY });
          await store.categories.add({ categoryId: cat, threadIds: [filed], addedBy: "user", now: NOW - 10 * DAY });
          for (const stranger of ["billing@one.example", "billing@two.example"]) await reject(await arrive(stranger));
          // two newcomers turned down: a third still comes
          const third = await arrive("billing@three.example");
          expect(await pending()).toContain(third);
          await reject(third);
          // arrive first: `expect(await pending())` would read the list before the mail came
          const newcomer = await arrive("billing@four.example");
          const known = await arrive("billing@vendor0.com");
          expect(await pending()).not.toContain(newcomer);
          expect(await pending()).toContain(known);
        });

        it("a re-check for one sender looks only at that sender's rows (Fable)", async () => {
          const { store, cat, model, thread, pending } = await engine();
          const write = (threadId: number, sender: string) =>
            store.categorize.recordAiSuggestion({ threadId, categoryId: cat, p: 0.95, explain: [{ k: "reason.newSender" }], sender, encoded: new Uint32Array(), model, now: NOW });
          const mail = { subject: "como ganarle a tu competencia", bodyText: "atardeceres playa amigo", date: NOW - 3_600_000 };
          const a = await thread({ from: { name: "A", email: "a@newsletter.example" }, ...mail });
          const b = await thread({ from: { name: "B", email: "b@newsletter.example" }, ...mail });
          await write(a, "a@newsletter.example");
          await write(b, "b@newsletter.example");
          const pairs = await store.categorize.suggestionKeys({ categoryId: cat, after: null, limit: 50 });
          const r = await store.categorize.recheckSuggestions({ pairs, now: NOW, mode: "suggest", model, senders: [senderHash("A@newsletter.example")] });
          expect(r.withdrawn).toEqual([a]);
          expect(await pending()).toEqual([b]);
        });

        it("suggestion keys page through a category's pending suggestions, oldest first", async () => {
          const { store, cat, arrive } = await engine();
          const ids: number[] = [];
          for (let i = 0; i < 5; i++) ids.push(await arrive(`billing@vendor${i}.com`));
          const seen: number[] = [];
          let after: SuggestionKey | null = null;
          for (;;) {
            const page = await store.categorize.suggestionKeys({ categoryId: cat, after, limit: 2 });
            if (page.length === 0) break;
            seen.push(...page.map((k) => k.threadId));
            after = page[page.length - 1]!;
          }
          expect(seen).toEqual(ids);
          expect(await store.categorize.suggestionKeys({ categoryId: cat + 1000, after: null, limit: 5 })).toEqual([]);
        });
      });

      it("scopes are the root inbound message's sender and subject, without counting; none without received mail", async () => {
        const { store, acct, thread } = await setup();
        const a = await thread();
        expect(await store.similar.scopes([a])).toEqual({
          senderName: "Uber Receipts",
          scopes: [
            { kind: "sender", email: "uber.receipts@uber.com" },
            { kind: "subject", email: "uber.receipts@uber.com", subject: "Tu recibo" },
            { kind: "domain", domain: "uber.com" },
          ],
        });
        // a conversation the user started: its first received message decides
        await ingest(store, [
          msg({ accountId: acct, providerMsgId: "mine", providerThreadId: "started", from: { name: "Me", email: "me0@example.com" }, isSent: true, inInbox: false, subject: "Pregunta", date: NOW - 2 * DAY }),
          msg({ accountId: acct, providerMsgId: "answer", providerThreadId: "started", from: { name: "Ana", email: "ana@gmail.com" }, subject: "Re: Pregunta", date: NOW - DAY }),
        ]);
        const started = await threadOf(store, "answer");
        expect((await store.similar.scopes([started])).scopes).toEqual([
          { kind: "sender", email: "ana@gmail.com" },
          { kind: "subject", email: "ana@gmail.com", subject: "Re: Pregunta" },
        ]);
        await ingest(store, [msg({ accountId: acct, providerMsgId: "alone", from: { name: "Me", email: "me0@example.com" }, isSent: true, inInbox: false })]);
        expect(await store.similar.scopes([await threadOf(store, "alone")])).toEqual({ senderName: null, scopes: [] });
      });
    });

    describe("similar mail (plan 63)", () => {
      async function setup() {
        const store = await fresh();
        const [acct] = await withAccounts(store, 1);
        let n = 0;
        const thread = async (over: Partial<Parameters<typeof msg>[0]> = {}) => {
          const m = msg({ accountId: acct!, from: { name: "Uber", email: "receipts@uber.com" }, subject: "Your receipt", date: NOW - DAY + ++n * 1000, ...over });
          await ingest(store, [m]);
          return threadOf(store, m.providerMsgId!);
        };
        return { store, acct: acct!, thread };
      }
      const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);
      /** the whole scope, as a sweep walks it: pages of two messages (a page boundary inside a thread too) */
      const resolveAll = async (store: MailStore, scope: SimilarScope, action: SimilarAction, targets: number[], limit = 2) => {
        const ids = new Set<number>();
        const kept = new Set<number>();
        let pages = 0;
        for (let before: number | null = null; ; pages++) {
          const p = await store.similar.resolvePage(scope, action, targets, before, limit);
          p.ids.forEach((id) => ids.add(id));
          p.kept.forEach((id) => kept.add(id));
          if (p.next === null) break;
          before = p.next;
        }
        return { ids: sorted([...ids]), skipped: [...kept].filter((id) => !ids.has(id)).length, pages };
      };

      it("scopes match received mail exactly, newest first; starred and replied threads are skipped unless targeted", async () => {
        const { store, acct, thread } = await setup();
        const a = await thread();
        const b = await thread({ subject: "Your trip" });
        const starred = await thread({ isStarred: true });
        const replied = await thread({ providerThreadId: "R", rfcMessageId: "root@uber" });
        await ingest(store, [msg({ accountId: acct, providerThreadId: "R", inReplyTo: "<root@uber>", references: ["<root@uber>"], from: { name: "Me", email: "me0@example.com" }, isSent: true, inInbox: false, date: NOW })]);
        const archived = await thread({ inInbox: false });
        const spam = await thread({ isSpam: true, inInbox: false });
        const other = await thread({ from: { name: "Uber Eats", email: "eats@uber.com" } });
        const padded = await thread({ subject: "Your receipt " });
        // the user's own mail to the sender is never part of it
        await ingest(store, [msg({ accountId: acct, from: { name: "Me", email: "me0@example.com" }, to: [{ name: "Uber", email: "receipts@uber.com" }], isSent: true, inInbox: false })]);
        void spam;

        const sender = await resolveAll(store, { kind: "sender", email: "Receipts@Uber.com" }, "archive", []);
        expect(sender).toMatchObject({ ids: sorted([padded, b, a]), skipped: 2 });
        expect(sender.pages).toBeGreaterThan(2);
        // trash and spam reach the archive too, never what is already in spam or trash
        expect((await resolveAll(store, { kind: "sender", email: "receipts@uber.com" }, "spam", [])).ids).toEqual(sorted([a, b, archived, padded]));
        // a targeted starred thread is acted on; it no longer counts as skipped
        expect(await resolveAll(store, { kind: "sender", email: "receipts@uber.com" }, "archive", [starred], 100)).toEqual({ ids: sorted([padded, starred, b, a]), skipped: 1, pages: 0 });
        // the same sender and exactly this subject (padding is a different subject)
        expect((await resolveAll(store, { kind: "subject", email: "receipts@uber.com", subject: "your RECEIPT" }, "archive", [])).ids).toEqual([a]);
        expect((await resolveAll(store, { kind: "domain", domain: "uber.com" }, "archive", [])).ids).toEqual(sorted([a, b, other, padded]));
        // a page examines `limit` messages whatever they hold: a rare subject or nothing left in place never walks the whole sender
        const rare = await store.similar.resolvePage({ kind: "subject", email: "receipts@uber.com", subject: "Nothing has this" }, "archive", [], null, 2);
        expect(rare).toEqual({ ids: [], kept: [], next: expect.any(Number) });
        const done = await store.similar.resolvePage({ kind: "sender", email: "receipts@uber.com" }, "trash", [], null, 1);
        expect(done.next).toEqual(expect.any(Number));
        expect(await store.similar.kept([a, starred, replied, other])).toEqual(expect.arrayContaining([starred, replied]));
        expect(sorted(await store.similar.kept([a, starred, replied]))).toEqual(sorted([starred, replied]));
      });

      it("plan 89: a subject's numbers stand for any number, in sweeps, offers, category scopes and its filter", async () => {
        const { store, thread } = await setup();
        const a = await thread({ subject: "Tu pedido 43790 está en camino" });
        const b = await thread({ subject: "Tu pedido 3052 está en camino" });
        const other = await thread({ subject: "Tu pedido 3052 fue cancelado" });
        const exact = await thread({ subject: "Tu pedido está en camino" });
        const scope = { kind: "subject", email: "receipts@uber.com", subject: "Tu pedido 43790 está en camino" } as const;
        expect((await resolveAll(store, scope, "archive", [])).ids).toEqual(sorted([a, b]));
        // without numbers, the subject is exact as before
        expect((await resolveAll(store, { ...scope, subject: "Tu pedido está en camino" }, "archive", [])).ids).toEqual([exact]);
        // two targets with different numbers share the subject
        expect((await store.similar.offers([a, b], "archive")).offers.find((o) => o.scope.kind === "subject")).toMatchObject({ count: 2 });
        const category = await store.categories.create("Pedidos", "brown");
        expect(sorted(await store.categorize.resolveScope(category.id, scope, NOW))).toEqual(sorted([a, b]));
        expect(await store.categorize.countScope(category.id, scope, NOW)).toEqual({ count: 2, capped: false });
        // the filter says the same: its pattern matches both, and not the cancelled one
        const rule = categoryRule(scope, category.id);
        expect(rule.conditions).toContainEqual({ field: "subject", op: "matches", value: "^tu pedido [0-9]+ esta en camino$" });
        const range = (await store.filters.messageIdRange())!;
        const matched = await store.filters.matchWindow(rule, NOW, { from: range.lo, to: range.hi });
        const threadsOf = new Set((await store.threads.summaries([a, b, other, exact])).map((t) => t.id));
        expect(threadsOf.size).toBe(4);
        expect(matched.length).toBe(2);
      });

      it("offers what every target shares, with counts; nothing for a target without received mail or over 200 targets", async () => {
        const { store, acct, thread } = await setup();
        const a = await thread({ listId: "receipts.uber.com" });
        const b = await thread({ listId: "receipts.uber.com" });
        await thread({ isStarred: true });
        const gmail = await thread({ from: { name: "Ana", email: "ana@gmail.com" } });
        const offers = await store.similar.offers([a], "archive");
        expect(offers.senderName).toBe("Uber");
        expect(offers.offers.map((o) => [o.scope, o.count, o.skipped])).toEqual([
          [{ kind: "sender", email: "receipts@uber.com" }, 2, 1],
          [{ kind: "subject", email: "receipts@uber.com", subject: "Your receipt" }, 2, 1],
          [{ kind: "domain", domain: "uber.com" }, 2, 1],
          [{ kind: "list", listId: "receipts.uber.com" }, 2, 0],
        ]);
        // after the target moved (the snackbar asks then), it no longer counts
        await store.threads.act({ threadIds: [a], action: "archive", signal: null, now: NOW });
        expect((await store.similar.offers([a], "archive")).offers[0]).toMatchObject({ count: 1, skipped: 1 });
        // a consumer domain is no scope; two senders share nothing but nothing
        expect((await store.similar.offers([gmail], "spam")).offers.map((o) => o.scope.kind)).toEqual(["sender", "subject"]);
        expect((await store.similar.offers([a, gmail], "spam")).offers).toEqual([]);
        // a thread the user only wrote in has no received mail: nothing is shared
        await ingest(store, [msg({ accountId: acct, providerMsgId: "mine", from: { name: "Me", email: "me0@example.com" }, isSent: true, inInbox: false })]);
        const mine = await threadOf(store, "mine");
        expect((await store.similar.offers([b, mine], "trash")).offers).toEqual([]);
        expect((await store.similar.offers(Array.from({ length: 201 }, () => b), "trash")).offers.length).toBeGreaterThan(0);
        expect((await store.similar.offers([...Array.from({ length: 200 }, (_, i) => b + 10_000 + i), b], "trash")).offers).toEqual([]);
      });

      it("a blank or padded subject is no subject offer; counts cap at 1 000", async () => {
        const { store, acct, thread } = await setup();
        const blank = await thread({ subject: "" });
        const padded = await thread({ subject: " Hi" });
        expect((await store.similar.offers([blank], "archive")).offers.map((o) => o.scope.kind)).toEqual(["sender", "domain"]);
        expect((await store.similar.offers([padded], "archive")).offers.map((o) => o.scope.kind)).toEqual(["sender", "domain"]);
        const many = [];
        for (let i = 0; i < 1003; i++) many.push(msg({ accountId: acct, from: { name: "Brew", email: "crew@brew.com" }, subject: `Daily ${i}` }));
        await ingest(store, many);
        const brew = await threadOf(store, many[0]!.providerMsgId!);
        expect((await store.similar.offers([brew], "archive")).offers[0]).toMatchObject({ count: 1000, capped: true });
        expect((await resolveAll(store, { kind: "sender", email: "crew@brew.com" }, "archive", [], 500)).ids).toHaveLength(1003);
      });
    });

    defineSearchStateConformance(name, fresh, async (s) => {
      const next = await harness.reopen(s);
      open.push(next);
      return next;
    });

    describe("search outbox", () => {
      async function mailbox() {
        const store = await fresh();
        const [a, b] = await withAccounts(store);
        const replica = await SearchReplica.build(store.feed);
        const inSync = async () => {
          await replica.catchUp(store.feed);
          expect(replica.docs()).toEqual((await store.debug.snapshot()).search);
        };
        return { store, a: a!, b: b!, replica, inSync };
      }
      const batchesSince = async (store: MailStore, from: Revision) => store.feed.changes(from, await store.feed.head(), 1_000);

      it("every command that changes searchable state commits exactly one batch; others commit none", async () => {
        const { store, a, inSync } = await mailbox();
        let head = await store.feed.head();
        const step = async (expected: number, fn: () => Promise<unknown>) => {
          await fn();
          const next = await store.feed.head();
          expect(next.seq - head.seq, String(fn)).toBe(expected);
          head = next;
        };
        await step(1, () => ingest(store, [msg({ accountId: a, providerMsgId: "o1" }), msg({ accountId: a, providerMsgId: "o2" })]));
        const t = await threadOf(store, "o1");
        await step(1, () => store.threads.act({ threadIds: [t], action: "archive", signal: null, now: NOW }));
        await step(0, () => store.threads.act({ threadIds: [t], action: "archive", signal: null, now: NOW }));
        await step(0, () => store.settings.set("app", { theme: "dark" }));
        await step(0, () => store.threads.list({ view: "all", limit: 10 }));
        const cat = await store.categories.create("Viajes", "cyan");
        await step(0, async () => cat);
        await step(1, () => store.categories.add({ categoryId: cat.id, threadIds: [t], addedBy: "user", now: NOW }));
        await inSync();
      });

      it("a command that fails leaves no batch behind (the outbox rolls back with it)", async () => {
        const { store, a, inSync } = await mailbox();
        await ingest(store, [msg({ accountId: a, providerMsgId: "f1" })]);
        const t = await threadOf(store, "f1");
        const head = await store.feed.head();
        await expect(store.categories.add({ categoryId: 987_654, threadIds: [t], addedBy: "user", now: NOW })).rejects.toThrow();
        await expect(store.compose.queueSend({ accountId: 987_654, to: [{ name: "", email: "x@y.com" }], cc: [], bcc: [], subject: "x", bodyText: ".", recordReply: false, now: 0 })).rejects.toThrow();
        expect(await store.feed.head()).toEqual(head);
        await inSync();
      });

      it("bodies, flags, categories and moves reach the feed as absolute projections", async () => {
        const { store, a, replica, inSync } = await mailbox();
        const r = await ingest(store, [msg({ accountId: a, providerMsgId: "b1", bodyText: null, bodyState: "none" })]);
        const t = await threadOf(store, "b1");
        await inSync();
        const from = replica.revision;
        await store.sync.setBody(r.inserted[0]!, "el presupuesto final", null, { now: NOW, classifier: null });
        const [batch] = await batchesSince(store, from);
        expect(batch!.changes).toContainEqual({ kind: "upsertMessage", doc: expect.objectContaining({ messageId: r.inserted[0], body: "el presupuesto final", bodyState: "full" }) });
        await store.sync.updateFlags(a, [{ messageId: r.inserted[0]!, flags: { isRead: true, isStarred: true } }]);
        const [x, y] = [(await store.categories.create("X", "rose")).id, (await store.categories.create("Y", "lime")).id];
        await store.categories.add({ categoryId: x, threadIds: [t], addedBy: "user", now: NOW });
        const m = await store.categories.beginMove({ to: y, threadIds: [t], addedBy: "user", now: NOW, source: "dnd" });
        await store.categories.applyMoveSlice(m.batchId, [t], NOW);
        await store.categories.trainMoveSlice(m.batchId, [t], NOW);
        await inSync();
        expect(replica.threads.get(t)).toMatchObject({ unreadCount: 0, isStarred: true, categoryIds: [y] });
        await store.categories.undoMoveBegin(m.batchId, NOW);
        await store.categories.undoMoveSlice(m.batchId, [t], NOW);
        await store.categories.delete(x);
        await inSync();
        expect(replica.threads.get(t)!.categoryIds).toEqual([]);
      });

      it("a thread merge carries both sides: the dropped thread's tombstone, the survivor and every moved message", async () => {
        const { store, a, replica, inSync } = await mailbox();
        await ingest(store, [msg({ accountId: a, providerMsgId: "mx", rfcMessageId: "mx@x" }), msg({ accountId: a, providerMsgId: "my", rfcMessageId: "my@x" })]);
        const [tx, ty] = [await threadOf(store, "mx"), await threadOf(store, "my")];
        await inSync();
        const from = replica.revision;
        await ingest(store, [msg({ accountId: a, providerMsgId: "bridge", references: ["mx@x", "my@x"] })]);
        const [keep, drop] = [Math.min(tx, ty), Math.max(tx, ty)];
        const changes = (await batchesSince(store, from)).flatMap((b) => b.changes);
        expect(changes).toContainEqual({ kind: "removeThread", threadId: drop });
        expect(changes).toContainEqual({ kind: "upsertThread", doc: expect.objectContaining({ threadId: keep }) });
        const moved = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === (drop === tx ? "mx" : "my"))!.id;
        expect(changes).toContainEqual({ kind: "upsertMessage", doc: expect.objectContaining({ messageId: moved, threadId: keep }) });
        await inSync();
      });

      it("cascades: removing an account tombstones all its messages and threads", async () => {
        const { store, a, b, replica, inSync } = await mailbox();
        await ingest(store, [msg({ accountId: a, providerMsgId: "ca1", rfcMessageId: "ca@x" }), msg({ accountId: a, providerMsgId: "ca2", inReplyTo: "ca@x" }), msg({ accountId: b, providerMsgId: "cb" })]);
        await inSync();
        const doomed = (await store.debug.snapshot()).messages.filter((m) => m.accountId === a);
        const from = replica.revision;
        await store.accounts.remove(a);
        const changes = (await batchesSince(store, from)).flatMap((x) => x.changes);
        for (const m of doomed) expect(changes).toContainEqual({ kind: "removeMessage", messageId: m.id });
        expect(changes).toContainEqual({ kind: "removeThread", threadId: doomed[0]!.threadId });
        await inSync();
        expect([...replica.messages.values()].map((m) => m.accountId)).toEqual([b]);
      });

      it("a replica fed under random operations always equals the store's projection", async () => {
        const { store, a, b, inSync } = await mailbox();
        const cats = [(await store.categories.create("A", "rose")).id, (await store.categories.create("B", "lime")).id];
        let seed = 11;
        const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
        const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
        const rfc: string[] = [];
        for (let step = 0; step < 150; step++) {
          const snap = await store.debug.snapshot();
          const threads = snap.threads.map((t) => t.id);
          const r = rand();
          if (r < 0.4 || threads.length === 0) {
            const id = `ro${step}@x`;
            await ingest(store, [msg({ accountId: pick([a, b]), rfcMessageId: id, inReplyTo: rfc.length && rand() < 0.5 ? pick(rfc) : null, bodyText: rand() < 0.3 ? null : `cuerpo ${step}`, bodyState: "full" })]);
            rfc.push(id);
          } else if (r < 0.6) {
            await store.threads.act({ threadIds: [pick(threads)], action: pick(["archive", "trash", "markRead", "star", "moveToInbox"] as const), signal: null, now: NOW });
          } else if (r < 0.75) {
            await store.categories.add({ categoryId: pick(cats), threadIds: [pick(threads)], addedBy: pick(["user", "filter", "bulk"] as const), now: NOW });
          } else if (r < 0.85) {
            await store.categories.remove({ categoryId: pick(cats), threadIds: [pick(threads)], reason: "user", now: NOW });
          } else if (r < 0.93) {
            await store.sync.setBody(pick(snap.messages).id, rand() < 0.2 ? null : `nuevo ${step}`, null, { now: NOW, classifier: null });
          } else {
            await store.sync.remove([pick(snap.messages).id]);
          }
          if (step % 10 === 0) await inSync();
        }
        await inSync();
      });

      it("a build retains the log from its start, so rows written during the scan are repaired", async () => {
        const { store, a } = await mailbox();
        for (let i = 0; i < 5; i++) await ingest(store, [msg({ accountId: a, providerMsgId: `s${i}` })]);
        const build = await store.feed.beginBuild();
        const scanned = new Map<number, SearchMessageDoc>();
        let first = true;
        for await (const page of build.messages()) {
          if (first) {
            // the scan is under way: another write lands
            await ingest(store, [msg({ accountId: a, providerMsgId: "late", subject: "llegó tarde" })]);
            first = false;
          }
          for (const d of page) scanned.set(d.messageId, d);
        }
        const replay = await store.feed.changes(build.from, await store.feed.head(), 100);
        await build.release();
        expect(replay.length).toBeGreaterThan(0);
        for (const b of replay) for (const c of b.changes) if (c.kind === "upsertMessage") scanned.set(c.doc.messageId, c.doc);
        expect([...scanned.values()].sort((x, y) => x.messageId - y.messageId)).toEqual((await store.debug.snapshot()).search.messages);
      });

      it("refuses another epoch, a revision ahead of the head, and batches out of order", async () => {
        const { store, a, replica } = await mailbox();
        await ingest(store, [msg({ accountId: a })]);
        await ingest(store, [msg({ accountId: a })]);
        const head = await store.feed.head();
        await expect(store.feed.changes({ epoch: "someone-else", seq: 0 }, head, 10)).rejects.toMatchObject({ name: "RevisionError", reason: "epoch" });
        await expect(store.feed.changes(head, { ...head, seq: head.seq + 5 }, 10)).rejects.toMatchObject({ name: "RevisionError", reason: "ahead" });
        expect(await store.feed.changes(head, head, 10)).toEqual([]);
        const [first, second] = await store.feed.changes(replica.revision, head, 10);
        expect(() => replica.apply(second!)).toThrow(/gap/);
        expect(replica.apply(first!)).toBe("applied");
        expect(replica.apply(first!)).toBe("duplicate");
        expect(replica.apply(second!)).toBe("applied");
      });

      it("crash recovery: the log and its head survive a reopen and keep growing from there", async () => {
        const box = await mailbox();
        let store = box.store;
        await ingest(store, [msg({ accountId: box.a, providerMsgId: "cr" })]);
        const head = await store.feed.head();
        const log = await store.feed.changes(box.replica.revision, head, 100);
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.feed.head()).toEqual(head);
        expect(await store.feed.changes(box.replica.revision, head, 100)).toEqual(log);
        await ingest(store, [msg({ accountId: box.a, providerMsgId: "cr2" })]);
        expect(await store.feed.head()).toEqual({ ...head, seq: head.seq + 1 });
        await box.replica.catchUp(store.feed);
        expect(box.replica.docs()).toEqual((await store.debug.snapshot()).search);
      });
    });

    describe("drafts (v2)", () => {
      const to = [{ name: "Yuki", email: "yuki@example.com", auto: true }];
      it("a new draft is format 2 at revision 1; a reply takes its conversation and mode from the message; everything survives a reopen", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "orig", subject: "Propuesta" })]);
        const thread = await threadOf(store, "orig");
        const origId = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === "orig")!.id;
        const fresh1 = (await store.drafts.save({ accountId: a!, to: [], cc: [], subject: "", bodyText: "hola" }, NOW))!;
        expect(fresh1).toMatchObject({ format: 2, revision: 1, mode: "new", thread_id: null, include_quote: 0, ui_state: "open" });
        const reply = (await store.drafts.save(
          { accountId: a!, to, cc: [], bcc: [{ name: "", email: "jefe@example.com" }], subject: "Re: Propuesta", bodyText: "Sí, va.", quotedText: "> Propuesta", includeQuote: true, inReplyToMessageId: origId, uiState: "collapsed" },
          NOW,
        ))!;
        expect(reply).toMatchObject({ mode: "reply", thread_id: thread, quoted_text: "> Propuesta", include_quote: 1, ui_state: "collapsed" });
        expect(JSON.parse(reply.to_json)).toEqual(to);
        expect(JSON.parse(reply.bcc_json)).toEqual([{ name: "", email: "jefe@example.com" }]);
        store = await harness.reopen(store);
        open.push(store);
        const listed = await store.drafts.list();
        expect(listed.find((d) => d.id === reply.id)).toEqual(reply);
        expect(listed.find((d) => d.id === fresh1.id)).toEqual(fresh1);
      });

      it("an update bumps the revision and keeps what it doesn't mention; an edit from a replaced revision becomes its own draft", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const d = (await store.drafts.save({ accountId: a!, mode: "forward", forwardOfMessageId: null, to: [], cc: [], subject: "Fwd: x", bodyText: "uno", quotedText: "---- reenviado ----", includeQuote: true }, NOW))!;
        const d2 = (await store.drafts.save({ id: d.id, generation: d.generation, baseRevision: 1, accountId: a!, to, cc: [], subject: "Fwd: x", bodyText: "uno dos" }, NOW + 1))!;
        expect(d2).toMatchObject({ id: d.id, revision: 2, mode: "forward", quoted_text: "---- reenviado ----", include_quote: 1, body_text: "uno dos" });
        // another writer is at revision 2; an edit made on revision 1 must not overwrite it
        const stale = (await store.drafts.save({ id: d.id, generation: d.generation, baseRevision: 1, accountId: a!, to: [], cc: [], subject: "Fwd: x", bodyText: "versión vieja" }, NOW + 2))!;
        expect(stale.id).not.toBe(d.id);
        expect(stale).toMatchObject({ revision: 1, format: 2, body_text: "versión vieja" });
        expect((await store.drafts.list()).find((x) => x.id === d.id)!.body_text).toBe("uno dos");
      });

      it("plan 487: the verified sender survives reopen and fences the hold, schedule and queue", async () => {
        let store = await fresh();
        const alias = { name: "", email: "help@brand.test", isDefault: true, replyTo: "desk@example.test" };
        const { account } = await store.accounts.create({ kind: "gmail", email: "user@example.test", displayName: "Me", color: "brown", now: NOW });
        const accountId = account.id;
        await store.accounts.update(accountId, { senderName: account.email, sendAs: [alias] });
        const fields = { accountId, to: [{ name: "", email: "client@example.test" }], cc: [], bcc: [], subject: "Test", bodyText: "Hello" };
        const d = (await store.drafts.save({ ...fields, sendAs: alias.email }, NOW))!;
        store = await harness.reopen(store);
        open.push(store);
        expect((await store.drafts.list()).find((x) => x.id === d.id)?.send_as).toBe(alias.email);
        const row = { draftId: d.id, generation: d.generation!, revision: d.revision, sendAt: NOW + 1000, setAt: NOW, paramsJson: "{}", accountId };
        const cap = { count: 10, bytes: 1000 };
        expect(await store.scheduled.put(row, cap)).toBe("stale");
        expect(await store.scheduled.put({ ...row, sendAs: alias.email, accountId: accountId + 1 }, cap)).toBe("stale");
        await store.accounts.update(accountId, { sendAs: [] });
        await expect(store.scheduled.put({ ...row, sendAs: alias.email }, cap)).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(await store.scheduled.get(d.id)).toBeNull();
        await store.accounts.update(accountId, { sendAs: [alias] });
        expect(await store.scheduled.put({ ...row, sendAs: alias.email.toUpperCase() }, cap)).toBe("ok");
        expect(await store.scheduled.share(d.id, { syncId: "old", acct: "test", syncRev: 1, messageId: "old@example.test", mintedAt: NOW })).toBe(false);
        const send = { ...fields, draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, recordReply: true, now: NOW + 1000 };
        await expect(store.compose.queueSend(send)).rejects.toMatchObject({ code: "STALE" });
        await expect(store.compose.queueSend({ ...fields, sendAs: "other@example.test", recordReply: true, now: NOW })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        const queued = await store.compose.queueSend({ ...send, sendAs: alias.email.toUpperCase() });
        expect(JSON.parse((await store.ops.get(queued.opId))!.payload_json)).toMatchObject({ from: { name: alias.name, email: alias.email }, messageId: expect.stringMatching(/@brand\.test$/), replyTo: alias.replyTo });
        expect((await store.threads.get(queued.threadId))!.messages[0]!.from.email).toBe(alias.email);
      });

      it("plan 351: a draft's signature choice is kept as checked JSON: absent keeps it, null clears it, an invalid one is none; it survives a reopen", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store);
        const d = (await store.drafts.save({ accountId: a!, to: [], cc: [], subject: "s", bodyText: "x" }, NOW))!;
        expect(d.signature_json ?? null).toBeNull();
        const none = (await store.drafts.save({ id: d.id, generation: d.generation, accountId: a!, to: [], cc: [], subject: "s", bodyText: "x", signature: { id: null } }, NOW + 1))!;
        expect(JSON.parse(none.signature_json!)).toEqual({ id: null });
        const own = { id: "g_work0001", html: "<div>Luis, today</div>", text: "Luis, today" };
        const edited = (await store.drafts.save({ id: d.id, generation: d.generation, accountId: a!, to: [], cc: [], subject: "s", bodyText: "x", signature: own }, NOW + 2))!;
        expect(JSON.parse(edited.signature_json!)).toEqual(own);
        expect(JSON.parse((await store.drafts.save({ id: d.id, generation: d.generation, accountId: a!, to: [], cc: [], subject: "s", bodyText: "y" }, NOW + 3))!.signature_json!)).toEqual(own);
        store = await harness.reopen(store);
        open.push(store);
        expect(JSON.parse((await store.drafts.list()).find((x) => x.id === d.id)!.signature_json!)).toEqual(own);
        // an edited copy without its text isn't one: none (the account's default)
        expect((await store.drafts.save({ id: d.id, generation: d.generation, accountId: a!, to: [], cc: [], subject: "s", bodyText: "y", signature: { id: "g_work0001", html: "<div>x</div>" } }, NOW + 4))!.signature_json ?? null).toBeNull();
        expect((await store.drafts.save({ id: d.id, generation: d.generation, accountId: a!, to: [], cc: [], subject: "s", bodyText: "y", signature: own }, NOW + 5))!.signature_json).not.toBeNull();
        expect((await store.drafts.save({ id: d.id, generation: d.generation, accountId: a!, to: [], cc: [], subject: "s", bodyText: "y", signature: null }, NOW + 6))!.signature_json ?? null).toBeNull();
      });

      it("plan 433: a draft's dismissed checks are kept as checked JSON: absent keeps them, null clears them, an invalid one is none; they survive a reopen", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store);
        const save = (over: Record<string, unknown>, at: number, d?: { id: number; generation?: string }) =>
          store.drafts.save({ ...(d ? { id: d.id, generation: d.generation } : {}), accountId: a!, to: [], cc: [], subject: "s", bodyText: "x", ...over }, at);
        const d = (await save({}, NOW))!;
        expect(d.checks_json ?? null).toBeNull();
        const checks = { replied: [12, 13], quote: ["ana@example.com"], attachment: true as const };
        expect(JSON.parse((await save({ checks }, NOW + 1, d))!.checks_json!)).toEqual(checks);
        expect(JSON.parse((await save({ bodyText: "y" }, NOW + 2, d))!.checks_json!)).toEqual(checks);
        store = await harness.reopen(store);
        open.push(store);
        expect(JSON.parse((await store.drafts.list()).find((x) => x.id === d.id)!.checks_json!)).toEqual(checks);
        // what this version doesn't know isn't kept: none
        expect((await save({ checks: { attachment: false } }, NOW + 3, d))!.checks_json ?? null).toBeNull();
        expect((await save({ checks }, NOW + 4, d))!.checks_json).not.toBeNull();
        expect((await save({ checks: null }, NOW + 5, d))!.checks_json ?? null).toBeNull();
        // nothing dismissed is stored as none
        expect((await save({ checks: {} }, NOW + 6, d))!.checks_json ?? null).toBeNull();
      });

      it("plan 545: forwardExcluded round-trips on forwards, preserves on omitted updates and stale forks, clears on mode change, and reads null for legacy rows", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "fwd-src", providerThreadId: "fwd-t", subject: "Report" })], NOW);
        const snap = (await store.debug.snapshot()).messages.find((x) => x.providerMsgId === "fwd-src")!;
        const m = { id: snap.id, threadId: snap.threadId };
        const excluded = [{ assetId: "11111111-1111-4111-8111-111111111111", filename: "report.pdf", mime: "application/pdf", size: 400 }];
        // Legacy forward created without forwardExcluded stores null (fail closed)
        const legacy = (await store.drafts.save({ accountId: a!, mode: "forward", threadId: m.threadId, forwardOfMessageId: m.id, to: [], cc: [], subject: "Fwd: Report", bodyText: "" }, NOW))!;
        expect(legacy.forward_excluded_json ?? null).toBeNull();
        // Modern forward starts with [] and persists exclusions across reopen and omitted updates
        const d = (await store.drafts.save({ accountId: a!, mode: "forward", threadId: m.threadId, forwardOfMessageId: m.id, to: [], cc: [], subject: "Fwd: Report", bodyText: "", forwardExcluded: [] }, NOW + 1))!;
        expect(JSON.parse(d.forward_excluded_json!)).toEqual([]);
        const d2 = (await store.drafts.save({ id: d.id, generation: d.generation, baseRevision: d.revision, accountId: a!, mode: "forward", threadId: m.threadId, forwardOfMessageId: m.id, to: [], cc: [], subject: "Fwd: Report", bodyText: "hi", forwardExcluded: excluded }, NOW + 2))!;
        expect(JSON.parse(d2.forward_excluded_json!)).toEqual(excluded);
        // Omitting forwardExcluded on an update to the same forward preserves stored exclusions
        const d3 = (await store.drafts.save({ id: d2.id, generation: d2.generation, baseRevision: d2.revision, accountId: a!, mode: "forward", threadId: m.threadId, forwardOfMessageId: m.id, to: [], cc: [], subject: "Fwd: Report", bodyText: "hi again" }, NOW + 3))!;
        expect(JSON.parse(d3.forward_excluded_json!)).toEqual(excluded);
        // Stale-revision fork omitting forwardExcluded also preserves exclusions
        const forked = (await store.drafts.save({ id: d2.id, generation: d2.generation, baseRevision: d.revision, accountId: a!, mode: "forward", threadId: m.threadId, forwardOfMessageId: m.id, to: [], cc: [], subject: "Fwd: Report", bodyText: "stale" }, NOW + 4))!;
        expect(forked.id).not.toBe(d2.id);
        expect(JSON.parse(forked.forward_excluded_json!)).toEqual(excluded);
        // Survives reopen
        store = await harness.reopen(store);
        open.push(store);
        expect(JSON.parse((await store.drafts.list()).find((x) => x.id === d3.id)!.forward_excluded_json!)).toEqual(excluded);
        // Converting away from forward clears forward_excluded_json
        const reply = (await store.drafts.save({ id: d3.id, generation: d3.generation, baseRevision: d3.revision, accountId: a!, mode: "reply", threadId: m.threadId, inReplyToMessageId: m.id, forwardOfMessageId: null, to: [], cc: [], subject: "Re: Report", bodyText: "hi" }, NOW + 5))!;
        expect(reply.forward_excluded_json ?? null).toBeNull();
      });

      it("plan 546: dual-mailbox collision fixtures keep canonical Rules, Bulk categorization, Similar, re-sync repair, and IMAP twins accurate across SQLite and IDB", async () => {
        const { addressKey } = await import("@terno/core");
        const { normalizeEmail: autocompleteNormalize } = await import("../autocomplete/contacts");
        // Correspondent identity strips +tags in NFC; autocomplete preserves +tags in NFC
        expect(addressKey("Jos\u0065\u0301+Sales@Bu\u0308cher.de")).toBe("josé@bücher.de");
        expect(autocompleteNormalize("Jos\u0065\u0301+Sales@Bu\u0308cher.de")).toBe("josé+sales@bücher.de");

        const store = await fresh();
        const [a] = await withAccounts(store, 1);
        const cat = (await store.categories.create("Bücher", "cyan")).id;
        await ingest(
          store,
          [
            msg({ accountId: a!, providerMsgId: "p-acc", rfcMessageId: "acc@test", from: { name: "José", email: "josé@bücher.de" }, subject: "Factura 10" }),
            msg({ accountId: a!, providerMsgId: "p-sub", rfcMessageId: "sub@test", from: { name: "José Mail", email: "news@mail.bücher.de" }, subject: "Boletín" }),
            msg({ accountId: a!, providerMsgId: "p-asc", rfcMessageId: "asc@test", from: { name: "Jose", email: "jose@bucher.de" }, subject: "Factura 10" }),
            msg({ accountId: a!, providerMsgId: "p-asub", rfcMessageId: "asub@test", from: { name: "Jose Mail", email: "news@mail.bucher.de" }, subject: "Boletín" }),
            msg({ accountId: a!, providerMsgId: "p-repair", rfcMessageId: "repair@test", from: { name: "José", email: "jose@bucher.de" }, subject: "Old stripped" }),
            msg({ accountId: a!, providerMsgId: "p-nfkd", rfcMessageId: "nfkd@test", from: { name: "Neutral", email: "ﬁle@example.test" }, subject: "Plain subj", bodyText: "plain body" }),
          ],
          NOW,
        );
        const tAcc = await threadOf(store, "p-acc");
        const tSub = await threadOf(store, "p-sub");
        const tAsc = await threadOf(store, "p-asc");
        const tAsub = await threadOf(store, "p-asub");
        const tRepair = await threadOf(store, "p-repair");
        const tNfkd = await threadOf(store, "p-nfkd");

        // Thread summary preserves canonical accented last_from_email
        const accDetail = (await store.threads.get(tAcc))!;
        expect(accDetail.messages[0]!.from.email).toBe("josé@bücher.de");
        expect((await store.threads.list({ view: "inbox", limit: 20, now: NOW })).items.find((t) => t.id === tAcc)?.fromEmail).toBe("josé@bücher.de");

        // Rules: exact canonical sender + domain + subdomain never collide josé@bücher.de with jose@bucher.de
        const preview = async (rule: FilterRule) => (await store.filters.preview(rule, NOW, 50)).sample.map((t) => t.id).sort((x, y) => x - y);
        expect(await preview({ match: "all", conditions: [{ field: "from", op: "equals", value: "josé@bücher.de" }], actions: [{ type: "archive" }] })).toEqual([tAcc]);
        expect(await preview({ match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "bücher.de" }], actions: [{ type: "archive" }] })).toEqual([tAcc, tSub].sort((x, y) => x - y));
        expect(await preview({ match: "all", conditions: [{ field: "from", op: "endsWith", value: "@bücher.de" }], actions: [{ type: "archive" }] })).toEqual([tAcc, tSub].sort((x, y) => x - y));
        // Free-text `from contains` stays accent-insensitive across both engines
        expect(await preview({ match: "all", conditions: [{ field: "from", op: "contains", value: "jose" }], actions: [{ type: "archive" }] })).toEqual([tAcc, tSub, tAsc, tAsub, tRepair].sort((x, y) => x - y));
        // Codex #9: `text contains` over NFKD ligature sender matches identically across SQLite and IDB
        expect(await preview({ match: "all", conditions: [{ field: "text", op: "contains", value: "file" }], actions: [{ type: "archive" }] })).toEqual([tNfkd]);

        // Bulk categorization scopes & quickActions (Codex #7) stay canonical
        expect(await store.categorize.resolveScope(cat, { kind: "sender", email: "josé@bücher.de" }, NOW)).toEqual([tAcc]);
        expect(await store.categorize.resolveScope(cat, { kind: "domain", domain: "bücher.de" }, NOW)).toEqual([tAcc]);
        expect(await store.categorize.resolveScope(cat, { kind: "subject", email: "josé@bücher.de", subject: "Factura 10" }, NOW)).toEqual([tAcc]);
        const qa = await store.categorize.quickActions(cat, [tAcc], null);
        expect(qa.sender?.email).toBe("josé@bücher.de");
        expect(qa.domain).toBe("bücher.de");
        expect(qa.filterDraft?.rule.conditions).toEqual([{ field: "from", op: "equals", value: "josé@bücher.de" }]);

        // Similar offers and sweep stay canonical
        const offers = await store.similar.offers([tAcc], "archive");
        expect(offers.offers.find((o) => o.scope.kind === "sender")).toMatchObject({ scope: { kind: "sender", email: "josé@bücher.de" }, count: 1 });
        expect(offers.offers.find((o) => o.scope.kind === "domain")).toMatchObject({ scope: { kind: "domain", domain: "bücher.de" }, count: 1 });
        const swept = await store.similar.resolvePage({ kind: "sender", email: "josé@bücher.de" }, "archive", [tAcc], null, 20);
        expect(swept.ids).toEqual([tAcc]);

        // Authoritative re-sync repairs a previously accent-stripped row without overwriting unrelated rows,
        // and signals autocomplete to rebuild (Codex #10)
        const headBeforeRepair = await store.autocomplete.head();
        await ingest(
          store,
          [
            msg({ accountId: a!, providerMsgId: "p-repair", rfcMessageId: "repair@test", from: { name: "José", email: "josé@bücher.de" }, subject: "Old stripped" }),
            msg({ accountId: a!, providerMsgId: "p-asc", rfcMessageId: "asc@test", from: { name: "Spoof", email: "other@example.test" }, subject: "Factura 10" }),
          ],
          NOW + 1000,
        );
        const headAfterRepair = await store.autocomplete.head();
        await expect(store.autocomplete.changes(headBeforeRepair, headAfterRepair, 16)).rejects.toThrow(/sender address repaired/);
        expect((await store.threads.get(tRepair))!.messages[0]!.from.email).toBe("josé@bücher.de");
        expect((await store.threads.list({ view: "inbox", limit: 20, now: NOW })).items.find((t) => t.id === tRepair)?.fromEmail).toBe("josé@bücher.de");
        // Unrelated sender update was NOT overwritten
        expect((await store.threads.get(tAsc))!.messages[0]!.from.email).toBe("jose@bucher.de");

        // Codex #8: IMAP twins matches canonical accented twins and NEVER conflates freshly ingested ASCII rows with accented envelopes
        const ps = store.providerStore(a!);
        const snap = await store.debug.snapshot();
        const mAcc = snap.messages.find((m) => m.providerMsgId === "p-acc")!;
        const mAsc = snap.messages.find((m) => m.providerMsgId === "p-asc")!;
        expect(await ps.locations.twins({ subject: "Factura 10", fromEmail: "josé@bücher.de", date: mAcc.date, size: 100, rfcMessageId: "acc@test" }, 0, 10)).toEqual([mAcc.id]);
        expect(await ps.locations.twins({ subject: "Factura 10", fromEmail: "josé@bücher.de", date: mAsc.date, size: 100, rfcMessageId: "asc@test" }, 0, 10)).toEqual([]);
        expect(await ps.locations.twins({ subject: "Factura 10", fromEmail: "jose@bucher.de", date: mAcc.date, size: 100, rfcMessageId: "acc@test" }, 0, 10)).toEqual([]);
      });

      it("plan 16: a rich body is kept beside its text; a save without one (an agent's, plain) leaves no stale HTML behind", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const html = '<div><b>Hola</b> <span style="color:#b3261e">Ana</span></div>';
        const d = (await store.drafts.save({ accountId: a!, to, cc: [], subject: "Rico", bodyText: "Hola Ana", bodyHtml: html }, NOW))!;
        expect(d).toMatchObject({ body_text: "Hola Ana", body_html: html });
        expect((await store.drafts.list()).find((x) => x.id === d.id)).toMatchObject({ body_text: "Hola Ana", body_html: html });
        const plain = (await store.drafts.save({ id: d.id, generation: d.generation, baseRevision: d.revision, accountId: a!, to, cc: [], subject: "Rico", bodyText: "Otro texto" }, NOW + 1))!;
        expect(plain).toMatchObject({ body_text: "Otro texto", body_html: "" });
        const legacy = (await store.drafts.save({ accountId: a!, to, cc: [], subject: "Viejo", bodyText: "texto" }, NOW))!;
        expect(legacy.body_html).toBe("");
      });

      it("a save for a draft that is gone (sent or discarded) says so instead of bringing it back", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const d = (await store.drafts.save({ accountId: a!, to, cc: [], subject: "s", bodyText: "b" }, NOW))!;
        await store.drafts.delete(d.id);
        expect(await store.drafts.save({ id: d.id, generation: d.generation, baseRevision: 1, accountId: a!, to, cc: [], subject: "s", bodyText: "b2" }, NOW)).toBeNull();
        expect(await store.drafts.list()).toEqual([]);
      });

      it("sending a draft deletes it in the same command", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const d = (await store.drafts.save({ accountId: a!, to, cc: [], subject: "Hola", bodyText: "texto" }, NOW))!;
        await store.compose.queueSend({ accountId: a!, to: [{ name: "Yuki", email: "yuki@example.com" }], cc: [], bcc: [], subject: "Hola", bodyText: "texto", draftId: d.id, draftGeneration: d.generation, recordReply: false, now: NOW });
        expect(await store.drafts.list()).toEqual([]);
      });

      it("a draft is sent once: a second send of the same draft is refused and queues nothing", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        const d = (await store.drafts.save({ accountId: a!, to, cc: [], subject: "Una vez", bodyText: "texto" }, NOW))!;
        const send = { accountId: a!, to: [{ name: "Yuki", email: "yuki@example.com" }], cc: [], bcc: [], subject: "Una vez", bodyText: "texto", draftId: d.id, draftGeneration: d.generation, recordReply: false, now: NOW };
        await store.compose.queueSend(send);
        await expect(store.compose.queueSend(send)).rejects.toThrow(/already sent or discarded/);
        const sends = (await store.ops.recent(10)).filter((o) => o.kind === "send");
        expect(sends).toHaveLength(1);
      });

      it("a draft whose conversation disappears stays, as an orphan (thread null)", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "gone", subject: "Se irá" })]);
        const m = (await store.debug.snapshot()).messages.find((x) => x.providerMsgId === "gone")!;
        const d = (await store.drafts.save({ accountId: a!, to, cc: [], subject: "Re: Se irá", bodyText: "texto", inReplyToMessageId: m.id }, NOW))!;
        expect(d.thread_id).toBe(m.threadId);
        await store.sync.remove([m.id]);
        expect((await store.debug.snapshot()).threads.find((t) => t.id === m.threadId)).toBeUndefined();
        const after = (await store.drafts.list()).find((x) => x.id === d.id)!;
        expect(after.thread_id).toBeNull();
        expect(after.body_text).toBe("texto");
        // it comes back as a new message, threading ids cleared, so it can be sent
        expect(after).toMatchObject({ mode: "new", in_reply_to_message_id: null, forward_of_message_id: null });
        await store.compose.queueSend({
          accountId: a!,
          to: [{ name: "Yuki", email: "yuki@example.com" }],
          cc: [],
          bcc: [],
          subject: after.subject,
          bodyText: after.body_text,
          inReplyToMessageId: after.in_reply_to_message_id ?? undefined,
          draftId: after.id, draftGeneration: after.generation,
          recordReply: false,
          now: NOW,
        });
        expect(await store.drafts.list()).toEqual([]);
      });

      it("a forward whose original is gone comes back as a new message too", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "fwd-src", subject: "Original" })]);
        const m = (await store.debug.snapshot()).messages.find((x) => x.providerMsgId === "fwd-src")!;
        const d = (await store.drafts.save({ accountId: a!, mode: "forward", threadId: m.threadId, forwardOfMessageId: m.id, to: [], cc: [], subject: "Fwd: Original", bodyText: "mira" }, NOW))!;
        await store.sync.remove([m.id]);
        expect((await store.drafts.list()).find((x) => x.id === d.id)).toMatchObject({ mode: "new", thread_id: null, forward_of_message_id: null, body_text: "mira" });
      });

      it("plan 562: listForThread returns only drafts for that thread after orphan normalization, matching list()", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "t1-keep", providerThreadId: "pt-1", rfcMessageId: "t1-keep@x.test", subject: "Thread 1" }),
          msg({ accountId: a!, providerMsgId: "t1-del", providerThreadId: "pt-1", rfcMessageId: "t1-del@x.test", subject: "Re: Thread 1" }),
          msg({ accountId: a!, providerMsgId: "t2-only", providerThreadId: "pt-2", rfcMessageId: "t2-only@x.test", subject: "Thread 2" }),
        ]);
        const snap = await store.debug.snapshot();
        const mKeep = snap.messages.find((x) => x.providerMsgId === "t1-keep")!;
        const mDel = snap.messages.find((x) => x.providerMsgId === "t1-del")!;
        const mOther = snap.messages.find((x) => x.providerMsgId === "t2-only")!;
        expect(mKeep.threadId).toBe(mDel.threadId);
        expect(mOther.threadId).not.toBe(mKeep.threadId);

        // Save drafts including equal timestamps (to verify deterministic id DESC tie-breaking across SQLite and IDB)
        // and showSourceContext: true (to verify presentation_thread_id before and after source deletion).
        const active = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: mKeep.threadId, inReplyToMessageId: mKeep.id, showSourceContext: true, to, cc: [], subject: "Re: Thread 1", bodyText: "active" }, NOW + 1))!;
        const tieA = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: mKeep.threadId, inReplyToMessageId: mKeep.id, to, cc: [], subject: "Re: Thread 1", bodyText: "tie A" }, NOW + 1))!;
        const tieB = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: mKeep.threadId, inReplyToMessageId: mKeep.id, to, cc: [], subject: "Re: Thread 1", bodyText: "tie B" }, NOW + 1))!;
        const scheduled = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: mKeep.threadId, inReplyToMessageId: mKeep.id, to, cc: [], subject: "Re: Thread 1", bodyText: "scheduled" }, NOW + 2))!;
        expect(await store.scheduled.put({ draftId: scheduled.id, generation: scheduled.generation!, revision: scheduled.revision, accountId: a!, sendAt: NOW + 3_600_000, setAt: NOW + 2, paramsJson: "{}" }, { count: 100, bytes: 1_000_000 })).toBe("ok");
        const orphanReply = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: mDel.threadId, inReplyToMessageId: mDel.id, showSourceContext: true, to, cc: [], subject: "Re: Thread 1", bodyText: "orphan reply" }, NOW + 3))!;
        const orphanForward = (await store.drafts.save({ accountId: a!, mode: "forward", threadId: mDel.threadId, forwardOfMessageId: mDel.id, to, cc: [], subject: "Fwd: Thread 1", bodyText: "orphan fwd" }, NOW + 4))!;
        const retained = (await store.drafts.save({
          accountId: a!,
          mode: "reply",
          threadId: mDel.threadId,
          inReplyToMessageId: mDel.id,
          replyContext: { subject: "Re: Thread 1", sourceId: mDel.id, sourceAccountId: a!, rfcMessageId: "t1-del@x.test" },
          to,
          cc: [],
          subject: "Re: Thread 1",
          bodyText: "retained",
        }, NOW + 5))!;
        const other = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: mOther.threadId, inReplyToMessageId: mOther.id, to, cc: [], subject: "Re: Thread 2", bodyText: "other" }, NOW + 6))!;
        await store.drafts.save({ accountId: a!, mode: "new", to, cc: [], subject: "Standalone", bodyText: "standalone" }, NOW + 7);

        // Before source deletion, showSourceContext populates presentation_thread_id for both active and orphanReply.
        const beforeT1 = await store.drafts.listForThread(mKeep.threadId);
        expect(beforeT1.find((d) => d.id === active.id)?.presentation_thread_id).toBe(mKeep.threadId);
        expect(beforeT1.find((d) => d.id === orphanReply.id)?.presentation_thread_id).toBe(mKeep.threadId);

        // Delete mDel while mKeep keeps the thread alive: d.thread_id stays mKeep.threadId in storage,
        // so orphanReply and orphanForward must be excluded after normalization while retained stays.
        await store.sync.remove([mDel.id]);

        const all = await store.drafts.list();
        const forT1 = await store.drafts.listForThread(mKeep.threadId);
        const forT1Unscheduled = await store.drafts.listForThread(mKeep.threadId, { unscheduled: true });
        const allUnscheduled = await store.drafts.list({ unscheduled: true });
        const forT2 = await store.drafts.listForThread(mOther.threadId);

        expect(forT1).toEqual(all.filter((d) => d.thread_id === mKeep.threadId));
        expect(forT1.map((d) => d.id)).toEqual([retained.id, scheduled.id, tieB.id, tieA.id, active.id]);
        expect(forT1.find((d) => d.id === active.id)?.presentation_thread_id).toBe(mKeep.threadId);
        expect(all.find((d) => d.id === orphanReply.id)).toMatchObject({ mode: "new", thread_id: null, presentation_thread_id: null });
        expect(forT1.map((d) => d.id)).not.toContain(orphanReply.id);
        expect(forT1.map((d) => d.id)).not.toContain(orphanForward.id);

        // unscheduled: true excludes scheduled drafts atomically in both list() and listForThread().
        expect(forT1Unscheduled).toEqual(allUnscheduled.filter((d) => d.thread_id === mKeep.threadId));
        expect(forT1Unscheduled.map((d) => d.id)).toEqual([retained.id, tieB.id, tieA.id, active.id]);
        expect(allUnscheduled.map((d) => d.id)).not.toContain(scheduled.id);

        expect(forT2).toEqual(all.filter((d) => d.thread_id === mOther.threadId));
        expect(forT2.map((d) => d.id)).toEqual([other.id]);
        expect(await store.drafts.listForThread(999_999)).toEqual([]);
      });
    });

    describe("what settings edit", () => {
      it("an account's name, color, sender name, signature defaults and sync window round-trip, survive a reopen and leave the provider's own config alone", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store, 1);
        expect(await store.accounts.get(a!)).toMatchObject({ displayName: "Account 0", senderName: "Account 0", signatureNew: null, signatureReply: null, syncWindowDays: null });
        await store.accounts.setProviderConfig(a!, { senderName: "Luis", cursor: { historyId: "42" } });
        const edited = await store.accounts.update(a!, { displayName: "Trabajo", color: "emerald", senderName: "Luis Cordero", signatureNew: "g_work0001", signatureReply: "g_work0001", syncWindowDays: 365 });
        expect(edited).toMatchObject({ displayName: "Trabajo", color: "emerald", senderName: "Luis Cordero", signatureNew: "g_work0001", signatureReply: "g_work0001", syncWindowDays: 365 });
        store = await harness.reopen(store);
        open.push(store);
        expect((await store.accounts.list())[0]).toMatchObject({ displayName: "Trabajo", color: "emerald", senderName: "Luis Cordero", signatureNew: "g_work0001", signatureReply: "g_work0001", syncWindowDays: 365 });
        expect((await store.accounts.config<{ cursor: unknown; senderName: string }>(a!))!.config).toMatchObject({ cursor: { historyId: "42" }, senderName: "Luis Cordero" });
        // the sync cursor and the preferences never overwrite each other, whatever the interleaving
        await Promise.all([store.accounts.setCursor(a!, { historyId: "43" }), store.accounts.update(a!, { signatureReply: "g_other001" }), store.accounts.setCursor(a!, { historyId: "44" })]);
        expect((await store.accounts.config<{ cursor: unknown; senderName: string }>(a!))!.config).toMatchObject({ cursor: { historyId: "44" }, senderName: "Luis Cordero" });
        expect(await store.accounts.get(a!)).toMatchObject({ signatureNew: "g_work0001", signatureReply: "g_other001", syncWindowDays: 365 });
        // plan 351: null is none (the preference goes)
        expect(await store.accounts.update(a!, { signatureReply: null })).toMatchObject({ signatureNew: "g_work0001", signatureReply: null });
        expect((await store.accounts.config<Record<string, unknown>>(a!))!.config).not.toHaveProperty("signatureReply");
        // null goes back to the general window; an untouched field stays
        expect(await store.accounts.update(a!, { syncWindowDays: null })).toMatchObject({ syncWindowDays: null, signatureNew: "g_work0001", displayName: "Trabajo" });
        expect(await store.accounts.update(9999, { displayName: "x" })).toBeNull();
      });

      it("plan 211: Use AI and Show in What matters are on by default, round-trip, and record when each went off (the first moment while it stays off)", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store, 1);
        await store.accounts.setProviderConfig(a!, { cursor: { historyId: "42" } });
        expect(await store.accounts.get(a!)).toMatchObject({ ai: true, feed: true });
        expect(await store.accounts.update(a!, { ai: false, offAt: 100 })).toMatchObject({ ai: false, feed: true });
        // off again: the first moment stays; the other switch records its own
        await store.accounts.update(a!, { ai: false, feed: false, offAt: 200 });
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.accounts.get(a!)).toMatchObject({ ai: false, feed: false });
        expect((await store.accounts.config<Record<string, unknown>>(a!))!.config).toMatchObject({ cursor: { historyId: "42" }, ai: false, feed: false, aiOffAt: 100, feedOffAt: 200 });
        // back on: absent again, and when it went off is kept (the check of mail already here reads from it)
        expect(await store.accounts.update(a!, { ai: true, feed: true })).toMatchObject({ ai: true, feed: true });
        const config = (await store.accounts.config<Record<string, unknown>>(a!))!.config;
        expect(config).toMatchObject({ aiOffAt: 100, feedOffAt: 200 });
        expect(config).not.toHaveProperty("ai");
        expect(config).not.toHaveProperty("feed");
      });
    });

    describe("secrets", () => {
      it("owner confirmation checks the complete stamped credential decision without mutation", async () => {
        let store = await fresh();
        const claim = { displayName: "Synthetic", provider: "gmail" as const, verifiedBy: "google_oauth" as const, evidence: { googleSub: "synthetic", emailVerified: true } };
        await store.accounts.create({ kind: "gmail", email: "owner@example.test", displayName: "Synthetic", color: "brown", providerConfig: {}, ownerClaim: claim, now: NOW });
        const { account } = await store.accounts.create({ kind: "gmail", email: "target@example.test", displayName: "Synthetic", color: "brown", providerConfig: {}, now: NOW });
        const stamp = (await store.accounts.stamp(account.id))!, name = `account:${account.id}:refreshToken`;
        await store.secrets.put(name, Uint8Array.of(1));
        const request = { claim: { ...claim, accountId: account.id, email: account.email }, stamp, secret: { kind: "replace" as const, name, expectedBlob: Uint8Array.of(1), blob: Uint8Array.of(2) }, reason: "synthetic", now: NOW + 1 };
        expect(await store.owner.confirm(request)).toBe(false);
        expect(await store.owner.change(request)).toBe(true);
        const owner = await store.owner.get();
        expect(await store.owner.confirm(request)).toBe(true);
        for (const mismatch of [
          { ...request, stamp: { ...stamp, createdAt: stamp.createdAt + 1 } },
          { ...request, stamp: { ...stamp, email: "other@example.test" } },
          { ...request, now: NOW + 2 },
          { ...request, claim: { ...request.claim, displayName: "Other" } },
          { ...request, claim: { ...request.claim, evidence: { googleSub: "other", emailVerified: true } } },
          { ...request, secret: { kind: "retain" as const, name, expectedBlob: Uint8Array.of(1) } },
        ]) expect(await store.owner.confirm(mismatch)).toBe(false);
        expect(await store.owner.get()).toEqual(owner); expect(await store.secrets.get(name)).toEqual(Uint8Array.of(2));
        store = await harness.reopen(store); open.push(store);
        expect(await store.owner.confirm(request)).toBe(true);
        await store.secrets.put(name, Uint8Array.of(3));
        expect(await store.owner.confirm(request)).toBe(false);
        await store.accounts.remove(account.id);
        expect(await store.owner.confirm(request)).toBe(false);
      });

      it("review round 3: the owner's provider and verification are checked as they're written (their columns keep no list)", async () => {
        const store = await fresh();
        const claim = { displayName: "Synthetic", provider: "outlook" as const, verifiedBy: "microsoft_oauth" as const, evidence: {} };
        await store.accounts.create({ kind: "outlook", email: "owner@example.test", displayName: "Synthetic", color: "brown", providerConfig: {}, ownerClaim: claim, now: NOW });
        expect(await store.owner.get()).toMatchObject({ provider: "outlook", verifiedBy: "microsoft_oauth" });
        const { account } = await store.accounts.create({ kind: "gmail", email: "target@example.test", displayName: "Synthetic", color: "brown", providerConfig: {}, now: NOW });
        const stamp = (await store.accounts.stamp(account.id))!, name = `account:${account.id}:refreshToken`;
        await store.secrets.put(name, Uint8Array.of(1));
        const request = (c: Record<string, unknown>) => ({ claim: { ...claim, accountId: account.id, email: account.email, ...c }, stamp, secret: { kind: "replace" as const, name, expectedBlob: Uint8Array.of(1), blob: Uint8Array.of(2) }, reason: "synthetic", now: NOW + 1 }) as unknown as Parameters<typeof store.owner.change>[0];
        await expect(store.owner.change(request({ provider: "fax" }))).rejects.toThrow("Unknown owner provider");
        await expect(store.owner.change(request({ verifiedBy: "guess" }))).rejects.toThrow("Unknown owner verification");
        expect(await store.owner.get()).toMatchObject({ provider: "outlook", email: "owner@example.test" });
        expect(await store.secrets.get(name)).toEqual(Uint8Array.of(1));
      });

      it("owner eligibility refuses or throws before any owner or secret mutation", async () => {
        let store = await fresh();
        const claim = { displayName: "Synthetic", provider: "gmail" as const, verifiedBy: "google_oauth" as const, evidence: { googleSub: "synthetic", emailVerified: true } };
        const create = (email: string) => store.accounts.create({ kind: "gmail", email, displayName: "Synthetic", color: "brown", providerConfig: {}, ownerClaim: claim, now: NOW });
        await create("owner@example.test"); const { account } = await create("target@example.test");
        const owner = await store.owner.get(), stamp = (await store.accounts.stamp(account.id))!, name = `account:${account.id}:refreshToken`;
        await store.secrets.put(name, Uint8Array.of(1));
        const request = { claim: { ...claim, accountId: account.id, email: account.email }, stamp, secret: { kind: "replace" as const, name, expectedBlob: Uint8Array.of(1), blob: Uint8Array.of(2) }, reason: "synthetic", now: NOW };
        expect(await store.owner.change({ ...request, eligible: () => false })).toBe(false);
        await expect(store.owner.change({ ...request, eligible: () => { throw new Error("synthetic guard failure"); } })).rejects.toThrow("synthetic guard failure");
        expect(await store.owner.get()).toEqual(owner); expect(await store.secrets.get(name)).toEqual(Uint8Array.of(1));
        store = await harness.reopen(store); open.push(store);
        expect(await store.owner.get()).toEqual(owner); expect(await store.secrets.get(name)).toEqual(Uint8Array.of(1));
        expect(await store.owner.change({ ...request, eligible: () => true })).toBe(true);
        expect(await store.owner.get()).toMatchObject({ accountId: account.id }); expect(await store.secrets.get(name)).toEqual(Uint8Array.of(2));
      });

      it("CAS compares byte contents and views, never upserts, and checks the mailbox stamp atomically", async () => {
        let store = await fresh();
        const [id] = await withAccounts(store);
        const stamp = (await store.accounts.stamp(id!))!;
        const name = `account:${id}:refreshToken`;
        const expected = Uint8Array.of(99, 1, 2, 99).subarray(1, 3);
        const next = Uint8Array.of(99, 3, 4, 99).subarray(1, 3);
        expect(await store.secrets.replace(name, expected, next, stamp)).toBe(false);
        expect(await store.secrets.has(name)).toBe(false);
        await store.secrets.put(name, Uint8Array.of(1, 2));
        for (const stale of [{ ...stamp, email: "other@example.test" }, { ...stamp, createdAt: stamp.createdAt + 1 }, { ...stamp, id: 99999 }]) {
          expect(await store.secrets.replace(name, expected, next, stale)).toBe(false);
        }
        for (const stale of [Uint8Array.of(1), Uint8Array.of(1, 2, 3), Uint8Array.of(1, 3)]) {
          expect(await store.secrets.replace(name, stale, next, stamp)).toBe(false);
        }
        expect(await store.secrets.get(name)).toEqual(Uint8Array.of(1, 2));
        expect(await store.secrets.replace(name, expected, Uint8Array.of(1, 2), stamp)).toBe(true);
        const results = await Promise.all([store.secrets.replace(name, expected, next, stamp), store.secrets.replace(name, expected, Uint8Array.of(5), stamp)]);
        expect(results).toEqual([true, false]);
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.secrets.get(name)).toEqual(Uint8Array.of(3, 4));
        await store.accounts.remove(id!);
        expect(await store.secrets.replace(name, next, expected, stamp)).toBe(false);
        expect(await store.secrets.has(name)).toBe(false);
        await store.secrets.put("app", Uint8Array.of(7));
        expect(await store.secrets.replace("app", Uint8Array.of(7), Uint8Array.of(8))).toBe(true);
      });

      it("lists, replaces and deletes sealed blobs by name, and they survive a reopen", async () => {
        let store = await fresh();
        expect(await store.secrets.names()).toEqual([]);
        await store.secrets.put("gmailClientSecret", Uint8Array.of(1, 2, 3));
        await store.secrets.put("account:1:password", Uint8Array.of(4));
        await store.secrets.put("account:1:password", Uint8Array.of(5, 6));
        expect(await store.secrets.names()).toEqual(["account:1:password", "gmailClientSecret"]);
        store = await harness.reopen(store);
        open.push(store);
        expect([...(await store.secrets.get("account:1:password"))!]).toEqual([5, 6]);
        await store.secrets.delete("gmailClientSecret");
        expect(await store.secrets.names()).toEqual(["account:1:password"]);
        expect(await store.secrets.has("gmailClientSecret")).toBe(false);
      });

      it("plan 293: removes a secret only while it holds exactly the expected bytes (a compare-and-delete)", async () => {
        const store = await fresh();
        const name = "account:1:refreshToken";
        expect(await store.secrets.remove(name, Uint8Array.of(1, 2))).toBe(false);
        await store.secrets.put(name, Uint8Array.of(1, 2));
        // a sign-in saved another token meanwhile: never removed
        for (const other of [Uint8Array.of(1), Uint8Array.of(1, 2, 3), Uint8Array.of(1, 3)]) expect(await store.secrets.remove(name, other)).toBe(false);
        expect(await store.secrets.get(name)).toEqual(Uint8Array.of(1, 2));
        // a view into a larger buffer compares by its own bytes
        expect(await store.secrets.remove(name, Uint8Array.of(9, 1, 2, 9).subarray(1, 3))).toBe(true);
        expect(await store.secrets.has(name)).toBe(false);
        expect(await store.secrets.remove(name, Uint8Array.of(1, 2))).toBe(false);
      });
    });

    describe("portable message references (exports)", () => {
      it("a message's Message-ID and back: the newest copy in that account, any case, with or without <>", async () => {
        const store = await fresh();
        const [a, other] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "m1", rfcMessageId: "<Orig@Example.com>", subject: "Propuesta" })]);
        await ingest(store, [msg({ accountId: other!, providerMsgId: "m2", rfcMessageId: "<orig@example.com>", subject: "Propuesta" })]);
        const snap = await store.debug.snapshot();
        const mine = snap.messages.find((m) => m.providerMsgId === "m1")!;
        expect(await store.drafts.messageRef(mine.id)).toBe("orig@example.com");
        expect(await store.drafts.findMessage(a!, "<ORIG@example.com>")).toEqual({ id: mine.id, threadId: await threadOf(store, "m1") });
        expect(await store.drafts.findMessage(a!, "nobody@example.com")).toBeNull();
        expect(await store.drafts.messageRef(999_999)).toBeNull();
      });
    });

    describe("links to emails (plan 201)", () => {
      it("find: a Message-ID in every account, first stored first, any form, with where each copy is", async () => {
        const store = await fresh();
        const [a, b] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "l1", rfcMessageId: "<Same@Example.com>", date: 3_000 })]);
        await ingest(store, [msg({ accountId: b!, providerMsgId: "l2", rfcMessageId: "<same@example.com>", date: 2_000, isSpam: true, inInbox: false })]);
        await ingest(store, [msg({ accountId: b!, providerMsgId: "l3", rfcMessageId: "<same@example.com>", date: 1_000, isTrash: true, inInbox: false })]);
        const snap = await store.debug.snapshot();
        const id = (p: string) => snap.messages.find((m) => m.providerMsgId === p)!.id;
        expect(await store.links.find(" <SAME@example.com>")).toEqual([
          { id: id("l1"), threadId: await threadOf(store, "l1"), accountId: a!, spam: false, trash: false },
          { id: id("l2"), threadId: await threadOf(store, "l2"), accountId: b!, spam: true, trash: false },
          { id: id("l3"), threadId: await threadOf(store, "l3"), accountId: b!, spam: false, trash: true },
        ]);
        expect(await store.links.find("nobody@example.com")).toEqual([]);
        expect(await store.links.find("<>")).toEqual([]);
      });

      it("newest: each conversation's newest linkable message outside Spam and Trash; Spam only when it all is", async () => {
        const store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "n1", providerThreadId: "t1", rfcMessageId: "<old@x>", date: 1_000 }),
          msg({ accountId: a!, providerMsgId: "n2", providerThreadId: "t1", rfcMessageId: "<new@x>", date: 2_000 }),
          msg({ accountId: a!, providerMsgId: "n3", providerThreadId: "t1", rfcMessageId: null, date: 3_000 }),
          msg({ accountId: a!, providerMsgId: "n4", providerThreadId: "t1", rfcMessageId: "<spam@x>", date: 4_000, isSpam: true, inInbox: false }),
          msg({ accountId: a!, providerMsgId: "s1", providerThreadId: "t2", rfcMessageId: "<only-spam@x>", date: 1_000, isSpam: true, inInbox: false }),
          msg({ accountId: a!, providerMsgId: "b1", providerThreadId: "t3", rfcMessageId: null, date: 1_000 }),
          // mixed: its messages outside Spam have no Message-ID, so no link (never the Spam one the summary leaves out)
          msg({ accountId: a!, providerMsgId: "m1", providerThreadId: "t4", rfcMessageId: null, date: 1_000 }),
          msg({ accountId: a!, providerMsgId: "m2", providerThreadId: "t4", rfcMessageId: "<hidden-spam@x>", date: 2_000, isSpam: true, inInbox: false }),
          // a draft is never a conversation's link
          msg({ accountId: a!, providerMsgId: "d1", providerThreadId: "t5", rfcMessageId: "<sent@x>", date: 1_000 }),
          msg({ accountId: a!, providerMsgId: "d2", providerThreadId: "t5", rfcMessageId: "<draft@x>", date: 2_000, isDraft: true }),
          // mixed, its only message outside Spam a draft: no link (never the Spam one; Codex code review #1)
          msg({ accountId: a!, providerMsgId: "r1", providerThreadId: "t6", rfcMessageId: "<spam-original@x>", date: 1_000, isSpam: true, inInbox: false }),
          msg({ accountId: a!, providerMsgId: "r2", providerThreadId: "t6", rfcMessageId: "<reply-draft@x>", date: 2_000, isDraft: true }),
        ]);
        const [t1, t2, t3, t4, t5] = [await threadOf(store, "n1"), await threadOf(store, "s1"), await threadOf(store, "b1"), await threadOf(store, "m1"), await threadOf(store, "d1")];
        const t6 = await threadOf(store, "r1");
        expect(await threadOf(store, "r2")).toBe(t6);
        expect(await store.links.newest([t1, t2, t3, t4, t5, t6, t1, 999_999])).toEqual(new Map([[t1, "new@x"], [t2, "only-spam@x"], [t5, "sent@x"]]));
      });
    });

    describe("categories in settings", () => {
      it("reorder sets every position in one unit, keeps unlisted ones after, and survives a reopen", async () => {
        let store = await fresh();
        const ids: number[] = [];
        for (const name of ["Facturas", "Clientes", "Viajes", "Lecturas"]) ids.push((await store.categories.create(name, "brown")).id);
        const [f, c, v, l] = ids as [number, number, number, number];
        expect((await store.categories.reorder([v, f, 9999])).map((x) => x.name)).toEqual(["Viajes", "Facturas", "Clientes", "Lecturas"]);
        expect((await store.categories.list()).map((x) => x.position)).toEqual([0, 1, 2, 3]);
        await store.categories.reorder([l, c, v, f]);
        await store.categories.update(c, { name: "Clientes VIP", color: "rose" });
        store = await harness.reopen(store);
        open.push(store);
        expect((await store.categories.list()).map((x) => [x.name, x.color])).toEqual([["Lecturas", "brown"], ["Clientes VIP", "rose"], ["Viajes", "brown"], ["Facturas", "brown"]]);
      });
    });

    describe("colors offered once (plan 194)", () => {
      it("an account and a category stored as indigo read back as brown, its slot, and stay that way after a reopen", async () => {
        let store = await fresh();
        // as an older build wrote them: the write path stores what it's given
        const { account } = await store.accounts.create({ kind: "imap", email: "old@example.test", displayName: "Old", color: "indigo", providerConfig: {}, now: 1 });
        const category = await store.categories.create("Old", "indigo" as CategoryColor);
        expect(category.color).toBe("brown");
        expect(account.color).toBe("brown");
        store = await harness.reopen(store);
        open.push(store);
        expect((await store.categories.list()).find((c) => c.id === category.id)?.color).toBe("brown");
        expect((await store.accounts.list()).find((a) => a.id === account.id)?.color).toBe("brown");
      });
    });

    describe("accounts in the sidebar's order (plan 169)", () => {
      it("reorder sets every position in one unit, keeps unlisted ones after, ignores unknown ids, and survives a reopen", async () => {
        let store = await fresh();
        const [a, b, c] = (await withAccounts(store, 3)) as [number, number, number];
        expect((await store.accounts.reorder([c, a, 9999])).map((x) => x.id)).toEqual([c, a, b]);
        await store.accounts.reorder([b, c]);
        store = await harness.reopen(store);
        open.push(store);
        expect((await store.accounts.list()).map((x) => x.id)).toEqual([b, c, a]);
        // a new one goes last
        const { account: d } = await store.accounts.create({ kind: "imap", email: "new@example.com", displayName: "New", color: "brown", now: 0 });
        expect((await store.accounts.list()).at(-1)!.id).toBe(d.id);
      });
    });

    describe("durability and migrations", () => {
      it("what a command committed survives a reopen", async () => {
        let store = await fresh();
        const [a] = await withAccounts(store);
        await ingest(store, [msg({ accountId: a!, providerMsgId: "keep", subject: "Presupuesto anual" })]);
        const before = await store.debug.snapshot();
        store = await harness.reopen(store);
        open.push(store);
        expect(await store.debug.snapshot()).toEqual(before);
        expect((await store.threads.searchText({ query: "presupuesto", limit: 10, now: NOW })).items).toHaveLength(1);
        await store.debug.verify();
      });

      it.runIf(!!harness.upgraded)("upgrades data written by the previous schema: rows preserved, search consistent", async () => {
        const { store, before } = await harness.upgraded!();
        open.push(store);
        let after = await store.debug.snapshot();
        // the bulk headers were never stored before v14, nor List-Unsubscribe before v39: old mail has none (plan 17 §4.2, plan 96)
        expect(after.messages).toEqual(before.messages.map((m) => ({ ...m, isBulk: false, unsubscribe: null })));
        // plan 17: the old mail's facts aren't known until the backfill has run, and the waiting count says so
        expect(after.threads).toEqual(before.threads.map((t) => ({ ...t, person: null, waitingSince: null })));
        expect((await store.threads.counts(NOW)).inboxWaiting).toBeNull();
        expect(await store.facts.idle()).toBe(false);
        await backfillFacts(store);
        expect(await store.facts.idle()).toBe(true);
        after = await store.debug.snapshot();
        // the same facts as mail ingested by today's code (this mailbox's automated senders give themselves away without headers)
        expect(after.threads).toEqual(before.threads);
        expect((await store.threads.counts(NOW)).inboxWaiting).toBe(before.threads.filter((t) => t.inInbox && t.waitingSince !== null && t.waitingSince >= waitingCutoff(NOW)).length);
        expect(after.memberships).toEqual(before.memberships);
        expect(after.examples).toEqual(before.examples);
        expect(after.search).toEqual(before.search);
        await store.debug.verify();
        const word = tokenize(before.messages.find((m) => tokenize(m.bodyText ?? "").length > 3)!.bodyText!)[2]!;
        const hits = await store.threads.searchText({ query: `"${word}"`, limit: 500, now: NOW });
        expect(hits.items.length).toBeGreaterThan(0);
      });
    });
  });
}

/** Rules built from real values in the fixture so they actually match things. */
function generateRules(messages: readonly SnapshotMessage[]): FilterRule[] {
  let seed = 3;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const ops = ["contains", "equals", "startsWith", "endsWith"] as const;
  const rules: FilterRule[] = [];
  for (let i = 0; i < 120; i++) {
    const conditions: FilterRule["conditions"] = [];
    const n = 1 + Math.floor(rand() * 3);
    for (let j = 0; j < n; j++) {
      const m = pick(messages);
      const words = tokenize(m.bodyText ?? "x");
      const start = Math.floor(rand() * Math.max(1, words.length - 2));
      const kind = Math.floor(rand() * 9);
      const negate = rand() < 0.2;
      const op = pick(ops);
      const sub = (s: string) => {
        if (op === "equals") return s;
        if (op === "startsWith") return s.slice(0, Math.max(1, Math.ceil(s.length / 2)));
        if (op === "endsWith") return s.slice(Math.floor(s.length / 2));
        const a = Math.floor(rand() * Math.max(1, s.length - 3));
        return s.slice(a, a + 3 + Math.floor(rand() * 5)) || s;
      };
      switch (kind) {
        case 0:
          conditions.push({ field: "from", op, value: sub(rand() < 0.5 ? m.fromName : m.fromEmail) || "a", negate });
          break;
        case 1:
          conditions.push({ field: "fromDomain", op, value: sub(m.fromEmail.split("@")[1] ?? "x") || "x", negate });
          break;
        case 2:
          conditions.push({ field: "subject", op, value: sub(m.subject).trim() || "re", negate });
          break;
        case 3:
          conditions.push({ field: "body", op, value: words.slice(start, start + 1 + Math.floor(rand() * 3)).join(" ") || "hola", negate });
          break;
        case 4:
          conditions.push({ field: "listId", op, value: sub(m.listId ?? "news.platzi.com") || "news", negate });
          break;
        case 5:
          conditions.push({ field: "recipients", op: "contains", value: sub(m.recipients).trim() || "luis", negate });
          break;
        case 6:
          conditions.push({ field: "hasAttachment", op: "is", value: rand() < 0.5, negate });
          break;
        case 7:
          conditions.push({ field: "ageDays", op: rand() < 0.5 ? "gt" : "lt", value: Math.floor(rand() * 400), negate });
          break;
        default:
          conditions.push({ field: "account", op: "is", value: m.accountId, negate });
      }
    }
    rules.push({ match: rand() < 0.7 ? "all" : "any", conditions, actions: [{ type: "archive" }] });
  }
  // plan 89: patterns (generated subjects and a fixed safe set) and text words, on their own seed so the rules above stay as they were
  seed = 84;
  const patterns: [Extract<FilterRule["conditions"][number], { op: string }>["field"], string][] = [
    ["subject", "^re:"], ["subject", "[0-9]{3,}"], ["subject", "\\b(factura|pedido|orden)\\b"], ["subject", ".*"], ["subject", "^$"],
    ["from", "@gmail\\.com$"], ["from", "^[a-m]"], ["fromDomain", "^(gmail|outlook)\\."], ["listId", ".+"], ["recipients", "luis|ana"],
  ];
  for (let i = 0; i < 40; i++) {
    const m = pick(messages);
    const conditions: FilterRule["conditions"] = [];
    const negate = rand() < 0.2;
    const kind = Math.floor(rand() * 3);
    if (kind === 0) {
      const subject = normalizeText(m.subject);
      conditions.push(subjectGeneralizes(subject) ? { field: "subject", op: "matches", value: subjectPattern(subject), negate } : { field: "subject", op: "equals", value: m.subject.trim() || "x", negate });
    } else if (kind === 1) {
      const [field, value] = pick(patterns);
      conditions.push({ field, op: "matches", value, negate } as FilterRule["conditions"][number]);
    } else {
      const words = tokenize(`${m.subject} ${m.fromName} ${rand() < 0.5 ? (m.bodyText ?? "") : ""}`);
      const start = Math.floor(rand() * Math.max(1, words.length - 1));
      conditions.push({ field: "text", op: "contains", value: words.slice(start, start + 1 + Math.floor(rand() * 2)).join(" ") || "hola" });
    }
    if (rand() < 0.4) conditions.push({ field: "from", op: "equals", value: m.fromEmail });
    rules.push({ match: rand() < 0.7 ? "all" : "any", conditions, actions: [{ type: "archive" }] });
  }
  // plan 393: domains by their parent (the label boundary) and recipients one by one, on their own seed
  seed = 393;
  for (let i = 0; i < 24; i++) {
    const m = pick(messages);
    const negate = rand() < 0.2;
    const domain = (m.fromEmail.split("@")[1] ?? "x.y").split(".");
    const parent = domain.slice(Math.min(domain.length - 2, Math.floor(rand() * domain.length))).join(".") || "x.y";
    const words = m.recipients.split(/\s+/).filter(Boolean);
    const word = words[Math.floor(rand() * words.length)] ?? "luis";
    const at = word.lastIndexOf("@");
    const kind = Math.floor(rand() * 6);
    const condition: FilterRule["conditions"][number] =
      kind === 0 ? { field: "fromDomain", op: "equals", value: parent, negate }
      : kind === 1 ? { field: "from", op: "endsWith", value: `@${parent}`, negate }
      : kind === 2 ? { field: "recipients", op: "endsWith", value: at === -1 ? word : word.slice(at), negate }
      : kind === 3 ? { field: "recipients", op: "startsWith", value: word.slice(0, Math.max(2, Math.ceil(word.length / 2))), negate }
      : kind === 4 ? { field: "recipients", op: "equals", value: word, negate }
      : { field: "recipients", op: "endsWith", value: word.slice(Math.floor(word.length / 2)) || "a", negate };
    rules.push({ match: "all", conditions: [condition], actions: [{ type: "archive" }] });
  }
  // anchored body ops exercise the verification path
  rules.push({ match: "all", conditions: [{ field: "body", op: "startsWith", value: "Hola" }], actions: [{ type: "star" }] });
  rules.push({ match: "all", conditions: [{ field: "body", op: "endsWith", value: "Saludos" }], actions: [{ type: "star" }] });
  const longBody = messages.find((m) => tokenize(m.bodyText ?? "").length > 45)!;
  rules.push({ match: "all", conditions: [{ field: "body", op: "endsWith", value: tokenize(longBody.bodyText!).slice(-40).join(" ") }], actions: [{ type: "star" }] });
  rules.push({ match: "all", conditions: [{ field: "body", op: "equals", value: tokenize(longBody.bodyText!).join(" ").slice(0, 400) }], actions: [{ type: "star" }] });
  return rules;
}
