// Plan 484. Callers decide which calendars accept this event or import.
import { calendarColorName } from "@terno/client/calendar/colors";
import { memo } from "react";
import { CalendarDot } from "~/calendar/calendar-colors";
import { SelectContent, SelectGroup, SelectItem, SelectLabel } from "@terno/ui/components/select";
import { calendarGroups, type DisplayCalendar } from "./calendar-groups";

export const CalendarOptions = memo(function CalendarOptions({ calendars }: { calendars: readonly DisplayCalendar[] }) {
  return (
    <SelectContent>
      {calendarGroups(calendars).map(({ id, name, calendars: rows }) => (
        <SelectGroup key={id ?? "standalone"}>
          {name && <SelectLabel><span className="truncate" title={name}>{name}</span></SelectLabel>}
          {rows.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              <span className="flex min-w-0 items-center gap-2">
                <CalendarDot color={calendarColorName(c.color)} />
                <span className="truncate" title={c.label}>{c.rowName}</span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      ))}
    </SelectContent>
  );
});
