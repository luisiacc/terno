// @vitest-environment jsdom
/** Plan 444: a context menu opened by the pointer says so through the feedback channel; one opened for the keyboard doesn't. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { quietly, setUiFeedback } from "../lib/ui-feedback";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "./context-menu";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const heard = vi.fn();
const onOpenChange = vi.fn();
let cleanup: (() => void) | null = null;
beforeEach(() => {
  heard.mockReset();
  onOpenChange.mockReset();
  setUiFeedback(heard);
});
afterEach(() => {
  cleanup?.();
  setUiFeedback(null);
});

async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ContextMenu onOpenChange={onOpenChange}>
        <ContextMenuTrigger data-testid="area">Ana · Lunch</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem>Archive</ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger data-testid="move">Move to</ContextMenuSubTrigger>
            <ContextMenuSubContent data-testid="folders">
              <ContextMenuItem>Receipts</ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host.querySelector<HTMLElement>("[data-testid=area]")!;
}

const rightClick = () => new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 2 });

it("a right-click that opens the menu sends `menu` once, and the caller still hears the change", async () => {
  const area = await render();
  await act(async () => void area.dispatchEvent(rightClick()));
  expect(heard).toHaveBeenCalledExactlyOnceWith("menu");
  expect(onOpenChange).toHaveBeenCalledWith(true, expect.objectContaining({ reason: "trigger-press" }));
});

it("⇧F10's dispatched right-click, marked quiet, opens it silently", async () => {
  const area = await render();
  await act(async () => void area.dispatchEvent(quietly(rightClick())));
  expect(onOpenChange).toHaveBeenCalledWith(true, expect.anything());
  expect(heard).not.toHaveBeenCalled();
});

/** Plan 460: the menu's panel carries the enter/exit animation, or not */
const moves = (el: Element | null) => el !== null && /\banimate-in\b/.test(el.className);
const panel = () => document.querySelector("[data-slot=context-menu-content]:not([data-testid=folders])");

it("plan 460: a right-click's menu animates; ⇧F10's opens at once", async () => {
  const area = await render();
  await act(async () => void area.dispatchEvent(rightClick()));
  expect(moves(panel())).toBe(true);
  cleanup?.();
  const again = await render();
  await act(async () => void again.dispatchEvent(quietly(rightClick())));
  expect(panel()).not.toBeNull();
  expect(moves(panel())).toBe(false);
});

it("plan 460: a submenu opened by → is still, whatever opened the menu", async () => {
  const area = await render();
  await act(async () => void area.dispatchEvent(rightClick()));
  const move = document.querySelector<HTMLElement>("[data-testid=move]")!;
  await act(async () => move.focus());
  await act(async () => void move.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
  const folders = document.querySelector("[data-testid=folders]");
  expect(folders).not.toBeNull();
  expect(moves(folders)).toBe(false);
  expect(moves(panel())).toBe(true);
});

it("plan 460: Enter on a submenu's row (a click with no pointer detail) opens it still too", async () => {
  const area = await render();
  await act(async () => void area.dispatchEvent(rightClick()));
  const move = document.querySelector<HTMLElement>("[data-testid=move]")!;
  await act(async () => move.focus());
  await act(async () => void move.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })));
  expect(moves(document.querySelector("[data-testid=folders]"))).toBe(false);
});
