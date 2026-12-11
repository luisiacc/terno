import type { RpcLike } from "@terno/client/rpc";
import type { ThreadSummary } from "@terno/core";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ errors: [] as string[], shown: [] as string[] }));
vi.mock("./list-motion", () => ({ animateNextListChange: () => {} }));
vi.mock("./snack-store", () => ({ snack: { show: (text: string) => h.shown.push(text), error: (text: string) => h.errors.push(text), failedWithUndo: (text: string) => h.errors.push(text) } }));

const { actOn } = await import("./thread-menu");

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
