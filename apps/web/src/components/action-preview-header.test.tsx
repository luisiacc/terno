// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useActionPreview } from "~/lib/action-preview";
import { useApp } from "~/state/app";
import { ActionRule } from "./action-preview-header";

vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(() => new Promise(() => {})), on: vi.fn(() => () => {}), onAttach: vi.fn(() => () => {}) } }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
});
const q = (id: string) => document.querySelector(`[data-testid="${id}"]`);

it("plan 505: AI hidden on another device takes away what asks for another check, never the way on without one", async () => {
  const settings = (hideAi: boolean) => ({ hideAi, ai: { provider: "fake", model: "demo", local: true, keys: {} } }) as never;
  useApp.setState({ settings: settings(false), accounts: [] });
  const preview = { plan: { summary: "Archive the receipts", conditions: [{ field: "subject", op: "contains", value: "receipt" }], action: { type: "applyAction", action: { type: "archive" } } }, count: 3, skipped: 0, skippedTicked: 0, skippedIncluded: false, leftOut: 0, unchecked: 4, hidden: false, forwards: false, keep: { kind: "hidden" }, keepConditions: [] };
  useActionPreview.setState({ preview, checking: false, checkError: { kind: "network", message: "x" } } as never);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<ActionRule variant="list" />));
  expect([q("action-check-retry"), q("action-check-more"), q("action-check-skip")].map((e) => e !== null)).toEqual([true, true, true]);
  await act(async () => useApp.setState({ settings: settings(true) }));
  expect([q("action-check-retry"), q("action-check-more"), q("action-check-skip")].map((e) => e !== null)).toEqual([false, false, true]);
});
