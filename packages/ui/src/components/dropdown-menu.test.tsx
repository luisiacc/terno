// @vitest-environment jsdom
/** Plan 460: a dropdown (or its submenu) the keyboard opens is there at once; the pointer's still animates. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "./dropdown-menu";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <DropdownMenu>
        <DropdownMenuTrigger data-testid="more">More</DropdownMenuTrigger>
        <DropdownMenuContent data-testid="menu">
          <DropdownMenuItem>Reply</DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-testid="later">Later</DropdownMenuSubTrigger>
            <DropdownMenuSubContent data-testid="presets">
              <DropdownMenuItem>Tomorrow</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
    cleanup = null;
  };
  return host.querySelector<HTMLElement>("[data-testid=more]")!;
}

const moves = (id: string) => {
  const el = document.querySelector(`[data-testid=${id}]`);
  expect(el).not.toBeNull();
  return /\banimate-in\b/.test(el!.className);
};
/** what Enter or Space on a button makes: a click with no pointer detail */
const keyClick = () => new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 });
const pointerClick = () => new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 });

it("a pointer's click opens it moving; Enter's click opens it still", async () => {
  const pointer = await render();
  await act(async () => void pointer.dispatchEvent(pointerClick()));
  expect(moves("menu")).toBe(true);
  cleanup?.();
  const key = await render();
  await act(async () => void key.dispatchEvent(keyClick()));
  expect(moves("menu")).toBe(false);
});

it("Enter on a submenu's row opens it still, though a pointer opened the menu", async () => {
  const trigger = await render();
  await act(async () => void trigger.dispatchEvent(pointerClick()));
  const later = document.querySelector<HTMLElement>("[data-testid=later]")!;
  await act(async () => later.focus());
  await act(async () => void later.dispatchEvent(keyClick()));
  expect(moves("presets")).toBe(false);
});

it("a caller that opens it itself says how, over what its root heard", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <DropdownMenu open>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent still data-testid="menu">
          <DropdownMenuItem>Reply</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  expect(moves("menu")).toBe(false);
});
