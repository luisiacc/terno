import { buildAskSearch, type AskPlanQuery } from "@terno/core";
import { expect } from "vitest";
import { ASK_MAX_CHARS, ASK_MESSAGES_MAX, type AskTurnWrite } from "../ask";
import { msg } from "./fixtures";
import { expectMailbox, type WorkloadMailbox } from "./perf";

/**
 * Plan 141 at 50k+ threads, the same workload on both stores: three queries and their passages, including a term in an
 * old message of a 5,000-message thread and one in a captured body's tail, and a word that's nowhere. What it costs
 * follows what the question found, never the mailbox. History: reading the 100 rows, and the insert with its prune.
 */
export async function measureAsk(o: WorkloadMailbox, limits: { totalMs: number; passagesMs: number; stallMs: number | null; settled?: () => Promise<unknown>; /** plan 369: every match read; default 6× a question's */ allMs?: number }): Promise<void> {
  const { store, accountId } = o;
  await expectMailbox(o, {});
  const now = o.now;
  const seedStart = performance.now();
  const chain = (i: number) => ({ subject: "The long one", providerMsgId: `ask-${i}`, rfcMessageId: `ask-${i}@perf.test`, inReplyTo: i ? `ask-${i - 1}@perf.test` : null, references: i ? [`ask-${i - 1}@perf.test`] : [], date: now - 86_400_000 * 400 + i * 1000 });
  // in one commit: a thread's facts are worked out once, and this is the read's fixture, not ingest's gate
  const seeded = await store.sync.ingest(Array.from({ length: 5000 }, (_, at) => msg({ accountId, ...chain(at), bodyText: at === 40 ? "The zzlease clause says it renews on 1 March." : "Sounds good, thanks." })), { applyFilters: false, now, classifier: null });
  const threadIdOf = async (id: number) => (await store.followups.source(id))!.threadId;
  const long = await threadIdOf(seeded.inserted[0]!);
  const tail = `${"plenty of filler words here ".repeat(4000)}The zzdoor code is 4921.`;
  const house = await store.sync.ingest([msg({ accountId, subject: "House notes", providerMsgId: "ask-captured", bodyText: tail, date: now - 86_400_000 * 30 })], { applyFilters: false, now, classifier: null });
  const captured = await threadIdOf(house.inserted[0]!);
  // plan 453: 600 long notices from one template, each code past its first thousands of characters
  const notice = (i: number) => msg({ accountId, subject: `zzship order ${i}`, providerMsgId: `ask-ship-${i}`, from: { name: "Shop", email: "orders@shop.perf.test" }, date: now - 86_400_000 * 10 - i * 1000, bodyText: `Shop\n\nUnsubscribe https://shop.perf.test/u?id=${i}\n\n${"Explore fast delivery items. Local | 80.9% in 6 days. See more items. ".repeat(80)} The tracking number is GFUS0108${String(7700000000 + i)}. Order ID: PO-${i}. Office: 725 Example Ave, Santa Monica, CA 90401.` });
  await store.sync.ingest(Array.from({ length: 600 }, (_, i) => notice(i)), { applyFilters: false, now, classifier: null });
  // a body with no space in 300,000 characters, its code at the end: cut where it stands, in linear time (Codex review);
  // its words are short, as search splits them, so it costs no other query its scan
  const unbrokenMail = await store.sync.ingest([msg({ accountId, subject: "zzunbroken", providerMsgId: "ask-unbroken", bodyText: `${"ab-".repeat(100_000)}\nTracking number: GFUS1234567890.`, date: now - 86_400_000 * 20 })], { applyFilters: false, now, classifier: null });
  const unbroken = await threadIdOf(unbrokenMail.inserted[0]!);
  o.log(`a 5,000-message thread, a captured body and 600 notices written in ${(performance.now() - seedStart).toFixed(0)} ms`);

  await limits.settled?.();
  const search = (plan: AskPlanQuery) => buildAskSearch(plan, now)!;
  const page = (plan: AskPlanQuery) => store.threads.search({ search: search(plan), limit: 40 });
  const timed = async (n: number, work: () => Promise<unknown>) => {
    const times: number[] = [];
    for (let i = 0; i < n; i++) {
      const start = performance.now();
      await work();
      times.push(performance.now() - start);
    }
    return [...times].sort((a, b) => a - b)[Math.ceil(n * 0.95) - 1]!;
  };

  const question = async (plans: AskPlanQuery[]) => {
    const pages = await Promise.all(plans.map(page));
    const threadIds = [...new Set(pages.flatMap((p) => p.items.map((t) => t.id)))];
    return store.ask.passages({ threadIds, queries: plans.map(search), maxMessages: ASK_MESSAGES_MAX, maxChars: ASK_MAX_CHARS });
  };

  // plan 369: a question that needs every match: 400 threads a query, and up to 600 shorter passages within 120k tokens
  const every = async (plans: AskPlanQuery[]) => {
    const pages = await Promise.all(plans.map((plan) => store.threads.search({ search: search(plan), limit: 400 })));
    const threadIds = [...new Set(pages.flatMap((p) => p.items.map((t) => t.id)))];
    return store.ask.passages({ threadIds, queries: plans.map(search), maxMessages: 600, maxChars: 384_000, reach: "all" });
  };

  const inOld = await question([{ terms: ["zzlease"] }]);
  expect(inOld.messages[0]!.text).toContain("renews on 1 March");
  expect(inOld.messages[0]!.threadId).toBe(long);
  const inTail = await question([{ terms: ["zzdoor code"] }]);
  expect(inTail.messages[0]!.threadId).toBe(captured);
  expect(inTail.messages[0]!.text).toContain("4921");

  // what a found thread costs, whatever the search underneath it took
  const longPage = await page({ terms: ["zzlease"] });
  const passagesOnly = await timed(5, () => store.ask.passages({ threadIds: longPage.items.map((t) => t.id), queries: [search({ terms: ["zzlease"] })], maxMessages: ASK_MESSAGES_MAX, maxChars: ASK_MAX_CHARS }));
  const capturedPage = await page({ terms: ["zzdoor code"] });
  const passagesCaptured = await timed(5, () => store.ask.passages({ threadIds: capturedPage.items.map((t) => t.id), queries: [search({ terms: ["zzdoor code"] })], maxMessages: ASK_MESSAGES_MAX, maxChars: ASK_MAX_CHARS }));
  const typical = await timed(5, () => question([{ terms: ["hola"] }, { terms: [], anyOf: [["hola", "factura"]] }, { terms: ["factura"], after: "2026-01-01" }]));
  const oldMessage = await timed(5, () => question([{ terms: ["zzlease"] }]));
  const inBody = await timed(5, () => question([{ terms: ["zzdoor code"] }]));
  const nowhere = await timed(5, () => question([{ terms: ["qqqnosuchword"] }]));
  const allBroad = await timed(3, () => every([{ terms: ["hola"] }, { terms: [], anyOf: [["hola", "factura"]] }, { terms: ["factura"], after: "2026-01-01" }]));
  // a word in thousands of messages: the reading stops at 600, or sooner at its characters
  const wide = await every([{ terms: ["thanks"] }]);
  expect(wide.messages.length).toBeGreaterThan(500);
  expect(wide.messages.length).toBeLessThanOrEqual(600);
  const allLong = await timed(3, () => every([{ terms: ["thanks"] }]));
  // plan 453: every one of 600 long notices, each read for its code
  const find = { words: ["tracking number"], kind: "code" as const };
  const notices = async () => {
    const pages = await store.threads.search({ search: search({ terms: ["zzship"] }), limit: 600 });
    return store.ask.passages({ threadIds: pages.items.map((t) => t.id), queries: [search({ terms: ["zzship"] })], maxMessages: 600, maxChars: 384_000, reach: "all", find });
  };
  const shipped = await notices();
  expect(shipped.messages).toHaveLength(600);
  for (const m of shipped.messages) expect(m.text).toMatch(/GFUS0108\d{10}/);
  const allNotices = await timed(3, notices);
  const inUnbroken = await store.ask.passages({ threadIds: [unbroken], queries: [search({ terms: ["zzunbroken"] })], maxMessages: 30, maxChars: ASK_MAX_CHARS, find });
  expect(inUnbroken.messages[0]!.text).toContain("GFUS1234567890");

  const write = (i: number): AskTurnWrite => ({ conversationId: null, kind: "question", question: `q${i}`, answer: "a".repeat(2000), status: "answered", sources: [], queries: [{ terms: ["x"] }], checks: { unlinked: false, unsupported: [] }, accountIds: [accountId], model: "m", provider: "p", promptVersion: 1, now: now + i, clearGeneration: store.ask.history.clearGeneration() });
  let n = 0;
  for (; n < 100; n++) await store.ask.history.add(write(n));
  const addPruned = await timed(10, () => store.ask.history.add(write(n++)));
  const readList = await timed(10, () => store.ask.history.list());
  expect(await store.ask.history.list()).toHaveLength(100);
  o.log(`Ask: three queries and passages ${typical.toFixed(1)} ms; a word in the 41st of 5,000 messages ${oldMessage.toFixed(1)} ms; in a captured body's tail ${inBody.toFixed(1)} ms; nowhere ${nowhere.toFixed(1)} ms; history read ${readList.toFixed(2)} ms, add with its prune ${addPruned.toFixed(2)} ms`);
  o.log(`Ask: passages alone: the long thread ${passagesOnly.toFixed(1)} ms, a captured tail ${passagesCaptured.toFixed(1)} ms`);
  o.log(`Ask: every match (plan 369): three broad queries ${allBroad.toFixed(1)} ms; a word in thousands of messages ${allLong.toFixed(1)} ms; 600 long notices read for their code (plan 453) ${allNotices.toFixed(1)} ms`);
  const allMs = limits.allMs ?? 6 * limits.totalMs;
  expect(allBroad).toBeLessThanOrEqual(allMs * o.budget);
  expect(allLong).toBeLessThanOrEqual(allMs * o.budget);
  expect(allNotices).toBeLessThanOrEqual(allMs * o.budget);
  expect(passagesOnly).toBeLessThanOrEqual(limits.passagesMs * o.budget);
  expect(passagesCaptured).toBeLessThanOrEqual(limits.passagesMs * o.budget);
  expect(typical).toBeLessThanOrEqual(limits.totalMs * o.budget);
  expect(oldMessage).toBeLessThanOrEqual(limits.totalMs * o.budget);
  expect(inBody).toBeLessThanOrEqual(limits.totalMs * o.budget);
  expect(nowhere).toBeLessThanOrEqual(limits.totalMs * o.budget);
  expect(readList).toBeLessThanOrEqual(5 * o.budget);
  if (limits.stallMs !== null) {
    // what a frame sees: the longest the event loop was held while a whole question was read
    let last = performance.now();
    let worst = 0;
    let ticking = true;
    const tick = () => {
      const at = performance.now();
      worst = Math.max(worst, at - last);
      last = at;
      if (ticking) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    await question([{ terms: ["zzlease"] }]);
    // plan 369: and while every match of a broad word is read
    await every([{ terms: ["thanks"] }]);
    // plan 453 (Codex review): and while 600 long notices are read for their code, and a body with no space in it
    await notices();
    await store.ask.passages({ threadIds: [unbroken], queries: [search({ terms: ["zzunbroken"] })], maxMessages: 30, maxChars: ASK_MAX_CHARS, find });
    ticking = false;
    o.log(`Ask: the longest hold during a read of the long thread, of every match in it, of 600 notices and of an unbroken body ${worst.toFixed(1)} ms`);
    expect(worst).toBeLessThanOrEqual(limits.stallMs * o.budget);
  }
}
