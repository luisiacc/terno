// @vitest-environment jsdom
/**
 * A message the reader was sent to (the owner, 2026-11-19): its ring's rule holds for LOCATE_MS and goes; sent to it again
 * while it shows, the rule goes and comes back two frames later (its breaths start over), and holds a whole LOCATE_MS again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCATE_MS, locateMessage } from "./flash";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});

const sheet = () => document.getElementById("terno-flash")?.textContent ?? "";
const ringed = (id: number) => sheet().includes(`article[data-message-id="${id}"]::after`);

describe("locateMessage", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] }));
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("rings the message for LOCATE_MS, two breaths of half that each, then drops the rule", () => {
    locateMessage(7);
    expect(ringed(7)).toBe(true);
    expect(sheet()).toContain(`animation-duration:${LOCATE_MS / 2}ms`);
    vi.advanceTimersByTime(LOCATE_MS);
    expect(ringed(7)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(ringed(7)).toBe(false);
  });

  it("again while it shows: off at once, back two frames later, and a whole LOCATE_MS from then", () => {
    locateMessage(7);
    vi.advanceTimersByTime(LOCATE_MS - 200);
    locateMessage(7);
    expect(ringed(7)).toBe(false);
    vi.advanceTimersToNextFrame();
    expect(ringed(7)).toBe(false);
    vi.advanceTimersToNextFrame();
    expect(ringed(7)).toBe(true);
    // the first one's timer is gone: it doesn't cut the new ring short
    vi.advanceTimersByTime(LOCATE_MS);
    expect(ringed(7)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(ringed(7)).toBe(false);
  });

  it("another message while one shows: only the new one is ringed", () => {
    locateMessage(7);
    locateMessage(9);
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(ringed(9)).toBe(true);
    expect(ringed(7)).toBe(false);
  });
});

describe("plan 271: rows that move", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("the feed's rows reflow for a window, and a window armed for nothing stops at once", async () => {
    const { armReflow, reflowing, stopReflow } = await import("./flash");
    // (jsdom runs no animations)
    HTMLElement.prototype.getAnimations = () => [];
    document.body.innerHTML = `<div data-feed-rows></div><div role="listbox"></div>`;
    const feed = document.querySelector("[data-feed-rows]")!;
    armReflow("feed");
    expect(reflowing(feed)).toBe(true);
    expect(document.querySelector("[role=listbox]")!.hasAttribute("data-reflow")).toBe(false);
    vi.advanceTimersByTime(200);
    expect(reflowing(feed)).toBe(false);
    armReflow("feed");
    stopReflow("feed");
    expect(reflowing(feed)).toBe(false);
  });

  it("a leaving row's copy fades where it's painted, found by nothing (no ids, keys or names), inert, and goes when its fade ends", async () => {
    const { leaveCopy } = await import("./flash");
    document.body.innerHTML = `<div data-feed-rows><div data-index="3" style="transform: translateY(40px)"><div data-row-id="r1" data-thread-id="9" data-testid="wm-item"><button id="b">Done</button></div></div></div>`;
    const animations: { finish: () => void }[] = [];
    HTMLElement.prototype.animate = function () {
      const a = { onfinish: null as null | (() => void), oncancel: null, finish: () => a.onfinish?.() };
      animations.push(a);
      return a as unknown as Animation;
    };
    const row = document.querySelector<HTMLElement>("[data-index]")!;
    leaveCopy(row);
    const copy = row.parentElement!.lastElementChild as HTMLElement;
    expect(copy).not.toBe(row);
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.inert).toBe(true);
    expect(copy.style.transform).toBe("translateY(40px)");
    expect(copy.querySelectorAll("[data-row-id], [data-thread-id], [data-testid], [data-index], [id]")).toHaveLength(0);
    expect(copy.hasAttribute("data-index")).toBe(false);
    animations[0]!.finish();
    expect(copy.isConnected).toBe(false);
  });
});

describe("plan 352: new mail slides in from the top", () => {
  const px = (s: unknown) => Number(String(s).match(/(-?[\d.]+)px/)![1]);
  const inset = (k: Keyframe) => px(k.clipPath);
  const y = (k: Keyframe) => Number(String(k.translate).split(" ")[1]!.replace("px", ""));

  it("a new row starts a slot up, wholly hidden above its slot's top, fades in by 60 % and lands shown whole", async () => {
    const { slideFrames } = await import("./flash");
    const frames = slideFrames({ top: 100, height: 80, from: -80, line: 100, fade: 0 })!;
    expect(frames[0]).toMatchObject({ offset: 0, translate: "0 -80px", opacity: 0 });
    expect(inset(frames[0]!)).toBe(80);
    expect(frames.find((k) => k.offset === 0.6)).toMatchObject({ opacity: 1 });
    expect(frames.at(-1)).toMatchObject({ offset: 1, translate: "0 0px", opacity: 1 });
    expect(inset(frames.at(-1)!)).toBe(0);
    // on the way: what shows is exactly the slot's top part the gap has opened (painted top + clip = the line)
    for (const k of frames.slice(1, -1)) expect(100 + y(k) + inset(k)).toBeCloseTo(100, 5);
  });

  it("two new rows come down as one block: the lower one shows first, the upper one once the lower is through the line", async () => {
    const { slideFrames } = await import("./flash");
    // two rows of 80 arrive at 100 and 180, both starting 160 up
    const upper = slideFrames({ top: 100, height: 80, from: -160, line: 100, fade: 0 })!;
    const lower = slideFrames({ top: 180, height: 80, from: -160, line: 100, fade: 0 })!;
    expect(upper.map((k) => k.offset)).toEqual([0, 0.5, 0.6, 1]);
    expect(lower.map((k) => k.offset)).toEqual([0, 0.5, 0.6, 1]);
    // halfway, the lower one is shown whole (just under the line) and the upper one not at all
    expect(inset(lower[1]!)).toBe(0);
    expect(inset(upper[1]!)).toBe(80);
    // then the upper one shows from the line down
    expect(inset(upper[2]!)).toBe(64);
    expect(100 + y(upper[2]!) + inset(upper[2]!)).toBeCloseTo(100, 5);
    expect(inset(upper[3]!)).toBe(0);
  });

  it("a row below slides by the same distance, never clipped or faded; a row that didn't move has nothing to play", async () => {
    const { slideFrames } = await import("./flash");
    const below = slideFrames({ top: 180, height: 80, from: -80, line: 100 })!;
    expect(below).toEqual([
      { offset: 0, translate: "0 -80px" },
      { offset: 1, translate: "0 0px" },
    ]);
    expect(slideFrames({ top: 20, height: 80, from: 0, line: 100 })).toBeNull();
  });

  it("a row caught mid-reveal by a second arrival carries on from the clip and opacity it was painted with", async () => {
    const { slideFrames } = await import("./flash");
    // the first new row, halfway: painted 40 up of its slot at 100, 40 px of it clipped, at 0.8. Another lands at 100: it's at 180 now
    const frames = slideFrames({ top: 180, height: 80, from: 60 - 180, line: 100, fade: 0.8 })!;
    expect(inset(frames[0]!)).toBe(40);
    expect(frames[0]).toMatchObject({ opacity: 0.8 });
    expect(frames.at(-1)).toMatchObject({ opacity: 1, translate: "0 0px" });
    expect(inset(frames.at(-1)!)).toBe(0);
  });

  it("follows the motion setting (the owner's exception to the 100 ms cap, at most 300 ms) and nothing with motion off", async () => {
    const { slideInMs } = await import("./flash");
    expect(slideInMs(0)).toBe(0);
    expect(slideInMs(50)).toBe(175);
    expect(slideInMs(75)).toBe(263);
    expect(slideInMs(100)).toBe(300);
  });

  it("slides every row the commit moved from where it was painted; the new one from a slot up", async () => {
    const { holdRows, slideIn, SLIDE_IN } = await import("./flash");
    document.body.innerHTML = `<div role="listbox"><div data-thread-id="1"></div><div data-thread-id="2"></div></div>`;
    const tops = new Map<string, number>([["1", 0], ["2", 80]]);
    const played: { id: string; frames: Keyframe[]; options: KeyframeAnimationOptions }[] = [];
    HTMLElement.prototype.getAnimations = () => [];
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return { top: tops.get(this.dataset.threadId!) ?? 0 } as DOMRect;
    };
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 80 });
    HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
      played.push({ id: this.dataset.threadId!, frames, options });
      return {} as Animation;
    };
    holdRows();
    // the commit: thread 9 on top, the others a row down
    document.querySelector("[role=listbox]")!.insertAdjacentHTML("afterbegin", `<div data-thread-id="9"></div>`);
    tops.set("9", 0).set("1", 80).set("2", 160);
    slideIn([9]);
    expect(played.map((p) => p.id).sort()).toEqual(["1", "2", "9"]);
    for (const p of played) expect(p.options).toMatchObject({ id: SLIDE_IN, duration: 263 });
    expect(played.find((p) => p.id === "9")!.frames[0]).toMatchObject({ translate: "0 -80px", opacity: 0 });
    expect(played.find((p) => p.id === "2")!.frames[0]).toEqual({ offset: 0, translate: "0 -80px" });
    // nothing held (motion was off, or no arrival): nothing plays
    played.length = 0;
    slideIn([9]);
    expect(played).toEqual([]);
    // the commit moved the rows by more than the new row (a heading came with it): they just take their places
    holdRows();
    document.querySelector("[role=listbox]")!.insertAdjacentHTML("afterbegin", `<div data-thread-id="10"></div>`);
    tops.set("10", 0).set("9", 110).set("1", 190).set("2", 270);
    slideIn([10]);
    expect(played).toEqual([]);
    // a removal's slide still running: it has the rows; nothing more
    holdRows();
    document.querySelector("[role=listbox]")!.setAttribute("data-reflow", "");
    slideIn([10]);
    expect(played).toEqual([]);
  });

  it("a row the commit only mounted (the range's far edge) isn't moved: where it was is unknown", async () => {
    const { holdRows, slideIn } = await import("./flash");
    document.body.innerHTML = `<div role="listbox"><div data-thread-id="1"></div></div>`;
    const tops = new Map<string, number>([["1", 0]]);
    const played: string[] = [];
    HTMLElement.prototype.getAnimations = () => [];
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return { top: tops.get(this.dataset.threadId!) ?? 0 } as DOMRect;
    };
    HTMLElement.prototype.animate = function (this: HTMLElement) {
      played.push(this.dataset.threadId!);
      return {} as Animation;
    };
    holdRows();
    document.querySelector("[role=listbox]")!.insertAdjacentHTML("afterbegin", `<div data-thread-id="9"></div>`);
    document.querySelector("[role=listbox]")!.insertAdjacentHTML("beforeend", `<div data-thread-id="5"></div>`);
    tops.set("9", 0).set("1", 80).set("5", 2000);
    slideIn([9]);
    expect(played.sort()).toEqual(["1", "9"]);
  });
});
