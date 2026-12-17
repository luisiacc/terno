// Plan 483. Day can show one occurrence twice. Keep the exact opener, even when Month closes its overflow list.
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Popover, PopoverArrow, PopoverContent } from "@terno/ui/components/popover";
import { FLOAT_INSET } from "@terno/ui/lib/float-inset";
import { getApp } from "~/state/app";
import { cancelScope, cancelSwitch, editingKey, leaveEditing, useCalendar, useEditing, type Editing } from "./state";

export type EventOrigin = { button: HTMLElement; key: string; rect: DOMRect };

export function rememberEvent(origin: RefObject<EventOrigin | null>, target: EventTarget | null) {
  const button = target instanceof Element && target.closest<HTMLElement>("[data-calendar-instance]");
  if (button) origin.current = { button, key: button.dataset.calendarInstance!, rect: button.getBoundingClientRect() };
}

function anchorFor(origin: EventOrigin | null, editing: Editing) {
  const key = editingKey(editing);
  const captured = key && origin?.key === key ? origin : null;
  const target = captured?.button.isConnected && captured.button.dataset.calendarInstance === key ? captured.button : key
    ? document.querySelector<HTMLElement>(`[data-calendar-instance="${CSS.escape(key)}"]`)
    : document.querySelector<HTMLElement>("[data-testid=calendar-ghost]");
  const rect = target?.getBoundingClientRect() ?? captured?.rect;
  const toolbar = document.querySelector<HTMLElement>("[data-testid=calendar-new]");
  const fallback = !rect || (!editing.event && (rect.y > innerHeight || rect.bottom < 0));
  const element = fallback ? toolbar : target;
  const scroller = element?.closest("[data-testid=calendar-hours], [data-testid=calendar-agenda]");
  let last = fallback ? toolbar?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, 0) : rect;
  // A full List row has no room at either side. Stand just below it and let the positioner flip up.
  const vertical = fallback || last.width > innerWidth / 2;
  return {
    side: vertical ? "bottom" as const : "right" as const,
    anchor: {
      contextElement: element ?? undefined,
      getBoundingClientRect() {
        if (element?.isConnected && (!key || element.dataset.calendarInstance === key)) last = element.getBoundingClientRect();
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
  const panel = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState<string>();
  const panelRef = useCallback((node: HTMLDivElement | null) => {
    panel.current = node;
    if (!node) setLimit(undefined);
  }, []);
  const onOpenChange = (open: boolean) => {
    const card = popup.current;
    if (!open || !card || panel.current) return;
    const { top, height } = card.getBoundingClientRect();
    // Base UI flips just before the collision boundary. Allow for that bias and pixel rounding.
    const inset = FLOAT_INSET + 2;
    setLimit(card.dataset.side === "top" ? `${height}px` : `max(${height}px, 100dvh - ${top + inset}px)`);
  };
  // Only the part that grew the card needs compensating. Notes and other fields can resize independently.
  const growth = () => {
    if (!panel.current || !body.current) return 0;
    const overflow = body.current.scrollHeight - body.current.clientHeight;
    return Math.max(0, panel.current.getBoundingClientRect().height - overflow);
  };
  return { popup, body, limit, setLimit, growth, panelRef, onOpenChange };
}

export function EventPopover({ origin, editing, expansion, still, labelledBy, initialFocus, children }: {
  expansion: ReturnType<typeof useEventExpansion>;
  origin: RefObject<EventOrigin | null>; editing: Editing; still: boolean; labelledBy: string; initialFocus: () => HTMLElement | null; children: ReactNode;
}) {
  // Only retarget after a successful swap. A pending read must not move the old event's details.
  const [placement, setPlacement] = useState<ReturnType<typeof anchorFor> | null>(null);
  const instances = useCalendar((s) => s.instances);
  const view = useCalendar((s) => s.view);
  useLayoutEffect(() => {
    // Saving replaces the preview. Changing view or refreshing can replace the occurrence button.
    setPlacement(anchorFor(origin.current, editing));
  }, [editing.session, editing.event?.id, editing.occurrenceKey, instances, view]);
  // A move can replace the preview with a different anchor in the same form.
  useLayoutEffect(() => {
    expansion.setLimit(undefined);
  }, [view, editing.draft.start, editing.draft.end]);
  if (!placement) return null;
  const { popup, limit, growth } = expansion;
  const dismiss = (escape: boolean) => {
    const current = useEditing.getState();
    if (current.scopeAsk) {
      if (escape) cancelScope();
      return;
    }
    if (current.editing?.session !== editing.session) return;
    const at = document.activeElement;
    if (at?.closest("[data-slot=time-field]"))
      at.closest<HTMLElement>("[data-testid=calendar-inspector]")?.focus({ preventScroll: true });
    void leaveEditing();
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
      // These controls own the save-before-switch handoff. An early close would race the pointer-up.
      if (target instanceof Element && target.closest("[data-calendar-instance], [data-testid=calendar-new], [data-testid=calendar-event-menu], [data-testid=surface-mail]")) return;
      dismiss(false);
    }}>
      <PopoverContent {...placement} sideOffset={12} still={still} initialFocus={editing.fresh || editing.keyboard ? initialFocus : false} finalFocus={false}
        ref={popup}
        alignOffset={({ side }) => side === "left" || side === "right" ? growth() / 2 : 0}
        style={limit ? { maxHeight: `min(90dvh, var(--available-height), ${limit})` } : undefined}
        tabIndex={-1} aria-labelledby={labelledBy} data-testid="calendar-inspector" data-own-keys
        onPointerDownCapture={cancelSwitch} onKeyDownCapture={cancelSwitch} onInputCapture={cancelSwitch}
        className="w-100 max-w-[calc(100vw-2rem)] max-h-[min(90dvh,var(--available-height))] gap-0 p-0 transition-none">
        <PopoverArrow />
        {children}
      </PopoverContent>
    </Popover>
  );
}
