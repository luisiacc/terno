import { CALENDAR_COLORS } from "@terno/client/calendar/colors";
import { calendarColor } from "@terno/client/calendar/format";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuRadioGroup,
  ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger,
} from "@terno/ui/components/context-menu";
import { importFeedback } from "@terno/client/calendar/format";
import { saveBlob } from "~/lib/attachments";
import { client } from "~/rpc/connection";
import { snack } from "~/lib/snack";
import { FileDown, ExternalLink, Eye, Layers, Plus, Trash2 } from "@terno/ui/icons";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { replayMenu } from "~/lib/menu-origin";
import { openLink } from "~/lib/open-link";
import { spaceKey } from "~/lib/spaces";
import { setApp, useApp } from "~/state/app";
import { calendarPaint } from "./calendar-colors";
import type { DisplayCalendar } from "./calendar-groups";
import { setCalendarVisibility, updateCalendar, type CalendarSelection } from "./calendar-preferences";
import type { CalendarAction } from "./calendar-management";
import { sharingLink } from "./sharing-link";

const rowOf = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>("[data-calendar-id], [data-calendar-group]") : null;

// Base UI moves one menu item at a time. Inside the palette, follow the six visible columns.
async function saveCalendar(id: number, roster: boolean | "public" = false) {
  try {
    const { filename, ics } = await client.call("calendar.exportCalendar", { id, roster });
    if (roster) return saveBlob(new Blob([JSON.stringify({ kind: "roster", ics })], { type: "application/json" }), roster === "public" ? "schedule.terno.json" : "availability.terno.json");
    saveBlob(new Blob([ics], { type: "text/calendar;charset=utf-8" }), filename);
  } catch (e) {
    snack.error(e instanceof Error ? e.message : t("calendar.exportFailed"));
  }
}

function importFile(target: DisplayCalendar) {
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".ics,text/calendar";
  file.onchange = async () => {
    const source = file.files?.[0];
    if (!source) return;
    if (source.size > 5 * 1024 * 1024) return void snack.error(t("settings.calendar.importTooBig"));
    try {
      snack(importFeedback(await client.call("calendar.import", { calendarId: target.id, ics: await source.text() }), target.label));
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    }
  };
  file.click();
}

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

export function CalendarMenu({ calendars, accounts, parents, manage, children }: {
  parents: readonly DisplayCalendar[]; manage: (request: CalendarAction) => void;
  calendars: readonly DisplayCalendar[]; accounts: readonly Account[]; children: ReactNode;
}) {
  const [selection, setSelection] = useState<CalendarSelection>(null);
  const opener = useRef<HTMLElement | null>(null);
  const target = typeof selection === "number" ? calendars.find((c) => c.id === selection) : undefined;
  const group = selection && typeof selection === "object" && "accountId" in selection ? calendars.filter((c) => c.accountId === selection.accountId) : [];
  const label = target?.label ?? (group.length > 1 ? group[0]!.accountName : undefined);
  const open = label !== undefined;
  const parent = parents.find((c) => c.accountId === (target ? target.accountId : group[0]?.accountId));
  const account = target?.sharing && accounts.find((a) => a.id === target.accountId);
  const sharing = target?.sharing && account && !account.syncState.authRequired && sharingLink(target.sharing, account.email);
  useEffect(() => {
    if (!open) {
      if (selection !== null) setSelection(null);
      return;
    }
    setApp({ menuOpen: true });
    const unsubscribe = useApp.subscribe((s, prev) => {
      if (s.spaceId !== prev.spaceId || spaceKey(s) !== spaceKey(prev)) setSelection(null);
    });
    return () => {
      unsubscribe();
      setApp({ menuOpen: false });
    };
  }, [open, selection]);

  return (
    <ContextMenu open={open} onOpenChange={(open, details) => {
      if (!open) return setSelection(null);
      const row = rowOf(details.event?.target ?? null);
      if (!row) return details.cancel();
      const groupId = row.dataset.calendarGroup;
      opener.current = groupId ? row : row.querySelector("[role=checkbox]");
      setSelection(groupId ? { accountId: Number(groupId) } : Number(row.dataset.calendarId));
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
      <ContextMenuContent data-testid="calendar-row-menu" aria-label={label} className={target ? "w-60" : undefined}
        finalFocus={() => opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>("[data-testid=calendar-today]")}>
        {open && <ContextMenuItem onClick={() => setCalendarVisibility(calendars, selection)}>
          <Eye />{target ? t("calendar.only") : t("calendar.onlyGroup")}
        </ContextMenuItem>}
        {open && calendars.some((c) => !c.visible) && <ContextMenuItem onClick={() => setCalendarVisibility(calendars, null)}>
          <Layers />{t("calendar.showAll")}
        </ContextMenuItem>}
        {parent && <ContextMenuItem onClick={() => manage({ action: "add", calendar: parent })}>
          <Plus />{t("calendar.manage.add")}
        </ContextMenuItem>}
        {target && <ContextMenuSub>
          <ContextMenuSubTrigger><FileDown />{t("calendar.exportCalendar")}</ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-72" data-testid="calendar-exports">
            <ContextMenuItem onClick={() => void saveCalendar(target.id)}>{t("calendar.exportFile")}</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem className="h-auto min-h-7 py-1" onClick={() => void saveCalendar(target.id, true)}>{t("calendar.exportRoster")}</ContextMenuItem>
            {target.writable && (target.source === "local" || target.simulated) &&
              <ContextMenuItem className="h-auto min-h-7 py-1" onClick={() => void saveCalendar(target.id, "public")}>{t("calendar.exportPublic")}</ContextMenuItem>}
          </ContextMenuSubContent>
        </ContextMenuSub>}
        {target?.writable && target.source === "local" && <ContextMenuItem onClick={() => importFile(target)}>{t("settings.calendar.importButton")}</ContextMenuItem>}
        {target?.source === "feed" && <ContextMenuItem onClick={() => void client.call("calendar.refreshFeed", { id: target.id }).then(
          () => snack.success(t("calendar.feedRefreshed")), () => snack.error(t("calendar.feedUnavailable")))}>{t("calendar.refreshFeed")}</ContextMenuItem>}
        {target?.deleteKey && <ContextMenuItem variant="destructive" onClick={() => manage({ action: "delete", calendar: target })}>
          <Trash2 />{t(target.source === "feed" ? "calendar.unsubscribe" : "calendar.manage.delete")}
        </ContextMenuItem>}
        {target && <>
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
