// @vitest-environment jsdom
/** Plan 388: the task row's parts, as any place puts them together: the tick and Done are one act with one tick. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installInputWay } from "~/lib/input-way";
import { useApp } from "~/state/app";
import { TaskBody, TaskControls, TaskDone, TaskMenu, TaskRow, TaskText, TaskTick, type TaskRowState } from "./task-row";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

async function draw(props: { state?: TaskRowState; done: (via: "pointer" | "keyboard") => Promise<unknown> | void; untick?: (() => Promise<boolean>) | null }) {
  if (!root) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () =>
    root!.render(
      <ul>
        <TaskRow label="Pay the invoice" {...props}>
          <TaskTick />
          <TaskBody>
            <TaskText>Pay the invoice</TaskText>
            <TaskControls>
              <TaskDone shortcut="d" />
            </TaskControls>
          </TaskBody>
        </TaskRow>
      </ul>,
    ),
  );
}

const tick = () => document.querySelector<HTMLElement>("[data-testid=task-done]")!;
const doneButton = () => document.querySelector<HTMLButtonElement>("[data-testid=task-done-button]");
const ticked = () => tick().getAttribute("aria-checked");

describe("TaskRow", () => {
  it("Done beside ⋯ ticks the box at once and asks once, saying how it was pressed; named for its item, its key said", async () => {
    const done = vi.fn(() => new Promise(() => {}));
    await draw({ done });
    expect(doneButton()!.getAttribute("aria-label")).toBe("Done: Pay the invoice");
    expect(doneButton()!.getAttribute("aria-keyshortcuts")).toBe("d");
    await act(async () => void doneButton()!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(ticked()).toBe("true");
    expect(done).toHaveBeenCalledWith("pointer");
    // asked already: neither the tick nor Done asks again
    await act(async () => tick().click());
    await act(async () => doneButton()!.click());
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("Enter or Space on Done (no click count) is the keyboard's", async () => {
    const done = vi.fn(() => new Promise(() => {}));
    await draw({ done });
    await act(async () => doneButton()!.click());
    expect(done).toHaveBeenCalledWith("keyboard");
  });

  it("an act that didn't happen (false, or failing) unticks the box", async () => {
    let answer: (v: unknown) => void = () => {};
    await draw({ done: () => new Promise((r) => (answer = r)) });
    await act(async () => tick().click());
    expect(ticked()).toBe("true");
    await act(async () => answer(false));
    expect(ticked()).toBe("false");
    await draw({ done: () => Promise.reject(new Error("gone")) });
    await act(async () => tick().click());
    expect(ticked()).toBe("false");
  });

  it("done here: struck, no controls; the tick unticks through its Undo, or stays when nothing ran", async () => {
    let ran: (v: boolean) => void = () => {};
    const untick = vi.fn(() => new Promise<boolean>((r) => (ran = r)));
    await draw({ state: "done", done: vi.fn(), untick });
    expect(doneButton()).toBeNull();
    expect(document.querySelector("li span.line-through")).not.toBeNull();
    expect(ticked()).toBe("true");
    await act(async () => tick().click());
    expect([untick.mock.calls.length, ticked()]).toEqual([1, "false"]);
    await act(async () => ran(false));
    expect(ticked()).toBe("true");
  });

  it("a struck row with no Undo stays still", async () => {
    await draw({ state: "done", done: vi.fn(), untick: null });
    expect(tick().getAttribute("aria-readonly")).toBe("true");
  });

  it("Codex review: its ⋯ menu holds the mail's keys while open (⌘Z undoes nothing behind it), and lets them go with the row", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const row = (open: boolean) => (
      <ul>
        <TaskRow label="Pay the invoice" done={vi.fn()}>
          <TaskMenu testPrefix="t" span={{ before: null, limit: null }} open={open} acts={{ later: vi.fn(), hand: null, remove: vi.fn() }} />
        </TaskRow>
      </ul>
    );
    await act(async () => root!.render(row(false)));
    expect(useApp.getState().menuOpen).toBe(false);
    await act(async () => root!.render(row(true)));
    expect(useApp.getState().menuOpen).toBe(true);
    await act(async () => root!.render(row(false)));
    expect(useApp.getState().menuOpen).toBe(false);
    await act(async () => root!.render(row(true)));
    await act(async () => root!.render(<ul />));
    expect(useApp.getState().menuOpen).toBe(false);
  });

  it("plan 460: Pick a date chosen by Enter opens its picker at once; chosen by the pointer it moves in", async () => {
    installInputWay(window);
    const picker = async (how: (item: HTMLElement) => void) => {
      const host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () =>
        root!.render(
          <ul>
            <TaskRow label="Pay the invoice" done={vi.fn()}>
              <TaskMenu testPrefix="t" span={{ before: null, limit: null }} open acts={{ later: vi.fn(), hand: null, remove: vi.fn() }} />
            </TaskRow>
          </ul>,
        ),
      );
      const later = document.querySelector<HTMLElement>("[data-testid=t-menu-later]")!;
      await act(async () => later.focus());
      await act(async () => void later.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
      await act(async () => how(document.querySelector<HTMLElement>("[data-testid=t-menu-later-pick]")!));
      const custom = document.querySelector("[data-testid=t-later-custom]");
      expect(custom).not.toBeNull();
      const moves = /\banimate-in\b/.test(custom!.className);
      act(() => root?.unmount());
      root = null;
      document.body.innerHTML = "";
      return moves;
    };
    expect(
      await picker((item) => {
        item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        item.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
      }),
    ).toBe(false);
    expect(
      await picker((item) => {
        item.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        item.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      }),
    ).toBe(true);
  });

  it("a part outside a row says so", () => {
    const host = document.createElement("div");
    const r = createRoot(host);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => act(() => r.render(<TaskText>x</TaskText>))).toThrow("outside <TaskRow>");
    err.mockRestore();
  });
});
