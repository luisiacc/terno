import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Checkbox } from "@terno/ui/components/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Popover, PopoverContent } from "@terno/ui/components/popover";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { Check, Ellipsis } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { createContext, use, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type Ref } from "react";
import { laterNote, laterPresets, laterStart, type LaterWindow } from "~/lib/dated";
import { useOpenedByKey } from "~/lib/input-way";
import { setApp } from "~/state/app";
import { ItemActionItems, type ItemActs, type ItemMenuParts, type ItemMenuWords } from "./item-actions";
import { WhenForm } from "./when-fields";

/**
 * Plan 388: a task's row, one for every place that lists things to finish (the reader's item card, plan 355; a person's
 * page). Compound parts over one context, each place bringing only its own acts and words:
 *
 *   <TaskRow done={…} untick={…} label={…} state fold>
 *     <TaskTick />
 *     <TaskBody>
 *       <TaskText>…</TaskText>
 *       <TaskControls><TaskDone /><TaskMenu acts={…} span={…} testPrefix="…" /></TaskControls>
 *     </TaskBody>
 *   </TaskRow>
 *
 * The round tick and the Done button are one act with one optimistic tick (pressing Done ticks the box at once, as clicking
 * it does); a row done here stays, struck, and unticks through its Done's Undo (`untick`).
 */

/** A row's look: live, done here (struck, till the re-read drops it), or leaving (put off or removed: folding away). */
export type TaskRowState = "live" | "done" | "leaving";


interface TaskRowContext {
  /** the item's words, for its controls' names */
  label: string;
  state: TaskRowState;
  /** shown ticked: asked, or done here and not being unticked */
  ticked: boolean;
  /** a struck row with no Undo to run: its tick stays still */
  locked: boolean;
  /** Done, from the tick or the button (`via`: how it was pressed, for the place's focus rules) */
  tick: (via: "pointer" | "keyboard") => void;
  untick: () => void;
}

const Ctx = createContext<TaskRowContext | null>(null);

function useTaskRow(): TaskRowContext {
  const c = use(Ctx);
  if (!c) throw new Error("a task row's part outside <TaskRow>");
  return c;
}

/** The row's fold: its one grid row from its height to none on the drawer's curve (no measuring), fading as it goes. */
const ROW_FOLD = "grid grid-rows-[1fr] transition-[grid-template-rows,opacity] ease-drawer data-leaving:grid-rows-[0fr] data-leaving:opacity-0";

export interface TaskRowProps extends Omit<ComponentProps<"li">, "children"> {
  label: string;
  state?: TaskRowState;
  /** the fold's duration (the motion setting's; 0 with motion off) */
  fold?: number;
  /** Done: resolves false when it didn't happen (the tick goes back) */
  done: (via: "pointer" | "keyboard") => Promise<unknown> | void;
  /** a struck row back to do: its Done's own Undo; resolves false when nothing ran; null, the struck row stays still */
  untick?: (() => Promise<boolean>) | null;
  ref?: Ref<HTMLLIElement>;
  /** the line's own look inside the frame (its text size, its padding): the place's */
  lineClassName?: string;
  children: ReactNode;
}

/**
 * The row: an `li` (a leaving row out of the tab order and a screen reader's list while it folds) holding the context. Its
 * `group/item` reveals the controls on hover and focus.
 */
export function TaskRow({ label, state = "live", fold = 0, done, untick = null, ref, lineClassName, children, className, style, ...li }: TaskRowProps) {
  // what was asked, till the row says it's so (`state` turning) or the act fails
  const [asked, setAsked] = useState<"done" | "undo" | null>(null);
  const finished = state === "done";
  useEffect(() => setAsked(null), [finished]);
  const ticked = asked === "done" || (finished && asked !== "undo");
  const ctx: TaskRowContext = {
    label,
    state,
    ticked,
    locked: finished && !untick,
    tick: (via) => {
      if (asked || finished || state !== "live") return;
      setAsked("done");
      void Promise.resolve(done(via)).then(
        (acted) => acted === false && setAsked(null),
        () => setAsked(null),
      );
    },
    untick: () => {
      if (asked || !finished || !untick) return;
      setAsked("undo");
      void untick().then(
        (ran) => ran || setAsked(null),
        () => setAsked(null),
      );
    },
  };
  return (
    <Ctx value={ctx}>
      <li
        ref={ref}
        {...li}
        data-state={state}
        data-leaving={state === "leaving" || undefined}
        inert={state === "leaving" || undefined}
        className={cn("group/item", ROW_FOLD, className)}
        style={{ transitionDuration: `${fold}ms`, ...style }}
      >
        <div className="min-h-0 overflow-hidden">
          <div className={cn("flex items-start gap-2 py-1 text-sm", lineClassName)}>{children}</div>
        </div>
      </li>
    </Ctx>
  );
}

/**
 * The round tick (BoardUI's checkbox, `target="round"`, plan 355): Done, ticked at once and kept so; a struck one unticks
 * through its Undo. Space ticks and unticks it; it's named for its item. Centred on the words' first line, whatever the
 * design's leading. `testId`, the place's.
 */
export function TaskTick({ testId = "task-done", className }: { testId?: string; className?: string }) {
  const row = useTaskRow();
  // how it was pressed: Space is the keyboard's (a place guards a pointer's next click, never a key's)
  const pointer = useRef(false);
  return (
    <span className="flex shrink-0 py-1">
      <span className="flex h-lh items-center">
        <Checkbox
          target="round"
          data-testid={testId}
          aria-label={t("dated.doneItem", { text: row.label })}
          checked={row.ticked}
          readOnly={row.locked}
          className={cn("-ms-1", className)}
          onPointerDown={() => void (pointer.current = true)}
          onKeyDown={() => void (pointer.current = false)}
          onCheckedChange={(next) => {
            const via = pointer.current ? "pointer" : "keyboard";
            pointer.current = false;
            if (next) row.tick(via);
            else row.untick();
          }}
        />
      </span>
    </span>
  );
}

/** A tick's place kept where there's nothing to tick (a closed item's history line): the words stay on one edge. */
export function TaskTickSpace() {
  return <span aria-hidden className="-ms-1 w-6 shrink-0" />;
}

/**
 * The words and the controls: on a wide row side by side, the controls at the end; on a narrow one (the row's container
 * under 480 px) the controls under the words. `@container/items` is the list's: set it on the `ul`.
 */
export function TaskBody({ className, ...div }: ComponentProps<"div">) {
  return <div {...div} className={cn("flex min-w-0 flex-1 flex-col gap-1 @min-[480px]/items:flex-row @min-[480px]/items:items-start @min-[480px]/items:gap-3", className)} />;
}

/** The words, wrapping, struck once done here (the strike fading in, so Undo retargets it). */
export function TaskText({ className, ...span }: ComponentProps<"span">) {
  const row = useTaskRow();
  return <span {...span} className={cn("min-w-0 flex-1 py-1 text-pretty wrap-anywhere text-foreground tabular", struck(row.state), className)} />;
}

/** The struck words' look, for a place drawing its own words (a button that opens the item). */
export const struck = (state: TaskRowState) => cn("decoration-transparent transition-[color,text-decoration-color] duration-base ease-motion", state === "done" && "text-muted-foreground line-through decoration-muted-foreground");

/**
 * The row's controls, shown on hover, while the row holds the focus, its menu is open or its picker is (`picking`), and
 * always on a touch screen; only on a live row. At rest they're only faded (never out of the tab order: Shift+Tab reaches
 * them). On a wide row, `rest="room"` keeps their room (so the words wrap the same); `rest="over"` lays them over the end of
 * a slot the place holds (`TASK_SLOT`, with something of its own in it that fades for them: `TASK_GIVES_WAY`), so the
 * row's end lines up with the column at rest. On a touch screen they sit beside it, both shown.
 */
export function TaskControls({ picking = false, rest = "room", className, children, ...span }: ComponentProps<"span"> & { picking?: boolean; rest?: "room" | "over" }) {
  const row = useTaskRow();
  if (row.state !== "live") return null;
  return (
    <span
      {...span}
      data-picking={picking || undefined}
      className={cn(
        "flex shrink-0 items-center gap-1 transition-opacity duration-fast @min-[480px]/items:opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 has-[[aria-expanded=true]]:opacity-100 data-picking:opacity-100 pointer-coarse:opacity-100",
        rest === "over" && "@min-[480px]/items:absolute @min-[480px]/items:inset-y-0 @min-[480px]/items:end-0 pointer-coarse:static",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** The slot a row's `rest="over"` controls lie over: room for them, its own content at its end. */
export const TASK_SLOT = "relative flex shrink-0 items-center justify-end gap-2 @min-[480px]/items:min-w-36";

/** What a slot holds besides the controls: it fades while they show (kept for a screen reader); on a touch screen both show. */
export const TASK_GIVES_WAY =
  "transition-opacity duration-fast @min-[480px]/items:group-hover/item:opacity-0 @min-[480px]/items:group-focus-within/item:opacity-0 @min-[480px]/items:group-has-[[aria-expanded=true]]/item:opacity-0 pointer-coarse:opacity-100";

const QUIET = "text-muted-foreground hover:text-foreground aria-expanded:text-foreground";

/**
 * Plan 388 (the owner): Done as a button too, beside ⋯, the theme's quiet button (never a pill); the same act as the tick,
 * which ticks with it. `shortcut`, the place's key for Done, said in its tooltip.
 */
export function TaskDone({ testId = "task-done-button", shortcut, ...button }: { testId?: string; shortcut?: string } & Omit<ComponentProps<typeof Button>, "onClick" | "children">) {
  const row = useTaskRow();
  const press = (e: MouseEvent) => row.tick(e.detail > 0 ? "pointer" : "keyboard");
  const control = (
    <Button variant="ghost" size="sm" data-testid={testId} aria-label={t("dated.doneItem", { text: row.label })} aria-keyshortcuts={shortcut} className={QUIET} {...button} onClick={press}>
      <Check data-icon="inline-start" />
      {t("dated.done")}
    </Button>
  );
  if (!shortcut) return control;
  return (
    <Tooltip>
      <TooltipTrigger render={control} />
      <TooltipContent>
        {t("dated.done")} <Shortcut keys={shortcut} />
      </TooltipContent>
    </Tooltip>
  );
}

const DROPDOWN_ITEM_PARTS: ItemMenuParts = { Item: DropdownMenuItem, Sub: DropdownMenuSub, SubTrigger: DropdownMenuSubTrigger, SubContent: DropdownMenuSubContent, Separator: DropdownMenuSeparator, Shortcut: DropdownMenuShortcut };

export interface TaskMenuProps {
  /** Later, Hand to… (null: not offered) and Remove; Done is the tick's and the button's */
  acts: Pick<ItemActs, "later" | "hand" | "remove">;
  /** Later's window: its presets and its picker's bounds */
  span: LaterWindow;
  /** the menu's and its parts' test ids: `${testPrefix}-more`, `${testPrefix}-menu`, `${testPrefix}-later-custom`… */
  testPrefix: string;
  /** controlled: the place opens it from a key, or holds the app's keys while it's open */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** the picker's open state, for the controls' `picking` */
  onPicking?: (picking: boolean) => void;
  /** where the focus goes as the menu closes (false: stays where an act put it) */
  finalFocus?: () => boolean;
  /** Later's picker: the place's own (a dialog), instead of the popover under ⋯ */
  pickLater?: () => void;
  /** Later's moments, where the place has its own window for them (else the span's) */
  presets?: ItemActs["presets"];
  /** the place's own words for Remove and the notes (What matters' by default) */
  words?: ItemMenuWords;
}

/**
 * A row's ⋯: the menu What matters' right-click has (`ItemActionItems`), without Done; its "Pick a date…" opens the Later
 * picker under the ⋯, unless the place has its own (`pickLater`). Back from the picker, the focus is on ⋯.
 */
export function TaskMenu({ acts, span, testPrefix, open: openProp, onOpenChange, onPicking, finalFocus, pickLater, presets, words }: TaskMenuProps) {
  const row = useTaskRow();
  const moreRef = useRef<HTMLButtonElement>(null);
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  // plan 460: b (or ⇧F10) opens it by `open` itself, which its root never hears: there at once by a key, a pop by a click
  const still = useOpenedByKey(open);
  const setOpen = (next: boolean) => {
    setOpenOwn(next);
    onOpenChange?.(next);
  };
  const [picking, setPickingOwn] = useState(false);
  // plan 460: "Pick a date…" chosen by Enter opens its picker at once (the app opens it, so its root never hears how)
  const pickingStill = useOpenedByKey(picking);
  const setPicking = (next: boolean) => {
    setPickingOwn(next);
    onPicking?.(next);
  };
  // the mail's keys wait while it's open (⌘Z never undoes behind it, a letter never archives the conversation beside it),
  // and never stay blocked behind a row that went with it open
  useEffect(() => {
    if (!open) return;
    setApp({ menuOpen: true });
    return () => setApp({ menuOpen: false });
  }, [open]);
  const now = Date.now();
  const back = () => moreRef.current?.focus({ preventScroll: true });
  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<Button ref={moreRef} variant="ghost" size="icon-sm" className={QUIET} data-testid={`${testPrefix}-more`} aria-label={t("dated.moreItem", { text: row.label })} />} />}>
            <Ellipsis />
          </TooltipTrigger>
          <TooltipContent>{t("dated.more")}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent still={still} align="end" className="w-max min-w-60" data-testid={`${testPrefix}-menu`} finalFocus={finalFocus}>
          <ItemActionItems parts={DROPDOWN_ITEM_PARTS} now={now} testPrefix={`${testPrefix}-menu`} words={words} acts={{ ...acts, presets: presets ?? laterPresets(span, now), pickLater: pickLater ?? (() => setPicking(true)) }} />
        </DropdownMenuContent>
      </DropdownMenu>
      {!pickLater && (
        <Popover
          open={picking}
          onOpenChange={(next) => {
            setPicking(next);
            if (!next) back();
          }}
        >
          <PopoverContent still={pickingStill} anchor={moreRef} align="end" className="w-80" data-testid={`${testPrefix}-later-custom`} aria-label={t("dated.later")}>
            <WhenForm
              start={laterStart(span, now)}
              before={span.before}
              notes={laterNote(span)}
              testPrefix={`${testPrefix}-later`}
              submit={t("dated.laterSet")}
              onSet={(at) => {
                setPicking(false);
                back();
                acts.later(at);
              }}
            />
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
