import { celebrating } from "~/lib/celebrate";
import { motionMs, useAppearance } from "~/lib/appearance";
import { OVERSHOOT } from "~/lib/celebrate/timeline";

/**
 * Plan 465: the Christmas scenes answer the pointer (the owner, 2026-12-15: "when i hover near the moon, it tilts to the
 * left, and when hovering the tree the lights shake a and move a bit"; "the star at the top has to shine as well a bit
 * more"; "also add effects to the graph of the tree in the other christmass palette"; then "i mean the adornments, the
 * red circles, they can jiggle around a bit, not the lights"). First Snow's moon tips over and its tree wakes: the
 * baubles swing on their hooks and the star shines. Glass Bauble's globe wakes its tree the same way and its snow swirls,
 * as if shaken. Only on a hover the user makes, never on its own; nothing with motion off or reduced, and nothing while
 * the First snowfall is putting the scene up. Like the snowfall, the owner's exception to the 100 ms cap: these are the
 * scene's own times, every one of them here (scene.css reads the CSS ones from the custom properties `hoverTimes` sets).
 */
export const SCENE_HOVER = {
  /** the moon tips over to the left with a little overshoot, and rocks back slower when the pointer leaves */
  tilt: { degrees: -24, in: 650, out: 900 },
  /** each bauble swings on its hook once, top down, one a moment after another */
  jiggle: { duration: 1100, step: 45 },
  /** the star's glow opens out and its point brightens while the pointer is on the tree */
  shine: { in: 420, out: 700 },
  /** the globe's snow lifts and drifts, then settles, a little after one another */
  swirl: { duration: 1500, step: 24 },
} as const;

/** the custom properties scene.css times the tilt and the shine by */
export function hoverTimes(): React.CSSProperties {
  const { tilt, shine } = SCENE_HOVER;
  return { "--scene-overshoot": OVERSHOOT, "--scene-tilt": `${tilt.degrees}deg`, "--scene-tilt-in": `${tilt.in}ms`, "--scene-tilt-out": `${tilt.out}ms`, "--scene-shine-in": `${shine.in}ms`, "--scene-shine-out": `${shine.out}ms` } as React.CSSProperties;
}

/** a bauble knocked on its hook: it hangs from above (scene.css), so it swings out, back past rest, and settles */
const JIGGLE: Keyframe[] = [
  { transform: "none" },
  { transform: "rotate(-16deg)", offset: 0.14 },
  { transform: "rotate(12deg)", offset: 0.34 },
  { transform: "rotate(-7deg)", offset: 0.54 },
  { transform: "rotate(3.5deg)", offset: 0.74 },
  { transform: "rotate(-1deg)", offset: 0.88 },
  { transform: "none" },
];

/** a flake shaken loose: up and to one side, back past where it was, and down to rest (each its own way, by its place) */
function swirl(k: number): Keyframe[] {
  const dx = (k % 2 ? 1 : -1) * (2.5 + (k % 3));
  const dy = -(4 + (k % 4) * 1.5);
  return [
    { transform: "none" },
    { transform: `translate(${dx}px, ${dy}px)`, offset: 0.35 },
    { transform: `translate(${-dx * 0.4}px, ${dy * 0.35}px)`, offset: 0.7 },
    { transform: "none" },
  ];
}

/** the user's motion as the page wears it: the root's markers too, which hold the saved setting before the app has read it (Codex) */
const motionOn = () => motionMs() > 0 && document.documentElement.dataset.motion !== "off" && !document.documentElement.classList.contains("motion-paused");

/**
 * The pointer came onto the tree (or the globe it stands in): its baubles swing and the globe's snow swirls, each to the
 * end even if the pointer leaves at once (a hover cut short never snaps anything back). A piece still moving from the
 * last time isn't started again. The baubles go in the drawing's order, which is top down. Motion turned off meanwhile
 * puts them back at rest at once: the global CSS that stills everything else can't reach a script's animations (Codex).
 */
export function wakeTree(tree: Element): void {
  if (!motionOn() || celebrating()) return;
  const started: Animation[] = [];
  const play = (selector: string, keyframes: (k: number) => Keyframe[], timing: { duration: number; step: number }) =>
    tree.querySelectorAll<SVGElement>(selector).forEach((el, k) => {
      if (!el.getAnimations().length) started.push(el.animate(keyframes(k), { duration: timing.duration, delay: k * timing.step, easing: "ease-in-out" }));
    });
  play("[data-ornament]", () => JIGGLE, SCENE_HOVER.jiggle);
  play("[data-flake]", swirl, SCENE_HOVER.swirl);
  if (!started.length) return;
  const stop = useAppearance.subscribe(() => {
    if (!motionOn()) for (const a of started) a.cancel();
  });
  void Promise.all(started.map((a) => a.finished.catch(() => {}))).then(stop);
}

