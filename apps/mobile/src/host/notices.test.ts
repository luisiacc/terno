import { BRIEF_NOTICE_THREAD, type MailNotice } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import type { DeliveredNotice, PostedNotice, ResponseEvent } from "./lifecycle-native";
import { answerResponse, parseNoticeData, pendingOpen, phoneAttention, type ResponseDeps } from "./notices";

/** Plan 381 §4: the phone's attention host and a notification's answers, against a fake of the module's port. */

function fakePort(delivered: DeliveredNotice[] = []) {
  const posted: PostedNotice[] = [];
  const badges: number[] = [];
  const removed: string[][] = [];
  return {
    posted,
    badges,
    removed,
    post: vi.fn(async (n: PostedNotice) => void posted.push(n)),
    remove: vi.fn((ids: string[]) => void removed.push(ids)),
    delivered: vi.fn(async () => delivered),
    setBadge: vi.fn(async (n: number) => void badges.push(n)),
    setCategories: vi.fn(),
  };
}

const mail = (o: Partial<MailNotice> = {}): MailNotice => ({ id: "n-1", count: 1, threadId: 7, senders: ["Carlos Ruiz"], senderCount: 1, subject: "Presupuesto", snippet: "¿Lo vemos?", accountId: 2, ...o });

describe("plan 381 §4: what the phone posts", () => {
  it("one conversation's new mail: grouped by it, Archive and Mark as Read, the backend's id so a burst replaces itself", () => {
    const port = fakePort();
    phoneAttention(port, { active: () => false, now: Date.now }).notify(mail());
    expect(port.posted).toHaveLength(1);
    const [n] = port.posted;
    expect(n).toMatchObject({ id: "n-1", thread: "thread-7", category: "mail", title: "Carlos Ruiz", subtitle: "Presupuesto" });
    expect(parseNoticeData(n!.data)).toEqual({ target: { to: "thread", threadId: 7, accountId: 2 }, threadId: 7 });
    expect(n!.code).toBeUndefined();
  });

  it("a burst, a reminder and a redacted notice offer nothing to act on; a burst groups by its account", () => {
    const port = fakePort();
    const a = phoneAttention(port, { active: () => false, now: Date.now });
    a.notify(mail({ id: "b", count: 3, threadId: null, senders: ["A", "B"], senderCount: 2 }));
    a.notify(mail({ id: "r", kind: "reminder" }));
    a.notify(mail({ id: "x", senders: [], subject: "", snippet: "" }));
    a.notify(mail({ id: "all", count: 2, threadId: null, accountId: undefined }));
    expect(port.posted.map((n) => [n.id, n.thread, n.category])).toEqual([
      ["b", "inbox-2", ""],
      ["r", "thread-7", ""],
      ["x", "thread-7", ""],
      ["all", "inbox", ""],
    ]);
  });

  it("a code: Copy with its digits and end, grouped apart; the same with the preview off, as the desktop's (the text names nothing)", () => {
    const port = fakePort();
    const a = phoneAttention(port, { active: () => false, now: Date.now });
    const code = mail({ id: "code-9", kind: "code", messageId: 9, expiresAt: 5000, code: "123456", subject: "", snippet: "" });
    a.notify(code, "123456");
    const { code: _digits, ...redacted } = { ...code, senders: [] };
    a.notify(redacted, "123456");
    expect(port.posted.map((n) => [n.thread, n.category, n.code, n.expiresAt])).toEqual([
      ["codes", "code", "123456", 5000],
      ["codes", "code", "123456", 5000],
    ]);
    expect(port.posted[0]!.title).toBe("123 456");
    expect(port.posted[1]!.title).not.toContain("123");
    // the digits are never in the data JS reads back
    expect(port.posted[0]!.data).not.toContain("123456");
    expect(parseNoticeData(port.posted[0]!.data)).toMatchObject({ messageId: 9, expiresAt: 5000 });
  });

  it("in front: no new mail and no code (the list is on the screen); reminders and the brief still come", () => {
    const port = fakePort();
    const a = phoneAttention(port, { active: () => true, now: Date.now });
    a.notify(mail());
    a.notify(mail({ id: "c", kind: "code", messageId: 9, expiresAt: 5000 }), "123456");
    a.notify(mail({ id: "r", kind: "reminder" }));
    a.notify(mail({ id: "brief", kind: "brief", threadId: BRIEF_NOTICE_THREAD, senders: [], senderCount: 0 }));
    expect(port.posted.map((n) => [n.id, n.thread])).toEqual([
      ["r", "thread-7"],
      ["brief", "matters"],
    ]);
    expect(parseNoticeData(port.posted[1]!.data)?.target).toEqual({ to: "whatMatters" });
  });

  it("the badge is set only when it changes", () => {
    const port = fakePort();
    const a = phoneAttention(port, { active: () => false, now: Date.now });
    a.badge(2);
    a.badge(2);
    a.badge(0);
    expect(port.badges).toEqual([2, 0]);
  });

  it("sweeps: an opened conversation's notifications, codes past their end, everything for the sample mail", async () => {
    const data = (o: object) => JSON.stringify({ target: { to: "inbox", accountId: null }, ...o });
    const port = fakePort([
      { id: "a", thread: "thread-7", data: data({ threadId: 7 }) },
      { id: "b", thread: "thread-8", data: data({ threadId: 8 }) },
      { id: "c", thread: "codes", data: data({ threadId: 7, messageId: 1, expiresAt: 100 }) },
      { id: "d", thread: "codes", data: data({ threadId: 9, messageId: 2, expiresAt: 900 }) },
      { id: "e", thread: "inbox", data: "not json" },
    ]);
    const a = phoneAttention(port, { active: () => false, now: () => 500 });
    await a.sweepThreads([7]);
    await a.sweepCodes();
    a.badge(4);
    await a.clear();
    expect(port.removed).toEqual([["a", "c"], ["c"], ["a", "b", "c", "d", "e"]]);
    expect(port.badges).toEqual([4, 0]);
  });

  it("the categories are named in the phone's language", () => {
    const port = fakePort();
    phoneAttention(port, { active: () => false, now: Date.now }).categories();
    expect(port.setCategories).toHaveBeenCalledWith([
      { id: "mail", actions: [{ id: "archive", title: "Archive" }, { id: "markRead", title: "Mark as read" }] },
      { id: "code", actions: [{ id: "copy", title: "Copy" }] },
    ]);
  });
});

describe("plan 381 §4: a tap or an action", () => {
  const event = (action: string, data: object | string): ResponseEvent => ({ key: "k", id: "n-1", action, data: typeof data === "string" ? data : JSON.stringify(data) });
  const deps = (o: Partial<ResponseDeps> = {}): ResponseDeps & { order: string[] } => {
    const order: string[] = [];
    return {
      order,
      open: vi.fn(),
      act: vi.fn(async (_id: number, action: string) => void order.push(`act ${action}`)),
      copied: vi.fn(async () => void order.push("copied")),
      sweepThreads: vi.fn(async () => void order.push("swept")),
      ...o,
    };
  };

  it("an action is stored, its notifications go, and only then is iOS told it's done", async () => {
    const d = deps();
    const port = { responseDone: vi.fn(() => void d.order.push("done")) };
    await answerResponse(event("archive", { target: { to: "thread", threadId: 7 }, threadId: 7 }), port, d);
    expect(d.act).toHaveBeenCalledWith(7, "archive");
    expect(d.order).toEqual(["act archive", "swept", "done"]);
  });

  it("an action that fails, or names nothing, still lets iOS go; a tap opens and holds nothing", async () => {
    const port = { responseDone: vi.fn() };
    await answerResponse(event("markRead", { target: { to: "thread", threadId: 7 }, threadId: 7 }), port, deps({ act: async () => { throw new Error("gone"); } }));
    await answerResponse(event("archive", "broken"), port, deps());
    expect(port.responseDone).toHaveBeenCalledTimes(2);
    const d = deps();
    await answerResponse(event("open", { target: { to: "thread", threadId: 7, accountId: 2 } }), port, d);
    expect(d.open).toHaveBeenCalledWith({ to: "thread", threadId: 7, accountId: 2 });
    expect(port.responseDone).toHaveBeenCalledTimes(2);
  });

  it("Copy tells the backend which message, so it's read as an in-app copy reads it", async () => {
    const d = deps();
    const port = { responseDone: vi.fn() };
    await answerResponse(event("copy", { target: { to: "thread", threadId: 7 }, threadId: 7, messageId: 9 }), port, d);
    expect(d.copied).toHaveBeenCalledWith(9);
    expect(port.responseDone).toHaveBeenCalledOnce();
  });

  it("a tap waits for the screen: the latest only, taken once", () => {
    const pending = pendingOpen();
    const heard = vi.fn();
    pending.subscribe(heard);
    pending.set({ to: "inbox", accountId: null });
    pending.set({ to: "whatMatters" });
    expect(heard).toHaveBeenCalledTimes(2);
    expect(pending.take()).toEqual({ to: "whatMatters" });
    expect(pending.take()).toBeNull();
  });

  it("data from elsewhere is checked: a bad target or id is nothing", () => {
    expect(parseNoticeData(JSON.stringify({ target: { to: "thread", threadId: -1 } }))).toBeNull();
    expect(parseNoticeData(JSON.stringify({ target: { to: "settings" } }))).toBeNull();
    expect(parseNoticeData(JSON.stringify({ target: { to: "followups" }, threadId: "7" }))).toEqual({ target: { to: "followups" } });
  });
});
