// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";

let motion = 75;
vi.mock("~/lib/appearance", () => ({ motionMs: () => motion }));
const { setupMove } = await import("./setup-motion");

/** Plan 306: setup's moves are element-scoped view transitions, named inside the picture only, and leave nothing behind. */
interface Fake {
  update: () => void;
  finish: () => void;
  skipped: number;
}
let started: Fake[];

/** a setup picture: the list, its rows and the reader; and an app element beside it */
function picture() {
  document.body.innerHTML = `
    <div id="app"><div data-morph="row-1" data-thread-id="1"></div></div>
    <div id="scope" data-setup-scope>
      <section data-setup-morph="list"><div data-setup-morph="rows">
        <div data-thread-id="1"><span data-row-avatar></span><span data-testid="row-subject"></span></div>
        <div data-thread-id="2"><span data-row-avatar></span><span data-testid="row-subject"></span></div>
      </div></section>
      <section data-setup-morph="reader"></section>
    </div>`;
  const scope = document.getElementById("scope")!;
  (scope as unknown as { startViewTransition: (u: () => void) => unknown }).startViewTransition = (update: () => void) => {
    let done!: () => void;
    const finished = new Promise<void>((r) => (done = r));
    const fake: Fake = { update, finish: done, skipped: 0 };
    started.push(fake);
    return { finished, skipTransition: () => fake.skipped++ };
  };
  return scope;
}
const named = () =>
  [...document.querySelectorAll<HTMLElement>("*")]
    .filter((el) => el.style.getPropertyValue("view-transition-name"))
    .map((el) => [el.style.getPropertyValue("view-transition-name"), el.style.getPropertyValue("view-transition-class"), el.style.getPropertyValue("view-transition-group")].filter(Boolean));
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  motion = 75;
  started = [];
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.classList.remove("motion-paused");
});

test("motion off, reduced (data-motion off) or paused, no scope, or no element-scoped API: the choice applies at once, nothing named", () => {
  for (const off of [() => (motion = 0), () => (document.documentElement.dataset.motion = "off"), () => document.documentElement.classList.add("motion-paused")]) {
    const scope = picture();
    off();
    const update = vi.fn();
    setupMove(scope, "layout", update);
    expect(update).toHaveBeenCalledOnce();
    expect(started).toEqual([]);
    expect(named()).toEqual([]);
    motion = 75;
    document.documentElement.removeAttribute("data-motion");
    document.documentElement.classList.remove("motion-paused");
  }
  const update = vi.fn();
  setupMove(null, "layout", update);
  expect(update).toHaveBeenCalledOnce();
  const bare = picture();
  delete (bare as unknown as { startViewTransition?: unknown }).startViewTransition;
  setupMove(bare, "layout", update);
  expect(update).toHaveBeenCalledTimes(2);
});

test("lines: each row cropped, its avatar and subject gliding, nested in the rows' clipping group, in the picture only; nothing left after", async () => {
  const scope = picture();
  setupMove(scope, "lines", () => {});
  const names = [
    ["setup-rows", "setup-clip"],
    ["setup-row-1", "setup-crop", "setup-rows"],
    ["setup-avatar-1", "setup-glide", "setup-rows"],
    ["setup-subject-1", "setup-glide", "setup-rows"],
    ["setup-row-2", "setup-crop", "setup-rows"],
    ["setup-avatar-2", "setup-glide", "setup-rows"],
    ["setup-subject-2", "setup-glide", "setup-rows"],
  ];
  expect(named()).toEqual(names);
  expect(scope.dataset.setupMove).toBe("lines");
  started[0]!.update();
  expect(named()).toEqual(names);
  started[0]!.finish();
  await settle();
  expect(document.querySelectorAll("[style*=view-transition]")).toHaveLength(0);
});

test("layout: the list cropped, its rows fading through, the reader named only once the change is in (a leaving one had Chromium drop the move), in the picture only (never the app's elements), marked while it runs", async () => {
  const scope = picture();
  const update = vi.fn();
  setupMove(scope, "layout", update);
  const names = [
    ["setup-list", "setup-crop"],
    ["setup-rows", "setup-crop setup-through"],
  ];
  expect(named()).toEqual(names);
  expect(scope.dataset.setupMove).toBe("layout");
  // the update runs inside the transition, and what it drew is named after it
  started[0]!.update();
  expect(update).toHaveBeenCalledOnce();
  expect(named()).toEqual([...names, ["setup-reader", "setup-side"]]);
  started[0]!.finish();
  await settle();
  expect(named()).toEqual([]);
  expect(scope.dataset.setupMove).toBeUndefined();
});

test("pro: the example's own picture moves (nothing inside it is named)", () => {
  const scope = picture();
  setupMove(scope, "pro", () => {});
  expect(named()).toEqual([]);
  expect(scope.dataset.setupMove).toBe("pro");
});

test("a second choice meanwhile ends the first where it lands; the first's update and end never touch the second's names", async () => {
  const scope = picture();
  const first = vi.fn();
  setupMove(scope, "pro", first);
  setupMove(scope, "layout", () => {});
  expect(started[0]!.skipped).toBe(1);
  // only the second move's names: the first's were cleared, not left to collide
  expect(named().map(([n]) => n)).toEqual(["setup-list", "setup-rows"]);
  // Codex code review #2: the skipped move's update still runs (its choice stands) before the second's first picture,
  // and leaves the second's names alone
  started[0]!.update();
  expect(first).toHaveBeenCalledOnce();
  expect(named().map(([n]) => n)).toEqual(["setup-list", "setup-rows"]);
  started[0]!.finish();
  await settle();
  expect(named()).toHaveLength(2);
  expect(scope.dataset.setupMove).toBe("layout");
  started[1]!.finish();
  await settle();
  expect(named()).toEqual([]);
  expect(scope.dataset.setupMove).toBeUndefined();
});

test("a picture not shown (the narrow window's hidden panel) moves nothing: the choice applies at once", () => {
  const scope = picture();
  scope.checkVisibility = () => false;
  const update = vi.fn();
  setupMove(scope, "layout", update);
  expect(update).toHaveBeenCalledOnce();
  expect(started).toEqual([]);
});

test("a transition refused at the start still applies the choice", () => {
  const scope = picture();
  (scope as unknown as { startViewTransition: () => never }).startViewTransition = () => {
    throw new Error("refused");
  };
  const update = vi.fn();
  setupMove(scope, "layout", update);
  expect(update).toHaveBeenCalledOnce();
  expect(named()).toEqual([]);
  expect(scope.dataset.setupMove).toBeUndefined();
});
