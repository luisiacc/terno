// @vitest-environment jsdom
import type { Draft, ScheduledInfo, ScheduledSnapshot } from "@terno/core/rpc";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const calls: { method: string; params: unknown }[] = [];
  let handler: (method: string, params: unknown) => Promise<unknown> = async () => [];
  const client = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      return handler(method, params);
    },
    on: (event: string, l: (p: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(l);
      return () => listeners.get(event)!.delete(l);
    },
  };
  return {
    calls,
    setHandler: (fn: (method: string, params: unknown) => Promise<unknown>) => (handler = fn),
    client,
    emit: (event: string, payload: unknown) => listeners.get(event)?.forEach((l) => l(payload)),
  };
});
vi.mock("./use-shown", () => ({ useShown: () => true }));
vi.mock("../client-context", () => ({ useClient: () => h.client }));

const { composer } = await import("./composer");
const { useReaderDrafts } = await import("./reader-drafts");

let root: Root;
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  h.calls.length = 0;
  h.setHandler(async () => []);
});
afterEach(() => act(() => root.unmount()));

let latest: ReturnType<typeof useReaderDrafts>;
function Harness({ threadId, active, scheduledSnap }: { threadId: number; active: boolean; scheduledSnap?: ScheduledSnapshot }) {
  latest = useReaderDrafts(threadId, active, scheduledSnap);
  return null;
}

describe("plan 562: mobile reader drafts watch", () => {
  it("requests drafts.list with { threadId }, keeps drafts + threadsChanged([threadId]) subscriptions, and refreshes on composer touch and scheduled cancel", async () => {
    const dOld = { id: 1, threadId: 7, updatedAt: 100 } as Draft;
    const dNew = { id: 2, threadId: 7, updatedAt: 200 } as Draft;
    h.setHandler(async () => [dOld, dNew]);

    const schedSnap: ScheduledSnapshot = { items: [{ draftId: 10, threadId: 7, sendAt: 1000 } as ScheduledInfo], failed: [] };
    await act(async () => root.render(createElement(Harness, { threadId: 7, active: true, scheduledSnap: schedSnap })));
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

    // Real composer close/send bumps composer.touched and re-queries with { threadId }.
    await act(async () => composer.sent({ session: {} as never, write: { end: () => {} } as never } as never));
    await settle();
    expect(h.calls).toHaveLength(4);
    expect(h.calls[3]).toEqual({ method: "drafts.list", params: { threadId: 7 } });

    // Cancelling a scheduled send changes heldBackKey(scheduledSnap) (plan 449) and re-queries with { threadId }.
    await act(async () => root.render(createElement(Harness, { threadId: 7, active: true, scheduledSnap: { items: [], failed: [] } })));
    await settle();
    expect(h.calls).toHaveLength(5);
    expect(h.calls[4]).toEqual({ method: "drafts.list", params: { threadId: 7 } });
  });

  it("switches threads cleanly while a prior request is in flight and updates threadsChanged subscription (Codex review #7)", async () => {
    let resolveSeven!: (drafts: Draft[]) => void;
    const d7 = { id: 70, threadId: 7, updatedAt: 100 } as Draft;
    const d8 = { id: 80, threadId: 8, updatedAt: 200 } as Draft;
    h.setHandler(async (_method, params) => {
      const { threadId } = params as { threadId: number };
      if (threadId === 7) return new Promise<Draft[]>((r) => (resolveSeven = r));
      return [d8];
    });

    await act(async () => root.render(createElement(Harness, { threadId: 7, active: true })));
    expect(h.calls).toEqual([{ method: "drafts.list", params: { threadId: 7 } }]);
    expect(latest.draftsRead).toBe(false);

    // Switch to thread 8 before thread 7's request resolves.
    await act(async () => root.render(createElement(Harness, { threadId: 8, active: true })));
    await settle();
    expect(h.calls).toEqual([
      { method: "drafts.list", params: { threadId: 7 } },
      { method: "drafts.list", params: { threadId: 8 } },
    ]);
    expect(latest.draftsRead).toBe(true);
    expect(latest.drafts.map((d) => d.id)).toEqual([80]);

    // Late answer from thread 7 must not overwrite thread 8's drafts.
    await act(async () => resolveSeven([d7]));
    await settle();
    expect(latest.drafts.map((d) => d.id)).toEqual([80]);

    // Old thread 7's "changed" event must NOT refresh thread 8; thread 8's "changed" event MUST refresh thread 8.
    h.emit("changed", { threadIds: [7] });
    await settle();
    expect(h.calls).toHaveLength(2);

    h.emit("changed", { threadIds: [8] });
    await settle();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2]).toEqual({ method: "drafts.list", params: { threadId: 8 } });
  });

  it("asks nothing when inactive (preview or invalid threadId)", async () => {
    await act(async () => root.render(createElement(Harness, { threadId: 7, active: false })));
    await settle();
    expect(h.calls).toEqual([]);
    expect(latest.draftsRead).toBe(false);
    expect(latest.drafts).toEqual([]);
  });
});
