import type { AiOffer } from "@terno/client/ai-offer";
import type { RpcLike } from "@terno/client/rpc";
import type { FollowupRow } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { snack } from "../ui/snack-store";
import { actOnFollowup } from "./act";
import { dayAtTime, followupLater, followupLaterAt, followupLaterStart, followupWords, followupsShown, inboxAccounts, lateCount, threadFollowups } from "./followups";

const NOW = new Date(2026, 9, 22, 16, 0).getTime();
const DAY = 86_400_000;
const row = (o: Partial<FollowupRow> = {}): FollowupRow => ({ id: 1, threadId: 7, messageId: 3, kind: "awaiting", state: "open", personName: "Arjun Ramírez", personEmail: "arjun@x.test", text: "", quote: null, sentAt: NOW - 2 * DAY, dueAt: NOW + 3 * DAY, revision: 4, dated: false, ...o }) as FollowupRow;
const AI = { provider: "ollama", model: "m", needsKey: false, hasKey: false, keyConfirmed: false, keyUnreadable: false, keys: {} };
const on: AiOffer = { devAi: null, settings: { ai: AI, followups: { enabled: true } } as never, accounts: [{ id: 1, ai: true, feed: true }] };
const thread = { id: 7, accountId: 1, inTrash: false, inSpam: false };

beforeEach(() => snack.clear());

describe("a conversation's follow-ups in the reader (plan 380 §7)", () => {
  it("its open ones, due first; never one closed, another conversation's, nor mail in Trash or Spam", () => {
    const rows = [row({ id: 1, dueAt: NOW + 5 * DAY }), row({ id: 2, state: "due", dueAt: NOW - DAY }), row({ id: 3, state: "done" }), row({ id: 4, threadId: 8 }), row({ id: 5, dueAt: NOW + DAY })];
    expect(threadFollowups(rows, thread, on).map((r) => r.id)).toEqual([2, 5, 1]);
    expect(threadFollowups(rows, { ...thread, inTrash: true }, on)).toEqual([]);
    expect(threadFollowups(rows, { ...thread, inSpam: true }, on)).toEqual([]);
  });

  it("only where follow-ups are offered: on, and the account's AI on", () => {
    const rows = [row()];
    expect(threadFollowups(rows, thread, { ...on, settings: { ai: AI, followups: { enabled: false } } as never })).toEqual([]);
    expect(threadFollowups(rows, thread, { ...on, accounts: [{ id: 1, ai: false, feed: true }] })).toEqual([]);
    expect(followupsShown(on)).toBe(true);
    expect(followupsShown({ ...on, accounts: [{ id: 1, ai: false, feed: true }] })).toBe(false);
  });

  it("none on a mailbox whose AI can't run (a fresh Free one, its setting on by default): neither the reader's nor Mailboxes' (Astra's review, 9)", () => {
    const free: AiOffer = { ...on, settings: { ai: { ...AI, provider: "none" }, followups: { enabled: true } } as never };
    expect(threadFollowups([row()], thread, free)).toEqual([]);
    expect(followupsShown(free)).toBe(false);
  });

  it("says the desktop's words; a promise of theirs whose debtor wrote since asks first", () => {
    expect(followupWords(row(), [], NOW).line).toBe("Arjun Ramírez hasn’t replied in 2 days");
    const theirs = row({ kind: "theirs", text: "send the contract", sentAt: NOW - 3 * DAY });
    expect(followupWords(theirs, [{ id: 9, date: NOW - DAY, from: { email: "arjun@x.test", name: "Arjun" } }], NOW).line).toMatch(/Arjun/);
    expect(followupLater(NOW).length).toBeGreaterThan(0);
  });

  it("Done and Later act at the revision shown, with the snack's Undo", async () => {
    const calls: [string, unknown][] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), { undoId: "u1", row: null, ok: true })), on: () => () => {} } as unknown as RpcLike;
    expect(await actOnFollowup(rpc, row(), "later", NOW + DAY)).toBe(true);
    expect(calls[0]).toEqual(["followups.act", { id: 1, revision: 4, action: "later", dueAt: NOW + DAY }]);
    snack.undo(snack.current()!);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls[1]).toEqual(["followups.undo", { undoId: "u1" }]);
    const failing = { call: async () => Promise.reject(new Error("It changed meanwhile.")), on: () => () => {} } as unknown as RpcLike;
    expect(await actOnFollowup(failing, row(), "done")).toBe(false);
    expect(snack.current()).toMatchObject({ error: true, text: "It changed meanwhile." });
  });
});

describe("Later's own moment (Astra's review, 14)", () => {
  it("starts tomorrow at 9, takes a moment ahead to the minute, and none that's past", () => {
    expect(followupLaterStart(NOW)).toBe(new Date(2026, 9, 23, 9, 0).getTime());
    expect(followupLaterAt(NOW + DAY + 59_999, NOW)).toBe(NOW + DAY);
    expect(followupLaterAt(NOW, NOW)).toBeNull();
    expect(followupLaterAt(NOW - 60_000, NOW)).toBeNull();
    expect(dayAtTime(new Date(2026, 9, 30, 9, 0), new Date(2026, 9, 23, 17, 45))).toBe(new Date(2026, 9, 30, 17, 45).getTime());
  });

  it("acts on the follow-up as it was when the moment was picked: its id and revision", async () => {
    const calls: [string, unknown][] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), { undoId: "u1", row: null })), on: () => () => {} } as unknown as RpcLike;
    const at = followupLaterAt(NOW + 3 * DAY, NOW)!;
    await actOnFollowup(rpc, row({ id: 12, revision: 9 }), "later", at);
    expect(calls[0]).toEqual(["followups.act", { id: 12, revision: 9, action: "later", dueAt: at }]);
  });
});

describe("Mailboxes' Follow-ups number", () => {
  it("counts the conversations late among those the list shows, never an account's it leaves out (Astra's review, 10)", () => {
    const rows = [row({ id: 1, threadId: 7, state: "due" }), row({ id: 2, threadId: 7, state: "due" }), row({ id: 3, threadId: 8, state: "due" }), row({ id: 4, threadId: 9, state: "open" })];
    expect(lateCount(rows, [{ id: 7 }, { id: 9 }])).toBe(1);
    expect(lateCount(rows, [{ id: 7 }, { id: 8 }, { id: 9 }])).toBe(2);
    expect(lateCount(rows, undefined)).toBe(0);
  });
});

describe("the Follow-ups list's question", () => {
  it("leaves out an account kept out of all accounts' Inbox; a lone one kept out is its own Inbox", () => {
    expect(inboxAccounts([{ id: 1 }, { id: 2, unified: true }])).toEqual({});
    expect(inboxAccounts([{ id: 1 }, { id: 2, unified: false }])).toEqual({ accounts: [1] });
    expect(inboxAccounts([{ id: 2, unified: false }])).toEqual({});
  });

  it("names every account of a space, those kept out of the all-accounts Inbox too (plan 382 §6; Astra's review, 11)", () => {
    expect(inboxAccounts([{ id: 1 }, { id: 2, unified: true }], true)).toEqual({ accounts: [1, 2] });
    // a mixed space: the space names its accounts, the all-accounts Inbox's rule isn't its
    expect(inboxAccounts([{ id: 1 }, { id: 2, unified: false }], true)).toEqual({ accounts: [1, 2] });
    expect(inboxAccounts([{ id: 2, unified: false }], true)).toEqual({ accounts: [2] });
  });
});
