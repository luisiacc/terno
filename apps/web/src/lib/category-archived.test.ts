// @vitest-environment jsdom
/**
 * Plan 483: a category's list is its Inbox (archiving takes a row out), and its Archived is a choice beside All and
 * Unread. Every way of choosing goes through one place: a filter from Archived goes back to the Inbox with it, in one load.
 */
import { beforeEach, expect, it, vi } from "vitest";

const calls: { method: string; params: Record<string, unknown> }[] = [];
vi.mock("~/rpc/connection", () => ({
  client: {
    connectionVersion: 1,
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return new Promise(() => {});
    },
    on: () => () => {},
  },
}));

window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { getApp, navigate, setApp } = await import("~/state/app");
const { activeFilter } = await import("./unread-filter");
const { chooseQuick, setListFilter, showCategoryArchive, toggleUnreadFilter } = await import("./unread");
const { parsePlace, placeOf } = await import("./place");
const { staysInView } = await import("@terno/client/thread-actions");

const CAT = 7;
const lists = () => calls.filter((c) => c.method === "threads.list");

beforeEach(() => {
  setApp({ ready: true, dialog: null, menuOpen: false, view: "inbox", accountId: null, categoryId: null, reviewCategoryId: null, folder: null, gmailTab: null, reminders: false, followups: false, putAway: false, today: false, people: false, query: "", listFilters: new Map(), selectedId: null });
  localStorage.clear();
  calls.length = 0;
});

it("a category opens on its Inbox, or its Archived when asked; never All Mail", () => {
  navigate({ categoryId: CAT, accountId: null });
  expect(getApp()).toMatchObject({ categoryId: CAT, view: "inbox" });
  navigate({ categoryId: CAT, view: "archive" });
  expect(getApp()).toMatchObject({ categoryId: CAT, view: "archive" });
  navigate({ categoryId: CAT, view: "all" });
  expect(getApp().view).toBe("inbox");
  // its Review is another list, All Mail's
  navigate({ view: "all", reviewCategoryId: CAT, accountId: null });
  expect(getApp()).toMatchObject({ reviewCategoryId: CAT, categoryId: null, view: "all" });
});

it("Archived, then back by All or Unread (the segments, ⇧A, ⇧U, the palette's toggle): the Inbox with that filter", () => {
  navigate({ categoryId: CAT });
  chooseQuick("archived");
  expect(getApp().view).toBe("archive");
  // nothing filters Archived
  expect(activeFilter(getApp())).toBeUndefined();
  setListFilter("unread");
  expect(getApp()).toMatchObject({ categoryId: CAT, view: "inbox" });
  expect(activeFilter(getApp())).toBe("unread");
  showCategoryArchive();
  chooseQuick("all");
  expect(getApp().view).toBe("inbox");
  expect(activeFilter(getApp())).toBeUndefined();
  showCategoryArchive();
  toggleUnreadFilter();
  expect(getApp().view).toBe("inbox");
  expect(activeFilter(getApp())).toBe("unread");
});

it("a filter chosen in Archived loads the Inbox once, already filtered", () => {
  navigate({ categoryId: CAT, view: "archive" });
  calls.length = 0;
  chooseQuick("starred");
  expect(lists()).toHaveLength(1);
  expect(lists()[0]!.params).toMatchObject({ view: "inbox", categoryId: CAT, filter: "starred" });
});

it("a search started in Archived is filtered in place: the search, its open conversation and the place stay (Codex code review)", () => {
  navigate({ categoryId: CAT, view: "archive" });
  setApp({ query: "invoice", selectedId: 12 });
  calls.length = 0;
  setListFilter("unread");
  expect(getApp()).toMatchObject({ view: "archive", query: "invoice", categoryId: CAT, selectedId: 12 });
  expect(activeFilter(getApp())).toBe("unread");
  // one search, filtered, keeping the open row (as any filter change in a mailbox)
  const searches = calls.filter((c) => c.method === "threads.search");
  expect(searches).toHaveLength(1);
  expect(searches[0]!.params).toMatchObject({ query: "invoice", filter: "unread" });
  // the search over: Archived, unfiltered (its filters are the Inbox's)
  setApp({ query: "" });
  expect(activeFilter(getApp())).toBeUndefined();
});

it("Archived is offered in a category only: elsewhere it does nothing", () => {
  showCategoryArchive();
  expect(getApp()).toMatchObject({ view: "inbox", categoryId: null });
});

it("archiving takes a row out of a category's Inbox; Move to Inbox out of its Archived", () => {
  const place = { categoryId: CAT, reviewCategoryId: null, folder: null, query: "" };
  expect(staysInView({ ...place, view: "inbox" }, "archive")).toBe(false);
  expect(staysInView({ ...place, view: "archive" }, "archive")).toBe(true);
  expect(staysInView({ ...place, view: "archive" }, "moveToInbox")).toBe(false);
  expect(staysInView({ ...place, view: "inbox" }, "markRead")).toBe(true);
});

it("a Back entry from before, a category's All Mail, comes back as its Inbox (its Archived and Review as they were)", () => {
  const was = { ...placeOf(getApp()), categoryId: CAT, view: "all" as const };
  expect(parsePlace(was)?.view).toBe("inbox");
  expect(parsePlace({ ...was, view: "archive" })?.view).toBe("archive");
  expect(parsePlace({ ...was, categoryId: null, reviewCategoryId: CAT })?.view).toBe("all");
});
