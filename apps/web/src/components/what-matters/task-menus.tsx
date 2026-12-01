import { shortcutFor, type FeedRowId } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { CalendarClock, Circle, CircleCheck, Clock } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useEffect } from "react";
import { laterChoices, type TodayTask } from "~/lib/dated";
import { presetLabel, presetWhen } from "~/lib/reminders";
import { actOnTodayRow, closeLater, laterFromMenu, openLater, pickFromMenu } from "~/lib/today-task";
import { useToday } from "~/state/today";

/**
 * Plan 204, the UI experiment: a feed item's Done and Later, the row menu's own (thread-menu's `TaskItems`): the same
 * acts, the same Undo, the same presets in Later's window. Here on the item, so they're a Tab away (plan 324: icons).
 */

/** Later's presets that apply now, then a moment of your own, for the task as it was when the menu opened. */
function LaterItems({ rowId, task }: { rowId: FeedRowId; task: TodayTask }) {
  const now = Date.now();
  const presets = laterChoices(task, now);
  return (
    <>
      {presets.map((p) => (
        <DropdownMenuItem key={p.id} data-testid={`wm-later-${p.id}`} onClick={() => laterFromMenu(rowId, task, p.at)}>
          <span className="min-w-0 flex-1 truncate">{presetLabel(p.id)}</span>
          <DropdownMenuShortcut className="tracking-normal tabular-nums">{presetWhen(p, now)}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ))}
      {presets.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem
        data-testid="wm-later-pick"
        onClick={() => pickFromMenu(rowId, task)}
      >
        <CalendarClock />
        <span className="min-w-0 flex-1 truncate">{t("dated.pickDate")}</span>
      </DropdownMenuItem>
    </>
  );
}

const DONE_KEY = shortcutFor("today.done") ?? "d";
const LATER_KEY = shortcutFor("today.later") ?? "b";

/**
 * Plan 324: a task's Done (D), its row's tile while the row is hovered, focused within or its Later menu is open: a ring
 * that fills with its check under the pointer. Described by the item's sentence, so a screen reader hears which Done it is.
 */
export function DoneRing({ rowId, task, describedBy, className }: { rowId: FeedRowId; task: TodayTask; describedBy: string; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            data-testid="wm-done"
            aria-label={t("dated.done")}
            aria-describedby={describedBy}
            aria-keyshortcuts={DONE_KEY}
            className={cn("group/done rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground", className)}
            onClick={() => void actOnTodayRow(rowId, task, "done")}
          />
        }
      >
        <Circle aria-hidden className="size-5 group-hover/done:hidden" />
        <CircleCheck aria-hidden className="hidden size-5 group-hover/done:block" />
      </TooltipTrigger>
      <TooltipContent>
        {t("dated.done")} <Shortcut keys={DONE_KEY} />
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Plan 324: a task's Later (B), an icon at its row's end, with its presets: the app's Later menu (`laterMenu`), which its
 * button and b open alike, for the task as it was then. Plan 210 (iteration 1): its tooltip says its key.
 */
export function LaterControl({ rowId, task, describedBy, className }: { rowId: FeedRowId; task: TodayTask; describedBy: string; className?: string }) {
  const menu = useToday((s) => (s.laterMenu?.rowId === rowId ? s.laterMenu : null));
  // an item that goes (a reload, the feed scrolled) takes its open menu with it, and the app's keys come back
  useEffect(
    () => () => {
      if (useToday.getState().laterMenu?.rowId === rowId) closeLater();
    },
    [rowId],
  );
  return (
    <DropdownMenu open={menu !== null} onOpenChange={(open) => (open ? openLater(rowId, task) : closeLater())}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" data-testid="wm-later" aria-label={t("dated.later")} aria-describedby={describedBy} aria-keyshortcuts={LATER_KEY} className={cn("text-muted-foreground hover:text-foreground aria-expanded:text-foreground", className)} />}
            />
          }
        >
          <Clock aria-hidden />
        </TooltipTrigger>
        <TooltipContent>
          {t("dated.later")} <Shortcut keys={LATER_KEY} />
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" sideOffset={4} className="w-max min-w-60" data-testid="wm-later-menu">
        {/* (closing, it fades with what it showed) */}
        <LaterItems rowId={rowId} task={menu?.task ?? task} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
