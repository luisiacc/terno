/**
 * Plan 67: the top of the sidebar is all your mail, what's under an account is that account's. The scope rules
 * of shortcuts, the palette and an account's row, and the open account. Node, the RPC client mocked.
 */
import type { Account } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const html = { classList: { contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, removeAttribute() {}, style: { setProperty() {}, removeProperty() {} } };
  const g = globalThis as Record<string, unknown>;
  g.document = { documentElement: html, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, head: { appendChild() {} }, createElement: () => ({}) };
  g.window = globalThis;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const store = new Map<string, string>([["terno:sidebar-account", "7"]]);
  g.localStorage = { setItem: (k: string, v: string) => void store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k) };
  g.requestAnimationFrame = () => 0;
  return { store };
});

vi.mock("~/rpc/connection", () => ({ client: { call: () => Promise.resolve({ items: [], nextCursor: null }), on: () => () => {} } }));

const { folderName, goToAccount, goToFolder, pressAccount, reconcileAccounts, setOpenAccount, toggleAccount, useOpenAccount } = await import("./account-folders");
const { getApp, navigate, setApp, setFolders } = await import("~/state/app");
const { currentScope, listKey } = await import("~/state/list");

const at = (o: Partial<ReturnType<typeof getApp>>) => setApp({ view: "inbox", accountId: null, categoryId: null, reviewCategoryId: null, folder: null, folders: [], query: "", listFilters: new Map(), selectedId: null, checked: new Set(), scope: null, readerOpen: false, ...o });
const where = () => {
  const s = getApp();
  return { view: s.view, accountId: s.accountId, categoryId: s.categoryId };
};
const account = (id: number) => ({ id }) as Account;

beforeEach(() => at({}));

describe("the open account", () => {
  it("is read back from this device, and written as it changes", () => {
    expect(useOpenAccount.getState().id).toBe(7);
    setOpenAccount(2);
    expect(fake.store.get("terno:sidebar-account")).toBe("2");
    setOpenAccount(null);
    expect(fake.store.has("terno:sidebar-account")).toBe(false);
  });
});

describe("an account's row", () => {
  it("closed: opens (one at a time) and lands in its Inbox", () => {
    setOpenAccount(1);
    at({ view: "starred" });
    toggleAccount(2);
    expect(useOpenAccount.getState().id).toBe(2);
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
  });

  it("closed while you're already inside it (a folder, a category tab of its Inbox): opens and you stay", () => {
    setOpenAccount(null);
    at({ view: "trash", accountId: 2 });
    toggleAccount(2);
    expect(where()).toEqual({ view: "trash", accountId: 2, categoryId: null });
    setOpenAccount(null);
    at({ view: "all", accountId: 2, categoryId: 5 });
    toggleAccount(2);
    expect(where()).toEqual({ view: "all", accountId: 2, categoryId: 5 });
  });

  it("the palette's account command always lands in its Inbox, even from inside it (Codex R1)", () => {
    setOpenAccount(2);
    at({ view: "sent", accountId: 2, query: "factura" });
    goToAccount(2);
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
    expect(getApp().query).toBe("");
  });

  it("open: closes, and you stay where you are", () => {
    setOpenAccount(2);
    at({ view: "sent", accountId: 2 });
    toggleAccount(2);
    expect(useOpenAccount.getState().id).toBeNull();
    expect(where()).toEqual({ view: "sent", accountId: 2, categoryId: null });
  });
});

describe("a press on an account's row (plan 67, the owner, 2026-11-10)", () => {
  it("a click on one that isn't selected selects it: its Inbox, and it stays closed (the open one too)", () => {
    setOpenAccount(1);
    at({ view: "starred" });
    pressAccount(2, "click", false);
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
    expect(useOpenAccount.getState().id).toBe(1);
  });

  it("a click while searching in it: the row isn't selected, so the click selects (the search ends) and it stays closed (Codex code review #2)", () => {
    setOpenAccount(null);
    at({ view: "inbox", accountId: 2, query: "factura" });
    pressAccount(2, "click", false);
    expect(useOpenAccount.getState().id).toBeNull();
    expect(getApp().query).toBe("");
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
  });

  it("a click on the selected one opens it, and you stay; once open, it closes", () => {
    setOpenAccount(null);
    at({ view: "sent", accountId: 2 });
    pressAccount(2, "click", true);
    expect(useOpenAccount.getState().id).toBe(2);
    pressAccount(2, "click", true);
    expect(useOpenAccount.getState().id).toBeNull();
    expect(where()).toEqual({ view: "sent", accountId: 2, categoryId: null });
  });

  it("a double click: the first click selects, the second opens; never closes", () => {
    setOpenAccount(null);
    pressAccount(2, "click", false);
    pressAccount(2, "double", true);
    expect(useOpenAccount.getState().id).toBe(2);
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
    pressAccount(2, "double", true);
    expect(useOpenAccount.getState().id).toBe(2);
  });

  it("the chevron opens and closes it without moving you", () => {
    setOpenAccount(null);
    at({ view: "starred" });
    pressAccount(2, "chevron", false);
    expect(useOpenAccount.getState().id).toBe(2);
    pressAccount(2, "chevron", false);
    expect(useOpenAccount.getState().id).toBeNull();
    expect(where()).toEqual({ view: "starred", accountId: null, categoryId: null });
  });

  it("Enter or Space toggles, as before: a closed one opens and lands in its Inbox", () => {
    setOpenAccount(null);
    pressAccount(2, "key", false);
    expect(useOpenAccount.getState().id).toBe(2);
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
  });
});

describe("shortcuts and the palette", () => {
  it("keep the scope for the folders an account lists", () => {
    at({ view: "sent", accountId: 2 });
    for (const v of ["inbox", "archive", "trash", "spam", "sent"] as const) {
      goToFolder(v);
      expect(where()).toEqual({ view: v, accountId: 2, categoryId: null });
    }
  });

  it("go to all accounts for the cross-account ones (Starred, All Mail)", () => {
    for (const v of ["starred", "all"] as const) {
      at({ view: "sent", accountId: 2 });
      goToFolder(v);
      expect(where()).toEqual({ view: v, accountId: null, categoryId: null });
    }
  });

  it("never change which account is open", () => {
    setOpenAccount(3);
    at({ accountId: 2 });
    goToFolder("sent");
    expect(useOpenAccount.getState().id).toBe(3);
  });
});

describe("accounts that come and go", () => {
  it("an account that's gone stops being open and stops being where you are", () => {
    setOpenAccount(2);
    at({ view: "sent", accountId: 2 });
    reconcileAccounts([account(1), account(3)]);
    expect(useOpenAccount.getState().id).toBeNull();
    expect(where()).toEqual({ view: "inbox", accountId: null, categoryId: null });
  });

  it("an account added, or one still there, changes nothing", () => {
    setOpenAccount(2);
    at({ view: "sent", accountId: 2 });
    reconcileAccounts([account(1), account(2), account(9)]);
    expect(useOpenAccount.getState().id).toBe(2);
    expect(where()).toEqual({ view: "sent", accountId: 2, categoryId: null });
  });
});

describe("an account's own folders (plan 68)", () => {
  const f = (accountId: number, key: string, path: string[], selectable = true) => ({ accountId, key, path, selectable });

  it("going to a folder: its account's, alone (no category, no review), its view all; anywhere else leaves it", () => {
    at({ view: "sent", accountId: 1, categoryId: 4, reviewCategoryId: 5 });
    navigate({ accountId: 2, folder: "Label_1" });
    expect(where()).toEqual({ view: "all", accountId: 2, categoryId: null });
    expect([getApp().folder, getApp().reviewCategoryId]).toEqual(["Label_1", null]);
    goToFolder("inbox");
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
    expect(getApp().folder).toBeNull();
  });

  it("its name is the folder's last step; the list key carries it before the query, only when there is one", () => {
    const folders = [f(2, "Label_3", ["Work", "Clients"])];
    at({ view: "all", accountId: 2, folder: "Label_3", folders });
    expect(folderName(getApp())).toBe("Clients");
    expect(JSON.parse(listKey())).toEqual(["all", 2, null, null, null, "Label_3", ""]);
    at({ view: "inbox" });
    expect(JSON.parse(listKey())).toEqual(["inbox", null, null, null, null, "~pill:main", ""]);
  });

  it("the list's scope is the folder; a search from it looks everywhere, as any search does (Codex R8, plan 64)", () => {
    at({ view: "all", accountId: 2, folder: "Label_3" });
    expect(currentScope()).toEqual({ kind: "view", view: "all", accountId: 2, folder: "Label_3" });
    setApp({ query: "factura" });
    expect(currentScope()).toEqual({ kind: "search", query: "factura" });
    // clearing the search is the folder again
    setApp({ query: "" });
    expect(currentScope()).toMatchObject({ folder: "Label_3" });
  });

  it("a folder you're in that's gone sends you to its account's Inbox; one still listed keeps you", () => {
    at({ view: "all", accountId: 2, folder: "Label_3" });
    setFolders([f(2, "Label_3", ["Work"])]);
    expect(getApp().folder).toBe("Label_3");
    setFolders([f(2, "Label_1", ["Other"])]);
    expect(where()).toEqual({ view: "inbox", accountId: 2, categoryId: null });
    expect(getApp().folder).toBeNull();
  });

  it("Codex R2: a write that leaves the folder's scope (a search across accounts, a tab back to the Inbox) leaves the folder", () => {
    at({ view: "all", accountId: 2, folder: "Label_3" });
    // the category snackbar's "View": all accounts, a search
    setApp({ query: "factura", view: "all", categoryId: null, accountId: null, reviewCategoryId: null });
    expect(getApp().folder).toBeNull();
    at({ view: "all", accountId: 2, folder: "Label_3" });
    setApp({ view: "inbox" });
    expect(getApp().folder).toBeNull();
    at({ view: "all", accountId: 2, folder: "Label_3" });
    setApp({ selectedId: 5 });
    expect(getApp().folder).toBe("Label_3");
  });

  it("an account's row counts a folder as inside it: it opens without moving you", () => {
    setOpenAccount(null);
    at({ view: "all", accountId: 2, folder: "Label_3" });
    toggleAccount(2);
    expect(getApp().folder).toBe("Label_3");
  });
});
