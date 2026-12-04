/**
 * Plan 305: the usage pages' charts, as inline SVG built on the server: no script (the CSP forbids it), nothing loaded.
 * One series each, one axis, thin marks; each column has a hit area as wide as its slot whose <title> is the native
 * tooltip, and CSS brings the hovered mark forward. Colours come from the stylesheet's tokens (classes, never
 * presentation attributes), so dark mode follows. Every number placed in the SVG is finite and rounded; every text goes
 * through `html`. The tables under each chart carry the same numbers, for screen readers and for exact values.
 */
import { html, type Html } from "./html";

export interface Point {
  /** the axis label (a short month) */
  label: string;
  value: number;
  /** the tooltip: the label and the value in full */
  title: string;
  /** the month the page is about */
  current?: boolean;
}

const W = 480;
const H = 210;
const M = { top: 18, right: 8, bottom: 26, left: 44 };
const PW = W - M.left - M.right;
const PH = H - M.top - M.bottom;

/** a finite number, rounded for the SVG */
const n = (v: number) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : 0);

/** about four round steps from zero up past `max` */
export function niceTicks(max: number): number[] {
  if (!(max > 0) || !Number.isFinite(max)) return [0, 1];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let t = 0; t <= max + step * 0.001; t += step) ticks.push(t);
  if (ticks.at(-1)! < max) ticks.push(ticks.at(-1)! + step);
  return ticks;
}

function frame(label: string, summary: string, ticks: number[], format: (v: number) => string, y: (v: number) => number, points: Point[], x: (i: number) => number, body: Html): Html {
  return html`<figure class="chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}"><title>${label}</title><desc>${summary}</desc>
      ${ticks.map((t) => html`<line class="grid" x1="${M.left}" x2="${W - M.right}" y1="${n(y(t))}" y2="${n(y(t))}"></line><text class="tick" x="${M.left - 8}" y="${n(y(t) + 4)}" text-anchor="end">${format(t)}</text>`)}
      ${points.map((p, i) => html`<text class="tick${p.current ? " now" : ""}" x="${n(x(i))}" y="${H - 8}" text-anchor="middle">${p.label}</text>`)}
      ${body}
    </svg>
  </figure>`;
}

/** Bars from one baseline: 4px rounded ends, square at the baseline, at most 24px wide; the current month's labelled. */
export function barChart(o: { label: string; summary: string; points: Point[]; format: (v: number) => string }): Html {
  const ticks = niceTicks(Math.max(...o.points.map((p) => p.value), 0));
  const top = ticks.at(-1)!;
  const y = (v: number) => M.top + PH - (v / top) * PH;
  const slot = PW / Math.max(o.points.length, 1);
  const x = (i: number) => M.left + slot * (i + 0.5);
  const bw = Math.min(24, slot * 0.6);
  const bars = o.points.map((p, i) => {
    const h = Math.max(0, y(0) - y(p.value));
    const r = Math.min(4, h, bw / 2);
    const x0 = x(i) - bw / 2;
    const base = y(0);
    // up from the baseline, round over the top, back down: square at the baseline
    const d = h > 0 ? `M${n(x0)} ${n(base)}V${n(base - h + r)}Q${n(x0)} ${n(base - h)} ${n(x0 + r)} ${n(base - h)}H${n(x0 + bw - r)}Q${n(x0 + bw)} ${n(base - h)} ${n(x0 + bw)} ${n(base - h + r)}V${n(base)}Z` : "";
    return html`<g class="col${p.current ? " now" : ""}"><title>${p.title}</title><rect class="hit" x="${n(x(i) - slot / 2)}" y="${M.top}" width="${n(slot)}" height="${PH}"></rect>${d ? html`<path class="bar" d="${d}"></path>` : ""}${p.current && h > 0 ? html`<text class="value" x="${n(x(i))}" y="${n(base - h - 6)}" text-anchor="middle">${o.format(p.value)}</text>` : ""}</g>`;
  });
  return frame(o.label, o.summary, ticks, o.format, y, o.points, x, html`<line class="axis" x1="${M.left}" x2="${W - M.right}" y1="${n(y(0))}" y2="${n(y(0))}"></line>${bars}`);
}

/** A 2px line with markers, against a dashed reference (the $15 price); the scale always reaches the reference. */
export function lineChart(o: { label: string; summary: string; points: Point[]; format: (v: number) => string; reference: { value: number; label: string } }): Html {
  const ticks = niceTicks(Math.max(...o.points.map((p) => p.value), o.reference.value));
  const top = ticks.at(-1)!;
  const y = (v: number) => M.top + PH - (v / top) * PH;
  const slot = PW / Math.max(o.points.length, 1);
  const x = (i: number) => M.left + slot * (i + 0.5);
  const ref = y(o.reference.value);
  // a gap where a month had no users (a negative value): the line doesn't pretend it was zero
  const segments: string[] = [];
  let open = "";
  o.points.forEach((p, i) => {
    if (!(p.value >= 0)) {
      if (open) segments.push(open);
      open = "";
      return;
    }
    open += `${open ? "L" : "M"}${n(x(i))} ${n(y(p.value))}`;
  });
  if (open) segments.push(open);
  const marks = o.points.map((p, i) =>
    !(p.value >= 0)
      ? html`<g class="col"><title>${p.title}</title><rect class="hit" x="${n(x(i) - slot / 2)}" y="${M.top}" width="${n(slot)}" height="${PH}"></rect></g>`
      : html`<g class="col${p.current ? " now" : ""}"><title>${p.title}</title><rect class="hit" x="${n(x(i) - slot / 2)}" y="${M.top}" width="${n(slot)}" height="${PH}"></rect><circle class="dot" cx="${n(x(i))}" cy="${n(y(p.value))}" r="4"></circle>${p.current ? html`<text class="value" x="${n(x(i))}" y="${n(y(p.value) - 10)}" text-anchor="middle">${o.format(p.value)}</text>` : ""}</g>`,
  );
  return frame(
    o.label,
    o.summary,
    ticks,
    o.format,
    y,
    o.points,
    x,
    html`<line class="axis" x1="${M.left}" x2="${W - M.right}" y1="${n(y(0))}" y2="${n(y(0))}"></line>
      <line class="ref" x1="${M.left}" x2="${W - M.right}" y1="${n(ref)}" y2="${n(ref)}"></line><text class="ref-label" x="${W - M.right}" y="${n(ref - 6)}" text-anchor="end">${o.reference.label}</text>
      ${segments.map((d) => html`<path class="line" d="${d}"></path>`)}${marks}`,
  );
}

/** A thin share bar inside a table cell (its number stands beside it). */
export function share(fraction: number): Html {
  const pct = Math.max(0, Math.min(100, Number.isFinite(fraction) ? fraction * 100 : 0));
  return html`<span class="share" aria-hidden="true"><span style="width:${n(pct)}%"></span></span>`;
}

/** A meter for the guard: how much of the ceiling is used; the text beside it says it too. */
export function meter(fraction: number): Html {
  const pct = Math.max(0, Math.min(100, Number.isFinite(fraction) ? fraction * 100 : 0));
  return html`<span class="meter${pct >= 100 ? " full" : ""}" aria-hidden="true"><span style="width:${n(pct)}%"></span></span>`;
}
