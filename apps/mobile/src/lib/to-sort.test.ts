import type { RpcLike } from "@terno/client/rpc";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { snack } from "../ui/snack-store";
import { addAll, addRow, emailsIn, rejectRow, rowsLeft, sortRows, type Suggestion } from "./to-sort";

const settle = () => new Promise((r) => setTimeout(r, 0));
const s = (id: number, subject: string, categoryId: number, fromEmail = "shop@amazon.test"): Suggestion => ({ id, accountId: 1, fromEmail, subject, prediction: { categoryId, p: 0.8, decision: "suggest", reasons: [] } }) as unknown as Suggestion;
const CATS = [
  { id: 1, name: "Bills" },
  { id: 2, name: "Home" },
];

function fake(fail: (method: string, params: Record<string, unknown>) => boolean = () => false) {
  let batch = 40;
  const calls: [string, Record<string, unknown>][] = [];
  const rpc = {
    call: vi.fn(async (method: string, params: Record<string, unknown>) => {
      calls.push([method, params]);
      if (fail(method, params)) throw new Error("Offline");
      if (method === "categories.addThreads") return { added: (params.threadIds as number[]).length, addedIds: params.threadIds, batchId: ++batch };
      return { ok: true };
    }),
    on: () => () => {},
  } as unknown as RpcLike;
  return { rpc, calls };
}

beforeEach(() => snack.clear());

describe("To sort's rows (plan 380 §7, design 16)", () => {
  it("folds look-alike mail into its newest's row, answering for all; a gone category's suggestion isn't shown", () => {
    const rows = sortRows([s(1, "Your order #123 has shipped", 2), s(2, "Your December bill", 1, "bills@iberdrola.test"), s(3, "Your order #456 has shipped", 2), s(4, "Old", 9)], CATS);
    expect(rows.map((r) => [r.thread.id, r.threadIds, r.suggested])).toEqual([
      [1, [1, 3], 2],
      [2, [2], 1],
    ]);
    expect(emailsIn(rows)).toBe(3);
    expect(rowsLeft(rows, new Set(["1:2"])).map((r) => r.thread.id)).toEqual([2]);
  });

  it("look-alike mail suggested for different categories stays apart, and one conversation suggested for two is two rows (Astra's review, 1)", () => {
    const rows = sortRows([s(1, "Your order #123 has shipped", 2), s(3, "Your order #456 has shipped", 1), s(1, "Your order #123 has shipped", 1)], CATS);
    expect(rows.map((r) => [r.key, r.threadIds, r.suggested])).toEqual([
      ["1:2", [1], 2],
      ["3:1", [3, 1], 1],
    ]);
    // a row answered leaves alone: the same conversation's other suggestion stays
    expect(rowsLeft(rows, new Set(["1:2"])).map((r) => r.key)).toEqual(["3:1"]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
});

describe("To sort's acts", () => {
  it("Add files the suggestion as accepted, with an exact Undo that puts the row back", async () => {
    const { rpc, calls } = fake();
    const back = vi.fn();
    const [row] = sortRows([s(1, "Order #1", 2), s(3, "Order #2", 2)], CATS);
    expect(await addRow(rpc, row!, CATS[1]!, CATS[1]!, back)).toBe("filed");
    expect(calls).toEqual([["categories.addThreads", { categoryId: 2, threadIds: [1, 3], source: "suggestion" }]]);
    const shown = snack.current()!;
    expect(shown.text).toBe("2 added to Home");
    snack.undo(shown);
    await settle();
    expect(calls.at(-1)).toEqual(["categorize.undo", { batchId: 41 }]);
    expect(back).toHaveBeenCalledOnce();
  });

  it("another category than the one suggested is the user's own filing, and says no to the suggestion", async () => {
    const { rpc, calls } = fake();
    const [row] = sortRows([s(1, "Order", 2)], CATS);
    await addRow(rpc, row!, CATS[0]!, CATS[1]!, () => {});
    expect(calls).toEqual([
      ["categories.addThreads", { categoryId: 1, threadIds: [1], source: "picker" }],
      ["categorize.feedback", { threadId: 1, categoryId: 2, verdict: "reject" }],
    ]);
  });

  it("a no to the suggestion that fails after another category's filing keeps the filing's Undo, says so, and Add tries only the no again (Astra's review, 7)", async () => {
    let offline = true;
    const { rpc, calls } = fake((m) => offline && m === "categorize.feedback");
    const back = vi.fn();
    const [row] = sortRows([s(1, "Order", 2)], CATS);
    expect(await addRow(rpc, row!, CATS[0]!, CATS[1]!, back)).toBe("notRejected");
    const shown = snack.current()!;
    expect(shown).toMatchObject({ error: true, text: "Added to Bills, but Terno couldn’t save that it isn’t Home: Offline. Tap Add to try again." });
    expect(shown.undo).toBeDefined();
    offline = false;
    calls.length = 0;
    expect(await addRow(rpc, row!, CATS[0]!, CATS[1]!, back, true)).toBe("filed");
    expect(calls).toEqual([["categorize.feedback", { threadId: 1, categoryId: 2, verdict: "reject" }]]);
    snack.undo(shown);
    await settle();
    expect(calls.at(-1)).toEqual(["categorize.undo", { batchId: 41 }]);
    expect(back).toHaveBeenCalledOnce();
  });

  it("Not answers for every conversation a row stands for; a failure says so and keeps the row", async () => {
    const { rpc, calls } = fake();
    const [group, one] = sortRows([s(1, "Order #1", 2), s(2, "Bill", 1, "b@x.test"), s(3, "Order #2", 2)], CATS);
    expect(await rejectRow(rpc, group!)).toBe(true);
    expect(await rejectRow(rpc, one!)).toBe(true);
    expect(calls).toEqual([
      ["categorize.reject", { categoryId: 2, threadIds: [1, 3] }],
      ["categorize.feedback", { threadId: 2, categoryId: 1, verdict: "reject" }],
    ]);
    expect(await rejectRow(fake(() => true).rpc, one!)).toBe(false);
    expect(snack.current()).toMatchObject({ error: true, text: "Couldn’t save: Offline" });
  });

  it("Add All files each row into the category it shows; one Undo takes them all back", async () => {
    const { rpc, calls } = fake();
    const back = vi.fn();
    const rows = sortRows([s(1, "Order #1", 2), s(2, "Bill", 1, "b@x.test"), s(3, "Order #2", 2)], CATS);
    const { filed, notRejected } = await addAll(rpc, rows, (r) => (r.thread.id === 2 ? CATS[1]! : CATS[1]!), back);
    expect(filed).toHaveLength(2);
    expect(notRejected).toEqual([]);
    expect(calls.map((c) => c[0])).toEqual(["categories.addThreads", "categories.addThreads", "categorize.feedback"]);
    expect(snack.current()?.text).toBe("3 emails added to categories");
    snack.undo(snack.current()!);
    await settle();
    expect(calls.slice(-2)).toEqual([
      ["categorize.undo", { batchId: 41 }],
      ["categorize.undo", { batchId: 42 }],
    ]);
    expect(back).toHaveBeenCalledWith(filed);
  });

  it("a row that fails in Add All is given back; what was filed keeps its Undo", async () => {
    const { rpc } = fake((m, p) => m === "categories.addThreads" && p.categoryId === 1);
    const rows = sortRows([s(1, "Order", 2), s(2, "Bill", 1, "b@x.test")], CATS);
    const { filed } = await addAll(rpc, rows, (r) => CATS.find((c) => c.id === r.suggested)!, () => {});
    expect(filed.map((r) => r.thread.id)).toEqual([1]);
    expect(snack.current()).toMatchObject({ error: true, text: "Couldn’t add: Offline" });
    expect(snack.current()?.undo).toBeDefined();
  });

  it("Add All says the rows whose no to the suggestion wasn't saved, keeping the Undo (Astra's review, 7)", async () => {
    const { rpc } = fake((m) => m === "categorize.feedback");
    const rows = sortRows([s(1, "Order", 2), s(2, "Bill", 1, "b@x.test")], CATS);
    const { filed, notRejected } = await addAll(rpc, rows, () => CATS[0]!, () => {});
    expect(filed.map((r) => r.key)).toEqual(["1:2", "2:1"]);
    expect(notRejected.map((r) => r.key)).toEqual(["1:2"]);
    expect(snack.current()).toMatchObject({ error: true, text: "Added. For 1 email, Terno couldn’t save that it isn’t the category suggested: Offline. Tap Add on it to try again." });
    expect(snack.current()?.undo).toBeDefined();
  });
});
