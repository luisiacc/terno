// @vitest-environment jsdom
/** Plan 444: a context menu opened by the pointer says so through the feedback channel; one opened for the keyboard doesn't. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { quietly, setUiFeedback } from "../lib/ui-feedback";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./context-menu";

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
