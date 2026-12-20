import type { AvailabilityDay } from "@terno/client/calendar/availability";
import { dayShort, openingTime } from "@terno/client/calendar/format";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { Pagination } from "@terno/ui/components/pagination";
import { useState } from "react";
import type { DisplayCalendar } from "./calendar-groups";
import { CalendarDisclosure } from "./disclosure";

type Props = { refreshing?: boolean; days: AvailabilityDay[]; calendars: readonly DisplayCalendar[] };

export function AvailabilityDays(props: Props) {
  return <CalendarDisclosure className="border-t border-hairline pt-2">
    <CollapsibleTrigger className="rounded-md py-1 font-medium">{t("calendar.dailyAvailability")}</CollapsibleTrigger>
    <CollapsiblePanel><Days {...props} /></CollapsiblePanel>
  </CalendarDisclosure>;
}

function Days({ days, calendars, refreshing }: Props) {
  const [week, setWeek] = useState(0);
  const [selected, select] = useState<number>();
  const at = Math.min(week, Math.floor((days.length - 1) / 7));
  const visible = days.slice(at * 7, at * 7 + 7);
  const current = visible.find((day) => day.dayMs === selected) ?? visible.find((day) => day.blocks.length);
  return <div hidden={refreshing} className="space-y-px pt-1" data-testid="availability-days">
    <Pagination page={at} pageSize={7} total={days.length} onPageChange={setWeek} aria-label={t("calendar.dailyAvailability")} />
    {visible.map((day) => {
      const { dayMs, startMs, endMs, blocks, off } = day;
      const label = off ? t("calendar.workOff") : startMs >= endMs ? t("calendar.workEnded") :
        blocks.length ? t("notify.events", { count: blocks.length }) : t("calendar.field.free");
      return <Button key={dayMs} variant="ghost" size="sm" aria-pressed={current === day} disabled={off || startMs >= endMs}
        className="h-auto min-h-8 w-full justify-between gap-2 px-2 text-xs font-normal aria-pressed:bg-muted" onClick={() => select(dayMs)}>
        <span className="w-24 text-start">{dayShort(dayMs)}</span>
        <span aria-hidden className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted-foreground/15">
          {blocks.length > 0 && <BusyStrip day={day} />}
        </span>
        <span className="w-16 text-end tabular-nums">{label}</span>
      </Button>;
    })}
    {current && <DayDetails key={current.dayMs} day={current} calendars={calendars} />}
  </div>;
}

// One painted span per continuous busy interval, even on a day full of overlapping events.
function BusyStrip({ day }: { day: AvailabilityDay }) {
  const { startMs, endMs } = day;
  const spans: { from: number; to: number }[] = [];
  for (const block of day.blocks) {
    const last = spans.at(-1);
    if (last && last.to >= block.startMs) last.to = Math.max(last.to, block.endMs);
    else spans.push({ from: Math.max(block.startMs, startMs), to: block.endMs });
  }
  const percent = (time: number) => (time - startMs) / (endMs - startMs) * 100;
  return spans.map(({ from, to }) => <span key={from} className="absolute inset-y-0 rounded-full bg-muted-foreground"
    style={{ left: percent(from) + "%", right: (100 - percent(Math.min(endMs, to))) + "%" }} />);
}

function DayDetails({ day, calendars }: { day: AvailabilityDay; calendars: readonly DisplayCalendar[] }) {
  const [page, setPage] = useState(0);
  const { blocks, startMs, endMs } = day;
  const at = Math.min(page, Math.max(0, Math.floor((blocks.length - 1) / 4)));
  return <div className="mt-2 flex flex-col gap-2 border-t border-hairline pt-2 text-xs" aria-live="polite">
    <p className="flex justify-between gap-2 font-medium"><span>{dayShort(day.dayMs)}</span>{openingTime(startMs)} – {openingTime(endMs)}</p>
    {blocks.slice(at * 4, at * 4 + 4).map(({ event, startMs: from, endMs: to }) => {
      const calendar = calendars.find((c) => c.id === event.calendarId);
      return <div key={event.eventId + "/" + event.occurrenceKey} className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 wrap-anywhere">{event.title || t("calendar.untitled")}
          <span className="block text-muted-foreground">{calendar?.label}</span>
        </span>
        <span className="shrink-0 tabular-nums">{openingTime(Math.max(from, startMs))} – {openingTime(Math.min(to, endMs))}</span>
      </div>;
    })}
    {!!blocks.length && <p className="text-muted-foreground">{t("calendar.blockHint")}</p>}
    <Pagination page={at} pageSize={4} total={blocks.length} onPageChange={setPage} aria-label={t("calendar.field.busy")} />
  </div>;
}
