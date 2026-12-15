import "./celebrate.css";
import { toHex } from "@terno/ui/themes/color";
import { flushSync } from "react-dom";
import { motionMs, useAppearance } from "~/lib/appearance";
import { EASE_IN_OUT, EASE_OUT, OVERSHOOT, SNOWFALL as T } from "./timeline";

interface Transition {
  ready?: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
}
type WithTransitions = Document & { startViewTransition?: (update: () => void) => Transition };

interface Snow {
  /** no new flakes: the ones falling fall out, then `done` */
  stop: () => void;
  /** gone at once */
  kill: () => void;
  done: Promise<void>;
}

interface Run {
  anims: Animation[];
  timers: number[];
  transition: Transition | null;
  snow: Snow | null;
  /** what the run added to the scene or the page and takes away at the end (the star's rays, a stroke's dashes) */
  undo: (() => void)[];
  unsubscribe: () => void;
  ended: () => void;
  /** the palette change, until it's made: a run cut short before it (motion off in the first moment) still makes it */
  change: (() => void) | null;
}

/**
 * The view transition's own rules (celebrate.css) hold only while the colours open out: once the reveal has landed (or
 * was skipped, or never got its picture) the root is a plain one again, so a layout morph meanwhile crossfades as ever.
 */
const REVEAL = "celebratingReveal";

/** the switch playing, if one is: anything that would cross it (a second click, another palette, Undo, motion off) ends it */
let run: Run | null = null;

export const celebrating = (): boolean => run !== null;

/**
 * Plan 465: ends the First snowfall at once, everything where it would have landed: the colours changed (the transition
 * skipped), the tree up, the snow gone, and nothing left running (no frame, timer or listener).
 */
export function finishCelebration(): void {
  const r = run;
  if (!r) return;
  run = null;
  for (const id of r.timers) clearTimeout(id);
  r.unsubscribe();
  r.transition?.skipTransition();
  delete document.documentElement.dataset[REVEAL];
  // what each piece animates to is how it's drawn at rest: finished, then let go, the picture is the still scene
  for (const a of r.anims) {
    try {
      a.finish();
    } catch {
      // (the reveal's picture went with its transition)
    }
    a.cancel();
  }
  r.snow?.kill();
  for (const put of r.undo) put();
  delete document.documentElement.dataset.celebrating;
  const change = r.change;
  r.change = null;
  change?.();
  r.ended();
}

/**
 * Plan 465 §5, variant A (the owner's pick): applies a palette change with the First snowfall. Snow starts over the old
 * colours; the new ones spread out from `from` (the card's button) like frost, in a view transition the change is made
 * inside (`apply`, then React committed in the same task, so the scene is in the new picture); the scene is put up piece
 * by piece as the snow thins out. `applied` runs right after the change (the card's focus goes to the footer then).
 *
 * With motion off or reduced, no view transitions, or the app paused: the change is made at once and the scene is just
 * there. Resolves when it's over, cut short or not.
 */
export function firstSnowfall(apply: () => void, from: HTMLElement | null, applied?: () => void): Promise<void> {
  finishCelebration();
  const html = document.documentElement;
  const before = useAppearance.getState().themeKey;
  const doc = document as WithTransitions;
  const change = () => {
    flushSync(apply);
    applied?.();
  };
  if (motionMs() === 0 || html.classList.contains("motion-paused") || typeof doc.startViewTransition !== "function") {
    change();
    return Promise.resolve();
  }
  const at = origin(from);
  return new Promise<void>((ended) => {
    const r: Run = { anims: [], timers: [], transition: null, snow: null, undo: [], unsubscribe: () => {}, ended, change };
    run = r;
    html.dataset.celebrating = "";
    // motion turned off meanwhile, or another palette painted after ours (Undo, a pick in Settings): it ends now. One
    // painted before ours (a pick synced from another device during the snow's lead) supersedes the change: it's dropped
    let ours: string | null = null;
    /** our own change painting (the subscription hears it before `ours` is known) */
    let applying = false;
    const offAppearance = useAppearance.subscribe((s) => {
      if (run !== r || applying) return;
      if (ours === null && r.change !== null && s.themeKey !== before) {
        r.change = null;
        return finishCelebration();
      }
      if (motionMs() === 0 || (ours !== null && s.themeKey !== ours)) finishCelebration();
    });
    // a press anywhere (a second click on Try, a row, the reader) lands everything at once and carries on to what was
    // pressed: the listener only ends the run, it never takes the press
    const press = () => run === r && finishCelebration();
    document.addEventListener("pointerdown", press, true);
    r.unsubscribe = () => {
      offAppearance();
      document.removeEventListener("pointerdown", press, true);
    };
    r.snow = snowfall(sceneColors());
    r.timers.push(
      window.setTimeout(() => {
        if (run !== r) return;
        html.dataset[REVEAL] = "";
        const transition = doc.startViewTransition!(() => {
          // (a run ended before this frame made the change already)
          if (r.change === null) return;
          r.change = null;
          applying = true;
          try {
            change();
          } finally {
            applying = false;
          }
          ours = useAppearance.getState().themeKey;
          if (run === r) build(r);
        });
        r.transition = transition;
        transition.ready
          ?.then(() => {
            if (run !== r) return;
            const shape = (radius: number) => `circle(${radius}px at ${at.x}px ${at.y}px)`;
            r.anims.push(html.animate({ clipPath: [shape(0), shape(at.reach)] }, { duration: T.reveal, easing: EASE_IN_OUT, pseudoElement: "::view-transition-new(root)" }));
          })
          // no picture to reveal (the browser skipped the transition, another took its place): the colours are in, so
          // the rest lands at once rather than hanging on a reveal that never comes
          .catch(() => run === r && finishCelebration());
        // the reveal over, its rules go (a morph after it is a plain one)
        void transition.finished.catch(() => {}).then(() => {
          if (run === r) delete html.dataset[REVEAL];
        });
        r.timers.push(
          window.setTimeout(() => {
            if (run !== r) return;
            r.snow?.stop();
            // over when the last flake has fallen and the last piece landed
            void Promise.all([r.snow?.done, ...r.anims.map((a) => a.finished.catch(() => {}))]).then(() => run === r && finishCelebration());
          }, T.reveal + T.hold),
        );
      }, T.lead),
    );
  });
}

/** the reveal's centre (the button's middle, in the viewport) and the radius that covers the whole window from it */
function origin(from: HTMLElement | null): { x: number; y: number; reach: number } {
  const box = from?.getBoundingClientRect();
  const x = box ? box.left + box.width / 2 : 0;
  const y = box ? box.top + box.height / 2 : innerHeight;
  const reach = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
  return { x, y, reach };
}

/** the snow's colours, from the palette it falls into (First Snow's scene); the window's own ink and ground elsewhere */
function sceneColors(): { flake: string; shadow: string } {
  const probe = document.createElement("div");
  probe.dataset.theme = "first-snow-light";
  probe.hidden = true;
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const read = (name: string) => cs.getPropertyValue(name).trim();
  const flake = read("--scene-snow");
  const shade = read("--scene-shade");
  probe.remove();
  try {
    // the shade at about half strength: a flake reads on a white pane by its soft edge
    return { flake: toHex(flake), shadow: `${toHex(shade).slice(0, 7)}8c` };
  } catch {
    return { flake: "white", shadow: "transparent" };
  }
}

/** flakes over the whole window, drifting as they fall; the count follows the window's area */
function snowfall(colors: { flake: string; shadow: string }): Snow {
  const canvas = document.createElement("canvas");
  canvas.className = "celebrate-snow";
  canvas.setAttribute("aria-hidden", "true");
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  let frame = 0;
  /** when the snow was told to stop (in frames of age): from then it thins out over `T.snowFade` */
  let stoppedAt: number | null = null;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const end = () => {
    cancelAnimationFrame(frame);
    canvas.remove();
    finish();
  };
  if (!ctx) {
    end();
    return { stop: () => {}, kill: () => {}, done };
  }
  ctx.scale(dpr, dpr);
  const count = Math.min(260, Math.round((170 * w * h) / (1440 * 900)));
  const flake = (fromTop: boolean) => ({ x: Math.random() * (w + 60) - 30, y: fromTop ? -10 - Math.random() * h : -10, r: 1 + Math.random() * 2.6, vy: 0.7 + Math.random() * 1.4, phase: Math.random() * Math.PI * 2, sway: 0.4 + Math.random() * 0.9 });
  const flakes = Array.from({ length: count }, () => flake(true));
  let last = performance.now();
  let age = 0;
  const tick = (now: number) => {
    // in 60ths of a second, so a 120 Hz screen snows at the same speed
    const step = Math.min(4, (now - last) / (1000 / 60));
    last = now;
    age += step;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = colors.flake;
    ctx.shadowColor = colors.shadow;
    ctx.shadowBlur = 5;
    // no new flakes once stopped, and the ones still falling fade as they go
    const left = stoppedAt === null ? 1 : Math.max(0, 1 - (age - stoppedAt) / (T.snowFade / (1000 / 60)));
    let falling = 0;
    for (const f of flakes) {
      f.y += f.vy * (1 + f.r * 0.25) * step;
      f.x += Math.sin(age / 40 + f.phase) * f.sway * step;
      if (f.y > h + 10) {
        if (stoppedAt !== null) continue;
        Object.assign(f, flake(false));
      }
      falling++;
      ctx.globalAlpha = (0.75 + f.r * 0.08) * left;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (stoppedAt !== null && (falling === 0 || left === 0)) return end();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return { stop: () => void (stoppedAt ??= age), kill: end, done };
}

/** the scene's pieces, put up one by one (each held hidden from the first frame of the new picture until its turn) */
function build(r: Run): void {
  const scene = document.querySelector<SVGElement>("[data-sidebar-scene=first-snow] svg");
  if (!scene) return;
  const parts = (name: string) => [...scene.querySelectorAll<SVGGElement>(`[data-part="${name}"]`)];
  const from = T.build;
  const play = (el: Element, keyframes: Keyframe[], timing: { delay: number; duration: number; easing?: string }) =>
    r.anims.push(el.animate(keyframes, { fill: "both", easing: EASE_OUT, ...timing, delay: from + timing.delay }));
  const top = (g: SVGGraphicsElement) => g.getBBox().y;

  const [sky, ...sparks] = [...parts("sky"), ...parts("spark")];
  const glints = sparks.splice(-2);
  if (sky) play(sky, [{ opacity: 0 }, { opacity: 1 }], { delay: 0, duration: T.sky.duration });
  sparks.forEach((g, k) => play(g, [{ opacity: 0, transform: "scale(0) rotate(-90deg)" }, { opacity: 1, transform: "none" }], { delay: T.spark.delay + k * T.spark.step, duration: T.spark.duration, easing: OVERSHOOT }));
  for (const g of parts("moon")) play(g, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { delay: T.moon.delay, duration: T.moon.duration });
  parts("hill").forEach((g, k) => play(g, [{ opacity: 0, transform: "translateY(50px)" }, { opacity: 1, transform: "none" }], { delay: k * T.hill.step, duration: T.hill.duration }));
  parts("fir").forEach((g, k) => play(g, [{ opacity: 0, transform: "scaleY(0)" }, { opacity: 1, transform: "none" }], { delay: T.fir.delay + k * T.fir.step, duration: T.fir.duration, easing: OVERSHOOT }));
  for (const g of parts("cabin")) play(g, [{ opacity: 0, transform: "translateY(24px) scale(.8)" }, { opacity: 1, transform: "none" }], { delay: T.cabin.delay, duration: T.cabin.duration, easing: OVERSHOOT });
  for (const g of parts("trunk")) play(g, [{ opacity: 0, transform: "scaleY(0)" }, { opacity: 1, transform: "none" }], { delay: T.trunk.delay, duration: T.trunk.duration });
  // drawn bottom tier first: each lands a little wide and tall, then settles
  parts("tier").forEach((g, k) =>
    play(g, [{ opacity: 0, transform: "scale(.35,0)" }, { opacity: 1, transform: "scale(1.06,1.08)", offset: 0.7 }, { opacity: 1, transform: "none" }], { delay: T.tier.delay + k * T.tier.step, duration: T.tier.duration, easing: "cubic-bezier(.3,.9,.4,1)" }),
  );
  for (const g of parts("garland")) {
    play(g, [{ opacity: 0 }, { opacity: 1 }], { delay: T.garland.delay, duration: 1 });
    for (const path of g.querySelectorAll<SVGGeometryElement>("path")) {
      const length = path.getTotalLength();
      path.style.setProperty("stroke-dasharray", String(length));
      r.undo.push(() => path.style.removeProperty("stroke-dasharray"));
      play(path, [{ strokeDashoffset: length }, { strokeDashoffset: 0 }], { delay: T.garland.delay, duration: T.garland.duration, easing: EASE_IN_OUT });
    }
  }
  parts("bauble")
    .sort((a, b) => top(a) - top(b))
    .forEach((g, k) => play(g, [{ opacity: 0, transform: "scale(0)" }, { opacity: 1, transform: "none" }], { delay: T.bauble.delay + k * T.bauble.step, duration: T.bauble.duration, easing: OVERSHOOT }));
  // the lights come on from the top down, each with a flicker
  parts("light")
    .sort((a, b) => top(a) - top(b))
    .forEach((g, k) => play(g, [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0.25, offset: 0.55 }, { opacity: 1 }], { delay: T.light.delay + k * T.light.step, duration: T.light.duration, easing: "linear" }));
  for (const star of parts("star")) {
    play(star, [{ opacity: 0, transform: "translateY(-46px) rotate(-200deg) scale(.4)" }, { opacity: 1, transform: "none" }], { delay: T.star.delay, duration: T.star.duration, easing: OVERSHOOT });
    const [glow, shape] = star.children as unknown as [SVGGraphicsElement, SVGGraphicsElement];
    if (glow) {
      glow.style.setProperty("transform-box", "fill-box");
      glow.style.setProperty("transform-origin", "50% 50%");
      r.undo.push(() => (glow.style.removeProperty("transform-box"), glow.style.removeProperty("transform-origin")));
      play(glow, [{ transform: "scale(0)" }, { transform: "scale(2.4)", offset: 0.45 }, { transform: "none" }], { delay: T.star.delay + T.star.flare, duration: T.star.glow });
    }
    if (shape) rays(r, scene, shape, from + T.star.delay + T.star.flare);
  }
  glints.forEach((g, k) =>
    play(g, [{ opacity: 0, transform: "scale(0)" }, { opacity: 1, transform: "scale(1.6) rotate(45deg)", offset: 0.5 }, { opacity: 1, transform: "none" }], { delay: T.glint.delay + k * T.glint.step, duration: T.glint.duration }),
  );
}

/** a ring of twelve rays thrown out from the star as it lands, gone once they've flown */
function rays(r: Run, scene: SVGElement, star: SVGGraphicsElement, delay: number): void {
  const box = star.getBBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const ns = "http://www.w3.org/2000/svg";
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const [near, far] = [9, k % 2 ? 26 : 36];
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", String(cx + Math.cos(a) * near));
    line.setAttribute("y1", String(cy + Math.sin(a) * near));
    line.setAttribute("x2", String(cx + Math.cos(a) * far));
    line.setAttribute("y2", String(cy + Math.sin(a) * far));
    line.setAttribute("stroke", "var(--scene-gold)");
    line.setAttribute("stroke-width", k % 2 ? "1.2" : "1.8");
    line.setAttribute("stroke-linecap", "round");
    const length = far - near;
    line.style.setProperty("stroke-dasharray", `${length} ${length}`);
    scene.append(line);
    r.undo.push(() => line.remove());
    r.anims.push(
      line.animate(
        [
          { strokeDashoffset: length, opacity: 1 },
          { strokeDashoffset: 0, opacity: 1, offset: 0.4 },
          { strokeDashoffset: -length, opacity: 0 },
        ],
        { delay, duration: T.star.rays, easing: EASE_OUT, fill: "both" },
      ),
    );
  }
}
