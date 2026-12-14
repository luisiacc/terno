// @vitest-environment jsdom
/** Plan 460: a popover its trigger opens from the keyboard is there at once; the pointer's still moves in. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

async function render(still?: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <Popover>
        <PopoverTrigger data-testid="when">When</PopoverTrigger>
        <PopoverContent still={still} data-testid="picker">
          Pick a date
        </PopoverContent>
      </Popover>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
    cleanup = null;
  };
  return host.querySelector<HTMLElement>("[data-testid=when]")!;
}

const moves = () => {
  const el = document.querySelector("[data-testid=picker]");
  expect(el).not.toBeNull();
  return /\banimate-in\b/.test(el!.className);
};
const click = (detail: number) => new MouseEvent("click", { bubbles: true, cancelable: true, detail });

it("a pointer's click opens it moving; Enter's click (no pointer detail) opens it still", async () => {
  const pointer = await render();
  await act(async () => void pointer.dispatchEvent(click(1)));
  expect(moves()).toBe(true);
  cleanup?.();
  const key = await render();
  await act(async () => void key.dispatchEvent(click(0)));
  expect(moves()).toBe(false);
});

it("a caller that says how it opened wins over what its root heard", async () => {
  const trigger = await render(true);
  await act(async () => void trigger.dispatchEvent(click(1)));
  expect(moves()).toBe(false);
});
