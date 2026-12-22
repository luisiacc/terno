import { describe, expect, it } from "vitest";
import type { RpcLike } from "./rpc";
import { archiveNewsletter, archiveNewsletters, newsletterShown, notNewsletter, notNewsletterThreads, taskAct, taskMenu } from "./today-actions";

function fake(undoId: string | null = "u1") {
  const calls: [string, unknown][] = [];
  const rpc = { call: (method: string, params: unknown) => (calls.push([method, params]), Promise.resolve({ undoId, ok: true })), on: () => () => {} } as unknown as RpcLike;
  return { rpc, calls };
}

const item = { id: 30, revision: 2, kind: "event" as const, dueDay: "2026-11-12", timed: true, dated: true };
const NOW = new Date(2026, 10, 10, 9, 0).getTime();

describe("What matters' acts, on every host (plan 375)", () => {
  it("sends each kind through its own act at the revision drawn, and its Undo through its own", async () => {
    const { rpc, calls } = fake();
    const undoDated = await taskAct(rpc, { kind: "dated", item, when: null, due: null, dueAt: 0 }, "later", 1234);
    const undoPromise = await taskAct(rpc, { kind: "promise", id: 7, revision: 3, when: null, due: null, with: [{ source: "promise", id: 8, revision: 1 }] }, "dismiss");
    const undoWaiting = await taskAct(rpc, { kind: "waiting", threadId: 4, since: 100, message: 40, rev: 2, name: "Ana", noDay: true }, "dismiss");
    await undoDated!();
    await undoPromise!();
    await undoWaiting!();
    expect(calls).toEqual([
      ["dated.act", { id: 30, revision: 2, action: "later", until: 1234 }],
      ["followups.act", { id: 7, revision: 3, action: "dismiss", with: [{ source: "promise", id: 8, revision: 1 }] }],
      // plan 216: a waiting row's Remove
      ["today.waitingAct", { threadId: 4, since: 100, message: 40, rev: 2, action: "remove" }],
      ["dated.undo", { undoId: "u1" }],
      ["followups.undo", { undoId: "u1" }],
      ["today.waitingUndo", { undoId: "u1" }],
    ]);
  });

  it("plan 537: a mail's other questions its row shows are named with it", async () => {
    const { rpc, calls } = fake();
    await taskAct(rpc, { kind: "dated", item, when: null, due: null, dueAt: 0, with: [{ source: "dated", id: 31, revision: 4 }] }, "done");
    expect(calls).toEqual([["dated.act", { id: 30, revision: 2, action: "done", with: [{ source: "dated", id: 31, revision: 4 }] }]]);
  });

  it("no Undo when the act has none", async () => {
    expect(await taskAct(fake(null).rpc, { kind: "dated", item, when: null, due: null, dueAt: 0 }, "done")).toBeNull();
  });

  // Astra's review, 10: the phone's menu had no Open
  it("a row's menu: Open, Done, Later's choices when it has any, Remove; a row with no task, Open alone", () => {
    const menu = taskMenu({ kind: "promise", id: 7, revision: 3, when: null, due: null }, NOW);
    expect(menu.map((m) => m.id)).toEqual(["open", "done", "later", "remove"]);
    expect(menu[2]!.id === "later" && menu[2]!.choices.length).toBeGreaterThan(0);
    expect(taskMenu(null, NOW)).toEqual([{ id: "open" }]);
  });

  it("the newsletters' acts: Archive all with the threads' Undo; Not a newsletter's Undo lets back in only its own entries", async () => {
    const calls: [string, unknown][] = [];
    const answers: Record<string, unknown> = { "today.digestArchive": { undoId: 9, archived: 1 }, "today.notNewsletter": { added: [{ id: "a@1", email: "a@x.example", name: "A", at: 1 }], evicted: [] } };
    const rpc = { call: (m: string, p: unknown) => (calls.push([m, p]), Promise.resolve(answers[m] ?? {})), on: () => () => {} } as unknown as RpcLike;
    const letter = { threadId: 5, messageId: 50, lastDate: 1, messageCount: 2, from: "A", fromEmail: "a@x.example", subject: "S", line: null };
    const { archived, undo } = await archiveNewsletters(rpc, [letter]);
    await undo!();
    const again = await notNewsletter(rpc, [{ email: "a@x.example", name: "A" }]);
    await again!();
    expect(archived).toBe(1);
    expect(calls).toEqual([
      ["today.digestArchive", { items: [{ threadId: 5, lastDate: 1, messageCount: 2, fromEmail: "a@x.example" }] }],
      ["threads.undo", { undoId: 9 }],
      ["today.notNewsletter", { senders: [{ email: "a@x.example", name: "A" }] }],
      ["today.notNewslettersUndo", { remove: [{ email: "a@x.example", id: "a@1" }], restore: [] }],
    ]);
  });

  it("plan 466: one newsletter's Archive is the conversation's, with its Undo", async () => {
    const { rpc, calls } = fake("u7");
    const undo = await archiveNewsletter(rpc, 5);
    await undo!();
    expect(calls).toEqual([
      ["threads.act", { threadIds: [5], action: "archive" }],
      ["threads.undo", { undoId: "u7" }],
    ]);
    expect(await archiveNewsletter(fake(null).rpc, 5)).toBeNull();
  });

  it("plan 466 (plan 312's rule): one archived here stays off while it's out of the Inbox, and is back once it's in again", () => {
    const here = new Set([5]);
    expect(newsletterShown(5, new Set(), here)).toBe(false);
    // an Undo, or an Archive that failed: in the Inbox, so listed
    expect(newsletterShown(5, new Set([5]), here)).toBe(true);
    // archived elsewhere: listed, muted (plan 145)
    expect(newsletterShown(6, new Set(), here)).toBe(true);
  });

  it("Not a newsletter's Undo puts back the sender the cap dropped (Astra's review of plan 419, 5)", async () => {
    const calls: [string, unknown][] = [];
    const added = [{ id: "n@2", email: "n@x.example", name: "", at: 2 }];
    const evicted = [{ id: "o@1", email: "old@x.example", name: "Old", at: 1 }];
    const rpc = { call: (m: string, p: unknown) => (calls.push([m, p]), Promise.resolve(m === "today.notNewsletterThreads" ? { added, evicted } : { restored: 1 })), on: () => () => {} } as unknown as RpcLike;
    const r = await notNewsletterThreads(rpc, [7]);
    await r!.undo();
    expect(r!.sender).toBe("n@x.example");
    expect(calls).toEqual([
      ["today.notNewsletterThreads", { threadIds: [7] }],
      ["today.notNewslettersUndo", { remove: [{ email: "n@x.example", id: "n@2" }], restore: evicted }],
    ]);
  });
});
