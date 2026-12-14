// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { installInputWay, openedByKey, useOpenedByKey } from "./input-way";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const key = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const press = () => window.dispatchEvent(new Event("pointerdown", { bubbles: true }));

describe("what opened a surface: a key or a pointer (plan 460)", () => {
  beforeAll(() => installInputWay(window));

  it("a key just now opened it; a pointer press after it didn't", () => {
    key("c");
    expect(openedByKey()).toBe(true);
    press();
    expect(openedByKey()).toBe(false);
    key("Enter");
    expect(openedByKey()).toBe(true);
  });

  it("a modifier alone (⌘ held for a click) isn't a key", () => {
    press();
    key("Meta");
    key("Shift");
    expect(openedByKey()).toBe(false);
  });

  it("a key in a mail's frame counts (its keys never reach the app's window); listening twice counts it once", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const inner = frame.contentWindow!;
    installInputWay(inner);
    installInputWay(inner);
    press();
    inner.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(openedByKey()).toBe(true);
    inner.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(openedByKey()).toBe(false);
    frame.remove();
  });

  it("a key long ago didn't open what arrives now (a notification, a mailto: link)", () => {
    key("e");
    expect(openedByKey(performance.now() + 5000)).toBe(false);
  });
});

describe("useOpenedByKey: read as it opens, kept through its close (plan 460)", () => {
  beforeAll(() => installInputWay(window));

  it("a key opens it still, and its close stays still though a click closed it; a click reopens it moving", async () => {
    let still: boolean | null = null;
    const Probe = ({ open }: { open: boolean }) => {
      still = useOpenedByKey(open);
      return null;
    };
    const root = createRoot(document.createElement("div"));
    const render = (open: boolean) => act(async () => root.render(<Probe open={open} />));
    press();
    await render(false);
    expect(still).toBe(false);
    key("h");
    await render(true);
    expect(still).toBe(true);
    // the pointer that closes it doesn't make its close move
    press();
    await render(false);
    expect(still).toBe(true);
    await render(true);
    expect(still).toBe(false);
    // a key while it's open doesn't change what opened it
    key("x");
    await render(true);
    expect(still).toBe(false);
    await act(async () => root.unmount());
  });
});
