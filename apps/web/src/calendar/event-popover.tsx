// Plan 483. Day can show one occurrence twice. Keep the exact opener, even when Month closes its overflow list.
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Popover, PopoverArrow, PopoverContent } from "@terno/ui/components/popover";
import { FLOAT_INSET } from "@terno/ui/lib/float-inset";
import { cn } from "@terno/ui/lib/utils";
import { motionNow } from "~/lib/flash";
import { getApp } from "~/state/app";
import { useNoticeAside } from "./notice-aside";
import { spanOfDraft } from "@terno/client/calendar/draft";
import { inBand } from "@terno/client/calendar/view";
import { deviceZone } from "./card-when";
import { cardGoes, restingRect } from "./event-motion";
import { cardTop } from "./placement";
import { dismissCalendarQuestion, escapeEditor, cancelSwitch, editingKey, leaveEditing, useCalendar, useEditing, useEventForm, useMoving, type Editing } from "./state";

export type EventOrigin = { button: HTMLElement; key: string; rect: DOMRect };

export function rememberEvent(origin: RefObject<EventOrigin | null>, target: EventTarget | null) {
  const button = target instanceof Element && target.closest<HTMLElement>("[data-calendar-instance]");
  if (button) origin.current = { button, key: button.dataset.calendarInstance!, rect: button.getBoundingClientRect() };
}

function revealPreview(block: HTMLElement) {
  const grid = block.closest("[data-testid=calendar-hours]");
  if (!grid) return;
  const bounds = grid.getBoundingClientRect();
  const rect = block.getBoundingClientRect();
  if (rect.top < bounds.top || rect.bottom > bounds.bottom) block.scrollIntoView({ block: "center", inline: "nearest" });
  const duration = motionNow();
  if (duration) block.animate([{ outline: "3px solid var(--calendar-color)" }, {}], { duration, id: "calendar-opening" });
}

const CARD_GAP = 12;
// the tallest of the usual sections, the time's
const SECTION_ROOM = 224;

function anchorFor(origin: EventOrigin | null, editing: Editing, reveal: boolean) {
  const key = editingKey(editing);
  const captured = key && origin?.key === key ? origin : null;
  const target = captured?.button.isConnected && captured.button.dataset.calendarInstance === key ? captured.button : key
    ? document.querySelector<HTMLElement>(`[data-calendar-instance="${CSS.escape(key)}"]`)
    : document.querySelector<HTMLElement>("[data-testid=calendar-ghost], [data-calendar-draft-day]");
  if (reveal && target && !editing.event) revealPreview(target);
  const rect = (target && restingRect(target)) ?? captured?.rect;
  const toolbar = document.querySelector<HTMLElement>("[data-testid=calendar-new]");
  const fallback = !rect || (!editing.event && (rect.y > innerHeight || rect.bottom < 0));
  const element = fallback ? toolbar : target;
  const scroller = element?.closest("[data-testid=calendar-hours], [data-testid=calendar-agenda]");
  let last = fallback ? toolbar?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, 0) : rect;
  return {
    fallback,
    anchor: {
      contextElement: element ?? undefined,
      getBoundingClientRect() {
        if (element?.isConnected && (!key || element.dataset.calendarInstance === key)) last = restingRect(element);
        // A zone change or scroll can take the occurrence out of sight. Keep all actions reachable.
        const bounds = scroller?.isConnected ? scroller.getBoundingClientRect() : null;
        const top = Math.max(0, bounds?.top ?? 0);
        const bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight);
        if (last.bottom < top || last.top > bottom)
          return new DOMRect(last.x, last.bottom < top ? top : bottom, last.width, 0);
        return last;
      },
    },
  };
}

// Plan 487. Grow down from the resting card until its body needs to scroll.
export function useEventExpansion() {
  const popup = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const resting = useRef<number | null>(null);
  const lift = useRef(0);
  const [limit, setLimit] = useState<string>();
  // Keep one baseline across section switches, even while two panels are animating.
  const expand = () => {
    const card = popup.current;
    if (!card || limit) return;
    const { top, height } = card.getBoundingClientRect();
    resting.current = card.offsetHeight;
    const inset = 78;
    // Side cards keep their reserved space even if a resize moves the anchor up, or by rising from the window's foot.
    const room = card.dataset.side === "right" || card.dataset.side === "left" ? SECTION_ROOM : 0;
    setLimit(card.dataset.side === "top" ? `${height}px` : `max(${height + room}px, 100dvh - ${top + inset}px)`);
  };
  // From the height the positioner uses, a whole pixel: measured apart, the card moved a pixel as its panel opened.
  const growth = (height: number) => {
    if (!limit || resting.current === null) return 0;
    // saved, a new event's card loses its foot: the baseline goes with it
    resting.current = Math.min(resting.current, height);
    return height - resting.current;
  };
  return { popup, body, limit, setLimit, growth, lift, expand };
}

export function EventPopover({ origin, editing, expansion, still, labelledBy, initialFocus, children }: {
  expansion: ReturnType<typeof useEventExpansion>;
  origin: RefObject<EventOrigin | null>; editing: Editing; still: boolean; labelledBy: string; initialFocus: () => HTMLElement | null; children: ReactNode;
}) {
  // Only retarget after a successful swap. A pending read must not move the old event's details.
  const [placement, setPlacement] = useState<ReturnType<typeof anchorFor> | null>(null);
  const placed = useRef<{ at: string; id?: number; instances?: unknown }>({ at: "" });
  const instances = useCalendar((s) => s.instances);
  const view = useCalendar((s) => s.view);
  // a new event on another day, or in the all-day row, is another block to stand beside
  const { start } = editing.draft;
  const span = editing.event ? null : spanOfDraft(editing.draft, deviceZone());
  const day = span && [start.kind === "date" ? start.date : start.local.slice(0, 10), start.kind === "zoned" && start.zone, inBand(span)].join();
  const opening = useEventForm((s) => s.revealOpening);
  const opened = useEventForm((s) => s.section !== null);
  // The destination's all-day band determines how many hours actually fit.
  const waiting = useCalendar((s) => !!opening && s.loading);
  useLayoutEffect(() => {
    if (waiting) return;
    // Saving replaces the preview. Changing view or refreshing can replace the occurrence button.
    const next = anchorFor(origin.current, editing, !!opening);
    const at = `${editing.session} ${view}`;
    const id = editing.event?.id;
    // Saved, or in another calendar, an event is another one: the card waits where it is until the grid is read again.
    // So does a new one's, given a day that isn't shown.
    const was = placed.current;
    if (next.fallback && was.at === at && (id === undefined ? was.id === undefined : was.id !== id || was.instances === instances)) {
      placed.current = { at, id, instances };
      return;
    }
    placed.current = { at, id };
    setPlacement(next);
    if (opening) useEventForm.setState({ revealOpening: false });
  }, [editing.session, editing.event?.id, editing.occurrenceKey, instances, view, opening, waiting, day]);
  // A move can replace the preview with a different anchor in the same form.
  useLayoutEffect(() => {
    expansion.setLimit(undefined);
  }, [view, editing.session]);
  // A Day block can be narrower than half the window yet leave neither side
  // wide enough. Let the positioner flip upward when we need vertical space.
  const [below, setBelow] = useState(false);
  useLayoutEffect(() => {
    if (!placement || waiting) return;
    const measure = () => {
      const rect = placement.anchor.getBoundingClientRect();
      // Until the portal mounts, use the card's own width.
      const width = expansion.popup.current?.offsetWidth || 18.75 * parseFloat(getComputedStyle(document.documentElement).fontSize);
      // Keep short, concurrent Day blocks clickable whichever one opens first.
      const overlap = placement.anchor.contextElement?.hasAttribute("data-day-overlap") && rect.height < innerHeight / 3;
      // a List row runs the width of the page: beside it is the sidebar
      setBelow(view === "list" || !!overlap || Math.max(rect.left, innerWidth - rect.right) < width + CARD_GAP + FLOAT_INSET);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.documentElement);
    if (placement.anchor.contextElement) observer.observe(placement.anchor.contextElement);
    return () => observer.disconnect();
  }, [placement, waiting, expansion.popup, view]);
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  const { popup } = expansion;
  const attach = useCallback((el: HTMLDivElement | null) => {
    popup.current = el;
    setCard(el);
  }, [popup]);
  // closed, not gone to another event (plan 536): heard before React takes the card away
  useLayoutEffect(() => useEditing.subscribe((s, was) => {
    if (was.editing && !was.editing.background && (!s.editing || s.editing.background)) cardGoes(popup.current);
  }), [popup]);
  const notice = useNoticeAside(card, placement);
  const [top, setTop] = useState(FLOAT_INSET);
  useLayoutEffect(() => {
    const head = document.querySelector<HTMLElement>("[data-testid=calendar-day-head]") ??
      document.querySelector<HTMLElement>("[data-testid=calendar-range]")?.parentElement;
    const measure = () => setTop(Math.ceil(head?.getBoundingClientRect().bottom ?? FLOAT_INSET) + 6);
    measure();
    const observer = new ResizeObserver(measure);
    if (head) observer.observe(head);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, [view]);
  const { moving, keyed } = useMoving();
  if (waiting || !placement) return null;
  const { limit, growth, lift } = expansion;
  // Beside its event a card reaches the window's foot. Under one, a notice's room is always kept, or its coming would
  // flip the card over the event.
  const room = Math.max(placement.fallback || below ? 76 : FLOAT_INSET, notice);
  const foot = Math.max(FLOAT_INSET, Math.min(room, innerHeight - top - 240));
  const dismiss = (escape: boolean) => {
    const current = useEditing.getState();
    if (current.scopeAsk) {
      if (escape) dismissCalendarQuestion();
      return;
    }
    if (current.editing?.session !== editing.session) return;
    const at = document.activeElement;
    if (at?.closest("[data-slot=time-field], [data-calendar-reminders]"))
      at.closest<HTMLElement>("[data-testid=calendar-inspector]")?.focus({ preventScroll: true });
    if (escape) escapeEditor();
    else if (!useEventForm.getState().deciding) void leaveEditing();
  };
  return (
    <Popover open modal={false} onOpenChange={(open, details) => {
      if (open) return;
      details.cancel();
      if (details.reason === "escape-key") {
        if (!getApp().menuOpen && !(details.event.target instanceof Element && details.event.target.closest("[role=menu]"))) dismiss(true);
        return;
      }
      if (details.reason !== "outside-press") return;
      const target = details.event.target;
      // The grid handles both a click to close and a drag to create on pointer-up.
      if (target instanceof Element && target.matches("[data-testid=calendar-day-column]")) return;
      // These controls own the save-before-switch handoff. An early close would race the pointer-up.
      // A notice is about what the card shows: its Undo keeps the card, which follows it (plan 529).
      if (target instanceof Element && target.closest("[data-calendar-instance], [data-testid=calendar-new], [data-testid=calendar-event-menu], [data-testid=surface-mail], [data-testid=snack-dock]")) return;
      dismiss(false);
    }}>
      <PopoverContent anchor={placement.anchor} sticky={!placement.fallback && !below} side={placement.fallback || below ? "bottom" : "right"} sideOffset={CARD_GAP} still={still} initialFocus={editing.fresh || editing.keyboard ? initialFocus : false} finalFocus={false}
        ref={attach} collisionPadding={{ top, bottom: foot, left: FLOAT_INSET, right: FLOAT_INSET }}
        alignOffset={({ side, anchor, positioner }) => {
          if (side !== "left" && side !== "right") return 0;
          const at = placement.anchor.getBoundingClientRect().top;
          const { height } = positioner;
          const place = cardTop({ anchor: { top: at, height: anchor.height }, height, resting: height - growth(height), lift: opened ? lift.current : 0,
            leaving: !!editing.event && !editing.recurring && editing.event.allDay !== !!editing.draft.allDay,
            reserve: editing.event?.writable === false ? 0 : SECTION_ROOM, top, foot: innerHeight - foot, clear: innerHeight - FLOAT_INSET });
          lift.current = place.lift;
          return place.top + height / 2 - at - anchor.height / 2;
        }}
        style={{ maxHeight: `min(100dvh - ${top + foot}px, var(--available-height), ${limit ?? "90dvh"})` }}
        tabIndex={-1} aria-labelledby={labelledBy} data-testid="calendar-inspector" data-own-keys
        onPointerDownCapture={cancelSwitch} onKeyDownCapture={cancelSwitch} onInputCapture={cancelSwitch}
        className={cn("w-75 max-w-[calc(100vw-2rem)] max-h-[min(90dvh,var(--available-height))] gap-0 p-0 transition-none [--placeholder-ink:var(--muted-foreground)]", 
          // aside at once for a drag, and back softly (plan 535)
          moving ? "pointer-events-none opacity-0" : !keyed && "transition-opacity duration-base ease-motion")}>
        <PopoverArrow className="data-uncentered:invisible" />
        {children}
      </PopoverContent>
    </Popover>
  );
}
