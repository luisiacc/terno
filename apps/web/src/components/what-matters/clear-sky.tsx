import { t } from "@terno/i18n";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { dayKeyOf } from "@terno/core";
import { ARC, countClearDay, nextChange, nextUp, sunPlace, type Moment } from "~/lib/clear";
import { motionNow, motionToken } from "~/lib/flash";
import { freeUntil } from "~/lib/when";
import { useToday } from "~/state/today";

/**
 * Plan 222: a clear What matters (nothing missed, due today or waiting on you): the horizon with the sun where the clock has
 * it, what you're free until, and the clear days counted on this machine. The same scene in light and dark (the palette's
 * colours, never the clock's night). Read again when the window comes back (focus, visible) and at the one moment the words
 * would change by the clock alone (`nextChange`: a time passing, midnight), never on a polling timer.
 */
export function ClearSky() {
  const moments = useToday((s) => s.moments);
  const answeredDay = useToday((s) => s.answeredDay);
  const ref = useRef<HTMLDivElement>(null);
  const { now, n } = useClearMoment(ref, moments, answeredDay);
  const d = new Date(now);
  return (
    <div ref={ref} className="flex flex-col items-center text-center" data-testid="wm-clear">
      <Horizon hour={d.getHours() + d.getMinutes() / 60} />
      <p className="mt-3 text-lg font-semibold tracking-tight" data-testid="wm-clear-words">
        {freeUntil(nextUp(moments, now), now)}
      </p>
      {n !== null && (
        <p className="mt-0.5 text-xs text-muted-foreground tabular" data-testid="wm-clear-day">
          {t("whatMatters.clear.day", { n })}
        </p>
      )}
    </div>
  );
}

/**
 * The moment it's drawn for, read on mount, when the window is back and at the clock's next change; and today's clear day,
 * counted only once the horizon is on screen in a visible window (a virtualized row can be drawn out of view, Codex's plan
 * critique, 9), and again past midnight, once an answer for the new day says it's still clear (Codex code review, 3: never
 * on yesterday's answer). The number stays hidden until it's counted.
 */
function useClearMoment(ref: RefObject<HTMLElement | null>, moments: readonly Moment[], answeredDay: string | null): { now: number; n: number | null } {
  const [moment, setMoment] = useState<{ now: number; n: number | null }>(() => ({ now: Date.now(), n: null }));
  useEffect(() => {
    let inView = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      const n = inView && answeredDay === dayKeyOf(now) ? countClearDay(now) : undefined;
      setMoment((was) => ({ now, n: n === undefined ? was.n : n }));
      // (a timer's longest wait is about 24.8 days; midnight comes first)
      timer = setTimeout(seen, Math.max(1000, nextChange(moments, now) - now));
    };
    const io = new IntersectionObserver(([e]) => {
      const was = inView;
      inView = e?.isIntersecting === true;
      if (inView && !was) seen();
    });
    if (ref.current) io.observe(ref.current);
    seen();
    window.addEventListener("focus", seen);
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearTimeout(timer);
      io.disconnect();
      window.removeEventListener("focus", seen);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [ref, moments, answeredDay]);
  return moment;
}

/** the sun's radius */
const DISC = 8.5;

/**
 * Plan 480: how long the sun takes to rise. The owner's exception to the 100 ms cap (as new mail's slide, plan 352): a
 * sunrise can't be seen in 100 ms. It follows the setting (300 / 450 / 600 ms at 50 / 75 / 100, the phone's 600 at full),
 * none when motion is off.
 */
export const SUNRISE_MAX = 600;
export const sunriseMs = (ms = motionNow()): number => (ms === 0 ? 0 : Math.min(SUNRISE_MAX, Math.round(ms * 6)));
/** (one id for the rise's animations: a second clearing cancels the first's) */
const SUNRISE = "sunrise";

/**
 * Plan 480 (the phone's plan 477 §2): What matters went clear while you watched, and the sun comes up. By day it rises
 * from under the horizon to its place, its glow coming up with it; at night (resting at the track's foot) it only fades
 * in, at half the time: a sun climbing at night reads wrong. Nothing when motion is off. `el`: the clear sky drawn.
 */
export function riseSun(el: Element | null): void {
  const ms = sunriseMs();
  const sun = el?.querySelector<SVGGElement>("[data-part=sun]");
  if (!el || !sun || ms === 0) return;
  for (const a of el.getAnimations({ subtree: true })) if (a.id === SUNRISE) a.cancel();
  const easing = motionToken("--motion-ease") || "ease-out";
  if (el.querySelector("[data-sun=up]")) {
    sun.animate([{ transform: `translateY(${sun.dataset.drop}px)` }, { transform: "translateY(0)" }], { id: SUNRISE, duration: ms, easing });
    sun.querySelector("[data-part=glow]")?.animate([{ opacity: 0 }, { opacity: 1 }], { id: SUNRISE, duration: ms, easing });
  } else sun.animate([{ opacity: 0 }, { opacity: 1 }], { id: SUNRISE, duration: Math.round(ms / 2), easing });
}

/**
 * The horizon: a hairline, the sun's dotted track over it, and the sun on it in the palette's warm `star` with a soft glow.
 * Before 6:00 and after 18:00 it rests half-hidden at the track's feet. Decorative:
 * the words beside it say everything.
 */
export function Horizon({ hour }: { hour: number }) {
  const id = useId();
  const sun = sunPlace(hour);
  const line = ARC.from[1];
  return (
    <svg viewBox="0 -24 440 120" className="w-full max-w-[440px]" aria-hidden data-testid="wm-horizon" data-sun={sun.up ? "up" : "resting"}>
      <path d={`M${ARC.from.join(" ")} Q${ARC.top.join(" ")} ${ARC.to.join(" ")}`} fill="none" stroke="currentColor" strokeOpacity={0.14} strokeDasharray="1 5" strokeLinecap="round" />
      <g className="text-star">
        <defs>
          <radialGradient id={`${id}glow`}>
            <stop offset="0" stopColor="currentColor" stopOpacity={0.22} />
            <stop offset="1" stopColor="currentColor" stopOpacity={0} />
          </radialGradient>
          <clipPath id={`${id}sky`}>
            <rect x="0" y="-24" width="440" height={line + 24} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${id}sky)`}>
          {/* plan 480: how far under the line it rises from (one disc radius under it), for `riseSun` */}
          <g data-part="sun" data-drop={line - sun.y + DISC}>
            <circle data-part="glow" cx={sun.x} cy={sun.y} r="40" fill={`url(#${id}glow)`} />
            <circle cx={sun.x} cy={sun.y} r={DISC} fill="currentColor" />
          </g>
        </g>
      </g>
      <path d={`M0 ${line}H440`} stroke="currentColor" strokeOpacity={0.18} />
    </svg>
  );
}
