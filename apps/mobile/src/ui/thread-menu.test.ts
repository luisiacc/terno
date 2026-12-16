import type { RpcLike } from "@terno/client/rpc";
import type { ThreadSummary } from "@terno/core";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ errors: [] as string[], shown: [] as string[] }));
vi.mock("./list-motion", () => ({ animateNextListChange: () => {} }));
vi.mock("./snack-store", () => ({ snack: { show: (text: string) => h.shown.push(text), error: (text: string) => h.errors.push(text), failedWithUndo: (text: string) => h.errors.push(text) } }));

const { actOn, readerMore, threadMenu } = await import("./thread-menu");
const { takeReadAct } = await import("./read-acts");

const thread = { id: 7, accountId: 1, unread: false, starred: false, inInbox: true, inTrash: false, inSpam: false } as unknown as ThreadSummary;
const inbox = { view: "inbox", categoryId: null, reviewCategoryId: null, folder: null, query: "" } as const;
const rpcAnswering = (call: () => Promise<unknown>) => ({ call }) as unknown as RpcLike;

describe("the reader's acts say when they're done (plan 400, Astra's review, 14)", () => {
  it("Archive: its work is handed over as it begins and settles after the way back", async () => {
    const order: string[] = [];
    let work: Promise<unknown> | null = null;
    const left = () => order.push("left");
    actOn(thread, "archive", { client: rpcAnswering(async () => ({ undoId: 1 })), boot: null, place: inbox, list: null, left, running: (w) => (work = w) });
    expect(work).not.toBeNull();
    await work!.then(() => order.push("settled"));
    expect(order).toEqual(["left", "settled"]);
  });

  it("a failure keeps the conversation (no way back) and says why", async () => {
    let work: Promise<unknown> | null = null;
    const left = vi.fn();
    actOn(thread, "trash", { client: rpcAnswering(() => Promise.reject(new Error("offline"))), boot: null, place: inbox, list: null, left, running: (w) => (work = w) });
    await work;
    expect(left).not.toHaveBeenCalled();
    expect(h.errors.at(-1)).toContain("offline");
  });
});

describe("plan 419 §2: Not a newsletter, from the Newsletters pill", () => {
  it("only there; it names the sender the backend classified, with Undo", async () => {
    const calls: unknown[] = [];
    const client = { call: async (m: string, p: unknown) => (calls.push([m, p]), { added: [{ id: "e1", email: "news@x.example", name: "Field Notes", at: 1 }], evicted: [] }) } as unknown as RpcLike;
    expect(threadMenu(thread, { client, boot: null, place: inbox, list: null }).some((e) => e.key === "notNewsletter")).toBe(false);
    let work: Promise<unknown> | null = null;
    const entry = threadMenu(thread, { client, boot: null, place: { ...inbox, inboxPart: "newsletters" }, list: null, running: (w) => (work = w) }).find((e) => e.key === "notNewsletter")!;
    entry.onPress!();
    await work;
    expect(calls).toEqual([["today.notNewsletterThreads", { threadIds: [7] }]]);
    expect(h.shown.at(-1)).toBe("Field Notes is no longer in Newsletters");
  });

  it("the reader opened from Newsletters offers it under More (Astra's review, 4)", () => {
    const client = rpcAnswering(async () => ({}));
    const keys = (inboxPart?: "newsletters") => {
      const o = { client, boot: null, place: { ...inbox, ...(inboxPart ? { inboxPart } : {}) }, list: null };
      return readerMore(thread, o, threadMenu(thread, o, "place")).map((e) => e.key);
    };
    expect(keys("newsletters")).toContain("notNewsletter");
    expect(keys()).not.toContain("notNewsletter");
  });

  it("More opens with what the toolbar handed it (Move to, Forward: the owner, 2026-12-12)", () => {
    const o = { client: rpcAnswering(async () => ({})), boot: null, place: inbox, list: null };
    const lead = [{ key: "move", label: "Move to…" }, { key: "forward", label: "Forward" }];
    expect(readerMore(thread, o, threadMenu(thread, o, "place"), lead).map((e) => e.key).slice(0, 3)).toEqual(["move", "forward", "markUnread"]);
  });
});

describe("plan 477 §6: a row's read or unread act is noted for its dot", () => {
  const hold = { done: () => {}, end: () => {} };
  const list = { hide: () => hold, patch: () => hold } as unknown as import("@terno/client/paged").PagedThreads;
  it("from a list's row, its dot answers it; from the reader, the list comes back to it set (Codex's code review, 5)", () => {
    actOn(thread, "markUnread", { client: rpcAnswering(async () => ({ undoId: null })), boot: null, place: inbox, list });
    expect(takeReadAct(thread.id, true)).toBe(true);
    actOn(thread, "markUnread", { client: rpcAnswering(async () => ({ undoId: null })), boot: null, place: inbox, list: null });
    expect(takeReadAct(thread.id, true)).toBe(false);
  });
});
