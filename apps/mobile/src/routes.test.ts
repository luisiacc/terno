import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { folderOfParam, folderParam, mailboxHref, NEWSLETTERS_ROUTE, READER_ROUTES, readerHref, TAB_DIRS, type ListTab } from "./routes";

const APP = join(dirname(fileURLToPath(import.meta.url)), "app");

describe("reader routes", () => {
  it("every list tab has its own reader in its own stack", () => {
    for (const [tab, route] of Object.entries(READER_ROUTES)) {
      expect(route.startsWith(`/${TAB_DIRS[tab as ListTab]}/`), tab).toBe(true);
      expect(existsSync(join(APP, `${route.slice(1)}.tsx`)), route).toBe(true);
    }
  });

  it("plan 375: What matters' newsletters page is a screen of its stack", () => {
    expect(existsSync(join(APP, `${NEWSLETTERS_ROUTE.slice(1)}.tsx`))).toBe(true);
  });

  it("a search result opens in the Search tab", () => {
    expect(readerHref("search", "7")).toEqual({ pathname: "/search/[id]", params: { id: "7" } });
  });

  it("Astra's step 2 review, 2: a folder's key goes through the route as it is, whatever URL encoding it holds", () => {
    const keys = ["Work%2FQ4", "Work/Q4", "INBOX.Ñandú 🦤", "a+b c&d=e?#", ""];
    for (const key of keys) {
      const param = mailboxHref({ view: "all", title: "x", folder: key }).params.folder!;
      expect(param).toMatch(/^[0-9a-f]*$/);
      expect(decodeURIComponent(param)).toBe(param);
      if (key) expect(folderOfParam(param)).toBe(key);
    }
    expect(folderParam("Work%2FQ4")).not.toBe(folderParam("Work/Q4"));
    expect(folderOfParam("Work")).toBeNull();
  });
});
