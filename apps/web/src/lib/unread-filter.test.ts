import { describe, expect, it } from "vitest";
import { activeFilter, isUnreadOnly, LEGACY_FILTERS, offeredFilters, offersFilter, LEGACY_KEY, loadListFilters, mailboxKey, MAX_KEYS, parseLegacy, parseStored, saveListFilters, STORAGE_KEY, supportedFilters, withFilter } from "./unread-filter";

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
    expect(parseStored(JSON.stringify([["inbox||", "unread"], ["x", "friends"], ["", "unread"], ["y".repeat(1101), "unread"], ["all||7", "starred"], "z"]))).toEqual(new Map([["inbox||", "unread"], ["all||7", "starred"]]));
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
    expect(parseLegacy(JSON.stringify(["inbox||", 3, "all||7"]))).toEqual(new Map([["inbox||", "unread"], ["all||7", "unread"]]));
    const store = new Map<string, string>([[LEGACY_KEY, '["inbox||"]']]);
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadListFilters(storage)).toEqual(new Map([["inbox||", "unread"]]));
    saveListFilters(new Map([["inbox||", "attachments"], ["all||7", "starred"]]), storage);
    expect(store.get(STORAGE_KEY)).toBe('[["inbox||","attachments"],["all||7","starred"]]');
    expect(loadListFilters(storage)).toEqual(new Map([["inbox||", "attachments"], ["all||7", "starred"]]));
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

  it("plan 395 (Codex code review): a search looks everywhere, so from Sent or Starred every filter means something", () => {
    expect(offersFilter({ view: "sent", query: "invoice" }, "unread")).toBe(true);
    expect(offersFilter({ view: "sent", query: "  " }, "unread")).toBe(false);
    const remembered = new Map([["starred||", "starred" as const]]);
    expect(activeFilter({ ...inbox, view: "starred", query: "invoice", listFilters: remembered })).toBe("starred");
    expect(activeFilter({ ...inbox, view: "starred", listFilters: remembered })).toBeUndefined();
  });
});
