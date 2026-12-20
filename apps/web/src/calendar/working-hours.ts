import { timeText, weekdayLong } from "@terno/client/calendar/format";
import type { WorkDay } from "@terno/core";
import { weekStart } from "./state";

export function workWeek(days: readonly WorkDay[]) {
  const first = weekStart();
  return days.map((_, offset) => {
    const index = (first + offset) % 7;
    return { index, label: weekdayLong(+new Date(2023, 0, 1 + index)), day: days[index]! };
  });
}

export const workTime = (minutes: number) => minutes === 1440 ? "24:00" : timeText(+new Date(2023, 0, 1, 0, minutes));
