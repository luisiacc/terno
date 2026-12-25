// @vitest-environment jsdom
import type { Draft } from "@terno/core/rpc";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const calls: { method: string; params: unknown }[] = [];
  let reply: Draft[] = [];
  const client = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      return Promise.resolve(reply);
    },
    on: (event: string, l: (p: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(l);
      return () => listeners.get(event)!.delete(l);
    },
  };
  return {
    calls,
    setReply: (next: Draft[]) => (reply = next),
    client,
    emit: (event: string, payload: unknown) => listeners.get(event)?.forEach((l) => l(payload)),
  };
});
vi.mock("./use-shown", () => ({ useShown: () => true }));
vi.mock("../client-context", () => ({ useClient: () => h.client }));

const { useReaderDrafts } = await import("./reader-drafts");

let root: Root;
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  h.calls.length = 0;
  h.setReply([]);
});
afterEach(() => act(() => root.unmount()));

let latest: ReturnType<typeof useReaderDrafts>;
function Harness({ threadId, active, again }: { threadId: number; active: boolean; again: number }) {
  latest = useReaderDrafts(threadId, active, again);
  return null;
}

describe("plan 562: mobile reader drafts watch", () => {
  it("requests drafts.list with { threadId } and keeps both drafts and threadsChanged([threadId]) subscriptions", async () => {
    const dOld = { id: 1, threadId: 7, updatedAt: 100 } as Draft;
    const dNew = { id: 2, threadId: 7, updatedAt: 200 } as Draft;
    h.setReply([dOld, dNew]);

    await act(async () => root.render(createElement(Harness, { threadId: 7, active: true, again: 0 })));
    await settle();
    expect(h.calls).toEqual([{ method: "drafts.list", params: { threadId: 7 } }]);
    expect(latest.draftsRead).toBe(true);
    expect(latest.drafts.map((d) => d.id)).toEqual([2, 1]);

    // Unrelated thread change does not re-query.
    h.emit("changed", { threadIds: [99] });
    await settle();
    expect(h.calls).toHaveLength(1);

    // Change on this thread (send or deleted/orphaned source message) re-queries with { threadId }.
    h.emit("changed", { threadIds: [7] });
    await settle();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]).toEqual({ method: "drafts.list", params: { threadId: 7 } });

    // Drafts event re-queries with { threadId }.
    h.emit("drafts", { reason: "scheduled" });
    await settle();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2]).toEqual({ method: "drafts.list", params: { threadId: 7 } });

    // `again` (composer close or scheduled cancel) re-queries with { threadId }.
    await act(async () => root.render(createElement(Harness, { threadId: 7, active: true, again: 1 })));
    await settle();
    expect(h.calls).toHaveLength(4);
    expect(h.calls[3]).toEqual({ method: "drafts.list", params: { threadId: 7 } });
  });

  it("asks nothing when inactive (preview or invalid threadId)", async () => {
    await act(async () => root.render(createElement(Harness, { threadId: 7, active: false, again: 0 })));
    await settle();
    expect(h.calls).toEqual([]);
    expect(latest.draftsRead).toBe(false);
    expect(latest.drafts).toEqual([]);
  });
});
