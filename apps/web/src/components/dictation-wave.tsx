import { cn } from "@terno/ui/lib/utils";
import { useEffect, useRef } from "react";
import { motionMs, useAppearance } from "~/lib/appearance";
import { subscribeLevel } from "~/lib/dictation";

/** from one bar to the next, a bar's width, and the tallest one */
const PITCH = 4;
const BAR = 2;
const HEIGHT = 22;
/** how long a bar takes to its place: a captured frame's length (capture.worklet.ts), so the wave moves evenly */
const SLIDE_MS = 64;

/** A bar's height for a loudness of 0…1: a dot for a quiet room, most of the row for a speaking voice. */
export const barHeight = (level: number): number => Math.max(BAR, Math.round(HEIGHT * Math.min(1, level * 1.15) ** 1.6));

/**
 * Plan 588: the voice as it's heard, newest at the right, moving left; dots where nothing is. Drawn on the canvas from
 * the frames themselves, never through React, and only while a bar is sliding in. `live` false: it stands still.
 */
export function DictationWave({ live, className }: { live: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const themeKey = useAppearance((s) => s.themeKey);
  const levels = useRef<number[]>([]);
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    let width = 0;
    let frame = 0;
    let since = 0;
    const draw = (slid: number) => {
      ctx.clearRect(0, 0, width, HEIGHT);
      ctx.fillStyle = getComputedStyle(el).color;
      for (let i = 0; i * PITCH < width + PITCH; i++) {
        const level = levels.current[levels.current.length - 1 - i];
        const h = level === undefined ? BAR : barHeight(level);
        ctx.globalAlpha = h > BAR ? 1 : 0.45;
        ctx.beginPath();
        ctx.roundRect(width - BAR - i * PITCH + (1 - slid) * PITCH, (HEIGHT - h) / 2, BAR, h, BAR / 2);
        ctx.fill();
      }
    };
    const slide = (now: number) => {
      const slid = Math.min(1, Math.max(0, (now - since) / SLIDE_MS));
      draw(slid);
      frame = slid < 1 ? requestAnimationFrame(slide) : 0;
    };
    const measure = () => {
      width = el.clientWidth;
      const scale = devicePixelRatio;
      el.width = Math.round(width * scale);
      el.height = Math.round(HEIGHT * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      draw(1);
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    const off = live
      ? subscribeLevel((level) => {
          // dots after dots look the same moved along: silence draws nothing
          const flat = barHeight(level) === BAR && levels.current.every((l) => barHeight(l) === BAR);
          levels.current.push(level);
          const most = Math.ceil(width / PITCH) + 2;
          if (levels.current.length > most) levels.current.splice(0, levels.current.length - most);
          if (flat) return;
          since = performance.now();
          if (motionMs() === 0) draw(1);
          else frame ||= requestAnimationFrame(slide);
        })
      : undefined;
    return () => {
      off?.();
      size.disconnect();
      cancelAnimationFrame(frame);
    };
    // (themeKey: the ink)
  }, [live, themeKey]);
  return <canvas ref={canvas} aria-hidden data-testid="dictate-wave" style={{ height: HEIGHT }} className={cn("block min-w-0 [mask-image:linear-gradient(to_right,transparent,black_2.5rem)]", live ? "text-foreground" : "text-muted-foreground", className)} />;
}
