// @vitest-environment jsdom
/** Plan 284: how the frame's replayed right-click keeps what it was on. */
import { describe, expect, it } from "vitest";
import { isQuiet } from "@terno/ui/lib/ui-feedback";
import { menuOrigin, replayMenu } from "./menu-origin";

describe("menuOrigin", () => {
  it("is what a replayed right-click was on, else the event's own target", () => {
    document.body.innerHTML = `<div id="frame"></div><a id="link" href="https://x.example">x</a>`;
    const frame = document.getElementById("frame")!, link = document.getElementById("link")!;
    const seen: (Element | null)[] = [];
    document.addEventListener("contextmenu", (e) => seen.push(menuOrigin(e)));
    replayMenu(frame, link, 10, 20);
    frame.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(seen).toEqual([link, frame]);
  });
});

describe("replayMenu", () => {
  it("plan 444 (Codex code review #2): ⇧F10's replay is quiet, a right-click's isn't", () => {
    document.body.innerHTML = `<div id="frame"></div><a id="link" href="https://x.example">x</a>`;
    const frame = document.getElementById("frame")!, link = document.getElementById("link")!;
    const quiet: boolean[] = [];
    frame.addEventListener("contextmenu", (e) => quiet.push(isQuiet(e)));
    replayMenu(frame, link, 10, 20);
    replayMenu(frame, link, 10, 20, true);
    expect(quiet).toEqual([false, true]);
  });
});
