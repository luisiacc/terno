import { MARK_SHAPES, MARK_VIEWBOX } from "@terno/ui/brand/dawn";
import { DAWN, DAWN_LEFT, ON_DAWN } from "@terno/ui/themes/dawn";
import { useLayoutEffect, useRef } from "react";
import { beginOpening, endOpening } from "~/lib/first-run";
import { motionToken } from "~/lib/flash";
import { doorwayFrames } from "~/lib/setup-doorway";
import { windowsChrome } from "~/lib/window-controls";
import { useApp } from "~/state/app";

/** the mark's width as it's made, and once it has pulled back, which is the doorway's first size */
const MARK = 132;
const BACK = 0.84;
/** when each part starts, in ms: the T lands, the envelope is drawn around it, a beat, it pulls back, its T opens */
const AT = { letter: 140, envelope: 360, flap: 500, back: 960, door: 1160 } as const;
const DOOR = 560;

/**
 * Plan 541: the first thing Terno ever shows. The window is its dawn; its mark is made in the middle of it, the T and then
 * the envelope; and the T opens onto setup's first step, which has been there all along. Once per install, over in 1.7 s, and
 * at once on any key or press. Seen only: the step under it has the focus and the words.
 */
export function SetupOpening() {
  const cover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    beginOpening();
    const root = cover.current!;
    const find = (part: string) => [...root.querySelectorAll<SVGElement | HTMLElement>(`[data-part=${part}]`)];
    const token = (name: string, fallback: string) => motionToken(name) || fallback;
    const [spring, out] = [token("--motion-ease-spring", "ease-out"), token("--motion-ease-drawer", "ease-out")];
    const playing: Animation[] = [];
    const play = (el: Element | undefined, frames: Keyframe[], timing: KeyframeAnimationOptions) => {
      const a = el?.animate(frames, { id: "setup-opening", fill: "both", ...timing });
      if (a) playing.push(a);
      return a;
    };
    play(find("letter")[0], [{ scale: 0.55 }, { scale: 1 }], { delay: AT.letter, duration: 420, easing: spring });
    play(find("letter")[0], [{ opacity: 0 }, { opacity: 1 }], { delay: AT.letter, duration: 110 });
    for (const line of find("envelope")) play(line, [{ strokeDashoffset: 1, opacity: 0 }, { opacity: 1, offset: 0.2 }, { strokeDashoffset: 0, opacity: 1 }], { delay: AT.envelope, duration: 420, easing: out });
    for (const line of find("flap")) play(line, [{ strokeDashoffset: 1, opacity: 0 }, { opacity: 1, offset: 0.2 }, { strokeDashoffset: 0, opacity: 1 }], { delay: AT.flap, duration: 320, easing: out });
    play(find("mark")[0], [{ scale: 1 }, { scale: BACK }], { delay: AT.back, duration: AT.door - AT.back, easing: "ease-in-out" });
    play(find("lines")[0], [{ opacity: 1 }, { opacity: 0 }], { delay: AT.door - 90, duration: 90 });
    // the white T goes as the doorway its shape opens in the dawn begins to grow
    play(find("mark")[0], [{ opacity: 1 }, { opacity: 0 }], { delay: AT.door, duration: 120 });
    const door = play(find("dawn")[0], doorwayFrames({ width: root.clientWidth, height: root.clientHeight }, MARK * BACK).map((clipPath) => ({ clipPath })), { delay: AT.door, duration: DOOR, fill: "forwards" });
    // the app on the first step comes up as the doorway passes it
    play(root.parentElement?.querySelector("[data-setup-rise]") ?? undefined, [{ translate: "0 56px" }, { translate: "0 0" }], { delay: AT.door + 60, duration: DOOR - 60, easing: out, fill: "backwards" });
    void door?.finished.then(endOpening, () => {});

    // any key or press is for the app, not for this: it ends, and what was pressed does nothing else (Esc would leave setup)
    const key = (e: KeyboardEvent) => {
      if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return;
      // a menu's command (⌘Q, ⌘,) goes where it goes
      if (e.metaKey || e.ctrlKey) return endOpening();
      e.preventDefault();
      e.stopImmediatePropagation();
      endOpening();
    };
    window.addEventListener("keydown", key, { capture: true });
    // the doorway is measured for this window: one resized under it shows the step
    const resized = new ResizeObserver(() => {
      if (root.clientWidth !== size.width || root.clientHeight !== size.height) endOpening();
    });
    const size = { width: root.clientWidth, height: root.clientHeight };
    resized.observe(root);
    // Settings from the menu takes setup's place: it comes back to the step
    const left = useApp.subscribe((s) => s.dialog !== null && endOpening());
    return () => {
      left();
      window.removeEventListener("keydown", key, { capture: true });
      resized.disconnect();
      for (const a of playing) a.cancel();
    };
  }, []);

  const [body, flap, ...letter] = MARK_SHAPES;
  return (
    <div ref={cover} aria-hidden data-testid="setup-opening" className="absolute inset-0 z-10 overflow-clip" onPointerDown={endOpening}>
      <div data-part="dawn" className="absolute inset-0" style={{ backgroundImage: windowsChrome() ? DAWN_LEFT : DAWN }} />
      <svg viewBox={MARK_VIEWBOX} width={MARK} height={MARK} data-part="mark" className="absolute inset-0 m-auto" style={{ color: ON_DAWN }}>
        <g data-part="lines" strokeLinecap="round">
          {body.tag === "rect" && <rect {...body.props} data-part="envelope" pathLength={1} strokeDasharray="1 1" />}
          {/* the flap's two sides, each drawn from its corner */}
          {flap.tag === "path" && flap.props.d.split(/ (?=M)/).map((d) => <path key={d} {...flap.props} d={d} data-part="flap" pathLength={1} strokeDasharray="1 1" />)}
        </g>
        <g data-part="letter" className="origin-center [transform-box:fill-box]">
          {letter.map((s, i) => s.tag === "rect" && <rect key={i} {...s.props} />)}
        </g>
      </svg>
    </div>
  );
}
