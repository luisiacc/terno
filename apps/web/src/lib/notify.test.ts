// @vitest-environment jsdom
/**
 * Plan 41: a notification's click in the page (openFromNotice), in Split and
 * List. The RPC client mocked (as page.test.ts).
 */
import type { ThreadSummary } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { handlers: {} as Record<string, (params: unknown) => Promise<unknown>> };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => fake.handlers[method]?.(params) ?? Promise.resolve({ items: [], nextCursor: null, undoId: null }),
    on: () => () => {},
  },
}));

const { useAppearance } = await import("~/lib/appearance");
const { currentPage } = await import("./page");
const { openFromNotice } = await import("./notify");
const { getApp, setApp } = await import("~/state/app");
const { listKey, useList } = await import("~/state/list");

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
