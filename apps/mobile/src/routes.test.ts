import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { READER_ROUTES, readerHref } from "./routes";

const APP = join(dirname(fileURLToPath(import.meta.url)), "app");

describe("reader routes", () => {
  it("every list tab has its own reader in its own stack", () => {
    for (const [tab, route] of Object.entries(READER_ROUTES)) {
      expect(route.startsWith(`/${tab}/`), tab).toBe(true);
      expect(existsSync(join(APP, `${route.slice(1)}.tsx`)), route).toBe(true);
    }
  });

  it("a search result opens in the Search tab", () => {
    expect(readerHref("search", "7")).toEqual({ pathname: "/search/[id]", params: { id: "7" } });
  });
});
