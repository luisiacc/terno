import { PINS_MAX } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { SyncChange } from "../sync-records";
import { msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86_400_000;
const ACCT = "acct-a";
const me = { name: "Me", email: "me0@example.com" };
const hlc = (n: number) => `${NOW.toString(36).padStart(10, "0")}.${n.toString(36).padStart(4, "0")}.i1`;
let n = 0;
/** a record as the backend writes one: a thread command's is bound to its thread (written only if that thread changed) */
const change = (kind: string, key: string, value: unknown, threadId?: number): SyncChange => {
  const at = hlc(++n);
  const v = JSON.stringify(value);
  return { acct: ACCT, mirror: [{ kind, key, hlc: at, deleted: false, value: v, holds: "h", anchors: ["a1"], ...(threadId !== undefined && { threadId }) }], outbox: [{ kind, key, hlc: at, payload: JSON.stringify({ v, d: false, h: "h" }) }], now: NOW };
};
const both = (...parts: SyncChange[]): SyncChange => ({ acct: ACCT, mirror: parts.flatMap((p) => p.mirror ?? []), outbox: parts.flatMap((p) => p.outbox ?? []), now: NOW });

/**
 * Plan 320 §5.2a and plan 348: what thread and message records read (identity through existing indexes; the threads a
 * slice merged), and the commands that write `pin`, `reminder` and `needsYou` records with their change (only when they
 * changed something), plus another device's Needs you choice applied as it is. The same in both stores.
 */
export function defineThreadSyncConformance(fresh: () => Promise<MailStore>): void {
  describe("thread and message records (plan 320 §5.2a, plan 348)", () => {
    const queued = async (s: MailStore) => (await s.syncRecords.outbox.next(ACCT, 100)).map((e) => `${e.kind}:${e.key}`);

    it("identity: a thread's messages earliest first without drafts, shared Message-IDs, lookups by key, Gmail's thread id", async () => {
      const s = await fresh();
      const [gmail, imap] = await withAccounts(s, 2);
      await s.sync.ingest(
        [
          msg({ accountId: gmail!, providerMsgId: "g2", providerThreadId: "T1", rfcMessageId: "r2@x", date: NOW - 1000 }),
          msg({ accountId: gmail!, providerMsgId: "g1", providerThreadId: "T1", rfcMessageId: "r1@x", date: NOW - 2000 }),
          msg({ accountId: gmail!, providerMsgId: "gd", providerThreadId: "T1", rfcMessageId: "rd@x", date: NOW - 500, isDraft: true }),
          msg({ accountId: imap!, providerMsgId: "i1", rfcMessageId: "dup@x", date: NOW - 3000 }),
          msg({ accountId: imap!, providerMsgId: "i2", rfcMessageId: "dup@x", date: NOW - 2500, inReplyTo: "dup@x", references: ["dup@x"] }),
          msg({ accountId: imap!, providerMsgId: "i3", rfcMessageId: "one@x", date: NOW - 2000, inReplyTo: "dup@x", references: ["dup@x"] }),
        ],
        { applyFilters: false, now: NOW, classifier: null },
      );
      const t1 = await threadOf(s, "g1");
      const t = await s.syncIdentity.thread(t1);
      expect(t).toMatchObject({ accountId: gmail, providerThreadId: "T1" });
      expect(t!.messages.map((m) => m.providerMsgId)).toEqual(["g1", "g2"]);
      expect(t!.messages[0]).toMatchObject({ threadId: t1, accountId: gmail, date: NOW - 2000, rfcMessageId: "r1@x" });
      expect(await s.syncIdentity.thread(999_999)).toBeNull();
      expect(await s.syncIdentity.threadByProvider(gmail!, "T1")).toBe(t1);
      expect(await s.syncIdentity.threadByProvider(imap!, "T1")).toBeNull();
      expect(await s.syncIdentity.sharedRfc(imap!, ["dup@x", "one@x", "nope@x"])).toEqual(new Set(["dup@x"]));
      expect(await s.syncIdentity.sharedRfc(gmail!, ["dup@x"])).toEqual(new Set());
      const ti = await threadOf(s, "i3");
      const byRfc = await s.syncIdentity.find(imap!, "rfc", ["dup@x", "one@x", "r1@x"]);
      const ids = new Map((await s.debug.snapshot()).messages.map((m) => [m.providerMsgId, m.id]));
      // several with one Message-ID: the lowest id; another account's keys find nothing
      expect(byRfc).toEqual(new Map([["dup@x", { messageId: Math.min(ids.get("i1")!, ids.get("i2")!), threadId: ti }], ["one@x", { messageId: ids.get("i3")!, threadId: ti }]]));
      expect(await s.syncIdentity.find(gmail!, "provider", ["g2", "gd", "i1"])).toEqual(new Map([["g2", { messageId: ids.get("g2")!, threadId: t1 }]]));
      expect((await s.syncIdentity.messages([ids.get("g1")!, ids.get("gd")!, 999_999])).map((m) => m.providerMsgId)).toEqual(["g1"]);
    });

    it("a slice says which threads took in another (a reply before its parent, then the parent)", async () => {
      const s = await fresh();
      const [, imap] = await withAccounts(s, 2);
      const a = await s.sync.ingest([msg({ accountId: imap!, providerMsgId: "c", rfcMessageId: "c@x", inReplyTo: "b@x", references: ["a@x", "b@x"] })], { applyFilters: false, now: NOW, classifier: null });
      expect(a.merged ?? []).toEqual([]);
      await s.sync.ingest([msg({ accountId: imap!, providerMsgId: "z", rfcMessageId: "z@x" })], { applyFilters: false, now: NOW, classifier: null });
      // b joins c's thread by c's References; a second slice's message names both z and b: one thread takes in the other
      const r = await s.sync.ingest([msg({ accountId: imap!, providerMsgId: "d", rfcMessageId: "d@x", references: ["z@x", "b@x", "c@x"] })], { applyFilters: false, now: NOW, classifier: null });
      const survivor = await threadOf(s, "d");
      expect(r.merged).toEqual([survivor]);
      expect(await threadOf(s, "z")).toBe(survivor);
      expect(await threadOf(s, "c")).toBe(survivor);
    });

    it("pins and reminders write their records with the change, and nothing when nothing changed", async () => {
      const s = await fresh();
      const [gmail] = await withAccounts(s, 1);
      await s.sync.ingest([msg({ accountId: gmail!, providerMsgId: "p1", providerThreadId: "P1" }), msg({ accountId: gmail!, providerMsgId: "p2", providerThreadId: "P2" })], { applyFilters: false, now: NOW, classifier: null });
      const [a, b] = [await threadOf(s, "p1"), await threadOf(s, "p2")];
      expect(await s.pins.add([{ threadId: a, pinnedAt: NOW }], PINS_MAX, change("pin", "A", { pinned: true }, a))).toMatchObject({ ok: true });
      // already pinned: nothing changed, nothing written
      await s.pins.add([{ threadId: a, pinnedAt: NOW + 1 }], PINS_MAX, change("pin", "A2", { pinned: true }, a));
      // past the cap: refused, nothing written
      expect(await s.pins.add([{ threadId: b, pinnedAt: NOW }], 1, change("pin", "B", { pinned: true }, b))).toEqual({ ok: false });
      expect(await s.pins.delete([b], change("pin", "B0", { pinned: false }, b))).toEqual([]);
      expect(await queued(s)).toEqual(["pin:A"]);
      expect((await s.pins.delete([a], change("pin", "A", { pinned: false }, a))).map((p) => p.threadId)).toEqual([a]);
      expect(await s.pins.deleteExact([{ threadId: a, pinnedAt: NOW }], change("pin", "A3", { pinned: false }, a))).toEqual([]);
      expect(JSON.parse((await s.syncRecords.get(ACCT, "pin", "A"))!.value)).toEqual({ pinned: false });
      await s.pins.add([{ threadId: b, pinnedAt: NOW }], PINS_MAX);
      expect((await s.pins.deleteExact([{ threadId: b, pinnedAt: NOW }], change("pin", "B", { pinned: false }, b))).length).toBe(1);
      // plan 321's code review, A11: an exact delete of two that took one off writes that one's record only
      await s.pins.add([{ threadId: a, pinnedAt: NOW + 7 }], PINS_MAX);
      await s.pins.add([{ threadId: b, pinnedAt: NOW + 8 }], PINS_MAX);
      expect((await s.pins.deleteExact([{ threadId: a, pinnedAt: NOW + 7 }, { threadId: b, pinnedAt: NOW }], both(change("pin", "PA", { pinned: false }, a), change("pin", "PB", { pinned: false }, b)))).map((p) => p.threadId)).toEqual([a]);
      expect(await s.syncRecords.get(ACCT, "pin", "PB")).toBeNull();

      const rem = { threadId: a, dueAt: NOW + DAY, kind: "always" as const, setAt: NOW };
      expect(await s.reminders.put([rem], 10, { sync: change("reminder", "RA", { due: NOW + DAY }, a) })).toMatchObject({ ok: true, put: [a] });
      expect(await s.reminders.put([{ ...rem, threadId: b }], 0, { sync: change("reminder", "RB", { due: 1 }, b) })).toEqual({ ok: false });
      expect(await s.reminders.put([{ ...rem, setAt: NOW + 5 }], 10, { ifAbsent: true, sync: change("reminder", "RA2", { due: 2 }, a) })).toMatchObject({ ok: true, put: [] });
      // not due yet: nothing removed, nothing written
      expect(await s.reminders.delete([a], { dueBy: NOW, sync: change("reminder", "RA3", { cleared: true }, a) })).toEqual([]);
      expect((await s.reminders.delete([a], { sync: change("reminder", "RA", { cleared: true }, a) })).length).toBe(1);
      await s.reminders.put([rem], 10);
      expect((await s.reminders.deleteExact([rem], change("reminder", "RX", { cleared: true }, a))).length).toBe(1);
      expect((await queued(s)).sort()).toEqual(["pin:A", "pin:B", "pin:PA", "reminder:RA", "reminder:RX"]);
    });

    it("Needs you: an act and its Undo write their record with them; another device's choice applies as it is", async () => {
      const s = await fresh();
      const [accountId] = await withAccounts(s, 1);
      const them = { name: "Ana", email: "ana@people.test" };
      await s.sync.ingest([msg({ accountId: accountId!, date: NOW - DAY - 500, providerMsgId: "out", rfcMessageId: "out@t", providerThreadId: "W", from: me, to: [them], isSent: true, isRead: true })], { applyFilters: false, now: NOW, classifier: null });
      const r = await s.sync.ingest([msg({ accountId: accountId!, date: NOW - DAY, providerMsgId: "in", providerThreadId: "W", from: them, to: [me], inReplyTo: "out@t", references: ["out@t"] })], { applyFilters: false, now: NOW, classifier: null });
      const message = r.inserted[0]!;
      const thread = await threadOf(s, "in");
      const since = async () => (await s.threads.summaries([thread]))[0]!.waitingSince ?? null;
      expect(await since()).toBe(NOW - DAY);
      // stale: nothing written
      expect(await s.today.waiting.act({ threadId: thread, since: NOW - DAY, message, rev: 5, state: "done", until: null, now: NOW }, change("needsYou", "M", { state: "done" }))).toBeNull();
      expect(await queued(s)).toEqual([]);
      const done = await s.today.waiting.act({ threadId: thread, since: NOW - DAY, message, rev: 0, state: "done", until: null, now: NOW }, change("needsYou", "M", { state: "done" }));
      expect(done).not.toBeNull();
      expect(await queued(s)).toEqual(["needsYou:M"]);
      expect(await s.today.waiting.restore(done!, change("needsYou", "M", { cleared: true }))).toBe(thread);
      expect(JSON.parse((await s.syncRecords.get(ACCT, "needsYou", "M"))!.value)).toEqual({ cleared: true });
      expect(await since()).toBe(NOW - DAY);

      // another device's Done: the fact clears; the same again changes nothing; a Later replaces it; cleared, it waits again
      expect(await s.today.waiting.applySynced({ messageId: message, choice: { state: "done", until: null, at: NOW + 1 }, now: NOW })).toBe(thread);
      expect(await since()).toBeNull();
      expect(await s.today.waiting.applySynced({ messageId: message, choice: { state: "done", until: null, at: NOW + 1 }, now: NOW })).toBeNull();
      // its revision moved on: an act drawn before it is stale
      expect(await s.today.waiting.act({ threadId: thread, since: NOW - DAY, message, rev: 0, state: "later", until: NOW + DAY, now: NOW })).toBeNull();
      expect(await s.today.waiting.applySynced({ messageId: message, choice: { state: "later", until: NOW + DAY, at: NOW + 2 }, now: NOW })).toBe(thread);
      expect(await since()).toBe(NOW - DAY);
      expect((await s.today.waiting.rows([{ threadId: thread, since: NOW - DAY }], NOW, { messages: true })).get(thread)).toMatchObject({ message, until: NOW + DAY });
      expect((await s.today.waiting.recent({ since: NOW, limit: 10 })).map((x) => [x.messageId, x.state, x.until])).toEqual([[message, "later", NOW + DAY]]);
      expect(await s.today.waiting.recent({ since: NOW + 3, limit: 10 })).toEqual([]);
      expect(await s.today.waiting.applySynced({ messageId: message, choice: null, now: NOW })).toBe(thread);
      expect((await s.today.waiting.rows([{ threadId: thread, since: NOW - DAY }], NOW, { messages: true })).get(thread)).toMatchObject({ message, until: null });
      expect(await s.today.waiting.applySynced({ messageId: message, choice: null, now: NOW })).toBeNull();
      expect(await s.today.waiting.applySynced({ messageId: 999_999, choice: { state: "done", until: null, at: NOW }, now: NOW })).toBeNull();
    });
  });
}
