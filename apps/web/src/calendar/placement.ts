// Plan 488. Keep the whole duration, including each resize handle, clear of other events.
import type { HourItem } from "@terno/client/calendar/view";

export const HOUR_PX = 48;

export type Placed = HourItem & { left: number; width: number };

/** dayLayout orders by start and assigns the first free column. Reclaim unused columns
 * to the right when the busiest part of the group doesn't span the whole group. */
export function placeBlocks(items: readonly HourItem[]): Placed[] {
  let first = 0;
  let end = 0;
  return items.map((item, index) => {
    const { column, columns, top, height } = item;
    if (top >= end) first = index;
    end = Math.max(end, top + height);
    let right = columns;
    for (let j = first; right > column + 1 && j < items.length; j++) {
      const other = items[j]!;
      if (other.top >= top + height) break;
      if (other.column > column && other.top + other.height > top) right = Math.min(right, other.column);
    }
    return { ...item, left: column * 100 / columns, width: (right - column) * 100 / columns };
  });
}
