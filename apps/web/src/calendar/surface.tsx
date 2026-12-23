// Plan 475: the Calendar surface, the window's second (Mail stays laid out under it). Its sidebar has the switch on the
// title bar's line where Mail's has it, the month to pick a day from, and the calendars with their checks; then the
// stretch shown (Day, Week, Month or List) under its toolbar, with the selected event floating above it.

import { onAddCalendars } from "./add-request";
import { PendingUpdates } from "./pending-updates";
import { CalendarSets } from "./sets";
import { SidebarAsk, SidebarFooter } from "~/components/sidebar-footer";
import { toggleCalendarAsk } from "~/lib/palette-open";
import { SnackDock } from "~/components/snack-dock";
import { CALENDAR_VIEWS, viewRange, type CalendarView } from "@terno/client/calendar/view";
import { CalendarDisclosure } from "./disclosure";
import { CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { calendarGroups, type DisplayCalendar } from "./calendar-groups";
import { getLocale, t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Calendar, CALENDAR_LOCALES } from "@terno/ui/components/calendar";
import { calendarPaint } from "./calendar-colors";
import { CalendarManagement, canAdd, type CalendarAction } from "./calendar-management";
import { useKeepFocus } from "./keep-focus";
import { MailDestination } from "./mail-destination";
import { useDateReturn } from "./date-return";
import { useDrawnRange } from "./drawn-range";
import { ExportReview } from "./export-review";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import { ToolbarButton } from "./toolbar-button";
import { WorkHoursButton } from "./work-hours-editor";
import { FindTime } from "./find-time";
import { useCalendarDrop } from "./calendar-drop";
import type { PickCalendarFile } from "./import-review";
import { CalendarMenu } from "./calendar-menu";
import { Checkbox } from "@terno/ui/components/checkbox";
import { IconButton } from "@terno/ui/components/icon-button";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { useRowClose } from "./row-close";
import { SidebarTitleBar, SurfaceSwitch, WINDOW_BUTTON_LINE } from "./surface-switch";
import { cn } from "@terno/ui/lib/utils";
import { ChevronLeft, ChevronRight, Columns2, Lock, PanelLeft, Plus } from "@terno/ui/icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { setCalendarVisibility, updateCalendar } from "./calendar-preferences";
import { useApp } from "~/state/app";
import { Agenda } from "./agenda";
import { DayPanel } from "./day-panel";
import { calendarDescription, EventMenu } from "./event-menu";
import { calendarColor, rangeTitle } from "@terno/client/calendar/format";
import { rememberEvent, type EventOrigin } from "./event-popover";
import { useEventMotion } from "./event-motion";
import { Inspector } from "./inspector";
import { MonthGrid } from "./month-grid";
import { moveCalendars, moveGroups, sortKeys, SortGroup } from "./sort-group";
import { calendar, calendarCommands, newEvent, useCalendar, useCalendarRunning, useEditing, useListDay, useMiniMonth, useScopedCalendars, useWeekStart } from "./state";
import { TimeGrid, type GridPosition } from "./time-grid";

export function CalendarSurface() {
  useCalendarRunning();
  // Returning from Mail restores the existing inspector without replaying its entry.
  const [restored] = useState(() => useEditing.getState().editing?.session);
  const origin = useRef<EventOrigin | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useKeepFocus(root);
  const calendars = useScopedCalendars();
  const drop = useCalendarDrop(calendars);
  const [sidebar, setSidebar] = useState(true);
  const open = useEditing(({ editing: e }) => !!e && !e.background && calendars.some((c) => c.id === e.draft.calendarId) && (!e.event || calendars.some((c) => c.id === e.event?.calendarId)));
  return (
    <div ref={root} className={cn("relative grid h-screen overflow-hidden app-panes-carded", sidebar ? "app-panes-calendar max-[1200px]:grid-cols-[200px_minmax(0,1fr)]" : "grid-cols-1")} data-testid="calendar-surface" {...drop.handlers}
      onPointerDownCapture={(e) => rememberEvent(origin, e.target)}
      onKeyDownCapture={(e) => rememberEvent(origin, e.target)}>
      <div aria-hidden className="shell-drag" />
      <CalendarSidebar shown={sidebar} pick={drop.pick} />
      {drop.overlay}
      {drop.review}
      <CalendarMain sidebar={sidebar} toggleSidebar={() => setSidebar(!sidebar)} />
      <MailDestination />
      <ExportReview />
      {open && <Inspector restored={restored} origin={origin} />}
    </div>
  );
}

function CalendarSidebar({ pick, shown }: { pick: PickCalendarFile; shown: boolean }) {
  return (
    <aside className={cn("sidebar-ground h-full min-h-0 w-full flex-col text-sidebar-foreground select-none", shown ? "flex" : "hidden")} data-testid="calendar-sidebar" aria-label={t("calendar.sidebar")}>
      {shown && <SidebarTitleBar />}
      <CalendarPicker pick={pick} />
      <SidebarFooter calendar>
        <SidebarAsk calendar label={t("calendar.ask")} onClick={toggleCalendarAsk} />
      </SidebarFooter>
      <div role="status" aria-live="polite" aria-atomic className="sr-only" data-testid="calendar-reorder-live" />
    </aside>
  );
}

function CalendarPicker({ pick }: { pick: PickCalendarFile }) {
  const anchor = useCalendar((s) => s.anchor);
  const calendars = useScopedCalendars();
  const accounts = useApp((s) => s.accounts);
  const groups = useMemo(() => calendarGroups(calendars), [calendars]);
  const [request, setRequest] = useState<CalendarAction | null>(null);
  useEffect(() => onAddCalendars(() => setRequest({ action: "add" })), []);
  const parents = calendars.filter((c) => canAdd(c, accounts));
  const owners = useApp(useShallow((s) => {
    const scope = windowAccounts(s);
    return scope ? s.accounts.filter((a) => scope.includes(a.id)) : s.accounts;
  }));
  const active = calendars.find((c) => c.visible);
  const parent = parents.find((c) => c.accountId === active?.accountId) ?? parents[0];
  const hidden = calendars.some((c) => !c.visible);
  const seeAll = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = seeAll.current;
    if (!hidden && button && document.activeElement === button) {
      button.closest("section")?.querySelector<HTMLElement>('[role="checkbox"], [data-slot="collapsible-trigger"]')?.focus({ preventScroll: true });
    }
  }, [hidden]);
  const shown = useListDay((s) => s.day) ?? anchor;
  const day = new Date(shown);
  const browse = useMiniMonth();
  useLayoutEffect(() => {
    if (browse.month && browse.anchor !== shown) useMiniMonth.setState({}, true);
  }, [shown, browse]);
  const list = useRef<HTMLDivElement>(null);
  useRowClose(list, calendars.map((c) => c.id), (id) => `[data-sort-id]:has(> [data-calendar-id="${id}"])`);
  const row = (c: DisplayCalendar, nested: boolean, siblings: number) =>
    <CalendarRow key={c.id} calendar={c} nested={nested} keys={sortKeys(siblings)} color={calendarColor(c, accounts)} />;
  return (
    <div ref={list} data-drop-scroll className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-(--sidebar-pad) pb-3">
      {/* the month's days shrink with the sidebar (to its 200 px): seven of them and their six gaps always fit; today's dot
          at the foot of its smaller day, clear of the number */}
      <div className="@container">
        <Calendar
          mode="single"
          required
          selected={day}
          month={browse.anchor === shown && browse.month ? browse.month : day}
          onMonthChange={(month) => useMiniMonth.setState({ anchor: shown, month })}
          weekStartsOn={useWeekStart() as 0 | 1}
          locale={CALENDAR_LOCALES[getLocale() as keyof typeof CALENDAR_LOCALES] ?? CALENDAR_LOCALES.en}
          onSelect={(d) => { useMiniMonth.setState({}, true); calendar.goTo(d.getTime()); }}
          className="mx-auto [&_button[data-day]:not([data-outside])]:text-foreground [--cell:min(--spacing(8),calc((100cqw-6*--spacing(1))/7))] [&_[data-today]]:after:bottom-px"
        />
      </div>
      <PendingUpdates />
      <CalendarMenu pick={pick} calendars={calendars} accounts={accounts} parents={parents} manage={setRequest}>
        <div className="flex items-center gap-1 px-2 pb-1">
          <h2 id="calendar-list-heading" className="me-auto text-xs font-medium text-sidebar-muted">{t("calendar.calendars")}</h2>
          <Button ref={seeAll} variant="link" surface="sidebar" size="xs"
            className={cn("-my-1 px-1 py-1", !hidden && "invisible")}
            onClick={() => setCalendarVisibility(calendars, null)}>
            {t("calendar.seeAll")}
          </Button>
          {calendars.length > 1 && <CalendarSets calendars={calendars} />}
          {(parent || owners.length > 0) && <IconButton data-testid="calendar-add" label={t("calendar.manage.add")} surface="sidebar" size="icon-xs" className="-me-1 -my-1"
            onClick={() => setRequest({ action: "add", calendar: parent })}><Plus /></IconButton>}
        </div>
        <SortGroup ids={groups.map((g) => g.key)} label={t("calendar.calendars")} name={(key) => groupName(groups, key)} commit={(keys) => moveGroups(calendars, keys)}>
          {groups.map(({ key, id, name, calendars: rows }) => {
            if (!name) return <div key={key} data-sort-id={key}>{row(rows[0]!, false, groups.length)}</div>;
            const menuId = rows.length > 1 ? id : null;
            const own = rows.filter((c) => !c.shared), shared = rows.filter((c) => c.shared);
            const list = (part: readonly DisplayCalendar[], label: string) => part.length > 0 && (
              <SortGroup ids={part.map((c) => c.id)} label={label} name={(id) => part.find((c) => c.id === id)?.rowName} commit={(ids) => moveCalendars(calendars, ids)}>
                {part.map((c) => <div key={c.id} data-sort-id={c.id}>{row(c, true, part.length)}</div>)}
              </SortGroup>
            );
            return (
              <CalendarDisclosure key={key} defaultOpen className="mb-1" data-sort-id={key} data-testid="calendar-account">
                <CollapsibleTrigger data-sort-handle aria-keyshortcuts={sortKeys(groups.length)} data-calendar-group={menuId} aria-haspopup={menuId !== null ? "menu" : undefined}
                  className="h-8 gap-2 rounded-md px-2 text-sm font-medium transition-colors pointer-fine:hover:bg-sidebar-accent" title={name}>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="flex min-w-0 items-baseline gap-1">
                      <span className="truncate">{name}</span>
                      <span className="shrink-0 text-xs font-normal text-sidebar-muted tabular-nums group-data-panel-open/disclosure:hidden">({rows.length})</span>
                    </span>
                    {rows.some((c) => c.simulated) && <DemoLabel />}
                  </span>
                </CollapsibleTrigger>
                {/* (a lifted row's shadow isn't cut at the panel's edge) */}
                <CollapsiblePanel className="has-data-lifted:overflow-visible">
                  <div className="flex flex-col gap-0.5 ps-3 pt-px">
                    {list(own, name)}
                    {shared.length > 0 && <h3 className="px-2 pt-1 text-xs text-sidebar-muted">{t("calendar.shared")}</h3>}
                    {list(shared, t("calendar.shared"))}
                  </div>
                </CollapsiblePanel>
              </CalendarDisclosure>
            );
          })}
        </SortGroup>
      </CalendarMenu>
      {request && <CalendarManagement request={request} parents={parents} accounts={owners} close={() => setRequest(null)}
        finalFocus={() => document.querySelector<HTMLElement>("[data-testid=calendar-add]")} />}
    </div>
  );
}

const groupName = (groups: ReturnType<typeof calendarGroups>, key: number) => {
  const group = groups.find((g) => g.key === key);
  return group?.name ?? group?.calendars[0]?.rowName;
};

function DemoLabel() {
  return <span className="ml-auto shrink-0 text-xs font-normal text-sidebar-muted max-[1200px]:sr-only" title={t("calendar.demo.name")}>{t("calendar.demo.short")}</span>;
}

function CalendarRow({ calendar: c, color, nested, keys }: { calendar: DisplayCalendar; nested: boolean; keys: string | undefined; color: ReturnType<typeof calendarColor> }) {
  const name = c.rowName;
  return (
    <label className="flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm transition-colors pointer-fine:hover:bg-sidebar-accent" data-sort-handle data-calendar-id={c.id} data-testid={`calendar-row-${c.id}`}>
      <Checkbox
        aria-label={[name, c.accountName !== name && c.accountName, !c.writable && t("calendar.readOnly")].filter(Boolean).join(" · ")}
        aria-haspopup="menu"
        aria-keyshortcuts={keys}
        checked={c.visible}
        onCheckedChange={(on) => updateCalendar(c.id, { visible: on === true })}
        style={calendarPaint(color)}
        className="border-(color:--calendar-color) data-checked:border-transparent data-checked:bg-(--calendar-color) dark:data-checked:bg-(--calendar-color)"
      />
      <span className="min-w-0 truncate" title={c.label}>{name}</span>
      {!c.writable && <span className="ml-auto text-sidebar-muted" title={t("calendar.readOnly")}><Lock aria-hidden className="size-[1.15em]" /></span>}
      {!nested && c.simulated && <DemoLabel />}
    </label>
  );
}

// One thumb, independent of the labels. CSS can reverse the trip from its current position.
function ViewPicker({ view }: { view: CalendarView }) {
  const shortcuts = useApp((s) => s.settings?.characterKeys !== false);
  const thumb = useRef<HTMLSpanElement>(null);
  const pointer = useRef(false);
  useLayoutEffect(() => {
    const el = thumb.current!;
    el.style.transitionProperty = pointer.current ? "translate" : "none";
    el.style.translate = `${100 * CALENDAR_VIEWS.indexOf(view)}%`;
    pointer.current = false;
  }, [view]);
  return (
    <ToggleGroup variant="segmented" size="sm" aria-label={t("calendar.view")} value={[view]}
      className="relative isolate grid grid-cols-4 gap-0 dark:bg-muted" data-testid="calendar-views"
      onValueChange={([next], { event }) => {
        if (!next || next === view) return;
        pointer.current = event instanceof MouseEvent && event.detail > 0;
        calendar.setView(next as CalendarView);
      }}>
      <span ref={thumb} aria-hidden data-testid="calendar-view-thumb"
        className="pointer-events-none absolute inset-y-0.5 left-0.5 -z-10 w-[calc((100%-var(--spacing))/4)] rounded-md bg-card shadow-(--depth-segment) duration-base ease-motion dark:bg-input dark:shadow-(--depth-segment-dark)" />
      {CALENDAR_VIEWS.map((v) => (
        <Tooltip key={v} disabled={view === v}>
          <TooltipTrigger render={<ToggleGroupItem value={v} data-testid={`calendar-view-${v}`}
            className="transition-none aria-pressed:bg-transparent aria-pressed:bg-none aria-pressed:shadow-none dark:aria-pressed:bg-transparent dark:aria-pressed:shadow-none max-[1120px]:px-1.5 max-[1120px]:text-xs">
            {t(`calendar.view.${v}`)}
          </ToggleGroupItem>} />
          <TooltipContent>{t(`calendar.view.${v}`)}{shortcuts && <Shortcut keys={v[0]!} />}</TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}

function CalendarMain({ sidebar, toggleSidebar }: { sidebar: boolean; toggleSidebar(): void }) {
  const weekPosition = useRef<GridPosition["current"]>(null);
  const dayPosition = useRef<GridPosition["current"]>(null);
  const { go: goBack, restore } = useDateReturn();
  const space = useApp(spaceKey);
  useLayoutEffect(() => () => useDateReturn.setState({ go: null, restore: undefined }), [space]);
  const view = useCalendar((s) => s.view);
  const anchor = useCalendar((s) => s.anchor);
  const instances = useCalendar((s) => s.instances);
  const calendars = useScopedCalendars();
  const accounts = useApp((s) => s.accounts);
  const first = useWeekStart();
  const range = useMemo(() => viewRange(view, anchor, first), [view, anchor, first]);
  const drawn = useDrawnRange(view, anchor, range);
  // A shorter all-day band temporarily clamps scrollTop until the destination dates arrive.
  const waiting = useCalendar((s) => !!restore && s.loading);
  const restoring = useRef<{ request: typeof restore; initial: number } | null>(null);
  useLayoutEffect(() => {
    if (!restore) return;
    if (restore.view === view && restore.anchor === anchor) {
      const grid = document.querySelector("[data-testid=calendar-hours]");
      if (grid && waiting) {
        restoring.current = { request: restore, initial: grid.scrollTop };
        return;
      }
      // A scroll event can arrive after the range. Check the actual position
      // before restoring so a user scroll in that frame wins as well.
      const prior = restoring.current;
      restoring.current = null;
      if (prior?.request === restore && grid && grid.scrollTop !== prior.initial) {
        useDateReturn.setState({ restore: undefined });
        return;
      }
      const { fromMs, toMs } = useCalendar.getState();
      if (range.fromMs === fromMs && range.toMs === toMs) grid?.scrollTo(0, restore.scroll);
    }
    useDateReturn.setState({ restore: undefined });
  }, [restore, view, anchor, range, waiting]);
  // List's title starts at the day being read
  const main = useRef<HTMLElement>(null);
  useEventMotion(main, instances);
  const listDay = useListDay((s) => s.day);
  const title = rangeTitle(view, view === "list" && listDay ? range.days.slice(range.days.indexOf(listDay)) : range.days, anchor);
  const [agenda, setAgenda] = useState<"hidden" | "show" | "reveal">("show");
  if (view !== "day" && agenda === "reveal") setAgenda("show");
  const [page, setPage] = useState<{ view: CalendarView; anchor: number; direction: number }>();
  const step = page?.view === view && page.anchor === anchor ? page.direction : 0;
  if (page && !step) setPage(undefined);
  const navigate = (direction: 1 | -1, detail: number) => {
    calendar.step(direction);
    if (detail) setPage({ view, anchor: useCalendar.getState().anchor, direction });
  };
  return (
    <main ref={main} className="pane-card relative flex min-h-0 flex-col" aria-label={title} data-testid="calendar-main">
      <div className="pane-card-clip flex h-full min-h-0 flex-col">
        <div className={cn("drag-region flex h-(--pane-bar) shrink-0 items-center gap-2 border-b border-hairline px-3 max-[1120px]:gap-1", !sidebar && WINDOW_BUTTON_LINE)}>
          {!sidebar && <div className="shrink-0 in-[.is-mac]:pl-18"><SurfaceSwitch /></div>}
          <div className="no-drag flex items-center gap-1">
            <IconButton label={t(sidebar ? "calendar.hideSidebar" : "calendar.showSidebar")} onClick={toggleSidebar} aria-expanded={sidebar} data-testid="calendar-toggle-sidebar">
              <PanelLeft />
            </IconButton>
            {goBack && <IconButton label={t("calendar.historyBack")} onClick={goBack} data-testid="calendar-history-back"><ChevronLeft /></IconButton>}
            <Button size="sm" variant="outline" onClick={calendarCommands.today} data-calendar-focus data-testid="calendar-today">{t("calendar.today")}</Button>
            <IconButton label={t(view === "list" ? "calendar.list.previous" : "calendar.previous")} shortcut="k" onClick={(e) => navigate(-1, e.detail)} data-testid="calendar-prev"><ChevronLeft aria-hidden /></IconButton>
            <IconButton label={t(view === "list" ? "calendar.list.next" : "calendar.next")} shortcut="j" onClick={(e) => navigate(1, e.detail)} data-testid="calendar-next"><ChevronRight aria-hidden /></IconButton>
          </div>
          <h1 tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold tabular-nums outline-none" aria-live={view === "list" ? "off" : "polite"} data-testid="calendar-range">
            <span key={title} className={cn("block truncate", step !== 0 && "transition-[translate,opacity] duration-base ease-motion starting:opacity-70",
              step > 0 && "starting:translate-x-1", step < 0 && "starting:-translate-x-1")}>{title}</span>
          </h1>
          <div className="no-drag flex items-center gap-2">
            {view === "day" && (
              <ToolbarButton label={t("calendar.dayDetails")} icon={<Columns2 />} aria-pressed={agenda !== "hidden"} data-testid="calendar-toggle-agenda"
                className="aria-pressed:bg-muted aria-pressed:text-foreground" onClick={(e) => {
                  setAgenda(agenda !== "hidden" ? "hidden" : e.detail ? "reveal" : "show");
                }} />
            )}
            <div className="flex items-center gap-1">
              <WorkHoursButton />
              <FindTime range={range} />
            </div>
            <ViewPicker view={view} />
            <Tooltip>
              <TooltipTrigger render={
                <Button size="sm" aria-label={t("calendar.new")} data-testid="calendar-new" data-shortcut="c"
                  className="h-8 gap-1.5 max-[1120px]:w-8 max-[1120px]:px-0" onClick={() => void newEvent()}>
                  <Plus aria-hidden className="size-[1.15em]" />
                  <span className="max-[1120px]:hidden">{t("calendar.new")}</span>
                </Button>
              } />
              <TooltipContent>{t("calendar.new")}<Shortcut keys="c" /></TooltipContent>
            </Tooltip>
          </div>
        </div>
        {/* These descriptions remain available when an account is collapsed. */}
        {calendars.map((c) => <span hidden key={c.id} id={calendarDescription(c.id)}>{c.label}</span>)}
        <EventMenu>
          {view === "month" ? (
            <MonthGrid days={drawn.range.days} anchor={drawn.anchor} instances={instances} calendars={calendars} accounts={accounts} />
          ) : view === "list" ? (
            <Agenda key={drawn.range.days[0]} days={drawn.range.days} instances={instances} calendars={calendars} accounts={accounts} />
          ) : view === "day" ? (
            <div className="flex min-h-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <TimeGrid position={dayPosition} days={drawn.range.days} instances={instances} calendars={calendars} accounts={accounts} />
              </div>
              <section aria-label={t("calendar.dayList")} className={cn("min-h-0 w-1/3 min-w-72 max-w-96 flex-col border-l border-hairline",
                agenda === "hidden" ? "hidden" : "flex", agenda === "reveal" && "transition-opacity duration-base ease-motion starting:opacity-0")}
                onTransitionEnd={(e) => { if (e.target === e.currentTarget && agenda === "reveal") setAgenda("show"); }}
                data-testid="calendar-day-list">
                {agenda !== "hidden" && <DayPanel day={drawn.range.days[0]!} instances={instances} calendars={calendars} accounts={accounts} />}
              </section>
            </div>
          ) : (
            <TimeGrid position={weekPosition} days={drawn.range.days} instances={instances} calendars={calendars} accounts={accounts} />
          )}
        </EventMenu>
      </div>
      <SnackDock over="list" />
    </main>
  );
}
