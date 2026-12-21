// Plan 529: the arrows on a focused event go to the event beside it. Only j and k turn the page.
export interface EventSpot { day: number; top: number; left: number; height: number }

const DAY = 86_400_000;
const between = (a: number, b: number) => Math.round((b - a) / DAY);

/** The index of the event an arrow reaches: beside it on the day, else on the nearest day that way (above and below:
 * the same weekday, in Month). */
export function neighbor(spots: readonly EventSpot[], from: number, key: string): number {
  const at = spots[from]!;
  const forward = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
  const sideways = key === "ArrowLeft" || key === "ArrowRight";
  let best = -1, bestDays = Infinity, bestGap = Infinity;
  spots.forEach((spot, index) => {
    if (index === from) return;
    const days = between(at.day, spot.day) * forward;
    let gap = Math.abs(spot.top - at.top);
    if (days < 0) return;
    if (days === 0) {
      if (sideways) {
        const beside = (spot.left - at.left) * forward > 1 && spot.top < at.top + at.height && at.top < spot.top + spot.height;
        if (!beside) return;
        gap = Math.abs(spot.left - at.left);
      } else {
        const ahead = spot.top - at.top || index - from;
        if (ahead * forward <= 0) return;
      }
    } else if (!sideways) {
      if (days % 7) return;
      gap = spot.top * forward;
    }
    if (days < bestDays || (days === bestDays && gap < bestGap)) [best, bestDays, bestGap] = [index, days, gap];
  });
  return best;
}

/** Moves the focus for a plain arrow on an event. The arrow is the event's even where there's nothing that way. */
export function moveBetweenEvents(from: HTMLElement, key: string): void {
  if (!from.dataset.eventDay) return;
  const scope = from.closest("[role=dialog], [data-testid=calendar-main]");
  const all = Array.from(scope?.querySelectorAll<HTMLElement>("[data-event-day]") ?? []);
  const spots = all.map((el) => {
    const { top, left, height } = el.getBoundingClientRect();
    return { day: Number(el.dataset.eventDay), top, left, height };
  });
  const next = all[neighbor(spots, all.indexOf(from), key)];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
