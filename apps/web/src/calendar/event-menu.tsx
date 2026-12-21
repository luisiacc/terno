// Plan 479: one menu for the grid or virtualized list. Only the open menu reads the event's permissions.
import { eventDetails } from "@terno/client/calendar/format";
import type { CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@terno/ui/components/context-menu";
import { CalendarDays, Copy, FileDown, Layers, Trash2 } from "@terno/ui/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { moveBetweenEvents } from "./event-keys";
import { reviewExport } from "./export-review";
import { replayMenu } from "~/lib/menu-origin";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { setApp } from "~/state/app";
import { actOnInstance, eventKey, useCalendar, useEditing } from "./state";

export const calendarDescription = (id: number) => `calendar-description-${id}`;
/** `day`: the day it's drawn on, for the arrows */
export const eventMenuProps = (i: CalendarInstance, day?: number) => ({
  "data-calendar-instance": eventKey(i),
  "data-event-day": day,
  "aria-haspopup": "menu" as const,
  "aria-describedby": calendarDescription(i.calendarId),
});

const eventButton = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLButtonElement>("[data-calendar-instance]") : null;


async function copyDetails(i: CalendarInstance) {
  try {
    await navigator.clipboard.writeText(eventDetails(i));
    snack.success(t("common.copied"));
  } catch {
    snack.error(t("calendar.menu.copyFailed"));
  }
}

export function EventMenu({ children, onAction }: { children: ReactNode; onAction?: () => void }) {
  const [target, setTarget] = useState<CalendarInstance | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!target) return;
    setApp({ menuOpen: true });
    return () => setApp({ menuOpen: false });
  }, [target]);

  return (
    <ContextMenu
      open={target !== null}
      onOpenChange={(open, details) => {
        if (!open) return setTarget(null);
        const button = eventButton(details.event?.target ?? null);
        const instance = button && useCalendar.getState().instances.find((i) => eventKey(i) === button.dataset.calendarInstance);
        if (!instance) return details.cancel();
        opener.current = button;
        setTarget(instance);
      }}
    >
      <ContextMenuTrigger
        className="contents"
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
          const arrow = !e.shiftKey && e.key.startsWith("Arrow");
          if (!arrow && !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
          const button = eventButton(e.target);
          if (!button) return;
          e.preventDefault();
          if (arrow) return moveBetweenEvents(button, e.key);
          const r = button.getBoundingClientRect();
          replayMenu(button, button, r.left + Math.min(24, r.width / 2), r.top + r.height / 2, true);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-52"
        data-testid="calendar-event-menu"
        aria-label={target?.title || t("calendar.untitled")}
        finalFocus={() => opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>("[data-testid=calendar-today]")}
      >
        {target && <Actions key={eventKey(target)} instance={target} onAction={onAction} />}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function Actions({ instance: i, onAction }: { instance: CalendarInstance; onAction?: () => void }) {
  const [writable, setWritable] = useState(false);
  const asking = useEditing((s) => s.scopeAsk !== null);
  useEffect(() => {
    let active = true;
    void client.call("calendar.event", { id: i.eventId, occurrenceKey: i.recurring ? i.occurrenceKey : undefined }).then((event) => {
      if (active) setWritable(event?.calendarId === i.calendarId && event.writable);
    }, () => { if (active) snack.error(t("calendar.menu.changed")); });
    return () => { active = false; };
  }, [i]);

  const act = (action: "open" | "duplicate" | "delete") => {
    onAction?.();
    void actOnInstance(i, action);
  };
  return (
    <>
      <ContextMenuItem disabled={asking} onClick={() => act("open")}><CalendarDays />{t("calendar.menu.open")}</ContextMenuItem>
      <ContextMenuItem disabled={asking || !writable} onClick={() => act("duplicate")}><Layers />{t("calendar.menu.duplicate")}</ContextMenuItem>
      <ContextMenuItem onClick={() => void copyDetails(i)}><Copy />{t("calendar.menu.copy")}</ContextMenuItem>
      <ContextMenuItem disabled={asking} onClick={() => reviewExport({ kind: "event", id: i.eventId, at: i.startMs })}><FileDown />{t(i.recurring ? "calendar.exportSeries" : "calendar.exportEvent")}</ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" disabled={asking || !writable} onClick={() => act("delete")}><Trash2 />{t("calendar.delete")}</ContextMenuItem>
    </>
  );
}
