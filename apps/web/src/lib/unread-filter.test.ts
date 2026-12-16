import { describe, expect, it } from "vitest";
import { LIST_FILTERS } from "@terno/core";
import { activeFilter, inCategoryArchive, isUnreadOnly, LEGACY_FILTERS, offeredFilters, offersFilter, LEGACY_KEY, loadListFilters, mailboxKey, MAX_KEYS, parseLegacy, parseStored, saveListFilters, STORAGE_KEY, supportedFilters, withFilter } from "./unread-filter";

const inbox = { view: "inbox" as const, accountId: null, categoryId: null, reviewCategoryId: null };

describe("the quick filter's state (plan 12's unread filter, generalized in plan 15)", () => {
  it("a sentence's preview shows every row Apply acts on, whatever the mailbox remembers (plan 143)", () => {
    const listFilters = withFilter(new Map(), mailboxKey({ ...inbox, view: "all" }), "unread");
    expect(activeFilter({ ...inbox, view: "all", listFilters })).toBe("unread");
    expect(activeFilter({ ...inbox, view: "all", listFilters, actionPreview: "p" })).toBeUndefined();
  });

  it("is per mailbox: view, account and category", () => {
    expect(mailboxKey(inbox)).toBe("inbox||");
    expect(mailboxKey({ ...inbox, accountId: 2 })).toBe("inbox|2|");
    expect(mailboxKey({ ...inbox, view: "all", categoryId: 7 })).toBe("all||7");
    const on = new Map([["inbox||", "unread" as const], ["archive||", "starred" as const]]);
    expect(isUnreadOnly({ ...inbox, listFilters: on })).toBe(true);
    expect(isUnreadOnly({ ...inbox, accountId: 2, listFilters: on })).toBe(false);
    expect(activeFilter({ ...inbox, view: "archive", listFilters: on })).toBe("starred");
    expect(isUnreadOnly({ ...inbox, view: "archive", listFilters: on })).toBe(false);
    // "Revisar" is a fixed list of suggestions: never filtered
    expect(activeFilter({ ...inbox, view: "all", categoryId: 7, reviewCategoryId: 7, listFilters: new Map([["all||7", "unread" as const]]) })).toBeUndefined();
  });

  it("sets or clears a key, newest last, keeping at most MAX_KEYS", () => {
    expect([...withFilter(new Map([["a", "unread"], ["b", "starred"]]), "a", undefined)]).toEqual([["b", "starred"]]);
    expect([...withFilter(new Map([["a", "unread"], ["b", "starred"]]), "a", "attachments")]).toEqual([["b", "starred"], ["a", "attachments"]]);
    const many = new Map(Array.from({ length: MAX_KEYS }, (_, i) => [`k${i}`, "unread" as const]));
    const next = withFilter(many, "new", "starred");
    expect(next.size).toBe(MAX_KEYS);
    expect(next.has("k0")).toBe(false);
    expect(next.get("new")).toBe("starred");
  });

  it("reads only what it wrote: bad JSON, other shapes, unknown filters and failing storage mean nothing is on", () => {
    expect(parseStored(null)).toEqual(new Map());
    expect(parseStored("{")).toEqual(new Map());
    expect(parseStored('{"inbox||":"unread"}')).toEqual(new Map());
    expect(parseStored(JSON.stringify([["inbox||", "unread"], ["x", "friends"], ["", "unread"], ["y".repeat(1101), "unread"], ["all||7", "starred"], "z"]))).toEqual(new Map([["inbox||", "unread"], ["inbox||7", "starred"]]));
    expect(loadListFilters({ getItem: () => { throw new Error("SecurityError"); } })).toEqual(new Map());
    expect(() => saveListFilters(new Map([["a", "unread"]]), { setItem: () => { throw new Error("QuotaExceededError"); } })).not.toThrow();
  });

  it("plan 68 (Codex R1): a folder's filter with a long IMAP path survives a reload", () => {
    const key = mailboxKey({ view: "all", accountId: 2, categoryId: null, reviewCategoryId: null, folder: `Archive/${"Proyecto ".repeat(110)}` });
    expect(key.length).toBeGreaterThan(64);
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveListFilters(new Map([[key, "unread"]]), storage);
    expect(loadListFilters(storage)).toEqual(new Map([[key, "unread"]]));
  });

  it("carries plan 12's unread filters over the first time, then reads its own", () => {
    expect(parseLegacy(JSON.stringify(["inbox||", 3, "all||7"]))).toEqual(new Map([["inbox||", "unread"], ["inbox||7", "unread"]]));
    const store = new Map<string, string>([[LEGACY_KEY, '["inbox||"]']]);
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadListFilters(storage)).toEqual(new Map([["inbox||", "unread"]]));
    saveListFilters(new Map([["inbox||", "attachments"], ["all||7", "starred"]]), storage);
    expect(store.get(STORAGE_KEY)).toBe('[["inbox||","attachments"],["all||7","starred"]]');
    expect(loadListFilters(storage)).toEqual(new Map([["inbox||", "attachments"], ["inbox||7", "starred"]]));
  });

  it("offers what the backend knows: an older one (no list) knows plan 15's three, and a remembered People reads as none there (Codex R12)", () => {
    expect(supportedFilters(undefined)).toEqual(LEGACY_FILTERS);
    expect(supportedFilters(["starred", "people", "unread", "waiting", "attachments", "future"])).toEqual(["unread", "people", "waiting", "attachments", "starred"]);
    const people = new Map([["inbox||", "people" as const]]);
    expect(activeFilter({ ...inbox, listFilters: people, supportedFilters: supportedFilters(undefined) })).toBeUndefined();
    expect(activeFilter({ ...inbox, listFilters: people, supportedFilters: supportedFilters(["unread", "people"]) })).toBe("people");
  });

  it("plan 395: Unread isn't offered in Sent (nor Starred in Starred), and one remembered there stops filtering", () => {
    const sent = { ...inbox, view: "sent" as const };
    expect(offersFilter(sent, "unread")).toBe(false);
    expect(offersFilter(sent, "attachments")).toBe(true);
    expect(offersFilter(inbox, "unread")).toBe(true);
    // a folder lists as All Mail with its own key: everything is offered
    expect(offersFilter({ view: "all", folder: "Work" }, "unread")).toBe(true);
    expect(offeredFilters({ view: "starred" }, ["unread", "attachments", "starred"])).toEqual(["unread", "attachments"]);
    const remembered = new Map([["sent||", "unread" as const], ["inbox||", "unread" as const], ["sent|2|", "starred" as const]]);
    expect(activeFilter({ ...sent, listFilters: remembered })).toBeUndefined();
    expect(isUnreadOnly({ ...sent, listFilters: remembered })).toBe(false);
    expect(activeFilter({ ...inbox, listFilters: remembered })).toBe("unread");
    expect(activeFilter({ ...sent, accountId: 2, listFilters: remembered })).toBe("starred");
  });

  it("plan 395 (Codex code review round 2): a search from Sent never brings back the Unread remembered there", () => {
    const remembered = new Map([["sent||", "unread" as const]]);
    expect(activeFilter({ ...inbox, view: "sent", query: "invoice", listFilters: remembered } as Parameters<typeof activeFilter>[0])).toBeUndefined();
  });
});

describe("plan 483: a category's Inbox and its Archived", () => {
  const category = { ...inbox, categoryId: 7 };
  const archived = { ...category, view: "archive" as const };

  it("Archived is its Inbox shown another way: one remembered filter for both, the plain Archive's its own", () => {
    expect(inCategoryArchive(archived)).toBe(true);
    expect(inCategoryArchive(category)).toBe(false);
    // the plain Archive, a category's Review and a search are no category's Archived
    expect(inCategoryArchive({ ...inbox, view: "archive" })).toBe(false);
    expect(inCategoryArchive({ ...archived, reviewCategoryId: 7 })).toBe(false);
    expect(inCategoryArchive({ ...archived, query: "invoice" })).toBe(false);
    expect(mailboxKey(archived)).toBe(mailboxKey(category));
    expect(mailboxKey({ ...inbox, view: "archive" })).toBe("archive||");
    const remembered = new Map([["inbox||7", "starred" as const]]);
    expect(activeFilter({ ...archived, listFilters: remembered })).toBe("starred");
    expect(activeFilter({ ...category, listFilters: remembered })).toBe("starred");
    expect(offeredFilters(archived, LIST_FILTERS)).toEqual(offeredFilters(category, LIST_FILTERS));
  });

  it("a category's remembered filter follows it from All Mail to its Inbox; All Mail's and a folder's stay", () => {
    const stored = JSON.stringify([["all||7", "unread"], ["all|2|9", "starred"], ["all||", "attachments"], ["all|2||Work", "unread"], ["inbox||", "people"]]);
    expect([...parseStored(stored)]).toEqual([["inbox||7", "unread"], ["inbox|2|9", "starred"], ["all||", "attachments"], ["all|2||Work", "unread"], ["inbox||", "people"]]);
  });
});
