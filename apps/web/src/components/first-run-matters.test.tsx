// @vitest-environment jsdom
/** Plan 501: setup's "What matters" is the feed's own rows and none of its stores: a press is the picture's, focus and a right-click nobody's. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { sampleMailbox } from "@terno/client/first-run-sample";
import { designById } from "@terno/ui/designs/index";

const call = vi.fn();
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {} } }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const { MattersPane } = await import("./first-run-matters");
const { useFeedRow, useToday } = await import("~/state/today");
const { getApp } = await import("~/state/app");

it("pressed, focused and right-clicked, its lines tell the picture and leave the feed's stores, the app and the backend alone", async () => {
  const now = Date.UTC(2026, 11, 18, 9);
  const { matters } = sampleMailbox(now);
  const onOpen = vi.fn();
  const onRest = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<MattersPane design={designById("atelier")} now={now} counts={matters.counts} rows={matters.rows} threads={matters.threads} automated={matters.automated.length} onOpen={onOpen} onRest={onRest} />));
  const before = [useFeedRow.getState(), useToday.getState(), getApp()];
  const lines = [...host.querySelectorAll<HTMLButtonElement>("[data-testid=wm-item-open]")];
  expect(lines).toHaveLength(4);
  for (const line of lines)
    await act(async () => {
      line.focus();
      line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      line.click();
    });
  expect(onOpen.mock.calls.map(([id]) => id)).toEqual(matters.rows.map((r) => r.threadId));
  expect(onRest).toHaveBeenCalledOnce();
  const after = [useFeedRow.getState(), useToday.getState(), getApp()];
  expect(after.map((s, i) => s === before[i])).toEqual([true, true, true]);
  expect(call).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
