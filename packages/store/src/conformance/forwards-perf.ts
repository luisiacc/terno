import { FORWARD_DELAY_MS, type FilterRule } from "@terno/core";
import { expect } from "vitest";
import type { ForwardBacklog } from "../forwards";
import type { MailStore } from "../mail-store";
import { msg, withAccounts } from "./fixtures";
import { expectMailbox, type WorkloadMailbox } from "./perf";

/**
 * Plan 116 at 50k+ threads, the same workload on both stores: a category
 * that forwards and a filter that forwards, 2,000 live messages arriving in
 * slices of 200 (half of them filed into the category), and what the queue
 * reads while hundreds of forwards wait. What a slice's planning costs
 * follows the slice, never the mailbox; the queue's reads follow their page.
 */
export async function measureForwards(o: WorkloadMailbox): Promise<void> {
  const { store, accountId } = o;
  await expectMailbox(o, { filters: 0 });
  expect(await store.forwards.waitingCount()).toBe(0);
  const cat = await store.categories.create("Facturas reenviadas", "amber");
  await store.forwards.setCategory(cat.id, { addresses: [{ name: "Ana", email: "ana@books.test" }], enabled: true }, o.now);
  const fileRule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "factura" }], actions: [{ type: "addCategory", categoryId: cat.id }] };
  await store.filters.save({ name: "Facturas", enabled: true, source: "manual", rule: fileRule }, o.now);
  const forwardRule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "recibo" }], actions: [{ type: "forward", to: [{ name: "Luis", email: "luis@books.test" }] }] };
  await store.filters.save({ name: "Recibos", enabled: true, source: "manual", rule: forwardRule }, o.now);

  const plans: number[] = [];
  let made = 0;
  for (let slice = 0; slice < 10; slice++) {
    const at = o.now + 1000 + slice;
    const batch = Array.from({ length: 200 }, (_, i) => msg({ accountId, subject: i % 2 ? `Tu factura ${slice}-${i}` : i % 5 ? `Hola ${slice}-${i}` : `Tu recibo ${slice}-${i}`, date: at - 60_000 }));
    const r = await store.sync.ingest(batch, { applyFilters: true, now: at, classifier: null, forwardEligible: true });
    const start = performance.now();
    made += (await store.forwards.plan({ messageIds: r.inserted, threadIds: r.touched, agentFiles: false, now: at })).length;
    plans.push(performance.now() - start);
  }
  expect(made).toBeGreaterThanOrEqual(1000);
  const reads: number[] = [];
  const due = o.now + 1000 + FORWARD_DELAY_MS + 20;
  for (let i = 0; i < 40; i++) {
    const start = performance.now();
    await store.forwards.work(due, 50);
    await store.forwards.list(due, 200);
    await store.forwards.holds(due);
    await store.forwards.nextDue();
    await store.forwards.waitingCount();
    reads.push(performance.now() - start);
  }
  const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
  o.log(`plan(200 live) p95 ${p95(plans).toFixed(2)} ms · the queue's reads p95 ${p95(reads).toFixed(2)} ms (${made} forwards waiting)`);
  expect(p95(plans)).toBeLessThanOrEqual(15 * o.budget);
  expect(p95(reads)).toBeLessThanOrEqual(10 * o.budget);
}

/**
 * Plan 321's code review (A15): a take-over's count and plan at 50k eligible marks (two accounts, half the conversations
 * filed into a forwarding category after they came, so every gate is the backlog's own) a page at a time: each page is
 * one transaction bounded by its marks, never by how many there are, so it fits a slice of the backend's slicer
 * (BULK_SLICE.targetMs, 15 ms) and the caller yields between pages.
 */
export async function measureForwardBacklog(store: MailStore, o: { now: number; budget: number; sliceMs: number; log: (line: string) => void; /** the thread's CPU time (ms), where the store can say: what blocks the loop, without the machine's other load */ cpu?: () => number }): Promise<void> {
  const [gmail, imap] = await withAccounts(store, 2);
  const cat = await store.categories.create("Facturas reenviadas", "amber");
  await store.forwards.setCategory(cat.id, { addresses: [{ name: "Ana", email: "ana@books.test" }], enabled: true }, o.now - 4 * 86_400_000);
  const MARKS = 50_000;
  for (let start = 0; start < MARKS; start += 1000) {
    const at = o.now - 3 * 3_600_000 + start;
    const batch = Array.from({ length: 1000 }, (_, i) => msg({ accountId: (start + i) % 2 ? imap! : gmail!, subject: `Factura ${start + i}`, date: at - 60_000, receivedAt: at + i }));
    const r = await store.sync.ingest(batch, { applyFilters: false, now: at, classifier: null, forwardEligible: true });
    // every other conversation filed later by a person: past plan 116's live-only gates, the backlog's to count
    const filed = r.touched.filter((_, i) => i % 2 === 0);
    await store.categories.add({ categoryId: cat.id, threadIds: filed, addedBy: "user", now: o.now });
  }
  // the newest mark (a move's boundary, the question's cache key): a seek, never a walk over the marks
  const lastMarks: number[] = [];
  for (let i = 0; i < 20; i++) {
    const start = (o.cpu ?? (() => performance.now()))();
    expect(await store.forwards.lastMark()).toBeGreaterThan(0);
    lastMarks.push((o.cpu ?? (() => performance.now()))() - start);
  }
  const run = async (plan: boolean) => {
    const pages: number[] = [];
    let messages = 0;
    for (let after: number | null = 0; after !== null; ) {
      const clock = o.cpu ?? (() => performance.now());
      const start = clock();
      const page: ForwardBacklog = await store.forwards.backlog({ accountId: gmail!, from: 0, to: o.now + 1, now: o.now + 1000, plan, after });
      pages.push(clock() - start);
      messages += page.messages;
      after = page.next;
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    return { pages, messages };
  };
  const count = await run(false);
  const planned = await run(true);
  const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;
  const max = (xs: number[]) => Math.max(...xs);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  o.log(`backlog at ${MARKS} marks: ${count.pages.length} pages; count p95 ${p95(count.pages).toFixed(2)} ms, max ${max(count.pages).toFixed(2)} ms, whole ${sum(count.pages).toFixed(1)} ms; plan p95 ${p95(planned.pages).toFixed(2)} ms, max ${max(planned.pages).toFixed(2)} ms, whole ${sum(planned.pages).toFixed(1)} ms (${planned.messages} planned); lastMark p95 ${p95(lastMarks).toFixed(3)} ms`);
  expect(count.messages).toBeGreaterThan(5_000);
  expect(planned.messages).toBe(count.messages);
  expect(p95(count.pages)).toBeLessThanOrEqual(o.sliceMs * o.budget);
  expect(p95(planned.pages)).toBeLessThanOrEqual(o.sliceMs * o.budget);
  // one page never runs past two slices, whatever collected meanwhile
  expect(max([...count.pages, ...planned.pages])).toBeLessThanOrEqual(2 * o.sliceMs * o.budget);
  // the final review's A15: a page reads its own marks, never every mark (the whole count was ~4× this when each page
  // walked all 50k), and the newest mark is a seek (it was ~5 ms)
  expect(sum(count.pages)).toBeLessThanOrEqual(6 * o.sliceMs * o.budget);
  expect(p95(lastMarks)).toBeLessThanOrEqual(1 * o.budget);
}
