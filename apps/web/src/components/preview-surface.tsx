import { CUSTOM_PREFIX, THEME_TOKENS, type ThemeMode } from "@terno/core";
import { fontPaint, type DesignDefinition } from "@terno/ui/designs/index";
import type { Theme } from "@terno/ui/themes/registry";
import { cn } from "@terno/ui/lib/utils";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface Props {
  /** the canvas's own width, and the range its height takes, following the panel's shape */
  width: number;
  height: { min: number; max: number };
  design: DesignDefinition;
  /** the palette shown, and the [data-theme] it builds on (a custom theme's base) */
  theme: Theme;
  base: string;
  mode: ThemeMode;
  className?: string;
  /** the canvas's test id and data attributes */
  data: Record<`data-${string}`, string | undefined>;
  /** plan 501: a picture that can be tried: what it draws is reached and pressed (its still parts are inert themselves) */
  live?: boolean;
  children: ReactNode;
}

/**
 * Plans 98 and 297: a picture of the app drawn at its real sizes, in an appearance of its own ([data-design], [data-theme],
 * its own light or dark, a custom palette's tokens), so it can show a choice the window isn't in, scaled down to fit its
 * panel. Its panes divide its own width, not the window's (--shell-w). Inert and hidden from assistive
 * tech (what it shows is said in words beside it), unless it's `live`.
 */
export function PreviewSurface({ width, height, design, theme, base, mode, className, data, live = false, children }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 0, h: height.min });
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => {
      const h = Math.min(height.max, Math.max(height.min, Math.round((width * el.clientHeight) / Math.max(1, el.clientWidth))));
      setFit({ scale: Math.min(el.clientWidth / width, el.clientHeight / h), h });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height.min, height.max]);
  const custom = theme.id.startsWith(CUSTOM_PREFIX) ? Object.fromEntries(THEME_TOKENS.map((k) => [`--${k}`, theme.tokens[k]])) : {};
  return (
    // (not measured yet, it's hidden at its real size, not at none: what's in it may measure itself, as the toolbar does)
    <div ref={frame} className="relative flex size-full items-center justify-center" aria-hidden={live ? undefined : true} inert={!live}>
      <div
        {...data}
        data-setup-surface=""
        data-design={design.id}
        data-font={fontPaint(design)["data-font"]}
        data-theme={base}
        data-mode={mode}
        className={cn("absolute top-1/2 left-1/2 font-sans text-foreground", mode, className)}
        style={{ ...custom, ...fontPaint(design).style, colorScheme: mode, "--shell-w": `${width}px`, width, height: fit.h, transform: `translate(-50%, -50%) scale(${fit.scale || 1})`, visibility: fit.scale ? undefined : "hidden" } as React.CSSProperties}
      >
        {children}
      </div>
    </div>
  );
}
