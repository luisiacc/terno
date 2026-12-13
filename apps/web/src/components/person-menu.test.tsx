// @vitest-environment jsdom
/** Plan 444 (Codex code review #4): a person chip's own menu taps as a right-click opens it; ⇧F10's opens it quietly. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadDetail } from "@terno/core";
import { quietly, setUiFeedback } from "@terno/ui/lib/ui-feedback";
import { PersonMenu } from "./person-menu";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
// (read as the app's modules load)
vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} });
});

const heard = vi.fn();
let cleanup: (() => void) | null = null;
beforeEach(() => {
  heard.mockReset();
  setUiFeedback(heard);
});
afterEach(() => {
  cleanup?.();
  setUiFeedback(null);
});

async function chip() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const detail = { thread: { id: 1, accountId: 1 }, messages: [] } as unknown as ThreadDetail;
  await act(async () =>
    root.render(
      <PersonMenu person={{ name: "Ana Ruiz", email: "ana@example.com" } as never} detail={detail} offerReplyOnly={false}>
        Ana
      </PersonMenu>,
    ),
  );
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, el: host.querySelector<HTMLElement>("[data-testid=thread-person]")! };
}

const rightClick = () => new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });

it("a right-click opens it with the menu's tap", async () => {
  const { el } = await chip();
  await act(async () => void el.dispatchEvent(rightClick()));
  expect(document.querySelector("[data-testid=person-menu]")).not.toBeNull();
  expect(heard).toHaveBeenCalledExactlyOnceWith("menu");
});

it("⇧F10's dispatched right-click opens it without one", async () => {
  const { el } = await chip();
  await act(async () => void el.dispatchEvent(quietly(rightClick())));
  expect(document.querySelector("[data-testid=person-menu]")).not.toBeNull();
  expect(heard).not.toHaveBeenCalled();
});
