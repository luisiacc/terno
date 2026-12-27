// @vitest-environment jsdom
/**
 * Plan 41: a notification's click in the page (openFromNotice), in Split and
 * List. The RPC client mocked (as page.test.ts).
 */
import { FOLLOWUPS_NOTICE_THREAD, type ThreadSummary } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { handlers: {} as Record<string, (params: unknown) => Promise<unknown>>, events: {} as Record<string, (payload: unknown) => void> };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => fake.handlers[method]?.(params) ?? Promise.resolve({ items: [], nextCursor: null, undoId: null }),
    on: (name: string, fn: (payload: unknown) => void) => ((fake.events[name] = fn), () => {}),
  },
}));

const { useAppearance } = await import("~/lib/appearance");
const { currentPage } = await import("./page");
const { closePageNotifications, openFromNotice, startAttention } = await import("./notify");
const { getApp, setApp } = await import("~/state/app");
const { listKey, useList } = await import("~/state/list");
const { useSetup } = await import("~/lib/first-run");

const row = (id: number): ThreadSummary => ({ id, unread: true, starred: false, categoryIds: [], lastDate: 1000 - id }) as unknown as ThreadSummary;
const layout = (l: "split" | "list") => useAppearance.setState({ layout: l });

beforeEach(async () => {
  layout("split");
  setApp({ view: "inbox", query: "", categoryId: null, reviewCategoryId: null, accountId: null, checked: new Set(), scope: null, readerOpen: false, compose: null, dialog: null, listFilters: new Map() });
  await new Promise((r) => setTimeout(r, 0));
  const items = [row(1), row(2), row(3), row(4)];
  setApp({ selectedId: 1 });
  useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), key: listKey(), itemsKey: listKey() });
});

describe("a notification's click (plan 41)", () => {
  it("plan 238: mail all in an account out of the all-accounts Inbox opens that account's Inbox; one in it, the unified one", () => {
    const account = (id: number, unified: boolean) => ({ id, kind: "imap", email: `${id}@x.test`, displayName: `A${id}`, color: "brown", unified, syncState: {} }) as never;
    setApp({ accounts: [account(1, true), account(2, false)] });
    openFromNotice(null, 2);
    expect(getApp()).toMatchObject({ view: "inbox", accountId: 2 });
    openFromNotice(42, 2);
    expect(getApp()).toMatchObject({ view: "inbox", accountId: 2, selectedId: 42 });
    // from its Promotions: its Inbox, not the tab (Codex code review, round 2)
    setApp({ gmailTab: "promotions" });
    openFromNotice(null, 2);
    expect(getApp()).toMatchObject({ view: "inbox", accountId: 2, gmailTab: null });
    openFromNotice(null, 1);
    expect(getApp()).toMatchObject({ view: "inbox", accountId: null });
    openFromNotice(null);
    expect(getApp().accountId).toBeNull();
    setApp({ accounts: [] });
  });

  it("from another mailbox, with Settings open: the unified Inbox, the conversation open, the dialog closed", async () => {
    setApp({ view: "archive", accountId: 2, dialog: "settings" });
    openFromNotice(42);
    expect(getApp()).toMatchObject({ view: "inbox", accountId: null, dialog: null, selectedId: 42, readerOpen: true });
    // the navigation's own reload lands later and must not pick its first row
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp().selectedId).toBe(42);
  });

  it("Codex code review #7: Split, already in the Inbox with a selection: the selection ends and the conversation shows", () => {
    setApp({ checked: new Set([2, 3]), scope: { kind: "view", view: "inbox" } as never });
    openFromNotice(4);
    expect(getApp().checked.size).toBe(0);
    expect(getApp().scope).toBeNull();
    expect(getApp()).toMatchObject({ selectedId: 4, readerOpen: true });
  });

  it("Codex code review #8: List, a conversation's page over the Inbox: a summary's click (no thread) shows the Inbox itself", () => {
    layout("list");
    setApp({ selectedId: 2, readerOpen: true });
    expect(currentPage()).toBe("thread");
    openFromNotice(null);
    expect(currentPage()).toBe("list");
  });

  it("plan 578: several new messages show Important, not the Newsletters or Promotions pill last chosen; All stays; one conversation leaves the pill alone", () => {
    setApp({ view: "inbox", accountId: null, inboxPill: "newsletters" });
    openFromNotice(4);
    expect(getApp()).toMatchObject({ inboxPill: "newsletters", selectedId: 4 });
    openFromNotice(null);
    expect(getApp().inboxPill).toBe("main");
    setApp({ inboxPill: "all" });
    openFromNotice(null);
    expect(getApp().inboxPill).toBe("all");
    // plan 579: from elsewhere, one conversation opens over that Inbox's own pill, never the one of where you were
    setApp({ view: "archive", inboxPills: new Map([["all", "all"]]), inboxPill: "newsletters" });
    openFromNotice(4);
    expect(getApp()).toMatchObject({ view: "inbox", inboxPill: "all", selectedId: 4 });
    setApp({ view: "archive", inboxPill: "newsletters" });
    openFromNotice(null);
    expect(getApp()).toMatchObject({ view: "inbox", inboxPill: "all" });
    setApp({ inboxPill: "main", inboxPills: new Map() });
  });

  it("plan 578: from elsewhere it asks for Important's list alone, never the pill's last chosen first (Codex code review #10)", () => {
    const asked: unknown[] = [];
    fake.handlers["threads.list"] = async (params) => (asked.push((params as { part?: string }).part), { items: [], nextCursor: null });
    setApp({ view: "archive", inboxPill: "newsletters" });
    asked.length = 0;
    openFromNotice(null);
    expect(getApp()).toMatchObject({ view: "inbox", inboxPill: "main" });
    expect(asked).toEqual(["main"]);
    delete fake.handlers["threads.list"];
  });

  it("plan 350: follow-ups of several conversations open Follow-ups; with follow-ups off, the Inbox", () => {
    const keys = { anthropic: true, openai: false, jev: false };
    setApp({ devAi: keys, settings: { followups: { enabled: true }, devAi: true } as never, dialog: "settings" });
    openFromNotice(FOLLOWUPS_NOTICE_THREAD);
    expect(getApp()).toMatchObject({ followups: true, dialog: null });
    setApp({ settings: { followups: { enabled: true }, devAi: false } as never });
    openFromNotice(FOLLOWUPS_NOTICE_THREAD);
    expect(getApp()).toMatchObject({ view: "inbox", followups: false });
    setApp({ devAi: null, settings: null });
  });

  it("Codex code review #8: List, a new message over the Inbox: a summary's click shows the Inbox (the draft kept)", () => {
    layout("list");
    setApp({ compose: { key: "draft-1", seq: 1 } as never });
    expect(currentPage()).toBe("compose");
    openFromNotice(null);
    expect(currentPage()).toBe("list");
  });
});

describe("a notice naming no account, in a space (plan 326)", () => {
  it("Astra review #7: the user's own move while its account is read wins (another conversation, another space)", async () => {
    const { markSelectionIntent } = await import("~/state/app");
    const account = (id: number) => ({ id, kind: "imap", email: `${id}@x.test`, displayName: `A${id}`, color: "brown", unified: true, syncState: {} }) as never;
    setApp({ accounts: [account(1), account(2)], settings: { useSpaces: true } as never, spaces: [{ id: "w", name: "Work", accounts: [1] }], spaceId: "w" });
    let land!: (v: unknown) => void;
    fake.handlers["threads.get"] = () => new Promise((r) => (land = r));
    openFromNotice(42);
    // the user opens another conversation meanwhile
    markSelectionIntent();
    setApp({ selectedId: 3 });
    land({ thread: { accountId: 2 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp()).toMatchObject({ spaceId: "w", selectedId: 3 });
    // untouched, it goes where the mail is
    openFromNotice(42);
    land({ thread: { accountId: 2 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp()).toMatchObject({ spaceId: null, selectedId: 42 });
    delete fake.handlers["threads.get"];
    setApp({ accounts: [], spaces: [], settings: null as never });
  });
});

describe("plan 335: a code's notice in the page", () => {
  class FakeNotification {
    static permission = "granted";
    static made: FakeNotification[] = [];
    closes = 0;
    onshow: (() => void) | null = null;
    onclose: (() => void) | null = null;
    constructor(readonly title: string) {
      FakeNotification.made.push(this);
    }
    close() {
      this.closes++;
    }
  }
  const code = (expiresAt: number) => ({ id: "code-7", kind: "code", count: 1, threadId: 77, senders: ["GitHub"], senderCount: 1, subject: "", snippet: "", accountId: 2, messageId: 7, expiresAt, code: "482913" });

  it("hidden tab: shown with its digits, closed at its expiry; one already expired, never; a takeover lets go at once, and one that shows after closes (Codex code review #6)", () => {
    vi.useFakeTimers();
    const g = globalThis as Record<string, unknown>;
    const before = g.Notification;
    g.Notification = FakeNotification;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    setApp({ settings: { notifications: true } as never });
    try {
      startAttention();
      const notify = fake.events.notify!;
      notify(code(Date.now() - 1));
      expect(FakeNotification.made).toEqual([]);
      notify(code(Date.now() + 60_000));
      const [n] = FakeNotification.made;
      expect(n!.title).toBe("482 913");
      vi.advanceTimersByTime(60_000);
      expect(n!.closes).toBe(1);

      notify(code(Date.now() + 60_000));
      const late = FakeNotification.made[1]!;
      // the browser ignored this close (still loading): it shows afterwards, and closes itself
      closePageNotifications();
      vi.advanceTimersByTime(60_000);
      expect(late.closes).toBe(1);
      late.onshow?.();
      expect(late.closes).toBe(2);
    } finally {
      vi.useRealTimers();
      g.Notification = before;
      delete (document as { visibilityState?: unknown }).visibilityState;
      setApp({ settings: null as never });
    }
  });

  it("an event's alert shows in a visible tab too (nothing in the page says it); new mail there doesn't (Astra round 2 #9)", () => {
    const g = globalThis as Record<string, unknown>;
    const before = g.Notification;
    g.Notification = FakeNotification;
    FakeNotification.made = [];
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    setApp({ settings: { notifications: true } as never });
    try {
      startAttention();
      const notify = fake.events.notify!;
      notify({ id: "mail-1", kind: "mail", count: 1, threadId: 5, senders: ["Ana"], senderCount: 1, subject: "Hi", snippet: "" });
      expect(FakeNotification.made).toEqual([]);
      notify({ id: "event-1", kind: "event", count: 1, threadId: -3, senders: [], senderCount: 0, subject: "Design review", snippet: "", startsAt: Date.now() + 600_000, allDay: false });
      expect(FakeNotification.made.map((n) => n.title)).toEqual(["Design review"]);
    } finally {
      g.Notification = before;
      delete (document as { visibilityState?: unknown }).visibilityState;
      setApp({ settings: null as never });
    }
  });
});

describe("plan 343: the page after paying for Pro brings Terno forward (terno://pro)", () => {
  it("asks about the purchase at once, and opens nothing over what's there (plan 344: Pro starts and welcomes by itself)", async () => {
    const w = window as unknown as { ternoDesktop?: unknown };
    let open: ((target: unknown) => void) | null = null;
    w.ternoDesktop = { onOpen: (fn: (target: unknown) => void) => ((open = fn), () => {}) };
    let asked = 0;
    fake.handlers["plan.claimStatus"] = () => (asked++, new Promise(() => {}));
    try {
      startAttention();
      setApp({ dialog: "addAccount" });
      open!({ kind: "pro" });
      expect(asked).toBe(1);
      // an account half added stays as it is (Codex's review of plan 343, #1)
      expect(getApp().dialog).toBe("addAccount");
      setApp({ dialog: null });
      useSetup.setState({ open: true });
      open!({ kind: "pro" });
      expect(asked).toBe(2);
      expect(getApp().dialog).toBeNull();
    } finally {
      useSetup.setState({ open: false });
      delete fake.handlers["plan.claimStatus"];
      delete w.ternoDesktop;
      setApp({ dialog: null });
    }
  });
});
