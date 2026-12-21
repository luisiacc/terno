import { dayDate } from "@terno/client/calendar/view";
import { dayOf, partsOf, withDate, withParts } from "@terno/client/calendar/draft";
import type { CalendarTime } from "@terno/core";
import { getLocale } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Time, TimeField } from "@terno/ui/components/time-field";
import { CalendarDays } from "@terno/ui/icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dayText } from "~/components/when-fields";
import { useWeekStart } from "./state";
import { EventDatePicker } from "./event-date-picker";

/** A day (BoardUI's date picker) and, for a timed event, a time of day (its Time Field). */
export function When({ id, time, label, testId, disabled, invalid, complete, onCompleteChange, onChange }: { complete: boolean; onCompleteChange: (value: boolean) => void; id: string; time: CalendarTime; label: string; testId: string; disabled: boolean; invalid?: boolean; onChange: (next: CalendarTime) => void }) {
  const [open, setOpen] = useState(false);
  const { date, minutes } = partsOf(time);
  const field = useRef<HTMLDivElement>(null);
  const [reset, setReset] = useState(0);
  const segment = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (segment.current === null) return;
    field.current?.querySelectorAll<HTMLElement>('[role="spinbutton"]')[segment.current]?.focus({ preventScroll: true });
    segment.current = null;
  }, [reset]);
  const [typed, setTyped] = useState<number | null>(minutes);
  useEffect(() => setTyped(minutes), [minutes]);
  // React Aria resets a partially typed segment when the controlled Time object changes.
  const value = useMemo(() => typed === null ? null : new Time(Math.floor(typed / 60), typed % 60), [typed]);
  const day = dayOf(date);
  const first = useWeekStart();
  return (
    <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" onKeyDown={(e) => {
      // Cover both the trigger and its portal while focus moves into the picker.
      if (open && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
    }}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          render={
            <Button type="button" id={id} variant="outline" data-testid={`${testId}-date`} aria-label={`${label}: ${dayText(day)}`} aria-invalid={invalid || undefined} className="h-8 min-w-28 flex-1 justify-start gap-1.5 rounded-md px-2 text-sm font-normal text-foreground [&_svg]:text-muted-foreground">
              <CalendarDays className="size-[1.15em]" aria-hidden />
              <span className="truncate">{dayText(day)}</span>
            </Button>
          }
        />
        <PopoverContent side="bottom" align="start" sideOffset={6} data-own-keys data-testid={`${testId}-picker`} aria-label={label}
          className="max-h-(--available-height) w-auto max-w-(--available-width) flex-row gap-2.5 overflow-auto rounded-[calc(var(--radius-md)+var(--spacing)*2.5)] p-2.5">
          <EventDatePicker first={first} time={time} selected={day} onSelect={(d) => {
            setOpen(false);
            const next = dayDate(d.getTime());
            if (next !== date) onChange(withDate(time, next));
          }} />
        </PopoverContent>
      </Popover>
      {minutes !== null && (
        <div
          ref={field}
          onKeyDownCapture={(e) => {
            if (e.nativeEvent.isComposing || disabled) return;
            if (e.key === "Enter" && complete && typed !== null) {
              e.stopPropagation();
              e.preventDefault();
              if (typed !== minutes) onChange(withParts(time, date, typed));
            } else if (e.key === "Escape" && (!complete || typed !== minutes)) {
              e.stopPropagation();
              e.preventDefault();
              // Aria retains the last complete value behind an empty segment.
              // Remount only for this case, preserving the active segment.
              if (!complete) {
                segment.current = Array.from(e.currentTarget.querySelectorAll('[role="spinbutton"]')).indexOf(e.target as Element);
                setReset((n) => n + 1);
              }
              setTyped(minutes);
            }
          }}
          // the time is saved when it's left whole (each segment typed isn't a save of its own)
          onBlur={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null) || !complete || typed === null || typed === minutes) return;
            onChange(withParts(time, date, typed));
          }}
        >
          <TimeField
            key={reset}
            data-testid={`${testId}-time`}
            aria-label={label}
            locale={getLocale() === "en" ? "en-US" : getLocale()}
            hourCycle={getLocale() === "en" ? 12 : 24}
            isDisabled={disabled}
            isInvalid={invalid || !complete}
            onCompleteChange={onCompleteChange}
            value={value}
            onChange={(v) => setTyped(v ? v.hour * 60 + v.minute : null)}
            className="w-30 shrink-0"
          />
        </div>
      )}
    </div>
  );
}
