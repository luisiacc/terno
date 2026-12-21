// Plan 488. Keep the whole duration, including each resize handle, clear of other events.
import type { HourItem } from "@terno/client/calendar/view";

export const HOUR_PX = 48;

export type Placed = HourItem & { left: number; width: number; hitAbove?: number; hitBelow?: number };

/** dayLayout orders by start and assigns the first free column. Reclaim unused columns
 * to the right when the busiest part of the group doesn't span the whole group. */
export function placeBlocks(items: readonly HourItem[]): Placed[] {
  let first = 0;
  let end = 0;
  const ends: number[] = [];
  const blocks: Placed[] = items.map((item, index) => {
    const { column, columns, top, height } = item;
    if (top >= end) first = index;
    end = Math.max(end, top + height);
    ends.push(end);
    let right = columns;
    for (let j = first; right > column + 1 && j < items.length; j++) {
      const other = items[j]!;
      if (other.top >= top + height) break;
      if (other.column > column && other.top + other.height > top) right = Math.min(right, other.column);
    }
    return { ...item, left: column * 100 / columns, width: (right - column) * 100 / columns };
  });
  // Split vacant space at its midpoint, considering only blocks in the same horizontal space.
  // The running end bounds the backward search even when a long meeting started much earlier.
  for (const [index, block] of blocks.entries()) {
    const { top, height, left, width } = block;
    const extra = 24 - height * HOUR_PX / 60;
    if (extra <= 0) continue;
    const reach = extra * 120 / HOUR_PX;
    const intersects = (other: Placed) => other.left < left + width - 1e-8 && other.left + other.width > left + 1e-8;
    let above = top * HOUR_PX / 60;
    let below = (1440 - top - height) * HOUR_PX / 60;
    for (let j = index - 1; j >= 0 && ends[j]! > top - reach; j--) {
      const other = blocks[j]!;
      if (intersects(other)) above = Math.min(above, (top - (other.top + other.height)) * HOUR_PX / 120);
    }
    for (let j = index + 1; j < blocks.length && blocks[j]!.top < top + height + reach; j++) {
      const other = blocks[j]!;
      if (intersects(other)) {
        below = (other.top - (top + height)) * HOUR_PX / 120;
        break;
      }
    }
    block.hitAbove = Math.min(above, Math.max(extra / 2, extra - below));
    block.hitBelow = Math.min(below, extra - block.hitAbove);
  }
  return blocks;
}
