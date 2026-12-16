// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 480: What matters going clear in sight, the sun comes up (the phone's plan 477 §2). */
const h = vi.hoisted(() => ({
  ms: 100,
  played: [] as { el: string; frames: Keyframe[]; o: KeyframeAnimationOptions }[],
  cancelled: 0,
  running: [] as { id: string; target: Element; cancelled: boolean }[],
}));
vi.mock("~/lib/flash", () => ({ motionNow: () => h.ms, motionToken: () => "cubic-bezier(0.2, 0.8, 0.2, 1)" }));

const { Horizon, riseSun, sunriseMs, SUNRISE_MAX } = await import("./clear-sky");
const { createRoot } = await import("react-dom/client");
const { act, createElement } = await import("react");

/** a drawn clear sky, by day or resting at night, its sun's group carrying how far under the line it rises from */
function sky(up: boolean) {
  const el = document.createElement("div");
  el.innerHTML = `<svg data-sun="${up ? "up" : "resting"}"><g data-part="sun" data-drop="57.5"><circle data-part="glow"></circle><circle></circle></g></svg>`;
  return el;
}
beforeEach(() => {
  h.ms = 100;
  h.played = [];
  h.cancelled = 0;
  // each animation knows its element, and getAnimations answers as the browser does: the element's own, its subtree's
  // only when asked (Codex code review, 1)
  const running: { id: string; target: Element; cancelled: boolean; cancel: () => void }[] = [];
  h.running = running;
  Element.prototype.animate = function (this: Element, frames: Keyframe[], o: KeyframeAnimationOptions) {
    h.played.push({ el: this.getAttribute("data-part") ?? this.tagName, frames, o });
    const a = { id: o.id ?? "", target: this, cancelled: false, cancel: () => void ((a.cancelled = true), h.cancelled++) };
    running.push(a);
    return a as unknown as Animation;
  } as Element["animate"];
  Element.prototype.getAnimations = function (this: Element, o?: GetAnimationsOptions) {
    return running.filter((a) => !a.cancelled && (a.target === this || (o?.subtree === true && this.contains(a.target)))) as unknown as Animation[];
  };
});

describe("riseSun (plan 480)", () => {
  it("by day: the sun rises from under the horizon to its place, its glow coming up with it, for the sunrise's time", () => {
    riseSun(sky(true));
    expect(h.played.map((p) => [p.el, p.frames, p.o.duration, p.o.id])).toEqual([
      ["sun", [{ transform: "translateY(57.5px)" }, { transform: "translateY(0)" }], SUNRISE_MAX, "sunrise"],
      ["glow", [{ opacity: 0 }, { opacity: 1 }], SUNRISE_MAX, "sunrise"],
    ]);
  });

  it("at night it only fades in, at half the time: a sun climbing at night reads wrong", () => {
    riseSun(sky(false));
    expect(h.played.map((p) => [p.el, p.frames, p.o.duration])).toEqual([["sun", [{ opacity: 0 }, { opacity: 1 }], SUNRISE_MAX / 2]]);
  });

  it("nothing with motion off; a second clearing starts again from the first's place", () => {
    h.ms = 0;
    riseSun(sky(true));
    expect(h.played).toEqual([]);
    h.ms = 100;
    const el = sky(true);
    // the horizon's own arrival (plan 198's, on the block) is no sunrise: it plays on
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
    riseSun(el);
    riseSun(el);
    // the first rise's two, both inside the block, cancelled; the arrival and the second rise run
    expect(h.running.map((a) => [a.id, a.cancelled])).toEqual([
      ["", false],
      ["sunrise", true],
      ["sunrise", true],
      ["sunrise", false],
      ["sunrise", false],
    ]);
  });

  it("follows the motion setting, the owner's exception to the 100 ms cap (as new mail's slide)", () => {
    expect([0, 50, 75, 100].map((ms) => sunriseMs(ms))).toEqual([0, 300, 450, 600]);
  });

  it("the drawing's drop puts the sun one disc under the horizon line, wherever the clock has it (Codex's critique, 5)", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    for (const hour of [7, 9, 12, 17.5]) {
      const host = document.createElement("div");
      const root = createRoot(host);
      await act(async () => root.render(createElement(Horizon, { hour })));
      const sun = host.querySelector<SVGGElement>("[data-part=sun]")!;
      const cy = Number(sun.querySelector("circle:not([data-part])")!.getAttribute("cy"));
      const line = Number(/M0 ([\d.]+)H440/.exec(host.innerHTML)![1]);
      expect(host.querySelector("svg")!.getAttribute("data-sun")).toBe("up");
      // where it starts: its centre a radius under the line, so the clip hides all of it
      expect(cy + Number(sun.dataset.drop)).toBe(line + 8.5);
      act(() => root.unmount());
    }
  });
});
