// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 425: a screen out of sight (or a list not chosen, a menu closed) asks nothing on an event; back in sight, one ask.
 * Its first ask and a refresh ask whatever the focus (Codex review, 4 and 5).
 */
const h = vi.hoisted(() => {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const asked: string[] = [];
  /** while set, a list's answers wait here until the test lets them go */
  const held: { on: boolean; go: (() => void)[] } = { on: false, go: [] };
  const client = {
    call: (method: string) => {
      asked.push(method);
      if (held.on && method === "threads.list") return new Promise((answer) => held.go.push(() => answer({ items: [{ id: 1 }], nextCursor: null })));
      return Promise.resolve(method === "threads.list" ? { items: [{ id: 1 }], nextCursor: null } : { n: asked.length });
    },
    on: (event: string, l: (p: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(l);
      return () => listeners.get(event)!.delete(l);
    },
  };
  return { shown: true, asked, held, client, emit: (event: string, payload: unknown) => listeners.get(event)?.forEach((l) => l(payload)) };
});
vi.mock("./use-shown", () => ({ useShown: () => h.shown }));
vi.mock("../client-context", () => ({ useClient: () => h.client }));

const { useRpc } = await import("./use-rpc");
const { usePaged } = await import("./use-paged");

let root: Root;
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
const CHANGED = { threadIds: [], views: true };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  h.asked.length = 0;
  h.shown = true;
  h.held.on = false;
  h.held.go.length = 0;
});
afterEach(() => act(() => root.unmount()));

function Watching({ active }: { active: boolean }) {
  useRpc("counts.get", {}, ["counts"], 0, false, active);
  return null;
}
const SOURCE = { list: { view: "inbox" as const } };
function Listing({ active }: { active: boolean }) {
  usePaged(SOURCE, false, active);
  return null;
}

describe("reads out of sight (plan 425)", () => {
  it("a watch: asked once at mount even while closed, then not on events until it's open, then once", async () => {
    await act(async () => root.render(createElement(Watching, { active: false })));
    await settle();
    expect(h.asked).toEqual(["counts.get"]);
    h.emit("counts", {});
    h.emit("counts", {});
    await settle();
    expect(h.asked).toHaveLength(1);
    await act(async () => root.render(createElement(Watching, { active: true })));
    await settle();
    expect(h.asked).toHaveLength(2);
    h.emit("counts", {});
    await settle();
    expect(h.asked).toHaveLength(3);
  });

  it("a watch whose screen goes out of front waits for it", async () => {
    await act(async () => root.render(createElement(Watching, { active: true })));
    await settle();
    h.shown = false;
    await act(async () => root.render(createElement(Watching, { active: true })));
    h.emit("counts", {});
    await settle();
    expect(h.asked).toHaveLength(1);
    h.shown = true;
    await act(async () => root.render(createElement(Watching, { active: true })));
    await settle();
    expect(h.asked).toHaveLength(2);
  });

  it("a list not chosen notes changes; chosen again, one ask", async () => {
    await act(async () => root.render(createElement(Listing, { active: true })));
    await settle();
    expect(h.asked).toEqual(["threads.list"]);
    await act(async () => root.render(createElement(Listing, { active: false })));
    h.emit("changed", CHANGED);
    h.emit("changed", CHANGED);
    await settle();
    expect(h.asked).toHaveLength(1);
    await act(async () => root.render(createElement(Listing, { active: true })));
    await settle();
    expect(h.asked).toHaveLength(2);
    h.emit("changed", CHANGED);
    await settle();
    expect(h.asked).toHaveLength(3);
  });

  it("a list made out of sight: a change while its first page is asked waits until it's chosen (code review, 5)", async () => {
    h.held.on = true;
    await act(async () => root.render(createElement(Listing, { active: false })));
    expect(h.asked).toEqual(["threads.list"]);
    h.emit("changed", CHANGED);
    await act(async () => h.held.go.shift()!());
    await settle();
    expect(h.asked).toHaveLength(1);
    h.held.on = false;
    await act(async () => root.render(createElement(Listing, { active: true })));
    await settle();
    expect(h.asked).toHaveLength(2);
  });
});
