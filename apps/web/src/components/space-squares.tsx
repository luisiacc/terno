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
import { useLayoutEffect, useRef, useState } from "react";
import { announce } from "~/lib/announce";
import { DRAG_THRESHOLD } from "~/lib/drag";
import { goes } from "~/lib/going";
import { openSettings } from "~/lib/settings-place";
import { activeSpace, deleteSpace, editSpace, goToSpace, switchableSpaces, switchSpace, wayToSpace } from "~/lib/spaces";
import { getApp, useApp } from "~/state/app";
import { NewSpaceForm } from "./settings/spaces-tab";

/** a square's width and the gap after it (size-5.5, gap-1): one place along the row */
const PITCH = 26;

const SQUARE = cn(
  "flex size-5.5 shrink-0 items-center justify-center rounded-md border text-2xs font-semibold outline-none transition-[background-color,color,border-color,scale] duration-fast",
  "border-sidebar-border text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring",
  "aria-pressed:border-transparent aria-pressed:bg-sidebar-accent aria-pressed:text-sidebar-accent-foreground aria-pressed:shadow-(--depth-nav)",
  "data-lifted:z-10 data-lifted:transition-none",
);

/**
 * Plan 326: an account dragged in the sidebar may be dropped on a space's square: while one is, every square that takes
 * it is outlined, and the one under the pointer is the drop target (one that already has it says so, muted).
 */
const DROP = cn(
  "in-data-dragging-out:not-aria-pressed:border-dashed in-data-dragging-out:not-aria-pressed:border-sidebar-primary/60",
  "data-[drop-state=over]:scale-110 data-[drop-state=over]:border-solid data-[drop-state=over]:border-sidebar-primary data-[drop-state=over]:bg-drop-target data-[drop-state=over]:text-sidebar-accent-foreground",
  // (where it already is: no ring, its label at full strength)
  "data-[drop-state=already]:border-dashed data-[drop-state=already]:border-sidebar-border",
);

type Drag = { id: string; from: number; x: number; to: number; moving: boolean; el: HTMLElement; pointer: number };

/** One move at a time: a second ⌥→ before the first's answer goes on from where the first left it (it reads the list then). */
let moves: Promise<unknown> = Promise.resolve();
function serially(work: () => Promise<void>): Promise<void> {
  const next = moves.then(work);
  moves = next.catch(() => {});
  return next;
}

export function SpaceSquares() {
  const on = useApp((s) => s.settings?.useSpaces === true);
  const spaces = useApp(switchableSpaces);
  const current = useApp((s) => activeSpace(s)?.id ?? null);
  const accounts = useApp((s) => s.accounts);
  const [adding, setAdding] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  // the list changed under a drag (another window): the drag is over, nothing left moved
  const order = spaces.map((x) => x.id).join();
  useLayoutEffect(() => {
    if (!drag.current) return;
    drag.current = null;
    for (const el of row.current?.querySelectorAll<HTMLElement>("[data-space-square]") ?? []) {
      el.style.transform = "";
      el.removeAttribute("data-lifted");
    }
  }, [order]);
  if (!on) return null;

  const squares = () => [...(row.current?.querySelectorAll<HTMLElement>("[data-space-square]") ?? [])];
  /** a space to another place among those shown; the keyboard stays on it and its new place is said */
  const move = (space: Space, place: (from: number, list: readonly Space[]) => number) => serially(() => moveNow(space, place));
  const moveNow = async (space: Space, place: (from: number, list: readonly Space[]) => number) => {
    // read now, not as the row was drawn: a second ⌥→ before the first's answer goes on from where the first left it
    const list = switchableSpaces(getApp());
    const from = list.findIndex((x) => x.id === space.id);
    if (from < 0) return;
    const at = Math.max(0, Math.min(list.length - 1, place(from, list)));
    if (at === from) return;
    // the place among every space (Settings' order), where the one now there stands
    const target = list[at]!;
    const had = document.activeElement;
    const r = await editSpace({ kind: "move", id: space.id, to: getApp().spaces.findIndex((x) => x.id === target.id) });
    if (!r) return;
    announce(t("settings.spaces.moved", { name: space.name, position: at + 1, total: list.length }));
    // the keyboard follows the square only if it was on it (the reorder moved the element under it)
    requestAnimationFrame(() => {
      const el = row.current?.querySelector<HTMLElement>(`[data-space-square="${space.id}"]`);
      if (el && (document.activeElement === had || document.activeElement === document.body)) el.focus();
    });
  };
  const reset = () => {
    for (const el of squares()) {
      el.style.transform = "";
      el.removeAttribute("data-lifted");
    }
  };
  const press = (e: React.PointerEvent<HTMLButtonElement>, space: Space, index: number) => {
    if (e.button !== 0) return;
    drag.current = { id: space.id, from: index, x: e.clientX, to: index, moving: false, el: e.currentTarget, pointer: e.pointerId };
  };
  const follow = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    // let go somewhere else before it was a drag (no square heard it): that press is over
    if ((e.buttons & 1) === 0) {
      drag.current = null;
      reset();
      return;
    }
    const dx = e.clientX - d.x;
    if (!d.moving && Math.abs(dx) < DRAG_THRESHOLD) return;
    // held only once it's a drag: a press let go off the square is no press at all
    if (!d.moving) d.el.setPointerCapture(d.pointer);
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
    // where it was let go: the square now in that place (by id, as the list is now)
    const target = spaces[d.to]?.id;
    void move(space, (from, list) => (target === undefined ? from : list.findIndex((x) => x.id === target)));
    // the click that ends a drag isn't a press: it reads the drag, then lets it go
    requestAnimationFrame(() => {
      drag.current = null;
    });
  };

  return (
    // a toolbar: ← → go along it; a narrow sidebar scrolls the row within its room, never over the window's controls
    <div
      ref={row}
      role="toolbar"
      aria-label={t("space.squares")}
      data-testid="space-squares"
      className="no-drag flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
        const all = [...(row.current?.querySelectorAll<HTMLElement>("button") ?? [])];
        const at = all.indexOf(document.activeElement as HTMLElement);
        if (at < 0) return;
        e.preventDefault();
        all[Math.max(0, Math.min(all.length - 1, at + (e.key === "ArrowLeft" ? -1 : 1)))]?.focus();
      }}
    >
      {spaces.length > 0 && (
        <Square label={t("space.all")} shortcut="ctrl+0" pressed={current === null} testId="space-square-all" onClick={() => goToSpace(null)} {...goes(wayToSpace(null))}>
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
                data-space-drop={space.id}
                data-space-index={i}
                className={cn(SQUARE, DROP)}
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                {...goes(wayToSpace(space.id))}
                onClick={() => {
                  if (!drag.current?.moving) goToSpace(space.id);
                }}
                onPointerDown={(e) => {
                  press(e, space, i);
                  goes(wayToSpace(space.id)).onPointerDown(e);
                }}
                onPointerMove={follow}
                onPointerUp={() => drop(space)}
                onPointerCancel={() => {
                  drag.current = null;
                  reset();
                }}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const by = e.key === "ArrowLeft" ? -1 : 1;
                  void move(space, (from) => from + by);
                }}
              >
                {spaceMark(space)}
              </Square>
            }
          />
          <ContextMenuContent className="w-52" aria-label={space.name} data-testid={`space-square-menu-${space.id}`}>
            <ContextMenuItem data-testid="space-square-edit" onClick={() => openSettings("spaces")}>
              <span className="flex-1">{t("space.edit")}</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              data-testid="space-square-delete"
              onClick={() =>
                void deleteSpace(space).then(() =>
                  // its square went: the keyboard goes on to every account's square, or the +
                  requestAnimationFrame(() => {
                    if (document.activeElement === document.body || !document.activeElement) (row.current?.querySelector<HTMLElement>("[data-testid=space-square-all]") ?? row.current?.querySelector<HTMLElement>("[data-testid=space-square-new]"))?.focus();
                  }),
                )
              }
            >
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
function Square({ label, shortcut, pressed, testId, children, className, ...rest }: SquareProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" {...rest} aria-label={label} aria-pressed={pressed} data-testid={testId} className={className ?? SQUARE}>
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
