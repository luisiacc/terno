import type { Category } from "@terno/core";
import { describe, expect, it } from "vitest";
import { foldReview, groupKey, mostWaiting, nextToSort, reviewTotals } from "./review";

const row = (id: number, subject: string, fromEmail = "invoice+statements@vercel.com", accountId = 1) => ({ id, accountId, fromEmail, subject });
const none = { unfolded: new Set<string>(), keep: new Set<number>() };
const ids = (rows: { id: number }[]) => rows.map((r) => r.id);

describe("plan 323: To sort folds look-alike mail", () => {
  it("folds one sender's subjects that differ only in their numbers, at the newest's place", () => {
    const rows = [row(1, "Your receipt from Vercel Inc. #2118-9945"), row(2, "Tu recibo de Resend n.º 2481-6690", "billing@resend.com"), row(3, "Your receipt from Vercel Inc. #2081-8237"), row(4, "Your receipt from Vercel Inc. #2429-2092")];
    const { rows: shown, groups } = foldReview(rows, none);
    expect(ids(shown)).toEqual([1, 2]);
    expect(ids(groups.get(1)!.rows)).toEqual([1, 3, 4]);
    expect(groups.has(2)).toBe(false);
  });

  it("never across accounts or senders, nor when the words differ; the address's case doesn't matter", () => {
    const rows = [row(1, "Receipt #1"), row(2, "Receipt #2", "invoice+statements@vercel.com", 2), row(3, "Receipt #3", "other@vercel.com"), row(4, "Invoice #4"), row(5, "Receipt #5", "Invoice+Statements@Vercel.com ")];
    const { rows: shown, groups } = foldReview(rows, none);
    expect(ids(shown)).toEqual([1, 2, 3, 4]);
    expect(ids(groups.get(1)!.rows)).toEqual([1, 5]);
    expect(groups.size).toBe(1);
  });

  it("a subject with no number folds only with the very same subject; an empty one never folds", () => {
    const rows = [row(1, "Weekly report"), row(2, "Weekly digest"), row(3, "weekly REPORT"), row(4, " "), row(5, "")];
    const { rows: shown, groups } = foldReview(rows, none);
    expect(ids(shown)).toEqual([1, 2, 4, 5]);
    expect(ids(groups.get(1)!.rows)).toEqual([1, 3]);
    expect(groupKey(row(4, " "))).toBeNull();
  });

  it("the open or a checked thread is its group's row, wherever it is in it", () => {
    const rows = [row(1, "Receipt #1"), row(2, "Other"), row(3, "Receipt #3"), row(4, "Receipt #4")];
    const { rows: shown, groups } = foldReview(rows, { unfolded: new Set(), keep: new Set([4]) });
    expect(ids(shown)).toEqual([4, 2]);
    expect(ids(groups.get(4)!.rows)).toEqual([4, 1, 3]);
  });

  it("an unfolded group's rows stay apart", () => {
    const rows = [row(1, "Receipt #1"), row(2, "Receipt #2"), row(3, "Order 7 shipped", "shop@x.com"), row(4, "Order 8 shipped", "shop@x.com")];
    const { rows: shown, groups } = foldReview(rows, { unfolded: new Set([groupKey(rows[0]!)!]), keep: new Set() });
    expect(ids(shown)).toEqual([1, 2, 3]);
    expect([...groups.keys()]).toEqual([3]);
  });
});

const cat = (id: number, name: string): Category => ({ id, name, color: "cyan", showInInbox: true }) as unknown as Category;
const CATS = [cat(1, "Facturas"), cat(2, "Clientes"), cat(3, "Lecturas")];

describe("reviewTotals", () => {
  it("sums every category's suggestions and lists those with any, in the sidebar's order (plan 200)", () => {
    const { total, pending } = reviewTotals(CATS, { 1: 4, 2: 0, 3: 31 });
    expect(total).toBe(35);
    expect(pending.map((p) => [p.category.name, p.count])).toEqual([["Facturas", 4], ["Lecturas", 31]]);
    // reordered in the sidebar (ids no longer ascending): its order, as it is now
    expect(reviewTotals([CATS[2]!, CATS[0]!, CATS[1]!], { 1: 4, 2: 14, 3: 31 }).pending.map((p) => p.category.id)).toEqual([3, 1, 2]);
    expect(reviewTotals(CATS, {})).toEqual({ total: 0, pending: [] });
  });

  it("Review starts on the one with the most waiting, the first in the sidebar's order when level; none with nothing", () => {
    expect(mostWaiting(reviewTotals(CATS, { 1: 4, 2: 14, 3: 31 }).pending)?.category.id).toBe(3);
    expect(mostWaiting(reviewTotals([CATS[1]!, CATS[0]!, CATS[2]!], { 1: 9, 2: 9, 3: 1 }).pending)?.category.id).toBe(2);
    expect(mostWaiting([])).toBeNull();
  });

  it("an emptied Review goes on to the most waiting of the others, though its own count hasn't caught up yet", () => {
    expect(nextToSort(CATS, { 1: 4, 2: 14, 3: 31 }, 3)?.id).toBe(2);
    expect(nextToSort(CATS, { 3: 31 }, 3)).toBeNull();
  });
});
