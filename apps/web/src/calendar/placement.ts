// Plans 488, 529, 531. Where each block of Day and Week goes, where the hours first open, and where a block's card stands.
import { addDays, type HourItem } from "@terno/client/calendar/view";
import type { WorkDay } from "@terno/core";

export const HOUR_PX = 48;

/** `hitAbove`/`hitBelow`: free pixels a short block may use around its interval. `clear`: minutes no later block covers. */
export type Placed = HourItem & { left: number; width: number; depth?: number; clear?: number; hitAbove?: number; hitBelow?: number };

/** a later start this far behind leaves the earlier event's title line in view */
const STAGGER = 30;
const INDENT = 20;
const MAX_DEPTH = 3;

/** Week's narrow days: events that start well apart step in over each other's tails, so every title keeps its width.
 * The strip left of each step still reaches the earlier event and its foot. */
function cascade(group: readonly HourItem[]): Placed[] | null {
  const out: Placed[] = [];
  for (const item of group) {
    let depth = 0;
    for (const other of out) {
      if (other.top + other.height <= item.top) continue;
      if (item.top - other.top < STAGGER) return null;
      depth = Math.max(depth, other.depth! + 1);
      other.clear = Math.min(other.clear!, item.top - other.top);
    }
    if (depth > MAX_DEPTH) return null;
    out.push({ ...item, depth, clear: item.height, left: depth * INDENT, width: 100 - depth * INDENT });
  }
  return out;
}

/** dayLayout orders by start and assigns the first free column. Reclaim unused columns
 * to the right when the busiest part of the group doesn't span the whole group. */
function columns(group: readonly HourItem[]): Placed[] {
  return group.map((item) => {
    const { column, columns, top, height } = item;
    let right = columns;
    for (const other of group) {
      if (right <= column + 1 || other.top >= top + height) break;
      if (other.column > column && other.top + other.height > top) right = Math.min(right, other.column);
    }
    return { ...item, left: column * 100 / columns, width: (right - column) * 100 / columns };
  });
}

export function placeBlocks(items: readonly HourItem[], stepped = false): Placed[] {
  const ends: number[] = [];
  const blocks: Placed[] = [];
  for (let first = 0; first < items.length;) {
    let next = first, end = -1;
    while (next < items.length && (next === first || items[next]!.top < end)) {
      end = Math.max(end, items[next]!.top + items[next]!.height);
      ends.push(Math.max(end, ends.at(-1) ?? 0));
      next++;
    }
    const group = items.slice(first, next);
    blocks.push(...((stepped && group.length > 1 && cascade(group)) || columns(group)));
    first = next;
  }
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
      if (intersects(other)) above = Math.max(0, Math.min(above, (top - (other.top + other.height)) * HOUR_PX / 120));
    }
    for (let j = index + 1; j < blocks.length && blocks[j]!.top < top + height + reach; j++) {
      const other = blocks[j]!;
      if (intersects(other)) {
        below = Math.max(0, (other.top - (top + height)) * HOUR_PX / 120);
        break;
      }
    }
    // Room below first: the top edge is what the eye reads the start from.
    block.hitBelow = Math.min(below, extra);
    block.hitAbove = Math.min(above, extra - block.hitBelow);
  }
  return blocks;
}

/** How far past its interval a short block is drawn, in the space it has: one readable line where there is room. It
 * leaves its own start line only when the room below can't hold that line, so the same event sits level on every day. */
export function grown(item: Placed): { above: number; below: number } {
  const exact = item.height * HOUR_PX / 60;
  const below = Math.max(0, Math.min(20 - exact, item.hitBelow ?? 0));
  return { above: Math.max(0, Math.min(18 - exact - below, item.hitAbove ?? 0)), below };
}

export interface OpeningHours {
  /** the working day, in minutes */
  work?: { start: number; end: number };
  /** the first and last minute an event needs in view */
  first?: number;
  last?: number;
  /** the clock, when today is shown */
  now?: number;
  /** the minutes that fit */
  room: number;
}

/** The minute the hours open at: the start of the day's work, with as much of its end as fits, and now always in view. */
export function openingMinute({ work, first, last, now, room }: OpeningHours): number {
  const workStart = work?.start ?? 8 * 60;
  let start = Math.min(workStart, Math.max(6 * 60, first ?? workStart)) - 30;
  const end = Math.max(work?.end ?? 18 * 60, last ?? 0) + 15;
  if (start + room < end) start = Math.max(start, Math.min(end - room, workStart - 30));
  if (now !== undefined) {
    if (now < start + 30) start = now - 60;
    else if (now > start + room - 60) start = now - room + 90;
  }
  return Math.max(0, Math.min(24 * 60 - room, Math.round(start / 30) * 30));
}

/** The stretches of a day outside its working hours, in the grid's minutes: none until hours are set, the whole of a day
 * off. Placed as the events are, so on the day the clocks change they still meet. */
export function offHours(work: WorkDay | undefined, day: number): [number, number][] {
  if (!work) return [];
  if (!work.enabled) return [[0, 1440]];
  const length = addDays(day, 1) - day;
  const at = (minute: number) => {
    const d = new Date(day);
    return minute === 1440 ? 1440 : (new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime() - day) * 1440 / length;
  };
  return ([[0, at(work.start)], [at(work.end), 1440]] as [number, number][]).filter(([from, to]) => to > from);
}

export interface CardPlace {
  /** the block, in the window */
  anchor: { top: number; height: number };
  /** the card's height now, and before a section opened in it */
  height: number;
  resting: number;
  /** room kept under the resting card for a section to open into */
  reserve: number;
  /** the lines the card stays between */
  top: number;
  foot: number;
  /** the foot with no notice there: a notice moves only a card it would cover */
  clear?: number;
  /** how far over its place a section has made the card rise: it stays up while one is open, so what's clicked in it doesn't
   * drop away as the section gets shorter */
  lift?: number;
  /** the block is about to go elsewhere (all day): the card waits for it where it is */
  leaving?: boolean;
}

/** The top of a card beside its block: centred on it, or higher to keep the reserve, but its foot never above the block's.
 * It opens downwards, and rises only once it has reached the foot. */
export function cardTop({ anchor, height, resting, reserve, top, foot, clear = foot, lift = 0, leaving }: CardPlace): { top: number; lift: number } {
  const center = anchor.top + anchor.height / 2;
  // at least the arrow, clear of the card's round corner
  const under = Math.min(resting / 2, Math.max(24, anchor.height / 2));
  const rest = Math.max(center + under - resting, Math.min(center - resting / 2, clear - reserve - resting));
  // a whole pixel, or a half one rounds either way as the card grows
  const risen = leaving ? rest - lift : Math.max(rest - lift, center + under - height);
  const place = Math.round(Math.max(top, Math.min(rest, risen, foot - height)));
  return { top: place, lift: Math.max(0, rest - place) };
}
