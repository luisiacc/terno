// @vitest-environment jsdom
/** Plan 446 (ask446-r02): a task's progress keeps one Stop, so a Stop with the keys keeps them as its steps come. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const rpc = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("~/rpc/connection", () => ({ client: { call: (method: string) => (rpc.calls.push(method), Promise.resolve({})), on: () => () => {} } }));
const { Running } = await import("./ask-page");
const { useAsk } = await import("~/lib/ask");

it("a focused Stop stays the one with the keys when the task's first step arrives, and its steps done stay as a trail", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const base = { requestId: "r1", question: "write to Caleb Reed saying the invoice is paid", text: "", chunks: [], older: null, searchingOlder: false };
  await act(async () => useAsk.setState({ running: base }));
  await act(async () => root.render(<Running />));
  const stop = host.querySelector<HTMLButtonElement>("[data-testid=ask-stop]")!;
  stop.focus();
  await act(async () => useAsk.setState({ running: { ...base, step: { phase: "understanding", words: null } } }));
  await act(async () => useAsk.setState({ running: { ...base, step: { phase: "writing", words: null }, done: [{ phase: "understanding", words: null }] } }));
  // the same button, still focused: Return on it stops (it was swapped, and Return reached nothing)
  expect(host.querySelectorAll("[data-testid=ask-stop]")).toHaveLength(1);
  expect(host.querySelector("[data-testid=ask-stop]")).toBe(stop);
  expect(document.activeElement).toBe(stop);
  expect([...host.querySelectorAll("[data-testid=ask-step-done]")].map((p) => p.textContent?.trim())).toEqual(["Understanding your request"]);
  expect(host.querySelector("[data-testid=ask-looking]")!.textContent).toContain("Writing your draft…");
  await act(async () => stop.click());
  expect(rpc.calls).toContain("ai.cancel");
  await act(async () => root.unmount());
  host.remove();
});
