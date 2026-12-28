import { BRIEF_NOTICE_THREAD, type MailNotice } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import type { DeliveredNotice, PostedNotice, ResponseEvent } from "./lifecycle-native";
import { answerResponse, noticePort, parseNoticeData, pendingOpen, phoneAttention, tapTarget, type NoticeNames, type PhoneAttentionDeps, type ResponseDeps } from "./notices";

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

/** yours' store, as the host names a notice's message: thread 7's newest is <m7@x>, message 9 is <code9@x> */
const names: NoticeNames = { threadRef: async (id) => (id === 7 ? "<m7@x>" : null), messageRef: async (id) => (id === 9 ? "<code9@x>" : null) };
/** the engine's host over a fake port, with what it posts waited for */
function host(port: ReturnType<typeof fakePort>, deps: PhoneAttentionDeps) {
  const attention = phoneAttention(port, deps);
  return { attention, ...attention.host(names), posted: () => attention.posted(1000) };
}

const mail = (o: Partial<MailNotice> = {}): MailNotice => ({ id: "n-1", count: 1, threadId: 7, senders: ["Carlos Ruiz"], senderCount: 1, subject: "Presupuesto", snippet: "¿Lo vemos?", accountId: 2, ...o });

describe("plan 381 §4: what the phone posts", () => {
  it("one conversation's new mail: grouped by it, Archive and Mark as Read, the backend's id so a burst replaces itself; its message named durably", async () => {
    const port = fakePort();
    const a = host(port, { active: () => false, now: Date.now });
    a.notify(mail());
    expect(await a.posted()).toBe(true);
    expect(port.posted).toHaveLength(1);
    const [n] = port.posted;
    expect(n).toMatchObject({ id: "n-1", thread: "thread-7", category: "mail", title: "Carlos Ruiz", subtitle: "Presupuesto" });
    expect(parseNoticeData(n!.data)).toEqual({ target: { to: "thread", threadId: 7, accountId: 2 }, threadId: 7, ref: { accountId: 2, rfcMessageId: "<m7@x>" } });
    expect(n!.code).toBeUndefined();
  });

  it("in place of an alert that made its sound already it's quiet; any other isn't", async () => {
    const port = fakePort([{ id: "n-1", thread: "", data: "{}" }, { id: "n-2", thread: "thread-8", data: JSON.stringify({ target: { to: "thread", threadId: 8 } }) }]);
    const a = host(port, { active: () => false, now: Date.now });
    for (const id of ["n-1", "n-2", "n-3"]) a.notify(mail({ id }));
    await a.posted();
    expect(port.posted.map((n) => n.quiet)).toEqual([true, undefined, undefined]);
    expect(port.posted[0]).toMatchObject({ title: "Carlos Ruiz", subtitle: "Presupuesto" });
  });

  it("Astra's review, 1: a conversation whose message has no name offers nothing to act on (an id alone could name another later)", async () => {
    const port = fakePort();
    const a = host(port, { active: () => false, now: Date.now });
    a.notify(mail({ threadId: 8 }));
    await a.posted();
    expect(port.posted[0]).toMatchObject({ thread: "thread-8", category: "" });
    expect(parseNoticeData(port.posted[0]!.data)?.ref).toBeUndefined();
  });

  it("a burst, a reminder and a redacted notice offer nothing to act on; a burst groups by its account", async () => {
    const port = fakePort();
    const a = host(port, { active: () => false, now: Date.now });
    a.notify(mail({ id: "b", count: 3, threadId: null, senders: ["A", "B"], senderCount: 2 }));
    a.notify(mail({ id: "r", kind: "reminder" }));
    a.notify(mail({ id: "x", senders: [], subject: "", snippet: "" }));
    a.notify(mail({ id: "all", count: 2, threadId: null, accountId: undefined }));
    await a.posted();
    expect(port.posted.map((n) => [n.id, n.thread, n.category])).toEqual([
      ["b", "inbox-2", ""],
      ["r", "thread-7", ""],
      ["x", "thread-7", ""],
      ["all", "inbox", ""],
    ]);
  });

  it("a code: Copy with its digits and end, grouped apart; the same with the preview off, as the desktop's (the text names nothing)", async () => {
    const port = fakePort();
    const a = host(port, { active: () => false, now: Date.now });
    const code = mail({ id: "code-9", kind: "code", messageId: 9, expiresAt: 5000, code: "123456", subject: "", snippet: "" });
    a.notify(code, "123456");
    const { code: _digits, ...redacted } = { ...code, senders: [] };
    a.notify(redacted, "123456");
    await a.posted();
    expect(port.posted.map((n) => [n.thread, n.category, n.code, n.expiresAt])).toEqual([
      ["codes", "code", "123456", 5000],
      ["codes", "code", "123456", 5000],
    ]);
    expect(port.posted[0]!.title).toBe("123 456");
    expect(port.posted[1]!.title).not.toContain("123");
    // the digits are never in the data JS reads back
    expect(port.posted[0]!.data).not.toContain("123456");
    expect(parseNoticeData(port.posted[0]!.data)).toMatchObject({ ref: { accountId: 2, rfcMessageId: "<code9@x>" }, expiresAt: 5000 });
  });

  it("in front: no new mail and no code (the list is on the screen); reminders and the brief still come", async () => {
    const port = fakePort();
    const a = host(port, { active: () => true, now: Date.now });
    a.notify(mail());
    a.notify(mail({ id: "c", kind: "code", messageId: 9, expiresAt: 5000 }), "123456");
    a.notify(mail({ id: "r", kind: "reminder" }));
    a.notify(mail({ id: "brief", kind: "brief", threadId: BRIEF_NOTICE_THREAD, senders: [], senderCount: 0 }));
    await a.posted();
    expect(port.posted.map((n) => [n.id, n.thread])).toEqual([
      ["r", "thread-7"],
      ["brief", "matters"],
    ]);
    expect(parseNoticeData(port.posted[1]!.data)?.target).toEqual({ to: "whatMatters" });
  });

  it("the badge is set only when it changes", async () => {
    const port = fakePort();
    const a = host(port, { active: () => false, now: Date.now });
    a.badge(2);
    await a.posted();
    a.badge(2);
    a.badge(0);
    await a.posted();
    expect(port.badges).toEqual([2, 0]);
  });

  it("Astra's review, 14: the badge wanted is kept: written again once iOS's permission comes, and after a write that failed", async () => {
    const port = fakePort();
    let refuse = true;
    port.setBadge.mockImplementation(async (n: number) => {
      if (refuse) throw new Error("not allowed");
      port.badges.push(n);
    });
    const a = host(port, { active: () => false, now: Date.now });
    a.badge(3);
    await a.posted();
    expect(port.badges).toEqual([]);
    refuse = false;
    a.attention.reapplyBadge();
    await a.posted();
    expect(port.badges).toEqual([3]);
    // iOS took it before the permission came (it showed nothing): written again when the permission does
    a.attention.reapplyBadge();
    await a.posted();
    expect(port.badges).toEqual([3, 3]);
  });

  it("Astra's review, 11: what a check said is waited for until iOS has it, and a post iOS refused is tried again, not lost", async () => {
    const port = fakePort();
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    let tries = 0;
    port.post.mockImplementation(async (n: PostedNotice) => {
      if (tries++ === 0) throw new Error("not now");
      await slow;
      port.posted.push(n);
    });
    const a = host(port, { active: () => false, now: Date.now });
    a.notify(mail());
    // refused once: not through
    expect(await a.attention.posted(0)).toBe(false);
    // tried again; still under way within a short wait, through once iOS takes it
    expect(await a.attention.posted(20)).toBe(false);
    release();
    expect(await a.attention.posted(1000)).toBe(true);
    expect(port.posted.map((n) => n.id)).toEqual(["n-1"]);
  });

  it("the backend hears a notice was shown once iOS took it, however many tries it needed, and `posted` waits for what it does then (second Codex review 2)", async () => {
    const port = fakePort();
    let refuse = true;
    port.post.mockImplementation(async (n: PostedNotice) => {
      if (refuse) throw new Error("not now");
      port.posted.push(n);
    });
    const heard: boolean[] = [];
    const a = host(port, { active: () => false, now: Date.now });
    a.notify(mail(), undefined, async (taken) => {
      await new Promise((r) => setTimeout(r, 10));
      heard.push(taken);
    });
    expect(await a.attention.posted(1000)).toBe(false);
    expect(heard).toEqual([]);
    refuse = false;
    expect(await a.attention.posted(1000)).toBe(true);
    expect(heard).toEqual([true]);
    // given up for newer ones: it wasn't shown
    refuse = true;
    for (let i = 0; i < 21; i++) a.notify(mail({ id: `x${i}` }), undefined, (taken) => void heard.push(taken));
    await a.attention.posted(1000);
    expect(heard).toEqual([true, false]);
    // on the screen already
    const front = host(port, { active: () => true, now: Date.now });
    front.notify(mail(), undefined, (taken) => void heard.push(taken));
    expect(heard).toEqual([true, false, true]);
  });

  it("a remote dismissal removes only obsolete reminders, preserving mail notices", async () => {
    const data = (threadId: number) => JSON.stringify({ target: { to: "inbox", accountId: null }, threadId });
    const port = fakePort([
      { id: "reminder-7", thread: "thread-7", data: data(7) },
      { id: "reminder-8", thread: "thread-8", data: data(8) },
      { id: "mail", thread: "thread-7", data: data(7) },
      { id: "reminder-group", thread: "inbox", data: JSON.stringify({ target: { to: "inbox", accountId: null } }) },
    ]);
    await host(port).attention.sweepReminders(new Set([8]));
    await host(port).attention.sweepReminders(new Set());
    expect(port.removed).toEqual([["reminder-7"], ["reminder-7", "reminder-8", "reminder-group"]]);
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
    const a = host(port, { active: () => false, now: () => 500 });
    await a.attention.sweepThreads([7]);
    await a.attention.sweepCodes();
    a.badge(4);
    await a.attention.clear();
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
  const ref = { accountId: 2, rfcMessageId: "<m7@x>" };
  const deps = (o: Partial<ResponseDeps> = {}): ResponseDeps & { order: string[] } => {
    const order: string[] = [];
    return {
      order,
      open: vi.fn(),
      // the message the notification named is in conversation 7, message 9
      find: vi.fn(async (r) => (r.rfcMessageId === ref.rfcMessageId ? { messageId: 9, threadId: 7 } : null)),
      act: vi.fn(async (_id: number, action: string) => void order.push(`act ${action}`)),
      copied: vi.fn(async () => void order.push("copied")),
      sweepThreads: vi.fn(async () => void order.push("swept")),
      ...o,
    };
  };

  it("an action is stored, its notifications go, and only then is iOS told it's done", async () => {
    const d = deps();
    const port = { responseDone: vi.fn(() => void d.order.push("done")) };
    await answerResponse(event("archive", { target: { to: "thread", threadId: 7 }, threadId: 7, ref }), port, d);
    expect(d.act).toHaveBeenCalledWith(7, "archive");
    expect(d.order).toEqual(["act archive", "swept", "done"]);
  });

  it("Astra's review, 1: an action reaches the conversation its message is in now; a message that's gone, or a notification that names none, does nothing", async () => {
    const port = { responseDone: vi.fn() };
    // conversation 7 was deleted and its id given to another: the message now sits in 12 (or nowhere)
    const moved = deps({ find: async () => ({ messageId: 30, threadId: 12 }) });
    await answerResponse(event("archive", { target: { to: "thread", threadId: 7 }, threadId: 7, ref }), port, moved);
    expect(moved.act).toHaveBeenCalledWith(12, "archive");
    expect(moved.sweepThreads).toHaveBeenCalledWith([12, 7]);
    const gone = deps({ find: async () => null });
    await answerResponse(event("markRead", { target: { to: "thread", threadId: 7 }, threadId: 7, ref }), port, gone);
    await answerResponse(event("copy", { target: { to: "thread", threadId: 7 }, threadId: 7, ref }), port, gone);
    const unnamed = deps();
    await answerResponse(event("archive", { target: { to: "thread", threadId: 7 }, threadId: 7 }), port, unnamed);
    expect(gone.act).not.toHaveBeenCalled();
    expect(gone.copied).not.toHaveBeenCalled();
    expect(unnamed.act).not.toHaveBeenCalled();
    expect(port.responseDone).toHaveBeenCalledTimes(4);
  });

  it("Astra's review, 1: a tap opens where its message is now; gone, or never named, its account's Inbox", async () => {
    const find = async (r: { rfcMessageId: string }) => (r.rfcMessageId === ref.rfcMessageId ? { messageId: 30, threadId: 12 } : null);
    expect(await tapTarget({ target: { to: "thread", threadId: 7, accountId: 2 }, ref }, find)).toEqual({ to: "thread", threadId: 12, accountId: 2 });
    expect(await tapTarget({ target: { to: "thread", threadId: 7, accountId: 2 }, ref: { ...ref, rfcMessageId: "<gone@x>" } }, find)).toEqual({ to: "inbox", accountId: 2 });
    expect(await tapTarget({ target: { to: "thread", threadId: 7, accountId: 2 } }, find)).toEqual({ to: "inbox", accountId: 2 });
    expect(await tapTarget({ target: { to: "whatMatters" } }, find)).toEqual({ to: "whatMatters" });
  });

  it("an action that fails, or names nothing, still lets iOS go; a tap opens and holds nothing", async () => {
    const port = { responseDone: vi.fn() };
    await answerResponse(event("markRead", { target: { to: "thread", threadId: 7 }, threadId: 7, ref }), port, deps({ act: async () => { throw new Error("gone"); } }));
    await answerResponse(event("archive", "broken"), port, deps());
    expect(port.responseDone).toHaveBeenCalledTimes(2);
    const d = deps();
    await answerResponse(event("open", { target: { to: "thread", threadId: 7, accountId: 2 } }), port, d);
    expect(d.open).toHaveBeenCalledWith({ target: { to: "thread", threadId: 7, accountId: 2 } });
    expect(port.responseDone).toHaveBeenCalledTimes(2);
  });

  it("Copy tells the backend which message, so it's read as an in-app copy reads it", async () => {
    const d = deps();
    const port = { responseDone: vi.fn() };
    await answerResponse(event("copy", { target: { to: "thread", threadId: 7 }, threadId: 7, ref }), port, d);
    expect(d.copied).toHaveBeenCalledWith(9);
    expect(port.responseDone).toHaveBeenCalledOnce();
  });

  it("a tap waits for the screen: the latest only, taken once", () => {
    const pending = pendingOpen();
    const heard = vi.fn();
    pending.subscribe(heard);
    const first = { resolve: async () => ({ to: "inbox", accountId: null }) as const };
    const second = { resolve: async () => ({ to: "whatMatters" }) as const };
    pending.set(first);
    pending.set(second);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(pending.take()).toBe(second);
    expect(pending.take()).toBeNull();
    // one still being looked for doesn't open over the one tapped after it
    expect([pending.latest(first), pending.latest(second)]).toEqual([false, true]);
  });

  it("data from elsewhere is checked: a bad target or id is nothing", () => {
    expect(parseNoticeData(JSON.stringify({ target: { to: "thread", threadId: -1 } }))).toBeNull();
    expect(parseNoticeData(JSON.stringify({ target: { to: "settings" } }))).toBeNull();
    expect(parseNoticeData(JSON.stringify({ target: { to: "followups" }, threadId: "7" }))).toEqual({ target: { to: "followups" } });
  });

  it("plan 540 stage 3: another device's alert opens its conversation, else its mailbox, else the Inbox; read, it goes", async () => {
    const alert = { holds: "mine", ref: "<a@x>" };
    const text = JSON.stringify({ target: { to: "inbox", accountId: null }, alert });
    const data = parseNoticeData(text)!;
    expect(data.alert).toEqual(alert);
    expect(parseNoticeData(JSON.stringify({ target: { to: "inbox", accountId: null }, alert: { ref: "<a@x>" } }))).toEqual({ target: { to: "inbox", accountId: null } });
    const none = async () => null;
    expect(await tapTarget(data, none, async () => ({ accountId: 2, threadId: 7 }))).toEqual({ to: "thread", threadId: 7, accountId: 2 });
    expect(await tapTarget(data, none, async () => ({ accountId: 2, threadId: null }))).toEqual({ to: "inbox", accountId: 2 });
    expect(await tapTarget(data, none, none)).toEqual({ to: "inbox", accountId: null });
    const port = fakePort([{ id: "alert-1", thread: "alert-mine", data: text }, { id: "alert-2", thread: "alert-other", data: JSON.stringify({ ...data, alert: { holds: "other" } }) }]);
    const a = phoneAttention(port, { active: () => false, now: () => 0 });
    const find = vi.fn(async (of: { holds: string }) => (of.holds === "mine" ? { accountId: 2, threadId: 7 } : null));
    a.findAlerts(find);
    await a.sweepThreads([8]);
    expect(port.removed).toEqual([]);
    await a.sweepThreads([7]);
    expect(port.removed).toEqual([["alert-1"]]);
    // looked up, never fetched: reading mail starts no check
    expect(find.mock.calls.every((c) => Array.isArray((c as unknown[])[1]))).toBe(true);
  });

  it("an alert that kept its general words is known by its id: a tap opens its conversation, read it goes, and the phone still says it", async () => {
    const left = JSON.stringify({ target: { to: "inbox", accountId: null }, alert: { id: "n1" } });
    const here = async (of: object) => ("id" in of && (of.id === "n1" || of.id === "n2") ? { accountId: 2, threadId: 7 } : null);
    // left unopened by the extension; or one iOS never started it for, which carries nothing of Terno's
    for (const e of [{ id: "n1", data: left }, { id: "n2", data: "{}" }]) {
      const open = vi.fn();
      await answerResponse({ key: "k", action: "open", ...e }, { responseDone: vi.fn() }, { open, find: async () => null, act: vi.fn(), copied: vi.fn(), sweepThreads: vi.fn() });
      expect(await tapTarget(open.mock.calls[0]![0], async () => null, here)).toEqual({ to: "thread", threadId: 7, accountId: 2 });
    }
    const delivered = [{ id: "n1", thread: "", data: left }, { id: "n2", thread: "", data: "{}" }, { id: "n3", thread: "alert-m", data: JSON.stringify({ target: { to: "inbox", accountId: null }, alert: { holds: "m" } }) }, { id: "n4", thread: "thread-9", data: JSON.stringify({ target: { to: "thread", threadId: 9 } }) }];
    const port = fakePort(delivered);
    const asked = noticePort({ ...port, permission: async () => "granted" as const, keepNoticeKeys: async () => {}, shownNotices: async () => ["n0"] })!;
    expect(await asked.shown()).toEqual(["n0", "n3", "n4"]);
    // said together under another id, only those still in general words go
    await asked.covered(["n1", "n3", "n9"]);
    expect(port.removed.splice(0)).toEqual([["n1"]]);
    const a = phoneAttention(port, { active: () => false, now: () => 0 });
    a.findAlerts(here);
    await a.sweepThreads([7]);
    expect(port.removed).toEqual([["n1", "n2"]]);
  });

  it("plan 540 stage 3: what the backend asks of the extension: iOS's permission, its keys as JSON, what it showed", async () => {
    const kept: (string | null)[] = [];
    const port = { ...fakePort([]), permission: async () => "provisional" as const, keepNoticeKeys: async (json: string | null) => void kept.push(json), shownNotices: async () => ["a", "b"] };
    const asked = noticePort(port)!;
    expect(await asked.allowed()).toBe(true);
    await asked.keep({ install: "i", epoch: 1, key: "k", preview: true });
    await asked.keep(null);
    expect(kept).toEqual(['{"install":"i","epoch":1,"key":"k","preview":true,"noSubject":"(no subject)"}', null]);
    expect(await asked.shown()).toEqual(["a", "b"]);
    expect(noticePort({ ...port, keepNoticeKeys: undefined })).toBeUndefined();
  });
});
