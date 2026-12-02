// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import type { ThreadSummary } from "@terno/core";

const rpc = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("~/rpc/connection", () => ({ client: { call: rpc.call } }));
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const { useAppearance } = await import("~/lib/appearance");
const { setApp, getApp } = await import("~/state/app");
const { reloadList } = await import("~/state/list");
// distinct senders and subjects: Review folds look-alike mail into one row (plan 323), these stay rows of their own
const row = (id: number) => ({ id, accountId: 1, fromEmail: `vendor${id}@example.com`, subject: `Receipt from vendor ${id}`, lastDate: 1000 - id, categoryIds: [], unread: false }) as unknown as ThreadSummary;
const pageOf = (ids: number[]) => ({ items: ids.map(row), nextCursor: null });

beforeEach(async () => {
  rpc.call.mockReset();
  useAppearance.setState({ layout: "split", motionMs: 0 });
});

async function opened(view: { reviewCategoryId: number | null; categoryId?: number | null }) {
  setApp({ view: "inbox", accountId: null, query: "", categoryId: view.categoryId ?? null, reviewCategoryId: view.reviewCategoryId, selectedId: null, checked: new Set(), scope: null, readerOpen: true, compose: null, dialog: null, fatal: null, listFilters: new Map() });
  rpc.call.mockResolvedValue(pageOf([1, 2, 3, 4]));
  await reloadList();
  setApp({ selectedId: 2 });
}

it("plan 325: in Review, the open suggestion withdrawn by a re-check moves on to the next one still waiting", async () => {
  await opened({ reviewCategoryId: 7 });
  // the re-check after a "no" to 2's sender took 2 and 3
  rpc.call.mockResolvedValue(pageOf([1, 4]));
  await reloadList();
  expect(getApp().selectedId).toBe(4);
});

it("plan 325: outside Review a thread that left the list keeps the reader where it is", async () => {
  await opened({ reviewCategoryId: null, categoryId: 7 });
  rpc.call.mockResolvedValue(pageOf([1, 4]));
  await reloadList();
  expect(getApp().selectedId).toBe(2);
});
