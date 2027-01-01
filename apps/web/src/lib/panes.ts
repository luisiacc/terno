import { local } from "~/lib/storage";

/**
 * Plan 21: the sidebar's and the list's widths, chosen by dragging their
 * edges and remembered on this device. CSS does the layout (globals.css
 * `app-panes` clamps these variables against the window on every frame);
 * this module keeps the limits, the stored widths and the math a drag or a
 * key press needs. Unset, each pane is its design's default. Plan 236: the
 * list's column keeps a width for each thing that fills it (the mail list,
 * What matters' feed), behind the one edge and the one variable. Plan 590: so
 * does List once something is open beside it, whatever fills it: half the room
 * until the edge is moved.
 */
import { create } from "zustand";
import type { DesignDefinition } from "@terno/ui/designs/index";

export type Pane = "sidebar" | "list";
/** what the list's column is (plans 236, 590: Split's list, Split's feed, List with something open beside it): each has its own width */
export type Column = "list" | "feed" | "beside";

/** px; globals.css repeats them in `app-panes` (a unit test keeps the two in step). The reader's minimum is the design's (`layout.readerMin`). */
export const LIMITS: Record<Pane, { min: number; max: number }> = {
  sidebar: { min: 200, max: 360 },
  list: { min: 300, max: 640 },
};
/** ← → move by STEP, with Shift by BIG_STEP */
export const STEP = 16;
export const BIG_STEP = 64;

export const PANES_KEY = "terno:panes";
/** the CSS variable each pane's chosen width goes in (on <html>) */
export const PANE_VAR: Record<Pane, string> = { sidebar: "--pane-sidebar", list: "--pane-list" };

export type PaneWidths = Record<"sidebar" | Column, number | null>;
const NONE: PaneWidths = { sidebar: null, list: null, feed: null, beside: null };

const valid = (pane: Pane, v: unknown, max = LIMITS[pane].max): number | null => (typeof v === "number" && Number.isFinite(v) && v >= LIMITS[pane].min && v <= max ? Math.round(v) : null);

/** What was stored, each pane on its own: anything unreadable or out of range is that pane's default. */
export function parsePanes(raw: string | null): PaneWidths {
  try {
    const v = (raw === null ? null : JSON.parse(raw)) as { v?: unknown; sidebar?: unknown; list?: unknown; feed?: unknown; beside?: unknown } | null;
    if (!v || typeof v !== "object" || v.v !== 1) return NONE;
    // `feed` and `beside` came later (plans 236, 590): a value stored before them has none, the default width
    return { sidebar: valid("sidebar", v.sidebar), list: valid("list", v.list), feed: valid("list", v.feed), beside: valid("list", v.beside, Infinity) };
  } catch {
    return NONE;
  }
}

export function loadPanes(storage: Pick<Storage, "getItem"> | null = local()): PaneWidths {
  try {
    return parsePanes(storage?.getItem(PANES_KEY) ?? null);
  } catch {
    return NONE;
  }
}

export function savePanes(w: PaneWidths, storage: Pick<Storage, "setItem" | "removeItem"> | null = local()): void {
  try {
    if (w.sidebar === null && w.list === null && w.feed === null && w.beside === null) storage?.removeItem(PANES_KEY);
    else storage?.setItem(PANES_KEY, JSON.stringify({ v: 1, sidebar: w.sidebar, list: w.list, feed: w.feed, beside: w.beside }));
  } catch {
    // full or unavailable storage: the width holds for this session
  }
}

/**
 * The widest a pane can be in this window: its own max, and what leaves the
 * reader its room (the sidebar also leaves the list its min). Never below the
 * pane's min (a window narrower than all three mins shrinks the reader).
 */
/** what a design says about the room its panes share: the reader's minimum, and the gap between cards (plan 250; `--pane-gap`) */
export type PaneRoom = Pick<DesignDefinition["layout"], "readerMin" | "paneGap">;
/** the gaps the shell keeps outside the panes, out of the reader's room: after the sidebar, after the list, and the right inset */
export const SHELL_GAPS = 3;
export const shellChrome = (room: Pick<PaneRoom, "paneGap">): number => SHELL_GAPS * room.paneGap;

export function maxWidth(pane: Pane, viewport: number, sidebarNow: number, design: PaneRoom): number {
  const room = (pane === "sidebar" ? viewport - design.readerMin - LIMITS.list.min : viewport - design.readerMin - sidebarNow) - shellChrome(design);
  // (List beside what's open shares the window: only the reader's minimum holds it back)
  const most = widthKey(pane) === "beside" ? Infinity : LIMITS[pane].max;
  return Math.max(LIMITS[pane].min, Math.min(most, Math.floor(room)));
}

export function clampWidth(pane: Pane, width: number, viewport: number, sidebarNow: number, design: PaneRoom): number {
  return Math.round(Math.max(LIMITS[pane].min, Math.min(maxWidth(pane, viewport, sidebarNow, design), width)));
}

/** A key on a focused handle: the width it asks for, "reset", or null (not ours). */
export function keyWidth(key: string, shift: boolean, now: number, max: number, pane: Pane): number | "reset" | null {
  if (key === "ArrowRight") return Math.min(max, now + (shift ? BIG_STEP : STEP));
  if (key === "ArrowLeft") return Math.max(LIMITS[pane].min, now - (shift ? BIG_STEP : STEP));
  if (key === "Home") return LIMITS[pane].min;
  if (key === "End") return max;
  if (key === "Enter") return "reset";
  return null;
}

export const usePanes = create<PaneWidths>(() => loadPanes());

/** what fills the list's column now: its edge reads and writes this one's width */
let column: Column = "list";

/** where a pane's width is kept: the list's edge, the column's showing now */
export const widthKey = (pane: Pane): "sidebar" | Column => (pane === "list" ? column : pane);

/** the width stored for a pane as it shows now (null: the design's) */
export const storedWidth = (pane: Pane): number | null => usePanes.getState()[widthKey(pane)];

/** Plan 236: the column now shows `next`, at its own width (the variable written before the paint that shows it). */
export function showColumn(next: Column): void {
  if (next === column) return;
  column = next;
  previewWidth("list", usePanes.getState()[next]);
}

/** Writes a pane's width to its variable (null: the design's default). The layout follows in the next frame; nothing renders. */
export function previewWidth(pane: Pane, width: number | null): void {
  const style = document.documentElement.style;
  if (width === null) style.removeProperty(PANE_VAR[pane]);
  else style.setProperty(PANE_VAR[pane], `${width}px`);
}

/** The pane's width from now on (null: back to the design's default): applied, kept and stored once, for what it shows now. */
export function commitWidth(pane: Pane, width: number | null): void {
  previewWidth(pane, width);
  const key = widthKey(pane);
  if (usePanes.getState()[key] === width) return;
  usePanes.setState({ [key]: width });
  savePanes(usePanes.getState());
}

// the stored widths are on <html> before React's first commit: no frame at the default (the column starts as the list;
// What matters' own is written by showColumn in the commit that shows it)
if (typeof document !== "undefined") for (const pane of ["sidebar", "list"] as const) previewWidth(pane, storedWidth(pane));
