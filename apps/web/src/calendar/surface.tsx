// Plan 475: the Calendar surface, the window's second (Mail stays laid out under it). Its sidebar has the switch on the
// title bar's line where Mail's has it, the month to pick a day from, and the calendars with their checks; then the
// stretch shown (Day, Week, Month or List) under its toolbar, and an open event's inspector beside it.

import { SnackDock } from "~/components/snack-dock";
import { CALENDAR_VIEWS, viewRange, type CalendarView } from "@terno/client/calendar/view";
import type { CalendarInfo } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { IconButton } from "@terno/ui/components/icon-button";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { SidebarTitleBar, SurfaceSwitch } from "./surface-switch";
import { cn } from "@terno/ui/lib/utils";
import { ChevronLeft, ChevronRight, Columns2, Plus } from "@terno/ui/icons";
import { useMemo, useState, useSyncExternalStore } from "react";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { Agenda } from "./agenda";
import { EventMenu } from "./event-menu";
import { calendarColor, rangeTitle } from "@terno/client/calendar/format";
import { Inspector } from "./inspector";
import { MonthGrid } from "./month-grid";
import { calendar, newEvent, useCalendar, useCalendarRunning, useEditing, useScopedCalendars, weekStart } from "./state";
import { TimeGrid } from "./time-grid";

// Reserve room for the seven day columns while the inspector is open.
const compactQuery = "(max-width: 1279px)";
function watchWidth(changed: () => void) {
  const query = window.matchMedia(compactQuery);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

export function CalendarSurface() {
  useCalendarRunning();
  // Returning from Mail restores the existing inspector without replaying its entry.
  const [restored] = useState(() => useEditing.getState().editing?.session);
  const narrow = useSyncExternalStore(watchWidth, () => window.matchMedia(compactQuery).matches);
  const calendars = useScopedCalendars();
  const open = useEditing(({ editing: e }) => !!e && calendars.some((c) => c.id === e.draft.calendarId) && (!e.event || calendars.some((c) => c.id === e.event?.calendarId)));
  const compact = narrow && open;
  return (
    <div className={cn("relative grid h-screen overflow-hidden app-panes-carded", compact ? "grid-cols-[minmax(0,1fr)_clamp(280px,26vw,360px)]" : open ? "app-panes-calendar-open" : "app-panes-calendar")} data-testid="calendar-surface">
      <div aria-hidden className="shell-drag" />
      {!compact && <CalendarSidebar />}
      <CalendarMain open={open} compact={compact} />
      {open && <Inspector restored={restored} />}
    </div>
  );
}

function CalendarSidebar() {
  return (
    <aside className="sidebar-ground flex h-full min-h-0 w-full flex-col text-sidebar-foreground select-none" data-testid="calendar-sidebar" aria-label={t("calendar.sidebar")}>
      <SidebarTitleBar />
      <CalendarPicker />
    </aside>
  );
}

function CalendarPicker() {
  const anchor = useCalendar((s) => s.anchor);
  const calendars = useScopedCalendars();
  const accounts = useApp((s) => s.accounts);
  const day = new Date(anchor);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-(--sidebar-pad) pb-3">
      {/* the month's days shrink with the sidebar (to its 200 px): seven of them and their six gaps always fit; today's dot
          at the foot of its smaller day, clear of the number */}
      <div className="@container">
        <Calendar
          mode="single"
          required
          selected={day}
          month={day}
          onMonthChange={(m) => calendar.goTo(m.getTime())}
          weekStartsOn={weekStart() as 0 | 1}
          locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
          onSelect={(d) => calendar.goTo(d.getTime())}
          className="mx-auto [--cell:min(--spacing(8),calc((100cqw-6*--spacing(1))/7))] [&_[data-today]]:after:bottom-px"
        />
      </div>
      <section aria-labelledby="calendar-list-heading" className="flex flex-col gap-0.5">
        <h2 id="calendar-list-heading" className="px-2 pb-1 text-xs font-medium text-sidebar-muted">{t("calendar.calendars")}</h2>
        {calendars.map((c) => <CalendarRow key={c.id} calendar={c} color={calendarColor(c, accounts)} />)}
      </section>
    </div>
  );
}

function CalendarRow({ calendar: c, color }: { calendar: CalendarInfo; color: ReturnType<typeof calendarColor> }) {
  return (
    <label className="flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-sidebar-accent" data-testid={`calendar-row-${c.id}`}>
      <Checkbox
        checked={c.visible}
        onCheckedChange={(on) => void client.call("calendar.updateCalendar", { id: c.id, visible: on === true })}
        className={cn("data-checked:border-transparent", COLOR_CHECK[color])}
      />
      <span className="min-w-0 truncate">{c.name}</span>
      {c.simulated && <span className="ml-auto truncate text-xs text-muted-foreground" title={t("calendar.demo.name")}>{t("calendar.demo.short")}</span>}
    </label>
  );
}

/** a calendar's check in its color (the categories' fills), in dark too (the check's own dark fill is primary) */
const COLOR_CHECK: Record<ReturnType<typeof calendarColor>, string> = {
  rose: "data-checked:bg-cat-rose dark:data-checked:bg-cat-rose",
  amber: "data-checked:bg-cat-amber dark:data-checked:bg-cat-amber",
  lime: "data-checked:bg-cat-lime dark:data-checked:bg-cat-lime",
  emerald: "data-checked:bg-cat-emerald dark:data-checked:bg-cat-emerald",
  cyan: "data-checked:bg-cat-cyan dark:data-checked:bg-cat-cyan",
  brown: "data-checked:bg-cat-brown dark:data-checked:bg-cat-brown",
  violet: "data-checked:bg-cat-violet dark:data-checked:bg-cat-violet",
  slate: "data-checked:bg-cat-slate dark:data-checked:bg-cat-slate",
};

function CalendarMain({ open, compact }: { open: boolean; compact: boolean }) {
  const view = useCalendar((s) => s.view);
  const anchor = useCalendar((s) => s.anchor);
  const instances = useCalendar((s) => s.instances);
  const calendars = useScopedCalendars();
  const accounts = useApp((s) => s.accounts);
  const range = useMemo(() => viewRange(view, anchor, weekStart()), [view, anchor]);
  const title = rangeTitle(view, range.days, anchor);
  return (
    <main className="pane-card relative flex min-h-0 flex-col" aria-label={title} data-testid="calendar-main">
      <div className="pane-card-clip flex h-full min-h-0 flex-col">
        <div className="drag-region flex h-(--pane-bar) shrink-0 items-center gap-2 border-b border-hairline px-3 max-[1120px]:gap-1">
          {compact && (
            <div className="no-drag flex items-center gap-1 in-[.is-mac]:pl-18">
              <SurfaceSwitch />
              <Popover>
                <PopoverTrigger render={<IconButton label={t("calendar.sidebar")} data-testid="calendar-picker"><Columns2 aria-hidden /></IconButton>} />
                <PopoverContent align="start" className="sidebar-ground max-h-[80vh] w-64 p-0 pt-3 text-sidebar-foreground" aria-label={t("calendar.sidebar")} data-testid="calendar-picker-content">
                  <CalendarPicker />
                </PopoverContent>
              </Popover>
            </div>
          )}
          <div className="no-drag flex items-center gap-1">
            <Button size="sm" variant="outline" onClick={calendar.today} data-calendar-focus data-testid="calendar-today">{t("calendar.today")}</Button>
            <IconButton label={t("calendar.previous")} shortcut="k" onClick={() => calendar.step(-1)} data-testid="calendar-prev"><ChevronLeft aria-hidden /></IconButton>
            <IconButton label={t("calendar.next")} shortcut="j" onClick={() => calendar.step(1)} data-testid="calendar-next"><ChevronRight aria-hidden /></IconButton>
          </div>
          <h1 className="min-w-0 flex-1 truncate text-base font-medium" aria-live="polite" data-testid="calendar-range">{title}</h1>
          <div className="no-drag flex items-center gap-2">
            <ToggleGroup className={compact ? "max-[1120px]:gap-0.5" : undefined} aria-label={t("calendar.view")} value={[view]} onValueChange={(v: string[]) => v[0] && calendar.setView(v[0] as CalendarView)} data-testid="calendar-views">
              {CALENDAR_VIEWS.map((v) => (
                <ToggleGroupItem key={v} value={v} size="sm" className={compact ? "max-[1120px]:px-1.5 max-[1120px]:text-xs" : undefined} data-testid={`calendar-view-${v}`}>{t(`calendar.view.${v}`)}</ToggleGroupItem>
              ))}
            </ToggleGroup>
            <IconButton label={t("calendar.new")} shortcut="c" onClick={() => void newEvent()} data-testid="calendar-new"><Plus aria-hidden /></IconButton>
          </div>
        </div>
        <EventMenu>
          {view === "month" ? (
            <MonthGrid days={range.days} anchor={anchor} instances={instances} calendars={calendars} accounts={accounts} />
          ) : view === "list" ? (
            <Agenda key={range.days[0]} days={range.days} instances={instances} calendars={calendars} accounts={accounts} />
          ) : view === "day" ? (
            // Day: the hours, and the day's events as a list beside them (what's on, where, at a glance); the inspector,
            // when open, takes that place
            <div className="flex min-h-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-[3] flex-col">
                <TimeGrid days={range.days} instances={instances} calendars={calendars} accounts={accounts} />
              </div>
              {!open && <section aria-label={t("calendar.dayList")} className="flex min-h-0 min-w-72 flex-[2] flex-col border-l border-hairline" data-testid="calendar-day-list">
                <Agenda key={range.days[0]} days={range.days} instances={instances} calendars={calendars} accounts={accounts} empty={t("calendar.dayEmpty")} />
              </section>}
            </div>
          ) : (
            <TimeGrid days={range.days} instances={instances} calendars={calendars} accounts={accounts} />
          )}
        </EventMenu>
      </div>
      <SnackDock over="list" />
    </main>
  );
}
