// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

const ITEMS = [
  { value: "system", label: "System (English)" },
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
];

describe("Select", () => {
  // Base UI mounted a closed select's items, which its typeahead matches, a timer after the trigger took focus: letters
  // typed before that timer (a fast typist, or a busy page) matched nothing and the choice was lost
  it("typing on the closed control applies the choice from the first key after focus", async () => {
    const onValueChange = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <Select value="system" onValueChange={onValueChange} items={ITEMS}>
          <SelectTrigger aria-label="Language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ITEMS.map((i) => (
              <SelectItem key={i.value} value={i.value}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>,
      ),
    );
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };
    const trigger = host.querySelector<HTMLElement>("[role=combobox]")!;
    // each its own task, as a browser delivers them, and no timers run in between
    act(() => trigger.focus());
    for (const key of "Esp") act(() => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    // "E" is English, "Es" Español
    expect(onValueChange.mock.calls.map((c) => c[0])).toEqual(["en", "es", "es"]);
  });

  // plan 460: its list opened from the keyboard is there at once; a pointer's still springs in
  it("opened by a key its list is still; by the pointer it moves", async () => {
    const open = async (how: (trigger: HTMLElement) => void | Promise<void>) => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      await act(async () =>
        root.render(
          <Select value="system" items={ITEMS}>
            <SelectTrigger aria-label="Language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent data-testid="list">
              {ITEMS.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>,
        ),
      );
      cleanup = () => {
        act(() => root.unmount());
        host.remove();
        cleanup = null;
      };
      const trigger = host.querySelector<HTMLElement>("[role=combobox]")!;
      act(() => trigger.focus());
      await act(async () => await how(trigger));
      // open, not only mounted (Base UI mounts a closed select's list on focus)
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      const list = document.querySelector("[data-testid=list]");
      expect(list).not.toBeNull();
      expect(list!.hasAttribute("data-open")).toBe(true);
      return /\banimate-in\b/.test(list!.className);
    };
    expect(await open((t) => void t.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })))).toBe(false);
    cleanup?.();
    expect(
      await open(async (t) => {
        t.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }));
        t.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, detail: 1 }));
        // (a mouse press opens it on the next frame)
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }),
    ).toBe(true);
  });
});
