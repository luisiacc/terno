import { rowMatchOf, type ThreadSummary } from "@terno/core";
import { describe, expect, it } from "vitest";
import { EXCERPT_ASK_MAX, EXCERPT_SETTLE_MS, excerptAsker } from "./excerpts";

/** a fake connection whose asks wait for the test, and a timer the test fires */
function rig(query = "invoice", shown?: (t: ThreadSummary) => readonly string[]) {
  const asks: { threadIds: number[]; answer: (texts: Record<number, string>) => void; fail: () => void }[] = [];
  const rpc = {
    call: (_m: string, p: { threadIds: number[] }) =>
      new Promise((answer, fail) =>
        asks.push({ threadIds: p.threadIds, answer: (texts) => answer({ excerpts: Object.entries(texts).map(([id, text]) => ({ threadId: Number(id), text })) }), fail: () => fail(new Error("no")) }),
      ),
  } as never;
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  const timer = { set: (run: () => void, ms: number) => (timers.set(++next, { run, ms }), next), clear: (h: unknown) => timers.delete(h as number) };
  const fire = () => {
    const all = [...timers.values()];
    timers.clear();
    for (const t of all) t.run();
  };
  const pushed: ReadonlyMap<number, string>[] = [];
  const asker = excerptAsker(rpc, query, rowMatchOf(query)!, (m) => pushed.push(m), { timer, ...(shown ? { shown } : {}) });
  return { asks, timers, fire, pushed, asker };
}
const row = (id: number, over: Partial<ThreadSummary> = {}) => ({ id, fromName: "Ana", subject: "Hello", snippet: "See you soon", ...over }) as ThreadSummary;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("excerptAsker (plans 158, 428)", () => {
  it("asks once the rows hold still, for the rows that don't explain themselves, never Spam or Trash", async () => {
    const r = rig();
    r.asker.want([row(1), row(2, { subject: "Invoice 42" }), row(3, { inSpam: true }), row(4, { inTrash: true }), row(5)]);
    expect(r.asks).toHaveLength(0);
    expect([...r.timers.values()][0]!.ms).toBe(EXCERPT_SETTLE_MS);
    r.fire();
    expect(r.asks.map((a) => a.threadIds)).toEqual([[1, 5]]);
    r.asks[0]!.answer({ 1: "The invoice is attached." });
    await settle();
    expect([...r.pushed.at(-1)!]).toEqual([[1, "The invoice is attached."]]);
  });

  it("a scroll's rows are asked once each; a new set before the window ends replaces the wanted ones", async () => {
    const r = rig();
    r.asker.want([row(1)]);
    r.asker.want([row(2)]);
    r.fire();
    expect(r.asks.map((a) => a.threadIds)).toEqual([[2]]);
    r.asks[0]!.answer({});
    await settle();
    r.asker.want([row(1), row(2)]);
    r.fire();
    expect(r.asks.map((a) => a.threadIds)).toEqual([[2], [1]]);
    r.asks[1]!.answer({});
    await settle();
    r.asker.want([row(1), row(2)]);
    expect(r.timers.size).toBe(0);
  });

  it("at most ten at a time, one ask at a time; a failure keeps the rows' lines and the rest are still asked", async () => {
    const r = rig();
    r.asker.want(Array.from({ length: 23 }, (_, i) => row(i + 1)));
    r.fire();
    expect(r.asks).toHaveLength(1);
    expect(r.asks[0]!.threadIds).toHaveLength(EXCERPT_ASK_MAX);
    r.asks[0]!.fail();
    await settle();
    expect(r.asks).toHaveLength(2);
    r.asks[1]!.answer({ 12: "an invoice" });
    await settle();
    expect(r.asks[2]!.threadIds).toEqual([21, 22, 23]);
    r.asks[2]!.answer({ 22: "the invoice" });
    await settle();
    expect([...r.pushed.at(-1)!.keys()]).toEqual([12, 22]);
  });

  it("stopped (another question): asks nothing more and drops what comes", async () => {
    const r = rig();
    r.asker.want([row(1)]);
    r.fire();
    r.asker.want([row(2)]);
    r.asker.stop();
    expect(r.timers.size).toBe(0);
    r.asks[0]!.answer({ 1: "invoice" });
    await settle();
    expect(r.pushed).toHaveLength(0);
    expect(r.asks).toHaveLength(1);
  });

  it("an ask ending while new rows settle waits for their window (plan 428's Codex review, 4)", async () => {
    const r = rig();
    r.asker.want(Array.from({ length: 12 }, (_, i) => row(i + 1)));
    r.fire();
    r.asker.want([row(30)]); // a scroll meanwhile
    r.asks[0]!.answer({});
    await settle();
    expect(r.asks).toHaveLength(1);
    r.fire();
    expect(r.asks.map((a) => a.threadIds)).toEqual([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [30]]);
  });

  it("one ask at a time: a scroll's batch waits for the ask in flight (Codex code review, 9)", async () => {
    const r = rig();
    r.asker.want([row(1)]);
    r.fire();
    r.asker.want([row(2)]);
    r.fire(); // its window ends while the first ask runs
    expect(r.asks).toHaveLength(1);
    r.asks[0]!.answer({});
    await settle();
    expect(r.asks.map((a) => a.threadIds)).toEqual([[1], [2]]);
  });

  it("what explains a row is what the app shows (plan 428's Codex review, 2)", () => {
    // the phone's sender line shows the address when there's no name
    const r = rig("ana", (t) => [t.fromName || t.fromEmail, t.subject]);
    r.asker.want([row(1, { fromName: "", fromEmail: "ana@example.com" } as Partial<ThreadSummary>)]);
    expect(r.timers.size).toBe(0);
    const desktop = rig("ana");
    desktop.asker.want([row(1, { fromName: "", fromEmail: "ana@example.com" } as Partial<ThreadSummary>)]);
    expect(desktop.timers.size).toBe(1);
  });
});
