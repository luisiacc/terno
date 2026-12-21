import { CALENDAR_COLORS } from "@terno/client/calendar/colors";
import { calendarColor } from "@terno/client/calendar/format";
import type { Account, CalendarInfo } from "@terno/core";
import { t } from "@terno/i18n";
import { ContextMenuRadioGroup, ContextMenuRadioItem } from "@terno/ui/components/context-menu";
import type { KeyboardEvent } from "react";
import { calendarPaint } from "./calendar-colors";
import { updateCalendar } from "./calendar-preferences";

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

/** A calendar's colors, at the foot of its menu: the sidebar's row and Settings' own have the same. */
export function CalendarPalette({ calendar, accounts }: { calendar: CalendarInfo; accounts: readonly Account[] }) {
  return (
    <ContextMenuRadioGroup className="grid grid-cols-6 place-items-center gap-y-1 px-1 pb-1" aria-label={t("settings.color")} onKeyDownCapture={moveInPalette}
      value={calendarColor(calendar, accounts)} onValueChange={(color) => updateCalendar(calendar.id, { color })}>
      {CALENDAR_COLORS.map((color) => {
        const label = t(`settings.color.${color}`);
        return <ContextMenuRadioItem closeOnClick key={color} value={color} aria-label={label} title={label} label={label}
          style={calendarPaint(color)}
          className="size-8 justify-center rounded-full p-0 focus-visible:ring-1 focus-visible:ring-ring [&>span:first-child]:inset-0 [&_svg]:size-3.5 [&_svg]:rounded-full [&_svg]:bg-popover [&_svg]:text-popover-foreground">
          <span aria-hidden className="size-6 rounded-full bg-(--calendar-color)" />
        </ContextMenuRadioItem>;
      })}
    </ContextMenuRadioGroup>
  );
}
