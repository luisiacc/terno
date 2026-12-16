import { BRIEF_NOTICE_THREAD, EVENT_NOTICE_THREAD, FOLLOWUPS_NOTICE_THREAD } from "@terno/core";
import { redact, type MailNotice } from "@terno/core";
import { describe, expect, it } from "vitest";
import { codeNotice, type ArrivalRow } from "@terno/core";
import { DesktopAttention, MAX_LIVE, MAX_LIVE_CODES, OpenRelay, parseBadge, parseCode, parseNotice, type NotificationLike } from "./attention";

const notice = (o: Partial<MailNotice> = {}): MailNotice => ({ id: "mail-1", count: 1, threadId: 42, senders: ["Ana Pérez"], senderCount: 1, subject: "Presupuesto", snippet: "Te mando…", ...o });

class FakeNotification implements NotificationLike {
  static made: FakeNotification[] = [];
  shown = false;
  closed = false;
  readonly listeners = new Map<string, ((details: { actionIndex?: number }) => void)[]>();
  constructor(readonly options: { title: string; subtitle?: string; body: string; silent: boolean; id?: string; actions?: { type: "button"; text: string }[] }) {
    FakeNotification.made.push(this);
  }
  show() {
    // listeners are registered before show: a fast click or failure is never missed
    expect(this.listeners.has("click") && this.listeners.has("failed")).toBe(true);
    this.shown = true;
  }
  close() {
    this.closed = true;
  }
  on(event: string, l: (details: { actionIndex?: number; reason?: string }) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), l]);
    return this;
  }
  emit(event: string, details: { actionIndex?: number; reason?: string } = {}) {
    for (const l of this.listeners.get(event) ?? []) l(details);
  }
}

function setup(supported = true) {
  FakeNotification.made = [];
  const badges: string[] = [];
  const opened: (number | null)[] = [];
  const accounts: (number | undefined)[] = [];
  const shown: number[] = [];
  let failed = 0;
  // plan 335
  const state = { focused: false, now: NOW };
  const copied: string[] = [];
  const told: number[] = [];
  const removed: string[] = [];
  let codeShown = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let timerSeq = 0;
  const a = new DesktopAttention({
    setBadge: (t) => badges.push(t),
    supported: () => supported,
    create: (o) => new FakeNotification(o),
    open: (id, account) => (opened.push(id), accounts.push(account)),
    shown: (n) => shown.push(n),
    failed: () => void failed++,
    focused: () => state.focused,
    copy: (code) => copied.push(code),
    codeCopied: (id) => told.push(id),
    remove: (id) => removed.push(id),
    codeShown: () => void codeShown++,
    now: () => state.now,
    setTimer: (fn, ms) => (timers.set(++timerSeq, { at: state.now + ms, fn }), timerSeq),
    clearTimer: (h) => timers.delete(h as number),
  });
  /** the wall clock moves on, firing what came due */
  const advance = (ms: number) => {
    state.now += ms;
    for (const [id, t] of timers) if (t.at <= state.now && timers.delete(id)) t.fn();
  };
  return { a, badges, opened, accounts, shown, failed: () => failed, state, copied, told, removed, timers, advance, codeShown: () => codeShown };
}

const NOW = Date.UTC(2026, 11, 2, 12);
/** a code's notice as the backend sends it (preview on), for message `id` */
const codeOf = (id = 7, o: Partial<ArrivalRow> = {}) =>
  codeNotice({ id, threadId: 70 + id, accountId: 2, date: NOW - 60_000, fromName: "GitHub", fromEmail: "noreply@github.com", subject: "", snippet: "", isRead: false, isSent: false, isDraft: false, inInbox: true, isTrash: false, isSpam: false, listId: null, isBulk: false, gmailLabels: null, own: false, written: false, yourConversation: false, bodyPending: false, code: "482913", ...o } as ArrivalRow & { code: string });

describe("validation of what the backend reports", () => {
  it("a badge is a safe integer ≥ 0", () => {
    expect(parseBadge(0)).toBe(0);
    expect(parseBadge(12)).toBe(12);
    for (const bad of [-1, 1.5, "3", null, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) expect(parseBadge(bad)).toBeNull();
  });

  it("a notice: every field checked and bounded", () => {
    expect(parseNotice(notice())).toEqual(notice());
    expect(parseNotice(notice({ threadId: null }))).toMatchObject({ threadId: null });
    // plan 87: a reminder's kind survives; anything else is new mail
    expect(parseNotice({ ...notice(), kind: "reminder" })).toEqual({ ...notice(), kind: "reminder" });
    expect(parseNotice({ ...notice(), kind: "other" })).toEqual(notice());
    expect(parseNotice({ ...notice(), subject: "x".repeat(5000) })!.subject).toHaveLength(300);
    for (const bad of [null, "x", { ...notice(), count: 0 }, { ...notice(), threadId: -1 }, { ...notice(), threadId: "42" }, { ...notice(), senders: ["a", "b", "c", "d"] }, { ...notice(), senders: [3] }, { ...notice(), subject: 3 }, { ...notice(), id: "" }, { ...notice(), senderCount: 0 }])
      expect(parseNotice(bad)).toBeNull();
  });

  it("plan 475: an event alert names nobody and opens Calendar; anything else in its shape is refused", () => {
    const ev = { id: "event-1", kind: "event", count: 1, threadId: EVENT_NOTICE_THREAD, senders: [], senderCount: 0, subject: "Design review", snippet: "", startsAt: 1_800_000_000_000 };
    expect(parseNotice(ev)).toEqual(ev);
    expect(parseNotice({ ...ev, allDay: true, startsAt: "x" })).toEqual({ ...ev, allDay: true, startsAt: undefined });
    for (const bad of [{ ...ev, senders: ["Ana"] }, { ...ev, threadId: 7, senderCount: 0 }]) expect(parseNotice(bad)).toBeNull();
  });
});

describe("DesktopAttention", () => {
  it("the Dock: its text only when it changes, cleared at 0", () => {
    const t = setup();
    t.a.badge(3);
    t.a.badge(3);
    t.a.badge(12_345);
    t.a.badge(0);
    t.a.badge("junk");
    expect(t.badges).toEqual(["3", "9999+", ""]);
  });

  it("a notification: worded in the user's language, shown, recorded when it shows; a click opens its conversation", () => {
    const t = setup();
    t.a.notify(notice());
    const [n] = FakeNotification.made;
    expect(n!.options).toEqual({ title: "Ana Pérez", subtitle: "Presupuesto", body: "Te mando…", silent: false });
    expect(n!.shown).toBe(true);
    expect(t.shown).toEqual([]);
    n!.emit("show");
    expect(t.shown).toEqual([1]);
    n!.emit("click");
    expect(t.opened).toEqual([42]);
    expect(t.a.liveCount).toBe(0);
  });

  it("Codex review #2: a redacted notice (preview off) still shows, saying only how many", () => {
    const t = setup();
    t.a.notify(redact(notice()));
    expect(FakeNotification.made).toHaveLength(1);
    expect(FakeNotification.made[0]!.options).toEqual({ title: "New mail", body: "", silent: false });
    t.a.notify(redact(notice({ count: 4, threadId: null, senders: ["Ana", "Bob"], senderCount: 2 })));
    expect(FakeNotification.made[1]!.options).toEqual({ title: "4 new messages", body: "", silent: false });
    FakeNotification.made[0]!.emit("click");
    expect(t.opened).toEqual([42]);
  });

  it("several senders: no subtitle, and a click opens the Inbox", () => {
    const t = setup();
    t.a.notify(notice({ count: 3, threadId: null, senders: ["Ana", "Bob"], senderCount: 2, snippet: "" }));
    expect(FakeNotification.made[0]!.options).toEqual({ title: "3 new messages", body: "From Ana and Bob", silent: false });
    FakeNotification.made[0]!.emit("click");
    expect(t.opened).toEqual([null]);
    // plan 238: its one account goes with the click; an invalid one is dropped
    expect(parseNotice({ ...notice(), accountId: 3 })).toMatchObject({ accountId: 3 });
    expect(parseNotice({ ...notice(), accountId: -1 })).not.toHaveProperty("accountId");
    t.a.notify(notice({ id: "b", count: 2, threadId: null, senders: ["Ana", "Bob"], senderCount: 2, snippet: "", accountId: 3 }));
    FakeNotification.made.at(-1)!.emit("click");
    expect(t.opened.at(-1)).toBe(null);
    expect(t.accounts.at(-1)).toBe(3);
  });

  it("invalid notices and unsupported systems show nothing; a failure lets go of it", () => {
    const off = setup(false);
    off.a.notify(notice());
    expect(FakeNotification.made).toHaveLength(0);
    const t = setup();
    t.a.notify({ ...notice(), count: -1 });
    expect(FakeNotification.made).toHaveLength(0);
    t.a.notify(notice());
    FakeNotification.made[0]!.emit("failed");
    expect(t.a.liveCount).toBe(0);
    expect(t.failed()).toBe(1);
  });

  it("keeps at most MAX_LIVE references (closed ones go at once)", () => {
    const t = setup();
    for (let i = 0; i < MAX_LIVE + 5; i++) t.a.notify(notice({ id: `n${i}` }));
    expect(t.a.liveCount).toBe(MAX_LIVE);
    FakeNotification.made.at(-1)!.emit("close");
    expect(t.a.liveCount).toBe(MAX_LIVE - 1);
  });
});

describe("OpenRelay", () => {
  it("holds a click until the window's page listens, then delivers it once", () => {
    const sent: [number, number | null][] = [];
    const r = new OpenRelay((w, t) => sent.push([w, t.kind === "thread" ? t.threadId : -9]));
    r.want(1, { kind: "thread", threadId: 42 });
    expect(sent).toEqual([]);
    r.listening(1);
    expect(sent).toEqual([[1, 42]]);
    r.listening(1);
    expect(sent).toHaveLength(1);
  });

  it("a page that went (reload) waits for the next one; a newer click replaces an undelivered one", () => {
    const sent: [number, number | null][] = [];
    const r = new OpenRelay((w, t) => sent.push([w, t.kind === "thread" ? t.threadId : -9]));
    r.listening(1);
    r.gone(1);
    r.want(1, { kind: "thread", threadId: 42 });
    r.want(1, { kind: "thread", threadId: 43 });
    expect(sent).toEqual([]);
    r.listening(1);
    expect(sent).toEqual([[1, 43]]);
    // a ready window gets it at once
    r.want(1, { kind: "thread", threadId: null });
    expect(sent).toEqual([[1, 43], [1, null]]);
  });
});

describe("OpenRelay carries a link too (plan 201)", () => {
  it("the newest of a click and a link wins, delivered once the page listens", () => {
    const sent: [number, unknown][] = [];
    const r = new OpenRelay((w, t) => sent.push([w, t]));
    r.want(2, { kind: "thread", threadId: 42 });
    r.want(2, { kind: "link", id: "a@b" });
    r.listening(2);
    expect(sent).toEqual([[2, { kind: "link", id: "a@b" }]]);
  });
});

describe("the brief (plan 145)", () => {
  it("parses with no sender and no thread, and opens Today by its sentinel; nothing else may use them", () => {
    const brief = { id: "brief-2026-11-05", count: 3, threadId: BRIEF_NOTICE_THREAD, senders: [], senderCount: 0, subject: "", snippet: "", kind: "brief" };
    expect(parseNotice(brief)).toMatchObject({ kind: "brief", threadId: BRIEF_NOTICE_THREAD, senderCount: 0 });
    expect(parseNotice({ ...brief, kind: undefined })).toBeNull();
    expect(parseNotice({ ...brief, threadId: 7, senderCount: 0 })).toBeNull();
  });

  it("plan 350: follow-ups of several conversations carry Follow-ups' sentinel; nothing else may", () => {
    const followups = { id: "followup-x", count: 2, threadId: FOLLOWUPS_NOTICE_THREAD, senders: ["Tom"], senderCount: 1, subject: "a", snippet: "", kind: "followup" };
    expect(parseNotice(followups)).toMatchObject({ kind: "followup", threadId: FOLLOWUPS_NOTICE_THREAD });
    expect(parseNotice({ ...followups, kind: "reminder" })).toBeNull();
    expect(parseNotice({ ...followups, kind: undefined })).toBeNull();
  });
});

describe("plan 335: a code's notification, with Copy", () => {
  it("validation: four, six or eight ASCII digits, one message with its thread, account and expiry; the native id is the message's", () => {
    expect(parseCode("482913")).toBe("482913");
    // plan 452: four and eight digits too
    expect(parseCode("4829")).toBe("4829");
    expect(parseCode("48291307")).toBe("48291307");
    for (const bad of ["482", "48291", "4829134", "482913071", "４８２９１３", "48291a", 482913, null]) expect(parseCode(bad)).toBeNull();
    expect(parseNotice(codeOf())).toEqual(codeOf());
    expect(parseNotice({ ...codeOf(), id: "anything" })).toMatchObject({ id: "code-7" });
    expect(parseNotice(redact(codeOf()))).toMatchObject({ kind: "code", senders: [] });
    for (const bad of [{ code: "12345" }, { threadId: null }, { accountId: undefined }, { messageId: 0 }, { expiresAt: -1 }, { count: 2 }, { senders: ["a", "b"] }])
      expect(parseNotice({ ...codeOf(), ...bad })).toBeNull();
  });

  it("shown with its id and one Copy button; Copy puts the digits on the clipboard and tells the backend, and Terno stays behind", () => {
    const t = setup();
    t.a.notify(codeOf(), "482913");
    const [n] = FakeNotification.made;
    expect(n!.options).toMatchObject({ id: "code-7", title: "482 913", subtitle: "GitHub verification code", body: "", actions: [{ type: "button", text: "Copy" }] });
    expect(n!.shown).toBe(true);
    n!.emit("action", { actionIndex: 0 });
    expect(t.copied).toEqual(["482913"]);
    expect(t.told).toEqual([7]);
    expect(t.opened).toEqual([]);
    // done: its timer went, and a second press does nothing
    expect(t.timers.size).toBe(0);
    n!.emit("action", { actionIndex: 0 });
    expect(t.copied).toHaveLength(1);
  });

  it("plan 452: a four- or eight-digit code shows grouped to read and copies whole", () => {
    for (const [code, title] of [["4829", "4829"], ["48291307", "4829 1307"]] as const) {
      const t = setup();
      t.a.notify({ ...codeOf(), code }, code);
      const [n] = FakeNotification.made;
      expect(n!.options).toMatchObject({ title });
      n!.emit("action", { actionIndex: 0 });
      expect(t.copied).toEqual([code]);
    }
  });

  it("redacted: no digits in the text, Copy still copies them", () => {
    const t = setup();
    t.a.notify(redact(codeOf()), "482913");
    const [n] = FakeNotification.made;
    expect(n!.options).toMatchObject({ title: "Verification code", body: "" });
    n!.emit("action", { actionIndex: 0 });
    expect(t.copied).toEqual(["482913"]);
  });

  it("a Terno window has focus, the digits are missing or the code is past its life: nothing is shown", () => {
    const t = setup();
    t.state.focused = true;
    t.a.notify(codeOf(), "482913");
    t.state.focused = false;
    t.a.notify(codeOf(), undefined);
    t.a.notify(codeOf(8, { date: NOW - 3 * 3_600_000 }), "482913");
    expect(FakeNotification.made).toEqual([]);
  });

  it("a click opens the conversation in its account; it goes from Notification Center when its code expires, never after Copy", () => {
    const t = setup();
    t.a.notify(codeOf(1), "482913");
    t.a.notify(codeOf(2), "482913");
    const [first] = FakeNotification.made;
    first!.emit("click");
    expect(t.opened).toEqual([71]);
    expect(t.accounts).toEqual([2]);
    expect(t.a.liveCodeCount).toBe(1);
    t.advance(2 * 3_600_000);
    // closed, which takes it out of Notification Center (Electron lets go of its request too)
    expect(FakeNotification.made[1]!.closed).toBe(true);
    expect(t.a.liveCodeCount).toBe(0);
  });

  it("a Mac that slept past the code's life: Copy copies nothing stale", () => {
    const t = setup();
    t.a.notify(codeOf(), "482913");
    t.state.now += 3 * 3_600_000;
    FakeNotification.made[0]!.emit("action", { actionIndex: 0 });
    expect(t.copied).toEqual([]);
    expect(t.told).toEqual([]);
  });

  it("bounded: past MAX_LIVE_CODES the oldest goes, natively too; closed or failed, its timer goes; others have no buttons", () => {
    const t = setup();
    for (let i = 1; i <= MAX_LIVE_CODES + 1; i++) t.a.notify(codeOf(i), "482913");
    expect(FakeNotification.made.map((n) => n.closed)).toEqual([true, ...Array<boolean>(MAX_LIVE_CODES).fill(false)]);
    expect(t.a.liveCodeCount).toBe(MAX_LIVE_CODES);
    FakeNotification.made[1]!.emit("close");
    FakeNotification.made[2]!.emit("failed");
    expect(t.a.liveCodeCount).toBe(MAX_LIVE_CODES - 2);
    expect(t.timers.size).toBe(MAX_LIVE_CODES - 2);
    expect(t.failed()).toBe(1);
    t.a.notify(notice());
    expect(FakeNotification.made.at(-1)!.options.actions).toBeUndefined();
  });

  it("the same message again: the old one closes before the new one shows, and only the new one answers (Codex code review #1)", () => {
    const t = setup();
    t.a.notify(codeOf(), "482913");
    t.a.notify(codeOf(), "482913");
    const [old, now] = FakeNotification.made;
    expect(old!.closed).toBe(true);
    expect(now!.closed).toBe(false);
    old!.emit("action", { actionIndex: 0 });
    old!.emit("click");
    expect(t.copied).toEqual([]);
    expect(t.opened).toEqual([]);
    expect(t.a.liveCodeCount).toBe(1);
    now!.emit("action", { actionIndex: 0 });
    expect(t.copied).toEqual(["482913"]);
  });

  it("the digits shown are the ones copied; an expiry no code has is refused (Codex code review #9); a shown one is remembered", () => {
    const t = setup();
    t.a.notify(codeOf(), "654321");
    t.a.notify({ ...codeOf(), expiresAt: NOW + 3 * 3_600_000 }, "482913");
    expect(FakeNotification.made).toEqual([]);
    t.a.notify(codeOf(), "482913");
    FakeNotification.made[0]!.emit("show");
    expect(t.codeShown()).toBe(1);
  });

  it("at launch: code notices an earlier run left go; others, and ones shown now, stay", () => {
    const t = setup();
    t.a.notify(codeOf(9), "482913");
    t.a.sweepCodes(["code-3", "mail-1", "code-9", "reminder-2"]);
    expect(t.removed).toEqual(["code-3"]);
  });
});

describe("plan 366: code notices on Windows", () => {
  it("a banner that times out stays live in Action Center: Copy still copies until the code expires (Codex critique #1)", () => {
    const t = setup();
    t.a.notify(codeOf(), "482913");
    const [n] = FakeNotification.made;
    n!.emit("close", { reason: "timedOut" });
    expect(t.a.liveCodeCount).toBe(1);
    expect(n!.closed).toBe(false);
    n!.emit("action", { actionIndex: 0 });
    expect(t.copied).toEqual(["482913"]);
    // any other close (the user's, or a Mac's, which has no reason) ends it as before
    t.a.notify(codeOf(8), "482913");
    FakeNotification.made[1]!.emit("close", { reason: "userCanceled" });
    t.a.notify(codeOf(9), "482913");
    FakeNotification.made[2]!.emit("close");
    expect(t.a.liveCodeCount).toBe(0);
  });

  it("retireAllCodes closes every live code notice and its timer (a quit on Windows)", () => {
    const t = setup();
    t.a.notify(codeOf(1), "482913");
    t.a.notify(codeOf(2), "482913");
    t.a.retireAllCodes();
    expect(FakeNotification.made.map((n) => n.closed)).toEqual([true, true]);
    expect(t.a.liveCodeCount).toBe(0);
    expect(t.timers.size).toBe(0);
  });
});
