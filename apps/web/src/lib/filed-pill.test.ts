// @vitest-environment jsdom
/**
 * Plan 310: a filing's pill. What a move and an add pill (through onFiled, with the RPC client mocked), its phases with
 * motion and without, a newer filing outliving an older one's timers, and the pointer holding it open.
 */
import type { ThreadSummary } from "@terno/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { motion: 75, fail: false, added: null as number[] | null };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: { threadIds?: number[] }) => {
      if (fake.fail) return Promise.reject(new Error("offline"));
      if (method === "categories.addThreads") return Promise.resolve({ addedIds: fake.added ?? params.threadIds!.filter((id) => id !== 2), batchId: 1 });
      if (method === "categories.moveThreads") return Promise.resolve({ addedIds: params.threadIds!.filter((id) => id !== 2), batchId: 1 });
      return Promise.resolve({});
    },
  },
}));
vi.mock("~/lib/flash", async (original) => ({ ...(await original<typeof import("~/lib/flash")>()), motionNow: () => fake.motion }));

const { addToCategory, moveToCategory, onFiled } = await import("./categorize");
const { FILED_PILL_MS, installFiledPills, showFiledPill, useFiledPills, withdrawFiledPills } = await import("./filed-pill");
const { useList } = await import("~/state/list");

const CAT = 7;
const pill = (id: number) => useFiledPills.getState().byThread.get(id);
const phase = (id: number) => pill(id)?.phase;

let uninstall = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  fake.motion = 75;
  fake.fail = false;
  fake.added = null;
  useFiledPills.setState({ byThread: new Map() });
  const items = [1, 2, 3].map((id) => ({ id, unread: false, categoryIds: id === 2 ? [CAT] : [] }) as unknown as ThreadSummary);
  useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])) });
  uninstall = installFiledPills();
});
afterEach(() => {
  uninstall();
  vi.useRealTimers();
  document.body.replaceChildren();
});

it("a move pills every thread it moved (one already in the category lost its other dots); an add only the ones it added", async () => {
  await moveToCategory(CAT, [1, 2]);
  expect([pill(1)?.categoryId, pill(2)?.categoryId]).toEqual([CAT, CAT]);
  useFiledPills.setState({ byThread: new Map() });
  await addToCategory(CAT, [2, 3]);
  expect(pill(2)).toBeUndefined();
  expect(pill(3)?.categoryId).toBe(CAT);
});

it("a refused filing pills nothing", async () => {
  fake.fail = true;
  await moveToCategory(CAT, [1]);
  expect(pill(1)).toBeUndefined();
});

it("with motion: grows, rests, closes, then the dot; with none: the pill, then the dot", async () => {
  showFiledPill([1], CAT);
  expect(phase(1)).toBe("opening");
  vi.advanceTimersByTime(100);
  expect(phase(1)).toBe("open");
  vi.advanceTimersByTime(FILED_PILL_MS - 100);
  expect(phase(1)).toBe("closing");
  vi.advanceTimersByTime(95);
  expect(pill(1)).toBeUndefined();

  fake.motion = 0;
  showFiledPill([1], CAT);
  expect(phase(1)).toBe("open");
  vi.advanceTimersByTime(FILED_PILL_MS);
  expect(pill(1)).toBeUndefined();
});

it("a newer filing of the row keeps its pill whole through the older one's timers", () => {
  showFiledPill([1], CAT);
  vi.advanceTimersByTime(3000);
  showFiledPill([1], 8);
  vi.advanceTimersByTime(1100);
  expect(pill(1)).toMatchObject({ categoryId: 8, phase: "open" });
  vi.advanceTimersByTime(FILED_PILL_MS);
  expect(pill(1)).toBeUndefined();
});

/** a row drawing a pill (a wide row draws none) */
function rowEl(id: number, pill = true): HTMLElement {
  const row = document.createElement("div");
  row.dataset.threadId = String(id);
  if (pill) row.append(Object.assign(document.createElement("span"), { title: "Viajes" }));
  row.firstElementChild?.setAttribute("data-category-pill", "");
  document.body.append(row);
  return row;
}
/** jsdom has no pointer: the row "under it" answers a :hover query */
const hover = (row: HTMLElement) => vi.spyOn(document, "querySelector").mockImplementation((sel: string) => (sel.includes(`"${row.dataset.threadId}"]:hover`) ? row : null));

it("the pointer on a row holds its pill alone (the rest of the filing closes); a second after it leaves, it closes", () => {
  const row = rowEl(1);
  const hovered = hover(row);
  showFiledPill([1, 3], CAT);
  vi.advanceTimersByTime(FILED_PILL_MS);
  expect(phase(3)).toBe("closing");
  vi.advanceTimersByTime(500);
  expect(phase(1)).toBe("open");
  hovered.mockRestore();
  row.dispatchEvent(new Event("pointerleave"));
  vi.advanceTimersByTime(999);
  expect(phase(1)).toBe("open");
  vi.advanceTimersByTime(1);
  expect(phase(1)).toBe("closing");
});

it("back on the row within that second, the second starts again at the next leave (Codex review)", () => {
  const row = rowEl(1);
  hover(row);
  showFiledPill([1], CAT);
  vi.advanceTimersByTime(FILED_PILL_MS);
  vi.restoreAllMocks();
  row.dispatchEvent(new Event("pointerleave"));
  vi.advanceTimersByTime(500);
  row.dispatchEvent(new Event("pointerenter"));
  vi.advanceTimersByTime(400);
  row.dispatchEvent(new Event("pointerleave"));
  vi.advanceTimersByTime(999);
  expect(phase(1)).toBe("open");
  vi.advanceTimersByTime(1);
  expect(phase(1)).toBe("closing");
});

it("a hovered row that draws no pill (a wide one) doesn't hold it (Codex review)", () => {
  hover(rowEl(1, false));
  showFiledPill([1], CAT);
  vi.advanceTimersByTime(FILED_PILL_MS);
  expect(phase(1)).toBe("closing");
});

it("a row unmounted under the pointer (no leave) still closes, on the fallback's look", () => {
  const row = rowEl(1);
  row.remove();
  const hovered = hover(row);
  showFiledPill([1], CAT);
  vi.advanceTimersByTime(FILED_PILL_MS);
  hovered.mockRestore();
  vi.advanceTimersByTime(FILED_PILL_MS + 1);
  expect(phase(1)).toBe("closing");
});

it("Undo takes its own filing's pills away at once, never an earlier filing's (Codex review); another list starts with none", async () => {
  const filings: import("./categorize").Filed[] = [];
  const off = onFiled((f) => void filings.push(f));
  await addToCategory(CAT, [1]);
  vi.advanceTimersByTime(2000);
  // 1 and 2 were in it already: the second filing pills 3 alone, and its Undo leaves 1's pill
  fake.added = [3];
  await addToCategory(CAT, [1, 2, 3]);
  expect(pill(1)?.key).not.toBe(pill(3)?.key);
  withdrawFiledPills(filings[1]!);
  expect(pill(3)).toBeUndefined();
  expect(pill(1)).toBeDefined();
  off();
  useList.setState({ key: "search:x" });
  expect(pill(1)).toBeUndefined();
});
