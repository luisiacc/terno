import { expect } from "vitest";
import { msg } from "./fixtures";
import { expectMailbox, type WorkloadMailbox } from "./perf";

/**
 * Plan 434 at 50k+ threads, the same workload on both stores: the composer's one look for a file the user sent the
 * asker, with 20,000 sent messages in the way (look-alike addresses, files on most, recipient lists of 150 and lists too long to read),
 * for someone written to often and for someone never written to (the whole window walked). And what a frame sees: the
 * longest the event loop is held meanwhile.
 */
export async function measureSentFiles(o: WorkloadMailbox, limits: { foundMs: number; nowhereMs: number; stallMs: number }): Promise<void> {
  const { store, accountId } = o;
  await expectMailbox(o, {});
  const seedStart = performance.now();
  const me = { name: "Me", email: "me@perf.test" };
  const ana = { name: "Ana", email: "ana@acme.test" };
  const crowd = Array.from({ length: 1200 }, (_, i) => ({ name: "", email: `crowd${i}@acme.test` }));
  const near = Array.from({ length: 150 }, (_, i) => ({ name: `Person ${i}`, email: `near${i}.ana@acme.test` }));
  for (let slice = 0; slice < 20; slice++) {
    await store.sync.ingest(Array.from({ length: 1000 }, (_, i) => msg({
      accountId, from: me, isSent: true, inInbox: false, hasAttachments: i % 4 !== 0, subject: `Look-alike ${slice}-${i}`, date: o.now - 60_000 * (slice * 1000 + i),
      // their files known (no bytes), so every one is read and its lists parsed, as real mail's are
      ...(i % 4 !== 0 ? { attachments: [{ filename: `Look-alike ${i}.pdf`, mime: "application/pdf", size: 1024 }] } : {}),
      to: [{ name: "X", email: "x.ana@acme.test" }],
      // one in fifty goes to a list too long to read; one in ten to 150 people, read whole (Codex code review: parsing costs)
      ...(i % 50 === 0 ? { cc: crowd } : i % 10 === 5 ? { cc: near } : {}),
    })), { applyFilters: false, now: o.now, classifier: null });
  }
  // Ana: thirty messages with a file each, among the newest and scattered through the window
  await store.sync.ingest(Array.from({ length: 30 }, (_, i) => msg({ accountId, from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, subject: `For Ana ${i}`, providerMsgId: `ana-${i}`, rfcMessageId: `ana-${i}@perf.test`, date: o.now - 60_000 * (i * 150) - 30_000, attachments: [{ filename: `Proposal ${i}.pdf`, mime: "application/pdf", size: 3, bytes: new Uint8Array([1, 2, 3]) }] })), { applyFilters: false, now: o.now, classifier: null });
  await store.sync.ingest([
    msg({ accountId, from: ana, to: [me], providerMsgId: "ana-asks", rfcMessageId: "ana-asks@perf.test", inReplyTo: "ana-0@perf.test", references: ["ana-0@perf.test"], subject: "For Ana 0", bodyText: "Could you send me the proposal again?", date: o.now }),
    msg({ accountId, from: { name: "Nobody", email: "nobody@acme.test" }, to: [me], providerMsgId: "nobody-asks", bodyText: "Can you resend it?", date: o.now }),
  ], { applyFilters: false, now: o.now, classifier: null });
  const snapshot = await store.debug.snapshot();
  const asks = (id: string) => snapshot.messages.find((m) => m.providerMsgId === id)!;
  const ana0 = asks("ana-asks"), nobody = asks("nobody-asks");
  o.log(`20,000 sent messages and Ana's 30 written in ${(performance.now() - seedStart).toFixed(0)} ms`);

  const timed = async (n: number, work: () => Promise<unknown>) => {
    const times: number[] = [];
    for (let i = 0; i < n; i++) {
      const start = performance.now();
      await work();
      times.push(performance.now() - start);
    }
    return [...times].sort((a, b) => a - b)[Math.ceil(n * 0.95) - 1]!;
  };
  const found = await timed(20, async () => {
    const sent = await store.attachments.sentFiles({ accountId, replyTo: ana0.id, threadId: ana0.threadId, limit: 50 });
    // within the window on every store (IndexedDB looks further)
    expect(sent.length).toBeGreaterThanOrEqual(20);
    expect(sent[0]!.files[0]!.filename).toBe("Proposal 0.pdf");
  });
  const nowhere = await timed(20, async () => {
    expect(await store.attachments.sentFiles({ accountId, replyTo: nobody.id, threadId: nobody.threadId, limit: 50 })).toEqual([]);
  });
  let last = performance.now(), worst = 0, ticking = true;
  const tick = () => {
    const at = performance.now();
    worst = Math.max(worst, at - last);
    last = at;
    if (ticking) setTimeout(tick, 0);
  };
  setTimeout(tick, 0);
  await store.attachments.sentFiles({ accountId, replyTo: nobody.id, threadId: nobody.threadId, limit: 50 });
  await store.attachments.sentFiles({ accountId, replyTo: ana0.id, threadId: ana0.threadId, limit: 50 });
  ticking = false;
  o.log(`p95: sentFiles for someone written to ${found.toFixed(2)} ms, for someone never written to (the whole window) ${nowhere.toFixed(2)} ms; longest hold ${worst.toFixed(1)} ms`);
  expect(found).toBeLessThanOrEqual(limits.foundMs * o.budget);
  expect(nowhere).toBeLessThanOrEqual(limits.nowhereMs * o.budget);
  expect(worst).toBeLessThanOrEqual(limits.stallMs * o.budget);
}
