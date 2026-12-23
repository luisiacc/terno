// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";

let motion = 75;
const heard = new Set<() => void>();
vi.mock("~/lib/appearance", () => ({ motionMs: () => motion, useAppearance: { subscribe: (f: () => void) => (heard.add(f), () => heard.delete(f)) } }));
const { finishMoves, setupMove } = await import("./setup-motion");

/** Plan 306: setup's moves play on the picture's own parts (never a picture of it whole), and leave nothing behind. (Where
 * things land, and that what doesn't move stays the same pixels, is e2e's: jsdom lays nothing out.) */
interface Played {
  el: HTMLElement;
  id: string;
  cancelled: boolean;
  finish: () => void;
}
let played: Played[];

/** a setup picture in Split: the list, its rows and the reader */
function picture() {
  document.body.innerHTML = `
    <div id="scope">
      <section data-setup-morph="list"><div data-setup-morph="rows"><div data-thread-id="1" id="thread-1"></div></div></section>
      <section data-setup-morph="reader"><input type="radio" name="kept" checked></section>
    </div>`;
  return document.getElementById("scope")!;
}
const ghosts = () => [...document.querySelectorAll<HTMLElement>("[data-setup-ghost]")];
const toList = () => document.querySelector("[data-setup-morph=reader]:not([data-setup-ghost])")?.remove();
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  heard.clear();
  motion = 75;
  played = [];
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.classList.remove("motion-paused");
  HTMLElement.prototype.animate = function (this: HTMLElement, _frames: unknown, options: KeyframeAnimationOptions) {
    let done!: () => void;
    let fail!: (e: Error) => void;
    const finished = new Promise<void>((r, j) => ([done, fail] = [r, j]));
    const one: Played = { el: this, id: options.id!, cancelled: false, finish: done };
    played.push(one);
    return { id: options.id, finished, cancel: () => ((one.cancelled = true), fail(new Error("cancelled"))) } as unknown as Animation;
  } as typeof HTMLElement.prototype.animate;
});

test("motion off, reduced (data-motion off) or paused, no picture, or one not shown (the narrow window's hidden panel): the choice applies at once, nothing plays", () => {
  for (const off of [() => (motion = 0), () => (document.documentElement.dataset.motion = "off"), () => document.documentElement.classList.add("motion-paused")]) {
    const scope = picture();
    off();
    const update = vi.fn();
    setupMove(scope, "layout", update);
    expect(update).toHaveBeenCalledOnce();
    motion = 75;
    document.documentElement.removeAttribute("data-motion");
    document.documentElement.classList.remove("motion-paused");
  }
  const update = vi.fn();
  setupMove(null, "layout", update);
  const hidden = picture();
  hidden.checkVisibility = () => false;
  setupMove(hidden, "layout", update);
  expect(update).toHaveBeenCalledTimes(2);
  expect(played).toEqual([]);
  expect(ghosts()).toEqual([]);
});

test("layout: the choice is in at once; the old panes are still copies (inert, unsaid, no ids or field names), gone with the move", async () => {
  const scope = picture();
  setupMove(scope, "layout", toList);
  expect(ghosts().map((g) => g.dataset.setupMorph)).toEqual(["reader", "list"]);
  for (const g of ghosts()) {
    expect(g.getAttribute("aria-hidden")).toBe("true");
    expect(g.inert).toBe(true);
    expect(g.querySelector("[id], [name]")).toBeNull();
  }
  expect(document.querySelectorAll("#thread-1")).toHaveLength(1);
  expect(new Set(played.map((p) => p.id))).toEqual(new Set(["setup-layout"]));
  for (const p of played) p.finish();
  await settle();
  expect(ghosts()).toEqual([]);
});

test("the pane that comes plays, never the copy of the one that goes", () => {
  const scope = picture();
  setupMove(scope, "layout", () => {});
  const reader = played.filter((p) => p.el.dataset.setupMorph === "reader");
  expect(reader.map((p) => "setupGhost" in p.el.dataset)).toEqual([true, false]);
});

test("a second choice meanwhile takes over the picture's own parts; the first's copies fade to their end, and are never copied or moved by the second", async () => {
  const scope = picture();
  setupMove(scope, "layout", () => {});
  const first = [...played];
  const own = (p: Played) => !p.el.closest("[data-setup-ghost]");
  setupMove(scope, "layout", () => {});
  const second = played.slice(first.length);
  expect(first.map((p) => p.cancelled)).toEqual(first.map(own));
  expect(ghosts()).toHaveLength(4);
  expect(ghosts().some((g) => g.querySelector("[data-setup-ghost]"))).toBe(false);
  for (const p of first) p.finish();
  await settle();
  expect(ghosts()).toHaveLength(2);
  expect(second.some((p) => p.cancelled)).toBe(false);
  for (const p of second) p.finish();
  await settle();
  expect(ghosts()).toEqual([]);
});

test("new lines leave a layout's move under way to finish", () => {
  const scope = picture();
  setupMove(scope, "layout", () => {});
  setupMove(scope, "lines", () => {});
  expect(played.some((p) => p.cancelled)).toBe(false);
  // and a layout chosen after ends both
  const before = [...played];
  setupMove(scope, "layout", () => {});
  expect(before.filter((p) => !p.el.closest("[data-setup-ghost]")).every((p) => p.cancelled)).toBe(true);
});

/** the played ones can be ended from outside too */
function finishable() {
  const native = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = function (this: HTMLElement, ...args: Parameters<typeof native>) {
    const a = native.apply(this, args);
    a.finish = played.at(-1)!.finish;
    return a;
  } as typeof native;
}

test("a move says whether it played to its end; finishMoves ends all of it, copies too, and says whether there was anything (plan 543)", async () => {
  const scope = picture();
  finishable();
  expect(finishMoves(scope)).toBe(false);
  const ended = setupMove(scope, "layout", toList);
  expect(ghosts()).toHaveLength(2);
  expect(finishMoves(scope)).toBe(true);
  await settle();
  expect(await ended).toBe(true);
  expect(ghosts()).toEqual([]);
  expect(finishMoves(scope)).toBe(false);
  motion = 0;
  expect(await setupMove(picture(), "layout", toList)).toBe(false);
});

test("motion turned off or the window resized halfway: all of it is at its end, and nothing listens on (Codex, plan 543)", async () => {
  finishable();
  for (const stop of [() => ((motion = 0), heard.forEach((f) => f())), () => window.dispatchEvent(new Event("resize"))]) {
    motion = 75;
    const ended = setupMove(picture(), "layout", toList);
    expect(heard.size).toBe(1);
    heard.forEach((f) => f());
    await settle();
    expect(ghosts()).toHaveLength(2);
    stop();
    expect(await ended).toBe(true);
    await settle();
    expect(ghosts()).toEqual([]);
    expect(heard.size).toBe(0);
  }
});
