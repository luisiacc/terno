// @vitest-environment jsdom
/** Plan 297's Codex review: an appearance changed renders no What matters item (plan 324: the face is drawn in every design). */
import type { ThreadSummary } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {} } }));
const renders: Record<string, number> = {};
vi.mock("~/lib/render-probe", () => ({ renderProbe: (name: string) => void (renders[name] = (renders[name] ?? 0) + 1), regressions: {}, exposeForTests() {} }));
// the feed has room to draw its rows
vi.mock("@tanstack/react-virtual", async (original) => {
  const real = await original<typeof import("@tanstack/react-virtual")>();
  return { ...real, useVirtualizer: (options: Parameters<typeof real.useVirtualizer>[0]) => real.useVirtualizer({ ...options, observeElementRect: (_i, cb) => (cb({ width: 800, height: 800 }), () => {}), observeElementOffset: (_i, cb) => (cb(0, false), () => {}), scrollToFn: () => {} }) };
});

const { WhatMattersFeed } = await import("./feed");
const { useToday } = await import("~/state/today");
const { useList } = await import("~/state/list");
const { useAppearance } = await import("~/lib/appearance");

const thread: ThreadSummary = { id: 7, accountId: 1, subject: "Dinner on Friday?", snippet: "", lastDate: Date.now() - 3_600_000, fromName: "Maya Chen", fromEmail: "maya@example.com", messageCount: 1, unread: true, starred: false, hasAttachments: false, categoryIds: [] };

it("a font or a design changed renders no item, and the face stays in every design", async () => {
  useAppearance.setState({ design: "lumen", font: null });
  useList.setState({ items: [thread], index: new Map([[7, 0]]), loading: false });
  const entry = { id: "dated:1", thread, why: { kind: "dated" as const, text: "Reply to Maya", came: thread.lastDate, item: { id: 1, revision: 1, kind: "ask" as const, dueDay: "2026-11-27", timed: false, dated: false } } };
  useToday.setState({ rows: [{ id: "dated:1", threadId: 7, group: "waiting", entry }], answered: true, counts: { missed: 0, today: 0, waiting: 1, overdue: 0 }, comingUp: 0 });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<WhatMattersFeed />));
  const face = () => host.querySelector("[data-testid=wm-tile]")!.childElementCount;
  expect(face()).toBe(1);
  const before = renders.FeedItem ?? 0;
  expect(before).toBeGreaterThan(0);
  await act(async () => useAppearance.setState({ font: "system" as never }));
  expect(renders.FeedItem ?? 0).toBe(before);
  // macOS's rows are Mail's classic, and the feed keeps its faces there too (plan 324, the owner)
  await act(async () => useAppearance.setState({ design: "macos" }));
  expect(renders.FeedItem ?? 0).toBe(before);
  expect(face()).toBe(1);
  act(() => root.unmount());
  host.remove();
});
