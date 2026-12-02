/**
 * Plan 326 (the owner's squares): the spaces as small squares in the sidebar's title bar, beside the window's controls.
 * Every account first (the layers), then each space by its mark (its name's first letter unless Settings gives it
 * another), then a + that makes one on the spot. A square is pressed to go there; dragged sideways, or moved with ⌥← ⌥→,
 * it takes another place (the ⌃ keys follow the order); right-clicked, it offers Edit spaces… and Delete.
 */
import { spaceMark, type Space } from "@terno/core";
import { t } from "@terno/i18n";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@terno/ui/components/context-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@terno/ui/components/popover";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import { Layers, Plus } from "@terno/ui/icons";
import { useRef, useState } from "react";
import { announce } from "~/lib/announce";
import { DRAG_THRESHOLD } from "~/lib/drag";
import { openSettings } from "~/lib/settings-place";
import { activeSpace, deleteSpace, editSpace, switchableSpaces, switchSpace } from "~/lib/spaces";
import { getApp, useApp } from "~/state/app";
import { NewSpaceForm } from "./settings/spaces-tab";

/** a square's width and the gap after it (size-5.5, gap-1): one place along the row */
const PITCH = 26;

const SQUARE = cn(
  "flex size-5.5 shrink-0 items-center justify-center rounded-md border text-2xs font-semibold outline-none transition-[background-color,color,border-color,transform] duration-fast",
  "border-border text-muted-foreground hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring",
  "aria-pressed:border-transparent aria-pressed:bg-sidebar-accent aria-pressed:text-sidebar-accent-foreground aria-pressed:shadow-(--depth-nav)",
  "data-lifted:z-10 data-lifted:transition-none",
);

type Drag = { id: string; from: number; x: number; to: number; moving: boolean; el: HTMLElement };

export function SpaceSquares() {
  const on = useApp((s) => s.settings?.useSpaces === true);
  const spaces = useApp(switchableSpaces);
  const current = useApp((s) => activeSpace(s)?.id ?? null);
  const accounts = useApp((s) => s.accounts);
  const [adding, setAdding] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  if (!on) return null;

  const squares = () => [...(row.current?.querySelectorAll<HTMLElement>("[data-space-square]") ?? [])];
  /** a space to another place among those shown; the keyboard stays on it and its new place is said */
  const move = async (space: Space, to: number) => {
    const total = spaces.length;
    const at = Math.max(0, Math.min(total - 1, to));
    if (at === spaces.indexOf(space)) return;
    // the place among every space (Settings' order), where the one now there stands
    const target = spaces[at]!;
    const r = await editSpace({ kind: "move", id: space.id, to: getApp().spaces.findIndex((s) => s.id === target.id) });
    if (!r) return;
    announce(t("settings.spaces.moved", { name: space.name, position: at + 1, total }));
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(`[data-space-square="${space.id}"]`)?.focus());
  };
  const reset = () => {
    for (const el of squares()) {
      el.style.transform = "";
      el.removeAttribute("data-lifted");
    }
  };
  const press = (e: React.PointerEvent<HTMLButtonElement>, space: Space, index: number) => {
    if (e.button !== 0) return;
    drag.current = { id: space.id, from: index, x: e.clientX, to: index, moving: false, el: e.currentTarget };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const follow = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moving && Math.abs(dx) < DRAG_THRESHOLD) return;
    d.moving = true;
    d.to = Math.max(0, Math.min(spaces.length - 1, d.from + Math.round(dx / PITCH)));
    d.el.setAttribute("data-lifted", "");
    d.el.style.transform = `translateX(${Math.max(-d.from * PITCH, Math.min((spaces.length - 1 - d.from) * PITCH, dx))}px)`;
    // the squares between make room (every account's square and the + stay)
    for (const el of squares()) {
      const i = Number(el.dataset.spaceIndex);
      if (el === d.el) continue;
      const shift = d.from < d.to && i > d.from && i <= d.to ? -PITCH : d.from > d.to && i < d.from && i >= d.to ? PITCH : 0;
      el.style.transform = shift ? `translateX(${shift}px)` : "";
    }
  };
  const drop = (space: Space) => {
    const d = drag.current;
    if (!d?.moving) {
      drag.current = null;
      return;
    }
    reset();
    void move(space, d.to);
    // the click that ends a drag isn't a press: it reads the drag, then lets it go
    requestAnimationFrame(() => {
      drag.current = null;
    });
  };

  return (
    <div ref={row} role="toolbar" aria-label={t("space.squares")} data-testid="space-squares" className="no-drag flex min-w-0 items-center gap-1">
      {spaces.length > 0 && (
        <Square label={t("space.all")} shortcut="ctrl+0" pressed={current === null} testId="space-square-all" onClick={() => switchSpace(null)}>
          <Layers className="size-3.5" />
        </Square>
      )}
      {spaces.map((space, i) => (
        <ContextMenu key={space.id}>
          <ContextMenuTrigger
            data-context-menu
            render={
              <Square
                label={space.name}
                shortcut={i < 9 ? `ctrl+${i + 1}` : undefined}
                pressed={current === space.id}
                testId={`space-square-${space.id}`}
                data-space-square={space.id}
                data-space-index={i}
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                onClick={() => {
                  if (!drag.current?.moving) switchSpace(space.id);
                }}
                onPointerDown={(e) => press(e, space, i)}
                onPointerMove={follow}
                onPointerUp={() => drop(space)}
                onPointerCancel={() => {
                  drag.current = null;
                  reset();
                }}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                  e.preventDefault();
                  void move(space, i + (e.key === "ArrowLeft" ? -1 : 1));
                }}
              >
                {spaceMark(space)}
              </Square>
            }
          />
          <ContextMenuContent className="w-52" data-testid={`space-square-menu-${space.id}`}>
            <ContextMenuItem data-testid="space-square-edit" onClick={() => openSettings("spaces")}>
              <span className="flex-1">{t("space.edit")}</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem data-testid="space-square-delete" onClick={() => void deleteSpace(space)}>
              <span className="flex-1">{t("settings.spaces.delete", { name: space.name })}</span>
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
      <Popover open={adding} onOpenChange={setAdding}>
        <Tooltip>
          <TooltipTrigger render={<PopoverTrigger data-testid="space-square-new" aria-label={t("settings.spaces.new")} className={SQUARE} />}>
            <Plus className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>{t("settings.spaces.new")}</TooltipContent>
        </Tooltip>
        <PopoverContent side="bottom" align="start" sideOffset={6} className="w-72 rounded-menu px-3 py-1" data-testid="space-new-popover" aria-label={t("settings.spaces.new")}>
          <NewSpaceForm
            accounts={accounts}
            autoFocus
            onDone={(space) => {
              setAdding(false);
              // made with an account: the window goes there
              if (space.accounts.length) switchSpace(space.id);
            }}
            onCancel={() => setAdding(false)}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

type SquareProps = { label: string; shortcut?: string; pressed: boolean; testId: string; children: React.ReactNode } & Omit<React.ComponentProps<"button">, "children">;

/** One square: its name and ⌃ key as its tooltip, pressed while it's where the window is. */
function Square({ label, shortcut, pressed, testId, children, ...rest }: SquareProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" {...rest} aria-label={label} aria-pressed={pressed} data-testid={testId} className={SQUARE}>
            {children}
          </button>
        }
      />
      <TooltipContent>
        {label}
        {shortcut && <Shortcut keys={shortcut} />}
      </TooltipContent>
    </Tooltip>
  );
}
