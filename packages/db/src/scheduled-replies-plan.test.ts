import { expect, it, vi } from "vitest";
import { Db } from "./sqlite";
import { sqliteDriver } from "./index";
import { migrate } from "./migrations";
import { scheduledReplies } from "./scheduled";

/** Plan 435 (Codex code review #11): another device's look is by date alone, a range of messages_thread, never the whole thread */
it("a look by date alone seeks the thread's index by date; with a row mark it stays on the thread's index", () => {
  const db = new Db(sqliteDriver(), ":memory:");
  try {
    migrate(db);
    db.run("INSERT INTO accounts (id,kind,email,display_name,created_at) VALUES (1,'gmail','me@test.com','Me',0)");
    const seen: { sql: string; params: unknown[] }[] = [];
    const all = db.all.bind(db);
    vi.spyOn(db, "all").mockImplementation(((sql: string, ...params: unknown[]) => {
      seen.push({ sql, params });
      return all(sql, ...(params as never[]));
    }) as typeof db.all);
    const plan = (q: { sql: string; params: unknown[] }) => all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...(q.params as never[])).map((r) => r.detail).join(" ");
    scheduledReplies(db, { accountId: 1, threadId: 7, refs: [], after: 100 });
    scheduledReplies(db, { accountId: 1, threadId: 7, refs: [], after: 100, afterId: 5 });
    const [byDate, byMark] = seen.filter((q) => q.sql.includes("FROM messages INDEXED BY messages_thread"));
    expect(plan(byDate!)).toMatch(/messages_thread \(thread_id=\? AND date>\?\)/);
    expect(plan(byMark!)).toContain("messages_thread");
  } finally {
    db.close();
  }
});
