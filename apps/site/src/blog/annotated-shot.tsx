import manifest from "../shots.json";
import type { SiteCopy } from "../copy";
import type { ShotName } from "../parts/shot";
import type { ShotCallout } from "./types";

const size = (name: string) => (manifest as Record<string, { width: number; height: number }>)[name];

/** Compute a clean quadratic curve from the numbered pin edge to the target point, plus an arrowhead triangle. */
function arrowGeometry(pin: { x: number; y: number }, tip: { x: number; y: number }, pinR: number, headLen: number) {
  const dx = tip.x - pin.x;
  const dy = tip.y - pin.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const sx = pin.x + ux * (pinR + 3);
  const sy = pin.y + uy * (pinR + 3);
  const ex = tip.x - ux * (headLen * 0.65);
  const ey = tip.y - uy * (headLen * 0.65);
  // gentle perpendicular bend proportional to segment length
  const bend = Math.min(22, dist * 0.14);
  const mx = (sx + ex) / 2 - uy * bend;
  const my = (sy + ey) / 2 + ux * bend;
  // tangent at endpoint comes from control point -> tip
  const tdx = tip.x - mx;
  const tdy = tip.y - my;
  const tdist = Math.hypot(tdx, tdy) || 1;
  const tux = tdx / tdist;
  const tuy = tdy / tdist;
  const wing = headLen * 0.56;
  const bx = tip.x - tux * headLen;
  const by = tip.y - tuy * headLen;
  const p1 = `${tip.x.toFixed(1)},${tip.y.toFixed(1)}`;
  const p2 = `${(bx - tuy * wing).toFixed(1)},${(by + tux * wing).toFixed(1)}`;
  const p3 = `${(bx + tuy * wing).toFixed(1)},${(by - tux * wing).toFixed(1)}`;
  return {
    path: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    head: `${p1} ${p2} ${p3}`,
  };
}

/**
 * A real Atelier screenshot with optional SVG highlight boxes, curved pointing arrows and numbered badges (plan 361).
 * Uses only SVG presentation attributes (no inline `style=`, CSP-clean) and pairs numbered pins with a crisp legend
 * below the frame so annotations stay readable at phone widths and with JavaScript disabled.
 */
export function AnnotatedShot({
  name,
  copy,
  caption,
  narrow,
  staged,
  callouts,
}: {
  name: ShotName;
  copy: SiteCopy;
  caption: string;
  narrow?: boolean;
  staged?: boolean;
  callouts?: readonly ShotCallout[];
}) {
  const base = `${name}-light`;
  const dims = size(base)!;
  // Scale badge/stroke cleanly relative to screenshot native resolution (e.g. 390px detail vs 1440px full window)
  const scale = Math.max(0.85, Math.min(2.35, dims.width / 560));
  const strokeW = Number((2.2 * scale).toFixed(2));
  const pinR = Number((13 * scale).toFixed(2));
  const headLen = Number((9.5 * scale).toFixed(2));
  const fontSize = Number((13.5 * scale).toFixed(2));
  const boxRx = Number((8 * scale).toFixed(2));
  const sizes = narrow ? "(min-width: 480px) 440px, calc(100vw - 2.5rem)" : staged ? "(min-width: 900px) 768px, calc(100vw - 2.5rem)" : "(min-width: 700px) 640px, calc(100vw - 2.5rem)";
  const fullHref = `/shots/${base}@2x.webp`;

  return (
    <figure className={`${staged ? "" : "mt-8"} ${narrow ? "max-w-[440px]" : ""}`}>
      <div className="blog-shot-frame">
        <img
          src={`/shots/${base}.webp`}
          srcSet={`/shots/${base}.webp ${dims.width}w, ${fullHref} ${dims.width * 2}w`}
          sizes={sizes}
          width={dims.width}
          height={dims.height}
          alt={copy.alt[name]}
          loading="lazy"
          decoding="async"
          className="block h-auto w-full"
        />
        {callouts && callouts.length > 0 && (
          <svg
            viewBox={`0 0 ${dims.width} ${dims.height}`}
            className="blog-shot-overlay"
            aria-hidden="true"
            focusable="false"
          >
            {callouts.map((c) => {
              const arrow = arrowGeometry(c.pin, c.tip, pinR, headLen);
              return (
                <g key={c.n}>
                  <rect
                    x={c.box.x}
                    y={c.box.y}
                    width={c.box.w}
                    height={c.box.h}
                    rx={boxRx}
                    fill="#2f5bff"
                    fillOpacity="0.09"
                    stroke="#2f5bff"
                    strokeWidth={strokeW}
                  />
                  <path
                    d={arrow.path}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={Number((strokeW * 2.1).toFixed(2))}
                    strokeLinecap="round"
                  />
                  <path
                    d={arrow.path}
                    fill="none"
                    stroke="#2f5bff"
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                  />
                  <polygon points={arrow.head} fill="#2f5bff" />
                  <circle cx={c.pin.x} cy={c.pin.y} r={Number((pinR + 2).toFixed(2))} fill="#ffffff" />
                  <circle cx={c.pin.x} cy={c.pin.y} r={pinR} fill="#2f5bff" />
                  <text
                    x={c.pin.x}
                    y={c.pin.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#ffffff"
                    fontSize={fontSize}
                    fontWeight="700"
                    fontFamily="-apple-system, BlinkMacSystemFont, system-ui, sans-serif"
                  >
                    {c.n}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {callouts && callouts.length > 0 && (
        <ol className="blog-shot-legend" aria-label="Screenshot callouts">
          {callouts.map((c) => (
            <li key={c.n}>
              <span className="blog-shot-badge" aria-hidden="true">
                {c.n}
              </span>
              <span>{c.label}</span>
            </li>
          ))}
        </ol>
      )}
      <figcaption className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13.5px] leading-[1.5] text-(--plain-muted)">
        <span className="text-pretty">{caption}</span>
        <a href={fullHref} className="shrink-0 font-medium text-(--plain-fg) underline decoration-(--plain-line) underline-offset-4 transition-colors duration-100 hover:decoration-(--plain-fg)">
          Full size
        </a>
      </figcaption>
    </figure>
  );
}
