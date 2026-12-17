// Plan 488. Keep the whole duration, including each resize handle, clear of other events.
import type { HourItem } from "@terno/client/calendar/view";

export const HOUR_PX = 48;
const hitClearance = 10 * 60 / HOUR_PX;

export type Placed = HourItem & { left: number; width: number; extraHit?: boolean };

/** dayLayout orders by start and assigns the first free column. Reclaim unused columns
 * to the right when the busiest part of the group doesn't span the whole group. */
export function placeBlocks(items: readonly HourItem[]): Placed[] {
  let first = 0;
  let end = 0;
  return items.map((item, index) => {
    const { column, columns, top, height } = item;
    // Five extra pixels on each edge at 48 px/hour. Leave room for the next target too.
    const extraHit = height < 30 && columns === 1 && top - end >= hitClearance && (items[index + 1]?.top ?? 24 * 60) - top - height >= hitClearance;
    if (top >= end) first = index;
    end = Math.max(end, top + height);
    let right = columns;
    for (let j = first; right > column + 1 && j < items.length; j++) {
      const other = items[j]!;
      if (other.top >= top + height) break;
      if (other.column > column && other.top + other.height > top) right = Math.min(right, other.column);
    }
    return { ...item, extraHit, left: column * 100 / columns, width: (right - column) * 100 / columns };
  });
}
