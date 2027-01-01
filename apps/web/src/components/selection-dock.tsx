import { shortcutsFor, type Command } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Toolbar, ToolbarButton, ToolbarSeparator } from "@terno/ui/components/toolbar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { CheckCheck, Ellipsis, type Icon } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { memo, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useHoldsKeys } from "~/lib/holds-keys";
import { openedByKey } from "~/lib/input-way";
import { renderProbe } from "~/lib/render-probe";
import { clearSelection, isMac, selectAll } from "~/lib/select";
import { useSelectionDock } from "~/lib/selection-dock";
import { dockReserve } from "~/lib/snack";
import { DANGER, LEAD, splitActions, useSelection, type SelectionAction, type SelectionActionId } from "./selection-actions";
import { returnToRows } from "./thread-list";

/**
 * Which words a narrow list lets go first (the icon stays, its name in its tooltip and to a screen reader): the read
 * mark's, then Move to…'s, then the rest. Sooner where a way back to the Inbox shows (Put away, a search, Spam): one more
 * button, or the longest word of all. The steps hold the longest labels, Spanish's.
 */
type Fold = readonly [word: string, pad: string];
const FOLD: Record<"usual" | "more", Record<"read" | "move" | "rest", Fold>> = {
  usual: {
    read: ["@max-[48rem]/dock:sr-only", "@max-[48rem]/dock:px-2"],
    move: ["@max-[38rem]/dock:sr-only", "@max-[38rem]/dock:px-2"],
    rest: ["@max-[32rem]/dock:sr-only", "@max-[32rem]/dock:px-2"],
  },
  more: {
    read: ["@max-[64rem]/dock:sr-only", "@max-[64rem]/dock:px-2"],
    move: ["@max-[54rem]/dock:sr-only", "@max-[54rem]/dock:px-2"],
    rest: ["@max-[48rem]/dock:sr-only", "@max-[48rem]/dock:px-2"],
  },
};
const foldsOf = (first: readonly SelectionAction[]) => FOLD[first.some((a) => a.id === "inbox" || a.id === "not-spam") ? "more" : "usual"];
const stepOf = (id: SelectionActionId) => (id === "read" || id === "unread" ? "read" : id === "move" ? "move" : "rest");

const keysOf = (command?: Command) => (command ? shortcutsFor(command, undefined, isMac)[0] : undefined);

/** Esc is the selection's, a button's name showing or not: Base UI's tooltip would keep the key to close itself. */
const passEsc: ComponentProps<typeof Tooltip>["onOpenChange"] = (_open, details) => {
  if (details.reason !== "escape-key") return;
  details.cancel();
  details.allowPropagation();
};

/** Plan 590: the icon buttons a bar this wide holds beside its count, ⋯ and ×, which always show; the rest wait behind ⋯. */
export const dockButtons = (width: number): number => (width >= 440 ? Infinity : Math.max(1, Math.floor((width - 204) / 34)));

function DockButton({ action: { id, label, icon: Icon, command, run, disabled, tone }, fold: [word, pad] }: { action: SelectionAction; fold: Fold }) {
  const keys = keysOf(command);
  return (
    <Tooltip onOpenChange={passEsc}>
      <TooltipTrigger
        render={
          <ToolbarButton
            disabled={disabled}
            onClick={run}
            aria-label={label}
            aria-keyshortcuts={keys}
            data-testid={`bar-${id}`}
            render={<Button variant={tone === "lead" ? "default" : "ghost"} className={cn("gap-1.5", tone === "lead" && LEAD, tone === "danger" && DANGER, pad)} />}
          >
            <Icon />
            <span className={word}>{label}</span>
          </ToolbarButton>
        }
      />
      <TooltipContent>
        {label}
        {keys && <Shortcut keys={keys} />}
      </TooltipContent>
    </Tooltip>
  );
}

function MoreRow({ icon: Icon, label, command, run, disabled, testId }: { icon: Icon; label: string; command?: Command; run: () => void; disabled?: boolean; testId: string }) {
  const keys = keysOf(command);
  return (
    <DropdownMenuItem data-testid={testId} disabled={disabled} onClick={run}>
      <Icon />
      <span className="flex-1">{label}</span>
      {keys && <DropdownMenuShortcut><Shortcut keys={keys} /></DropdownMenuShortcut>}
    </DropdownMenuItem>
  );
}

/**
 * Plan 573: List's selection (one conversation or more, or "all N" of a view) in a bar floating at the foot of the list,
 * where the eye is while picking rows: the count, what's used most, the rest behind ⋯. Over the rows, not among them: no
 * row moves for it, and the list's scroll end is padded by it (`useSelectionDock`).
 */
export const SelectionDock = memo(function SelectionDock() {
  renderProbe("SelectionDock");
  const { count, title, actions, more } = useSelection();
  const wrapRef = useRef<HTMLDivElement>(null);
  // plan 590: how many buttons the list has room for (beside a reader it can be 300 px)
  const [most, setMost] = useState(Infinity);
  const { first, rest } = splitActions(actions, most);
  const folds = foldsOf(first);
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // plan 460: a key's selection brings it at once, a click's lets it rise in
  const [still] = useState(openedByKey);
  const [open, setOpen] = useState(false);
  // the mail's keys wait while the menu is open (⌘⌫ in it would trash the selection behind it)
  useHoldsKeys(open);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const publish = () => useSelectionDock.setState({ inset: dockReserve(bar.offsetHeight) });
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(bar);
    return () => {
      ro.disconnect();
      useSelectionDock.setState({ inset: 0 });
      // it goes with the selection, whatever was pressed on it: focus that was in it (or its menu) goes to the rows, unless
      // something took it meanwhile (a dialog, Undo's own)
      const active = document.activeElement;
      if (!bar.contains(active) && !menuRef.current?.contains(active)) return;
      queueMicrotask(() => {
        if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected) returnToRows();
      });
    };
  }, []);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const read = () => setMost(dockButtons(wrap.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrapRef} className="pointer-events-none absolute inset-x-(--float-inset) bottom-(--float-inset) z-10 @container/dock flex justify-center">
      <Toolbar
        ref={barRef}
        aria-label={title}
        data-selection-dock
        data-testid="selection-dock"
        className={cn("snack-surface no-drag pointer-events-auto max-w-full gap-0.5 rounded-xl py-1.5 ps-3.5 pe-2", !still && "animate-in fade-in-0 slide-in-from-bottom-1 duration-base")}
      >
        <span className="me-1 min-w-0 truncate text-sm font-medium tabular" data-testid="selection-count">
          {t("selection.short", { count })}
        </span>
        <ToolbarSeparator className="me-1.5" />
        {first.map((a) => <DockButton key={a.id} action={a} fold={folds[stepOf(a.id)]} />)}
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <Tooltip onOpenChange={passEsc}>
            <TooltipTrigger
              render={
                <ToolbarButton
                  aria-label={t("reader.more")}
                  data-testid="bar-more"
                  render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground" />} />}
                >
                  <Ellipsis />
                </ToolbarButton>
              }
            />
            <TooltipContent>{t("reader.more")}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent ref={menuRef} side="top" align="end" sideOffset={14} className="w-60" data-testid="selection-more-menu">
            {rest.map((a) => <MoreRow key={a.id} icon={a.icon} label={a.label} command={a.command} run={a.run} disabled={a.disabled} testId={`bar-${a.id}`} />)}
            {more && (
              <>
                <DropdownMenuSeparator />
                <MoreRow icon={CheckCheck} label={t("actions.selectAll")} command="list.selectAll" run={selectAll} testId="bar-select-all" />
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <ToolbarSeparator className="me-2" />
        <Tooltip onOpenChange={passEsc}>
          <TooltipTrigger render={<ToolbarButton data-testid="bar-clear" aria-keyshortcuts="Escape" onClick={clearSelection} render={<CloseButton size="sm" label={t("selection.deselect")} />} />} />
          <TooltipContent>
            {t("selection.deselect")}
            <Shortcut keys="escape" />
          </TooltipContent>
        </Tooltip>
      </Toolbar>
    </div>
  );
});
