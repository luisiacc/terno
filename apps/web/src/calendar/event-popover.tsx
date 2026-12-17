// Plan 483. Day can show one occurrence twice. Keep the exact opener, even when Month closes its overflow list.
import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { Popover, PopoverArrow, PopoverContent } from "@terno/ui/components/popover";
import { getApp } from "~/state/app";
import { cancelScope, cancelSwitch, eventKey, leaveEditing, useCalendar, useEditing, type Editing } from "./state";

export type EventOrigin = { button: HTMLElement; key: string; rect: DOMRect };

export function rememberEvent(origin: RefObject<EventOrigin | null>, target: EventTarget | null) {
  const button = target instanceof Element && target.closest<HTMLElement>("[data-calendar-instance]");
  if (button) origin.current = { button, key: button.dataset.calendarInstance!, rect: button.getBoundingClientRect() };
}

function anchorFor(origin: EventOrigin | null, editing: Editing) {
  const selected = useCalendar.getState().selected;
  const key = selected && eventKey(selected);
  const captured = key && origin?.key === key ? origin : null;
  const target = captured?.button ?? (key
    ? document.querySelector<HTMLElement>(`[data-calendar-instance="${CSS.escape(key)}"]`)
    : document.querySelector<HTMLElement>("[data-testid=calendar-ghost]"));
  const rect = captured?.rect ?? target?.getBoundingClientRect();
  const toolbar = document.querySelector<HTMLElement>("[data-testid=calendar-new]");
  const fallback = !rect || (!editing.event && (rect.y > innerHeight || rect.bottom < 0));
  const element = fallback ? toolbar : target;
  let last = fallback ? toolbar?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, 0) : rect;
  // A full List row has no room at either side. Stand just below it and let the positioner flip up.
  const vertical = fallback || last.width > innerWidth / 2;
  return {
    side: vertical ? "bottom" as const : "right" as const,
    anchor: {
      contextElement: element ?? undefined,
      getBoundingClientRect() {
        if (element?.isConnected && (!key || element.dataset.calendarInstance === key)) last = element.getBoundingClientRect();
        return last;
      },
    },
  };
}

export function EventPopover({ origin, editing, still, labelledBy, initialFocus, children }: {
  origin: RefObject<EventOrigin | null>; editing: Editing; still: boolean; labelledBy: string; initialFocus: () => HTMLElement | null; children: ReactNode;
}) {
  // Only retarget after a successful swap. A pending read must not move the old event's details.
  const [placement, setPlacement] = useState<ReturnType<typeof anchorFor> | null>(null);
  useLayoutEffect(() => {
    // New timed drafts render their preview in the same commit.
    setPlacement(anchorFor(origin.current, editing));
  }, [editing.session]);
  if (!placement) return null;
  const dismiss = (escape: boolean) => {
    const current = useEditing.getState();
    if (current.scopeAsk) {
      if (escape) cancelScope();
      return;
    }
    if (current.editing?.session !== editing.session) return;
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.closest("[data-testid=calendar-inspector] [data-slot=time-field]")) at.blur();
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
        aria-labelledby={labelledBy} data-testid="calendar-inspector" data-own-keys
        onPointerDownCapture={cancelSwitch} onKeyDownCapture={cancelSwitch} onInputCapture={cancelSwitch}
        className="w-100 max-w-[calc(100vw-2rem)] max-h-[min(90dvh,var(--available-height))] gap-0 p-0">
        <PopoverArrow />
        {children}
      </PopoverContent>
    </Popover>
  );
}
