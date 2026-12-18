import { CALENDAR_COLORS } from "@terno/client/calendar/colors";
import { calendarColor } from "@terno/client/calendar/format";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuRadioGroup,
  ContextMenuRadioItem, ContextMenuSeparator, ContextMenuTrigger,
} from "@terno/ui/components/context-menu";
import { ExternalLink, Eye, Layers } from "@terno/ui/icons";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { replayMenu } from "~/lib/menu-origin";
import { openLink } from "~/lib/open-link";
import { spaceKey } from "~/lib/spaces";
import { setApp, useApp } from "~/state/app";
import { calendarPaint } from "./calendar-colors";
import type { DisplayCalendar } from "./calendar-groups";
import { setCalendarVisibility, updateCalendar } from "./calendar-preferences";
import { sharingLink } from "./sharing-link";

const rowOf = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>("[data-calendar-id]") : null;

// Base UI moves one menu item at a time. Inside the palette, follow the six visible columns.
function moveInPalette(e: KeyboardEvent<HTMLElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLElement)) return;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 }[e.key];
  if (!step) return;
  const colors = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
  const i = colors.indexOf(e.target);
  if (i < 0) return;
  const actions = e.currentTarget.closest("[role=menu]")!.querySelectorAll<HTMLElement>("[role=menuitem]");
  const next = colors[i + step] ?? actions[step < 0 ? actions.length - 1 : 0];
  e.preventDefault();
  e.stopPropagation();
  next?.focus();
}

export function CalendarMenu({ calendars, accounts, children }: {
  calendars: readonly DisplayCalendar[]; accounts: readonly Account[]; children: ReactNode;
}) {
  const [id, setId] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const target = id === null ? undefined : calendars.find((c) => c.id === id);
  const account = target?.sharing && accounts.find((a) => a.id === target.accountId);
  const sharing = target?.sharing && account && !account.syncState.authRequired && sharingLink(target.sharing, account.email);
  useEffect(() => {
    if (!target) {
      if (id !== null) setId(null);
      return;
    }
    setApp({ menuOpen: true });
    const unsubscribe = useApp.subscribe((s, prev) => {
      if (s.spaceId !== prev.spaceId || spaceKey(s) !== spaceKey(prev)) setId(null);
    });
    return () => {
      unsubscribe();
      setApp({ menuOpen: false });
    };
  }, [id, target]);

  return (
    <ContextMenu open={!!target} onOpenChange={(open, details) => {
      if (!open) return setId(null);
      const row = rowOf(details.event?.target ?? null);
      if (!row) return details.cancel();
      opener.current = row.querySelector("[role=checkbox]");
      setId(Number(row.dataset.calendarId));
    }}>
      <ContextMenuTrigger render={<section />} aria-labelledby="calendar-list-heading" className="flex flex-col gap-0.5"
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
          const row = rowOf(e.target);
          if (!row) return;
          e.preventDefault();
          const r = row.getBoundingClientRect();
          replayMenu(row, row, r.left + 24, r.top + r.height / 2, true);
        }}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent data-testid="calendar-row-menu" aria-label={target?.label} className="w-60"
        finalFocus={() => opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>("[data-testid=calendar-today]")}>
        {target && <>
          <ContextMenuItem onClick={() => setCalendarVisibility(calendars, target.id)}>
            <Eye />{t("calendar.only")}
          </ContextMenuItem>
          {calendars.some((c) => !c.visible) && <ContextMenuItem onClick={() => setCalendarVisibility(calendars, null)}>
            <Layers />{t("calendar.showAll")}
          </ContextMenuItem>}
          {sharing && <ContextMenuItem className="h-auto min-h-7 py-1" onClick={() => openLink(sharing)}>
            <ExternalLink />{target.source === "google" ? t("calendar.sharingGoogle") : t("calendar.sharingOutlook")}
          </ContextMenuItem>}
          <ContextMenuSeparator />
          <ContextMenuRadioGroup className="grid grid-cols-6 place-items-center gap-y-1 px-1 pb-1" aria-label={t("settings.color")} onKeyDownCapture={moveInPalette}
            value={calendarColor(target, accounts)} onValueChange={(color) => updateCalendar(target.id, { color })}>
            {CALENDAR_COLORS.map((color) => {
              const label = t(`settings.color.${color}`);
              return <ContextMenuRadioItem closeOnClick key={color} value={color} aria-label={label} title={label} label={label}
                style={calendarPaint(color)}
                className="size-8 justify-center rounded-full p-0 focus-visible:ring-1 focus-visible:ring-ring [&>span:first-child]:inset-0 [&_svg]:size-3.5 [&_svg]:rounded-full [&_svg]:bg-popover [&_svg]:text-popover-foreground">
                <span aria-hidden className="size-6 rounded-full bg-(--calendar-color)" />
              </ContextMenuRadioItem>;
            })}
          </ContextMenuRadioGroup>
        </>}
      </ContextMenuContent>
    </ContextMenu>
  );
}
