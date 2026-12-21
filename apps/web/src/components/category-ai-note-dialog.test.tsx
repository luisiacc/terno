// @vitest-environment jsdom
import type { Category } from "@terno/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { CategoryAiNoteDialog } from "./category-ai-note-dialog";

vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn() } }));
vi.mock("~/lib/settings-place", () => ({ openSettings: vi.fn() }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));

const bills = (aiNote?: string): Category => ({ id: 7, name: "Bills", color: "amber", position: 0, autoApply: true, showInInbox: true, ...(aiNote && { aiNote }) });
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.mocked(client.call).mockReset();
});

async function show(category: Category, onOpenChange = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<CategoryAiNoteDialog category={category} open onOpenChange={onOpenChange} />));
  return { onOpenChange, rerender: (c: Category) => act(async () => root!.render(<CategoryAiNoteDialog category={c} open onOpenChange={onOpenChange} />)) };
}
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

function type(text: string) {
  const area = q("category-ai-note-text") as HTMLTextAreaElement;
  // React's own value setter, so its onChange sees the input
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

it("plan 319, Codex code review #8: a failed save is said inside the dialog, which stays open with the text", async () => {
  vi.mocked(client.call).mockRejectedValue(new Error("The category is gone."));
  const { onOpenChange } = await show(bills());
  await act(async () => type("Bills from my suppliers."));
  await act(async () => q("category-ai-note-save")!.click());
  const alert = q("category-ai-note-error")!;
  expect(alert.getAttribute("role")).toBe("alert");
  expect(alert.textContent).toContain("Couldn't save the note for Bills.");
  expect(alert.textContent).toContain("The category is gone.");
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect((q("category-ai-note-text") as HTMLTextAreaElement).value).toBe("Bills from my suppliers.");
});

it("plan 319, Codex code review #2: a note saved elsewhere meanwhile doesn't make the untouched text an edit", async () => {
  vi.mocked(client.call).mockResolvedValue(bills("B"));
  const { rerender } = await show(bills("A"));
  await rerender(bills("B"));
  expect((q("category-ai-note-save") as HTMLButtonElement).disabled).toBe(true);
  // the way to Settings saves nothing it wasn't given
  q("category-ai-note-settings")?.click();
  await act(async () => {});
  expect(client.call).not.toHaveBeenCalled();
});

it("plan 505: AI hidden on another device closes it; with something typed it stays, offering nothing, to save or drop it", async () => {
  const hide = (hideAi: boolean) => act(async () => useApp.setState({ settings: { hideAi, ai: { provider: "none", model: "", keys: {} } } as never }));
  await hide(false);
  const { onOpenChange } = await show(bills("A"));
  expect(q("category-ai-note-settings")).not.toBeNull();
  await hide(true);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  await act(async () => root!.unmount());
  await hide(false);
  const typed = await show(bills("A"));
  await act(async () => type("Bills from my suppliers."));
  await hide(true);
  expect(typed.onOpenChange).not.toHaveBeenCalled();
  expect((q("category-ai-note-text") as HTMLTextAreaElement).value).toBe("Bills from my suppliers.");
  expect((q("category-ai-note-save") as HTMLButtonElement).disabled).toBe(false);
  expect(q("category-ai-note-settings")).toBeNull();
  await hide(false);
});
