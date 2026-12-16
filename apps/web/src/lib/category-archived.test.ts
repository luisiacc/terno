// @vitest-environment jsdom
/**
 * Plan 483: a category's list is its Inbox (archiving takes a row out), and Archived, in the filters' menu, shows its
 * archived conversations instead, with any filter: the two share the category's filter, so a switch is one load.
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
const { chooseQuick, setCategoryArchive, setListFilter, toggleUnreadFilter } = await import("./unread");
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

it("Archived goes with any filter: the segments, ⇧A, ⇧U and the menu filter it in place, and it keeps the filter on and off", () => {
  navigate({ categoryId: CAT });
  setCategoryArchive(true);
  expect(getApp().view).toBe("archive");
  expect(activeFilter(getApp())).toBeUndefined();
  setListFilter("unread");
  expect(getApp()).toMatchObject({ categoryId: CAT, view: "archive" });
  expect(activeFilter(getApp())).toBe("unread");
  chooseQuick("starred");
  expect(activeFilter(getApp())).toBe("starred");
  toggleUnreadFilter();
  expect(activeFilter(getApp())).toBe("unread");
  setCategoryArchive(false);
  expect(getApp().view).toBe("inbox");
  expect(activeFilter(getApp())).toBe("unread");
  chooseQuick("all");
  setCategoryArchive(true);
  expect(getApp().view).toBe("archive");
  expect(activeFilter(getApp())).toBeUndefined();
});

it("Archived on or off loads the other view once, already filtered", () => {
  navigate({ categoryId: CAT });
  chooseQuick("starred");
  calls.length = 0;
  setCategoryArchive(true);
  expect(lists()).toHaveLength(1);
  expect(lists()[0]!.params).toMatchObject({ view: "archive", categoryId: CAT, filter: "starred" });
  calls.length = 0;
  setCategoryArchive(false);
  expect(lists()).toHaveLength(1);
  expect(lists()[0]!.params).toMatchObject({ view: "inbox", categoryId: CAT, filter: "starred" });
  // asking for what's on already does nothing
  calls.length = 0;
  setCategoryArchive(false);
  expect(lists()).toHaveLength(0);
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
});

it("Archived is offered in a category only: elsewhere it does nothing", () => {
  setCategoryArchive(true);
  expect(getApp()).toMatchObject({ view: "inbox", categoryId: null });
  navigate({ view: "all", reviewCategoryId: CAT, accountId: null });
  setCategoryArchive(true);
  expect(getApp()).toMatchObject({ view: "all", reviewCategoryId: CAT });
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
