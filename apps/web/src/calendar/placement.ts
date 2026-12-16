// Plan 475: where Day's and Week's blocks sit across a day's column, from the shared layout's columns.

import type { HourItem } from "@terno/client/calendar/view";

/** a block's place across its day, in % of the column, and its minutes in the clear (before one stacks over it) */
export type Placed = HourItem & { left: number; width: number; clear: number };
/** Minutes apart two overlapping starts must be for the later to stack over the earlier (its title line stays clear). */
const STACK_APART = 30;

/**
 * Where each of a day's blocks sits across the column. Overlapping events whose starts are half an hour or more apart
 * stack (each later one indented a step over those still running), so every title keeps most of the width; a cluster
 * with two starting together goes side by side, each in its column.
 */
export function placeBlocks(items: readonly HourItem[], wide = false): Placed[] {
  // Day has enough width to show each full duration, including both resize handles.
  if (wide) return items.map((a) => ({ ...a, left: (a.column / a.columns) * 100, width: 100 / a.columns, clear: a.height }));
  const out: Placed[] = [];
  let cluster: HourItem[] = [];
  let end = -1;
  const flush = () => {
    const stacks = cluster.every((a, i) => cluster.slice(0, i).every((b) => b.top + b.height <= a.top || a.top - b.top >= STACK_APART));
    for (const [i, a] of cluster.entries()) {
      if (stacks) {
        const depth = cluster.slice(0, i).filter((b) => b.top + b.height > a.top).length;
        const left = Math.min(depth * 20, 60);
        const over = cluster.slice(i + 1).find((b) => b.top < a.top + a.height);
        out.push({ ...a, left, width: 100 - left, clear: over ? over.top - a.top : a.height });
      } else out.push({ ...a, left: (a.column / a.columns) * 100, width: 100 / a.columns, clear: a.height });
    }
    cluster = [];
  };
  for (const item of [...items].sort((a, b) => a.top - b.top || b.height - a.height)) {
    if (cluster.length && item.top >= end) flush();
    cluster.push(item);
    end = Math.max(end, item.top + item.height);
  }
  if (cluster.length) flush();
  return out;
}

