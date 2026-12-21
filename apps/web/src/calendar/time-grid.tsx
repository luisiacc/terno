// Plans 475, 488. Day and Week share collision columns, a band for multi-day events and a clock line.
// A span dragged on a day makes an event. Drag a block to move it or its foot to resize, snapped to 15 minutes.

import { sameOccurrence } from "@terno/client/calendar/engine";
import { addDays, bandLayout, dayLayout, dayStart, snapped, type HourItem } from "@terno/client/calendar/view";
import { instantOfTime } from "@terno/client/calendar/draft";
import type { Account, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { calendarPaint, calendarTint } from "./calendar-colors";
import { cn } from "@terno/ui/lib/utils";
import { useComparison, ComparisonZone } from "./comparison-zone";
import { Repeat } from "@terno/ui/icons";
import { useNow } from "./use-now";
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { HOUR_PX, placeBlocks, type Placed } from "./placement";
import { eventMenuProps } from "./event-menu";
import { useApp } from "~/state/app";
import { isMac } from "~/lib/select";
import { calendarColor, dayLong, dayNumber, hourText, instanceLabel, spanText, timeText, weekdayShort } from "@terno/client/calendar/format";
import { eventKey, openDay, leaveEditing, newEvent, openInstance, retime, useCalendar, useEditing } from "./state";

// A point event occupies one instant for collision detection. Target padding belongs to placement.
const minMinutes = 1 / 60_000;
const BAND_ROW_PX = 22;

/** a press that moves less than this is a click */
const CLICK_SLOP = 4;
const HOLD_MS = 2000;
const MIN = 60_000;

type Drag = { pointerId: number; y: number; moved: boolean } & (
  | { kind: "create"; nearby?: CalendarInstance; x: number; day: number; from: number; to: number }
  | { kind: "move"; instance: CalendarInstance; x: number; dayDelta: number; minutes: number }
  | { kind: "resize"; instance: CalendarInstance; minutes: number }
);

const minutesOf = (ms: number) => {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
};

/** The new event being named in the inspector, as a block where it will be (it isn't kept until it has a title). */
function useFreshBlock(calendars: readonly CalendarInfo[]): CalendarInstance | null {
  const draft = useEditing((s) => (s.editing && !s.editing.event && !s.editing.draft.allDay ? s.editing.draft : null));
  return useMemo(() => {
    if (!draft || !calendars.some((c) => c.id === draft.calendarId)) return null;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const startMs = instantOfTime(draft.start, zone), endMs = instantOfTime(draft.end, zone);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return null;
    return { eventId: -1, occurrenceKey: "new", calendarId: draft.calendarId, startMs, endMs, allDay: false, title: draft.title.trim() || t("calendar.inspector.new"), location: draft.location ?? null, status: "confirmed", myAnswer: null, busy: draft.busy !== false, protection: draft.protection ?? undefined, recurring: false };
  }, [draft, calendars]);
}

export type GridPosition = { current: { start: number; top: number } | null };

export function TimeGrid({ days, instances, calendars, accounts, position }: { position: GridPosition; days: readonly number[]; instances: readonly CalendarInstance[]; calendars: readonly CalendarInfo[]; accounts: readonly Account[] }) {
  const now = useNow();
  const comparison = useComparison(days);
  const gutter = comparison.labels ? (comparison.labels.some((v) => v.includes("/")) ? "w-36" : "w-28") : "w-14 max-[1200px]:w-12";
  const fresh = useFreshBlock(calendars);
  const selected = useCalendar((s) => s.selected);
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);
  const color = (i: CalendarInstance) => calendarColor(byId.get(i.calendarId), accounts);
  const writable = (i: CalendarInstance) => byId.get(i.calendarId)?.writable === true;
  const band = useMemo(() => bandLayout(instances, days), [instances, days]);
  const bandRows = band.reduce((n, b) => Math.max(n, b.row + 1), 0);
  // Day has the width to say when an event ends and where it is
  const wide = days.length === 1;
  const perDay = useMemo(() => days.map((d) => placeBlocks(dayLayout(instances, d, minMinutes))), [instances, days]);
  const protectedEvents = useMemo(() => instances.filter((i) => i.protection && !i.allDay && i.busy && i.myAnswer !== "declined" && i.status !== "cancelled"), [instances]);
  const today = dayStart(now);

  const pendingTop = useRef<{ at: number; target: number } | null>(null);
  const rangeEnd = addDays(days[0]!, days.length);
  const ready = useCalendar((s) => s.fromMs === days[0] && s.toMs === rangeEnd);
  // first shown: the hour before now on a stretch with today, else 8 in the morning
  useLayoutEffect(() => {
    setDrag(null);
    const el = scroller.current;
    if (!el) return;
    const start = days.includes(today) ? Math.max(0, minutesOf(Date.now()) / 60 - 1.5) : 8;
    // Keep the first label off the clip edge, even on an exact hour.
    const first = days[0]!;
    const saved = position.current?.start === first ? position.current.top : undefined;
    el.scrollTop = saved ?? Math.round(start * 2) * HOUR_PX / 2 - HOUR_PX / 4;
    pendingTop.current = saved !== undefined && el.scrollTop < saved ? { at: el.scrollTop, target: saved } : null;
    return () => { position.current = { start: first, top: el.scrollTop }; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days[0], days.length, position]);

  // The old range may have fewer all-day rows. Retry a clamped restore once unless the user scrolled.
  useLayoutEffect(() => {
    if (!ready) return;
    const pending = pendingTop.current;
    pendingTop.current = null;
    const el = scroller.current;
    if (pending && el?.scrollTop === pending.at) el.scrollTop = pending.target;
  }, [ready, days[0], days.length]);

  // Jitter keeps the original press and deadline. A drag never rearms the hold.
  const holdOpened = useRef(false);
  const pointerId = drag?.pointerId;
  const held = drag?.kind === "create" && !drag.nearby && !drag.moved ? drag : null;
  useLayoutEffect(() => {
    if (pointerId === undefined) return;
    const timer = held && window.setTimeout(() => {
      holdOpened.current = true;
      setDrag(null);
      const startMs = snapped(held.day, held.from);
      void newEvent({ startMs, endMs: startMs + 15 * MIN });
    }, HOLD_MS);
    const clearHold = () => {
      if (timer !== null) window.clearTimeout(timer);
    };
    const cancel = () => {
      // The deadline can arrive before React commits the canceled gesture.
      clearHold();
      setDrag(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    // Capture loss targets document when a refresh removes the pressed block.
    const lost = (e: PointerEvent) => { if (e.pointerId === pointerId) cancel(); };
    document.addEventListener("lostpointercapture", lost, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      clearHold();
      document.removeEventListener("lostpointercapture", lost, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, [held, pointerId]);

  /** the day column and minute of the day under a pointer */
  const at = (e: { clientX: number; clientY: number }) => {
    const rect = columns.current!.getBoundingClientRect();
    const day = Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - rect.left) / rect.width) * days.length)));
    const minutes = Math.max(0, Math.min(24 * 60, ((e.clientY - rect.top) / HOUR_PX) * 60));
    return { day, minutes };
  };

  const beginRange = (e: ReactPointerEvent, nearby?: CalendarInstance) => {
    holdOpened.current = false;
    const { day, minutes } = at(e);
    const from = Math.min(24 * 60 - 15, Math.floor(minutes / 15) * 15);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ kind: "create", pointerId: e.pointerId, nearby, x: e.clientX, y: e.clientY, moved: false, day: days[day]!, from, to: from + 15 });
  };
  const onColumnDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag && e.isPrimary && e.button === 0 && !(isMac && e.ctrlKey) && e.target === e.currentTarget) beginRange(e);
  };
  const onBlockDown = (e: ReactPointerEvent, instance: CalendarInstance, resize = false) => {
    if (drag || !e.isPrimary || e.button !== 0 || (isMac && e.ctrlKey)) return;
    e.stopPropagation();
    // The extra area around short events is for clicks. A drag in empty time still creates a range.
    if (!resize) {
      const bounds = e.currentTarget.getBoundingClientRect();
      if (e.clientY < bounds.top || e.clientY >= bounds.bottom) return beginRange(e, instance);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const press = { pointerId: e.pointerId, instance, y: e.clientY, minutes: 0, moved: false };
    setDrag(resize ? { ...press, kind: "resize" } : { ...press, kind: "move", x: e.clientX, dayDelta: 0 });
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dy = e.clientY - drag.y;
    const moved = drag.moved || Math.abs(dy) > CLICK_SLOP || (drag.kind !== "resize" && Math.abs(e.clientX - drag.x) > CLICK_SLOP);
    if (drag.kind === "create") {
      if (!moved) return;
      const { minutes } = at(e);
      setDrag({ ...drag, moved, to: Math.max(drag.from + 15, Math.ceil(minutes / 15) * 15) });
    } else {
      const minutes = Math.round(((dy / HOUR_PX) * 60) / 15) * 15;
      if (drag.kind === "move") {
        const rect = columns.current!.getBoundingClientRect();
        const dayDelta = Math.round(((e.clientX - drag.x) / rect.width) * days.length);
        setDrag({ ...drag, moved, minutes, dayDelta });
      } else setDrag({ ...drag, moved, minutes });
    }
  };
  const onCancel = (e: ReactPointerEvent) => {
    if (drag?.pointerId === e.pointerId) setDrag(null);
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag;
    if (!d || d.pointerId !== e.pointerId) return;
    setDrag(null);
    if (d.kind === "create") {
      if (Math.abs(d.y - e.clientY) <= CLICK_SLOP) return void (d.nearby ? openInstance(d.nearby) : leaveEditing());
      return void newEvent({ startMs: snapped(d.day, d.from), endMs: snapped(d.day, d.to) });
    }
    if (!d.moved) return void openInstance(d.instance);
    if (!writable(d.instance)) return;
    const span = previewSpan(d);
    if (span.startMs !== d.instance.startMs || span.endMs !== d.instance.endMs) void retime(d.instance, span.startMs, span.endMs);
  };

  const ghost = drag && drag.kind !== "create" && drag.moved ? previewSpan(drag) : null;
  const ghostOf = ghost && drag && drag.kind !== "create" ? { ...drag.instance, ...ghost } : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar-time-grid">
      {/* the days' heads, and the all-day band under them */}
      <div className="flex shrink-0 overflow-y-hidden border-b border-hairline [scrollbar-gutter:stable]">
        <div className={cn(gutter, "shrink-0 text-center text-2xs leading-5 text-muted-foreground")}>
          <div className="flex h-10 items-center justify-center"><ComparisonZone {...comparison} /></div>
          {bandRows > 0 && t("calendar.allDay")}
        </div>
        <div className="grid min-w-0 flex-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
          {days.map((d) => {
            const date = <>
              <span className={d === today ? "font-semibold" : "text-muted-foreground"}>{weekdayShort(d)}</span>
              <span aria-current={d === today ? "date" : undefined} className={cn("inline-flex size-6 items-center justify-center rounded-full font-medium tabular-nums", d === today ? "bg-primary text-primary-foreground" : "text-foreground")}>{dayNumber(d)}</span>
            </>;
            return (
              <div key={d} className="flex h-10 items-center justify-center gap-1.5 text-sm" data-testid="calendar-day-head">
                {wide ? date : <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2" aria-description={dayLong(d)}
                  onClick={(e) => openDay(d, e.detail === 0)}>{date}</Button>}
              </div>
            );
          })}
          {bandRows > 0 && (
            <div className="relative col-span-full mb-1" style={{ height: bandRows * BAND_ROW_PX }} data-testid="calendar-band">
              {band.map((b) => (
                <button
                  key={`${b.instance.eventId}:${b.instance.occurrenceKey}`}
                  type="button"
                  {...eventMenuProps(b.instance)}
                  title={instanceLabel(b.instance)}
                  onClick={(e) => void openInstance(b.instance, { keyboard: e.detail === 0 })}
                  className={cn("absolute truncate rounded-sm px-1.5 text-left text-xs leading-5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", calendarTint, isSelected(selected, b.instance) && "border px-1.25")}
                  style={{ ...calendarPaint(color(b.instance)), left: `calc(${(b.first / days.length) * 100}% + 2px)`, width: `calc(${((b.last - b.first + 1) / days.length) * 100}% - 4px)`, top: b.row * BAND_ROW_PX, height: BAND_ROW_PX - 2 }}
                >
                  <span className="sr-only">{instanceLabel(b.instance)}</span>
                  <span aria-hidden>{b.instance.title || t("calendar.untitled")}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* the hours */}
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" data-testid="calendar-hours">
        <div className="flex" style={{ height: 24 * HOUR_PX }}>
          <div className={cn(gutter, "relative shrink-0")} aria-hidden>
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-2xs text-muted-foreground tabular-nums" style={{ top: (h + 1) * HOUR_PX }}>
                {comparison.labels && <span className="mr-3 inline-block">{comparison.labels[h]}</span>}
                {hourText(h + 1)}
              </span>
            ))}
          </div>
          <div ref={columns} className="relative grid min-w-0 flex-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
            {days.map((d, index) => (
              <div key={d} className={cn("relative border-l border-hairline", !wide && d === today && "bg-primary/5")} data-testid="calendar-day-column" onPointerDown={onColumnDown} onDoubleClick={(e) => {
                if (holdOpened.current || e.target !== e.currentTarget) return;
                const from = snapped(d, Math.floor(at(e).minutes / 30) * 30);
                void newEvent({ startMs: from, endMs: from + (useApp.getState().settings?.calendarDefaults?.duration ?? 60) * MIN });
              }}>
                {Array.from({ length: 23 }, (_, h) => <div key={h} aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-hairline" style={{ top: (h + 1) * HOUR_PX }} />)}
                {/* the now line, under the events (never through their words), a dot where the day begins */}
                {protectedEvents.map((i) => ghostOf && sameOccurrence(i, ghostOf) ? null :
                  <ReservedTime key={eventKey(i)} event={i} day={d} color={color(i)} />)}
                {ghostOf?.protection && <ReservedTime event={ghostOf} day={d} color={color(ghostOf)} />}
                {fresh?.protection && <ReservedTime event={fresh} day={d} color={color(fresh)} />}
                {d === today && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 border-t-2 border-destructive" style={{ top: (minutesOf(now) / 60) * HOUR_PX - 1 }} data-testid="calendar-now">
                    <span className="absolute -top-1.25 -left-1 z-10 size-2 rounded-full bg-destructive" />
                  </div>
                )}
                {perDay[index]!.map((item) => (
                  <Block
                    key={`${item.instance.eventId}:${item.instance.occurrenceKey}`}
                    item={item}
                    wide={wide} past={item.instance.endMs <= now}
                    color={color(item.instance)} calendarName={byId.get(item.instance.calendarId)?.name}
                    selected={isSelected(selected, item.instance)}
                    dragging={drag !== null && drag.kind !== "create" && drag.moved && sameOccurrence(drag.instance, item.instance)}
                    writable={writable(item.instance)}
                    onDown={onBlockDown}
                  />
                ))}
                {ghostOf && dayLayout([ghostOf], d, minMinutes).map((item) => <Block key="ghost" item={whole(item)} resizing={drag?.kind === "resize"} wide={wide} color={color(ghostOf)} selected ghost writable={false} onDown={() => {}} />)}
                {fresh && dayLayout([fresh], d, minMinutes).map((item) => <Block key="fresh" item={whole(item)} wide={wide} color={color(fresh)} selected ghost writable={false} onDown={() => {}} />)}
                {drag?.kind === "create" && (!drag.nearby || drag.to > drag.from + 15) && drag.day === d && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-1 rounded-sm border border-dashed border-ring bg-primary/10" style={{ top: (drag.from / 60) * HOUR_PX, height: ((drag.to - drag.from) / 60) * HOUR_PX }} />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  function previewSpan(d: Extract<Drag, { kind: "move" | "resize" }>) {
    const i = d.instance;
    if (d.kind === "resize") return { startMs: i.startMs, endMs: Math.max(i.startMs + 15 * MIN, snapped(dayStart(i.endMs - 1), minutesOf(i.endMs - 1) + 1 + d.minutes)) };
    const day = addDays(dayStart(i.startMs), d.dayDelta);
    const startMs = snapped(day, minutesOf(i.startMs) + d.minutes);
    return { startMs, endMs: startMs + (i.endMs - i.startMs) };
  }
}

function ReservedTime({ event, day, color }: { event: CalendarInstance; day: number; color: ReturnType<typeof calendarColor> }) {
  const next = addDays(day, 1);
  const scale = 24 * HOUR_PX / (next - day);
  return (["before", "after"] as const).map((side) => {
    const minutes = event.protection?.[side];
    if (!minutes) return null;
    const start = Math.max(day, side === "before" ? event.startMs - minutes * MIN : event.endMs);
    const end = Math.min(next, side === "before" ? event.startMs : event.endMs + minutes * MIN);
    if (end <= start) return null;
    const height = (end - start) * scale;
    return <div key={side} data-testid={`calendar-reserved-${side}`}
      className="pointer-events-none absolute inset-x-0.5 flex items-center overflow-hidden rounded-sm border border-dashed border-(color:--calendar-color)/60 bg-(--calendar-color)/10 px-1.5 text-2xs text-(color:--calendar-ink)"
      style={{ ...calendarPaint(color), top: (start - day) * scale, height }}>
      <span className={height < 14 ? "sr-only" : "truncate"}>{t(side === "before" ? "calendar.travelSummary" : "calendar.afterSummary", { minutes })}</span>
    </div>;
  });
}

const whole = (item: HourItem): Placed => ({ ...item, left: 0, width: 100 });

const isSelected = (sel: { eventId: number; occurrenceKey: string } | null, i: CalendarInstance) => sel?.eventId === i.eventId && sel.occurrenceKey === i.occurrenceKey;

// In the tightest overlaps the hour gutter already supplies the day period.
function BlockStart({ ms }: { ms: number }) {
  const [clock, period] = timeText(ms).split(/\s+/);
  return <>{clock}{period && <span className="@max-[11rem]/block:hidden"> {period}</span>}</>;
}

// In a half-column the first word alone can exceed a line. Give the rest its own ellipsis.
function BlockTitle({ title, wrap }: { title: string; wrap: boolean }) {
  const space = wrap ? title.indexOf(" ") : -1;
  if (space <= 0) return <span className="truncate">{title}</span>;
  return <span className="min-w-0 overflow-hidden text-ellipsis @min-[4rem]/block:line-clamp-2">
    <span className="@max-[4rem]/block:block @max-[4rem]/block:truncate">{title.slice(0, space)} </span>
    <span className="@max-[4rem]/block:block @max-[4rem]/block:truncate">{title.slice(space + 1)}</span>
  </span>;
}

function Block({ item, wide, past, calendarName, color, selected, dragging, ghost, resizing, writable, onDown }: { item: Placed; wide: boolean; past?: boolean; calendarName?: string; color: ReturnType<typeof calendarColor>; selected: boolean; dragging?: boolean; ghost?: boolean; resizing?: boolean; writable: boolean; onDown: (e: ReactPointerEvent, i: CalendarInstance, resize?: boolean) => void }) {
  const i = item.instance;
  const narrow = !wide && item.width < 100;
  // Reserve whole lines, including padding and the selection border, before letting a title wrap.
  const lines = Math.floor(((item.height / 60) * HOUR_PX - 6) / 14);
  const tall = lines >= 2;
  const pixels = item.height * HOUR_PX / 60;
  const short = pixels < 24;
  const compact = pixels < 18;
  const gap = compact ? 0 : 1;
  const labelFits = pixels >= 12;
  const above = item.hitAbove ?? 0;
  const below = item.hitBelow ?? 0;
  // Let the label breathe in vacant space. The rail and drag bounds still mark the exact interval.
  const labelPad = compact && labelFits && !ghost ? Math.min(4, above, below) : 0;
  const outlined = i.status === "tentative" || i.myAnswer === "needsAction" || i.myAnswer === "tentative";
  const block = (
    <button
      type="button"
      {...(!ghost && eventMenuProps(i))}
      tabIndex={ghost ? -1 : undefined}
      aria-hidden={ghost || undefined}
      data-testid={ghost ? "calendar-ghost" : "calendar-event"}
      data-timed-event={!ghost || undefined}
      data-day-overlap={wide && item.width < 100 || undefined}
      data-selected={selected || undefined}
      aria-description={ghost ? undefined : calendarName}
      onPointerDown={(e) => onDown(e, i)}
      onKeyDown={(e) => {
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
          const grid = e.currentTarget.closest("[data-testid=calendar-time-grid]");
          if (!grid) return;
          const blocks = Array.from(grid.querySelectorAll<HTMLButtonElement>("[data-timed-event]"));
          e.preventDefault();
          const next = blocks[blocks.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
          next?.focus({ preventScroll: true });
          next?.scrollIntoView({ block: "nearest" });
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void openInstance(i, { keyboard: true });
        }
      }}
      className={cn(
        "group/block @container/block absolute flex flex-col rounded-sm bg-background text-left text-xs leading-3.5 outline-none focus-visible:ring-2 focus-visible:ring-ring",
        !short && "overflow-hidden",
        short ? "justify-center py-0" : "py-px",
        compact && "rounded-xs",
        short && pixels < 3 ? "border-0" : outlined || selected || dragging ? (narrow ? "border px-0.5" : "border px-1.25") : (narrow ? "px-0.75" : "px-1.5"),
        "border-(color:--calendar-color)",
        // the tint sits on the grid's own ground, so the hour lines under a block don't show through it
        outlined ? "border-dashed" : "text-(color:--calendar-ink)",
        selected && "ring-1 ring-current",
        i.myAnswer === "declined" && "line-through",
        dragging && "border-dashed bg-transparent text-muted-foreground",
        ghost && "pointer-events-none z-20 shadow-menu",
        writable && !ghost ? "cursor-grab active:cursor-grabbing" : "cursor-default",
      )}
      style={{ ...calendarPaint(color), top: Math.min(item.top * HOUR_PX / 60, 24 * HOUR_PX - 1) + gap, height: Math.max(1, pixels - gap * 2), left: `calc(${item.left}% + 2px)`, width: `calc(${item.width}% - 4px)` }}
    >
      {short && !ghost && <span aria-hidden className="absolute inset-x-0" style={{ top: -above - gap, bottom: -below - gap }} />}
      {(!outlined || pixels < 3) && !dragging && <span aria-hidden className={cn("pointer-events-none absolute inset-x-0 rounded-[inherit]", !labelPad && "inset-ring inset-ring-(--calendar-color)/35", past && !selected ? "bg-(--calendar-color)/10" : "bg-(--calendar-color)/20")}
        style={{ top: -labelPad, bottom: -labelPad }} data-event-fill="">
        <span className="absolute left-0 w-0.5 rounded-full bg-(--calendar-color)" style={{ top: labelPad, bottom: labelPad }} />
      </span>}
      {!ghost && !dragging && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] bg-foreground/5 opacity-0 transition-opacity duration-fast pointer-fine:group-hover/block:opacity-100" />}
      {/* the name is the whole description (the visible lines are part of it): axe's label-in-content holds */}
      <span className="sr-only">{instanceLabel(i)}</span>
      {labelFits && (!resizing || tall) && <span aria-hidden className={cn("relative flex w-full shrink-0 items-center gap-1 font-medium @max-[6rem]/block:tracking-tight", compact ? "text-2xs leading-3" : "@max-[8rem]/block:text-2xs @max-[8rem]/block:leading-3.5")}>
        {i.recurring && <Repeat aria-hidden className="size-3 shrink-0 @max-[11rem]/block:hidden" />}
        <BlockTitle title={i.title || t("calendar.untitled")} wrap={lines >= 3 && !wide} />
        {!tall && <span className={cn("shrink-0 font-normal tabular-nums @max-[8rem]/block:text-2xs", compact ? "leading-3" : "@max-[8rem]/block:leading-3.5", wide ? "@max-[10rem]/block:hidden" : "@max-[7rem]/block:hidden")}>{wide ? spanText(i) : <BlockStart ms={i.startMs} />}</span>}
        {!tall && wide && i.location && <span className="truncate font-normal">· {i.location}</span>}
      </span>}
      {resizing && <span className={cn("relative w-full shrink-0 truncate font-medium tabular-nums", compact && "text-2xs leading-3")} data-testid="calendar-resize-time">
        {spanText(i)} · {t("calendar.field.elapsed", { count: Math.round((i.endMs - i.startMs) / MIN) })}
      </span>}
      {tall && !resizing && <span aria-hidden className="relative w-full truncate font-normal tabular-nums @max-[6rem]/block:text-2xs @max-[6rem]/block:leading-3.5 @max-[4rem]/block:tracking-tight @max-[2.75rem]/block:hidden">
        {wide ? spanText(i) : <BlockStart ms={i.startMs} />}
        {i.location && <span className="@max-[10rem]/block:hidden"> · {i.location}</span>}
      </span>}
      {writable && !ghost && !item.continuedAfter && (
        // Keep the resize cursor, but don't draw a grip across a short title.
        <span aria-hidden className={cn("absolute inset-x-0 bottom-0 cursor-ns-resize overflow-hidden", !short && "after:pointer-events-none after:absolute after:inset-x-1/3 after:bottom-px after:h-0.5 after:rounded-full after:bg-current after:opacity-0 after:transition-opacity after:duration-fast pointer-fine:group-hover/block:after:opacity-70", compact ? "h-1 max-h-1/3" : "h-1.5")} onPointerDown={(e) => onDown(e, i, true)} />
      )}
    </button>
  );
  if (ghost) return block;
  return (
    <Tooltip disabled={dragging}>
      <TooltipTrigger delay={300} render={block} />
      <TooltipContent className="flex-col items-start gap-0.5">
        <span className="break-words">{i.title || t("calendar.untitled")}</span>
        <span className="font-normal tabular-nums">{spanText(i)}</span>
        {calendarName && <span className="break-words font-normal">{calendarName}</span>}
        {i.location && <span className="break-words font-normal">{i.location}</span>}
      </TooltipContent>
    </Tooltip>
  );
}
