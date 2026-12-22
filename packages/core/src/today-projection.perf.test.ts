import { expect, it } from "vitest";
import { datedTiming, type DatedRow } from "./dated";
import { projectToday, type ProjectionFacts } from "./today-projection";

// plan 537: the count runs on every mailbox change, over the 1,000-item bound; its worst case is every mail asking two things
it("a thousand questions, two a mail: 500 rows, and the count within a few milliseconds", () => {
  const now = new Date(2026, 10, 18, 12).getTime();
  const rows = Array.from({ length: 1000 }, (_, i): DatedRow => {
    const mail = i >> 1;
    const arrivedAt = now - 3_600_000 - mail;
    const kind = i % 2 ? "ask" : "respond";
    return { id: i + 1, threadId: mail + 1, messageId: mail + 1, item: i % 2, kind, text: i % 2 ? `Answer Person ${mail} about which number to call` : `Answer Person ${mail} about meeting today`, quote: "q", senderKey: `p${mail}@x.test`, ...datedTiming({ kind, due: i % 2 ? null : "2026-11-18", time: null, arrivedAt })!, deferredUntil: null, arrivedAt, state: "open", closedReason: null, closedAt: null, fromScan: false, revision: 0, model: null, provider: null, createdAt: arrivedAt };
  });
  const facts: ProjectionFacts = { now, dated: rows, promises: [], waiting: [], reminders: [], live: () => true, zone: "UTC" };
  expect(projectToday(facts).rows).toHaveLength(500);
  expect(projectToday(facts, { count: true }).counts).toMatchObject({ today: 500, waiting: 0 });
  const times = Array.from({ length: 40 }, () => {
    const start = performance.now();
    projectToday(facts, { count: true });
    return performance.now() - start;
  }).sort((a, b) => a - b);
  expect(times[20]!, `median of ${times.map((t) => t.toFixed(1)).join(" ")} ms`).toBeLessThan(15);
});
