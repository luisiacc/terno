// @vitest-environment jsdom
/** Plan 460 (Codex code review #4): a scheduled send's popover its owner opens (a menu's row chosen) reads the way it was
 * chosen: by Enter it's there at once, with the pointer it moves in. */
import type { ScheduledElsewhere, ScheduledInfo } from "@terno/core/rpc";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(async () => ({})), on: () => () => {}, connectionVersion: 1 } }));
// what the popovers hold is send-later.spec's; here only how they come in
vi.mock("./send-later-picker", () => ({ SendLaterPicker: () => null }));

const { ElsewherePopover, ScheduledPopover } = await import("./scheduled-popover");
const { installInputWay } = await import("~/lib/input-way");

const send = { draftId: 1, threadId: null, mode: "new", sendAt: Date.now() + 3_600_000, to: [], cancelling: false } as unknown as ScheduledInfo;
const other = { sendId: "s1", sendAt: Date.now() + 3_600_000, unlessReply: false, unsure: false } as unknown as ScheduledElsewhere;

async function moves(which: "scheduled" | "elsewhere", before: () => void): Promise<boolean> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const row = createRef<HTMLButtonElement>();
  act(() => root.render(<button ref={row}>row</button>));
  before();
  await act(async () =>
    root.render(
      <>
        <button ref={row}>row</button>
        {which === "scheduled" ? <ScheduledPopover s={send} align="start" open onOpenChange={() => {}} anchor={row} /> : <ElsewherePopover e={other} align="start" open onOpenChange={() => {}} anchor={row} />}
      </>,
    ),
  );
  const popup = document.querySelector(`[data-testid=${which}-popover]`);
  expect(popup).not.toBeNull();
  const animated = /\banimate-in\b/.test(popup!.className);
  act(() => root.unmount());
  host.remove();
  return animated;
}

const key = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
const press = () => window.dispatchEvent(new Event("pointerdown"));

it("chosen by Enter in the drafts strip's menu, each is there at once; chosen with the pointer, it moves in", async () => {
  installInputWay(window);
  for (const which of ["scheduled", "elsewhere"] as const) {
    expect(await moves(which, key)).toBe(false);
    expect(await moves(which, press)).toBe(true);
  }
});
