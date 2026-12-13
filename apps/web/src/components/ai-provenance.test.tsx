// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const error = vi.fn();
vi.mock("~/lib/snack", () => ({ snack: { error, success: vi.fn() } }));

const { AiCopyButton, AiProvenance } = await import("./ai-provenance");

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
afterEach(() => {
  act(() => root.render(null));
  vi.useRealTimers();
});
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

it("plan 161, pass 3: Copy says Copied in place, to a screen reader too, and goes back; a failure says what to do", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  act(() => root.render(<AiCopyButton text={() => "the words"} failed="Couldn't copy." testId="x-copy" />));
  const button = q("x-copy")!;
  expect(button.tagName.toLowerCase()).toBe("button");
  // the row's 28 px, BoardUI's secondary
  expect(button.className).toContain("h-7");
  expect(button.textContent).toContain("Copy");
  await act(async () => button.click());
  expect(writeText).toHaveBeenCalledWith("the words");
  expect(button.dataset.copied).toBe("true");
  // the word shown (the other holds the width, hidden from everyone)
  expect(button.querySelector(".grid > span:not([aria-hidden])")!.textContent).toBe("Copied");
  expect(q("x-copy-status")!.textContent).toBe("Copied");
  await act(async () => vi.advanceTimersByTime(1500));
  expect(button.dataset.copied).toBeUndefined();
  expect(q("x-copy-status")!.textContent).toBe("");
  writeText.mockRejectedValueOnce(new Error("denied"));
  await act(async () => button.click());
  expect(error).toHaveBeenCalledWith("Couldn't copy.");
  expect(button.dataset.copied).toBeUndefined();
});

it("plan 181: Copy as its glyph alone is named, the row's 28 px square, and says Copied in its name", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  act(() => root.render(<AiCopyButton iconOnly text={() => "the words"} failed="Couldn't copy." testId="x-copy" />));
  const button = q("x-copy")!;
  expect(button.getAttribute("aria-label")).toBe("Copy");
  expect(button.textContent).toBe("");
  expect(button.className).toContain("size-7");
  // its tooltip's trigger: the words it can't show
  expect(button.dataset.slot).toBe("tooltip-trigger");
  await act(async () => button.click());
  expect(writeText).toHaveBeenCalledWith("the words");
  expect(button.getAttribute("aria-label")).toBe("Copied");
  expect(q("x-copy-status")!.textContent).toBe("Copied");
  await act(async () => vi.advanceTimersByTime(1500));
  expect(button.getAttribute("aria-label")).toBe("Copy");
});

it("plan 442: the ⌘J strip's AI mark is a button named for what it opens, with no \"Written with AI\" on it or in it", async () => {
  act(() => root.render(<AiProvenance detail="Written by qwen3:8b on Ollama." testId="x-prov" data-status="edited"><p>In your voice with Liam</p><button type="button" data-testid="x-pencil">Edit</button></AiProvenance>));
  const trigger = q("x-prov")!;
  expect(trigger.tagName.toLowerCase()).toBe("button");
  expect(trigger.getAttribute("aria-label")).toBe("About this AI text");
  expect(trigger.title).toBe("About this AI text");
  expect(trigger.dataset.status).toBe("edited");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  // plan 447: what it shows is Terno's AI mark (Quadrant), decorative, never the sparkle it replaced
  const mark = trigger.querySelector("svg.icon")!;
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  expect([...mark.children].map((c) => c.getAttribute("data-part"))).toEqual(["quarter-start", "quarter-end", "dot"]);
  await act(async () => trigger.click());
  const popover = q("x-prov-popover")!;
  expect(popover.textContent).toBe("In your voice with LiamEditWritten by qwen3:8b on Ollama.");
  // it opens on itself: its first control, focused, showed a tooltip that lay over the AI mark once the title went
  await vi.waitFor(() => expect(document.activeElement).toBe(popover));
  expect(popover.textContent).not.toMatch(/Written with AI|Edited after AI/);
});

it("Esc with focus inside the popover closes it, and only it: the key never reaches what holds it (a reply's composer)", async () => {
  const outer = vi.fn();
  act(() => root.render(<div onKeyDown={(e) => outer(e.key)}><AiProvenance detail="qwen3:8b" testId="x-prov"><button type="button" data-testid="x-inside">Edit</button></AiProvenance></div>));
  await act(async () => q("x-prov")!.click());
  const inside = q("x-inside")!;
  inside.focus();
  await act(async () => { inside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(q("x-prov")!.getAttribute("aria-expanded")).toBe("false"));
  expect(outer).not.toHaveBeenCalled();
});
