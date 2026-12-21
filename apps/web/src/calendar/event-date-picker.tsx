// Plan 486. The shortcuts and the grid share a clock and a single selection path.
import { dateDay, dayStart } from "@terno/client/calendar/view";
import { addUnits, regionClock, type CalendarTime } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { useState } from "react";
import { useWeekStart } from "./state";
import { dayText } from "~/components/when-fields";

export function eventDates(time: CalendarTime, now: number) {
  const clock = time.kind === "zoned" && regionClock(time.zone);
  const today = new Date(clock ? dateDay(clock(now)) : dayStart(now));
  return {
    today,
    tomorrow: addUnits(today, 1, "day"),
    nextWeek: addUnits(today, 1, "week"),
    inTwoWeeks: addUnits(today, 2, "week"),
    nextMonth: addUnits(today, 1, "month"),
  };
}

export function EventDatePicker({ time, selected, onSelect }: { time: CalendarTime; selected: Date; onSelect: (date: Date) => void }) {
  const [dates] = useState(() => eventDates(time, Date.now()));
  return (
    <>
      <div className="flex flex-col gap-0.5 border-r border-hairline pr-2">
        {(Object.keys(dates) as (keyof typeof dates)[]).map((key) => (
          <Button key={key} type="button" variant="ghost" className="h-auto flex-col items-start gap-0 rounded-md px-2 py-1.5"
            aria-current={key === "today" ? "date" : undefined}
            onClick={() => onSelect(dates[key])}>
            <span>{t(`calendar.${key}`)}</span>
            <span className="text-xs font-normal text-muted-foreground">{dayText(dates[key])}</span>
          </Button>
        ))}
      </div>
      <Calendar
        mode="single"
        required
        weekStartsOn={useWeekStart() as 0 | 1}
        today={dates.today}
        selected={selected}
        defaultMonth={selected}
        locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
        onSelect={onSelect}
      />
    </>
  );
}
