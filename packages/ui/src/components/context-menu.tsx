import * as React from "react"
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu"
import { cn } from "cn"
import { ChevronRight as ChevronRightIcon, Check as CheckIcon } from "@terno/ui/icons"
import {
  MENU_CHEVRON_COLUMN,
  MENU_GROUP,
  MENU_INDICATOR,
  MENU_LABEL,
  MENU_MARK,
  MENU_MOTION,
  MENU_PANEL,
  MENU_ROW,
  MENU_ROW_CHECKABLE,
  MENU_ROW_DESTRUCTIVE,
  MENU_ROW_DESTRUCTIVE_OPEN,
  MENU_SEPARATOR,
  MENU_SHORTCUT,
  SUBMENU_ALIGN_OFFSET,
  SUBMENU_SIDE_OFFSET,
  menuFinalFocus,
} from "./menu-styles"
import { FLOAT_INSET } from "../lib/float-inset"
import { isQuiet, uiFeedback } from "../lib/ui-feedback"

/**
 * Plan 460: whether the keyboard opened the menu (or submenu) around: then it's there at once and goes at once. Read as
 * it opens and kept until it opens again, so a keyed menu closed by a click doesn't fade either.
 */
const StillMenu = React.createContext(false)

function ContextMenu({ onOpenChange, ...props }: ContextMenuPrimitive.Root.Props) {
  const [still, setStill] = React.useState(false)
  return (
    <StillMenu.Provider value={still}>
      <ContextMenuPrimitive.Root
        data-slot="context-menu"
        onOpenChange={(open, details) => {
          // ⇧F10 and the ContextMenu key dispatch a right-click marked quiet
          if (open) setStill(isQuiet(details.event))
          // plan 444: opened by the pointer (a right-click or Control-click, or one replayed from a mail's frame), not by
          // ⇧F10 or the ContextMenu key
          if (open && details.reason === "trigger-press" && details.event?.type === "contextmenu" && !isQuiet(details.event)) uiFeedback("menu")
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </StillMenu.Provider>
  )
}

function ContextMenuPortal({ ...props }: ContextMenuPrimitive.Portal.Props) {
  return (
    <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />
  )
}

function ContextMenuTrigger({
  className,
  ...props
}: ContextMenuPrimitive.Trigger.Props) {
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      className={cn("select-none", className)}
      {...props}
    />
  )
}

function ContextMenuContent({
  className,
  align = "start",
  alignOffset = 4,
  side = "right",
  sideOffset = 0,
  anchor,
  collisionAvoidance = { align: "shift" },
  finalFocus,
  ...props
}: ContextMenuPrimitive.Popup.Props &
  Pick<
    ContextMenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "anchor" | "collisionAvoidance"
  >) {
  const still = React.useContext(StillMenu)
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        // the pointer's place, or what the menu is about (a row, plan 160)
        anchor={anchor}
        // near a window edge it slides just enough to fit, its first rows still by the pointer (flipping would put them a panel away)
        collisionAvoidance={collisionAvoidance}
        // plan 160: what floats keeps --float-inset from the window's edges
        collisionPadding={FLOAT_INSET}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          // BoardUI's menu (plan 125, menu-styles.ts)
          className={cn("z-50 min-w-36", MENU_PANEL, MENU_CHEVRON_COLUMN, !still && MENU_MOTION, className)}
          finalFocus={menuFinalFocus(finalFocus)}
          {...props}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuGroup({ className, ...props }: ContextMenuPrimitive.Group.Props) {
  return (
    <ContextMenuPrimitive.Group data-slot="context-menu-group" className={cn(MENU_GROUP, className)} {...props} />
  )
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: ContextMenuPrimitive.GroupLabel.Props & {
  inset?: boolean
}) {
  return (
    <ContextMenuPrimitive.GroupLabel
      data-slot="context-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL, className)}
      {...props}
    />
  )
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: ContextMenuPrimitive.Item.Props & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn("group/context-menu-item", MENU_ROW, MENU_ROW_DESTRUCTIVE, className)}
      {...props}
    />
  )
}

function ContextMenuSub({ onOpenChange, ...props }: ContextMenuPrimitive.SubmenuRoot.Props) {
  // its own way in: → or Enter on its row is still, a pointer resting there moves, whatever opened the menu
  const [still, setStill] = React.useState(false)
  return (
    <StillMenu.Provider value={still}>
      <ContextMenuPrimitive.SubmenuRoot
        data-slot="context-menu-sub"
        onOpenChange={(open, details) => {
          if (open) setStill(details.event?.type === "keydown")
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </StillMenu.Provider>
  )
}

function ContextMenuSubTrigger({
  className,
  inset,
  variant = "default",
  children,
  ...props
}: ContextMenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      data-slot="context-menu-sub-trigger"
      data-inset={inset}
      data-variant={variant}
      className={cn(MENU_ROW, MENU_ROW_DESTRUCTIVE, "data-popup-open:bg-accent data-popup-open:text-accent-foreground data-popup-open:[&_svg:not([class*='text-'])]:text-accent-foreground", MENU_ROW_DESTRUCTIVE_OPEN, className)}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ms-auto rtl:-scale-x-100" />
    </ContextMenuPrimitive.SubmenuTrigger>
  )
}

/** The same panel (no heavier shadow), 4 px from its parent, its first row level with the row that opened it */
function ContextMenuSubContent({
  ...props
}: React.ComponentProps<typeof ContextMenuContent>) {
  return (
    <ContextMenuContent
      data-slot="context-menu-sub-content"
      side="right"
      sideOffset={SUBMENU_SIDE_OFFSET}
      alignOffset={SUBMENU_ALIGN_OFFSET}
      {...props}
    />
  )
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: ContextMenuPrimitive.CheckboxItem.Props & {
  inset?: boolean
}) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      data-inset={inset}
      className={cn(MENU_ROW, MENU_ROW_CHECKABLE, className)}
      checked={checked}
      {...props}
    >
      <span className={MENU_INDICATOR}>
        <ContextMenuPrimitive.CheckboxItemIndicator>
          <CheckIcon className={MENU_MARK} />
        </ContextMenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  )
}

function ContextMenuRadioGroup({
  ...props
}: ContextMenuPrimitive.RadioGroup.Props) {
  return (
    <ContextMenuPrimitive.RadioGroup
      data-slot="context-menu-radio-group"
      {...props}
    />
  )
}

function ContextMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: ContextMenuPrimitive.RadioItem.Props & {
  inset?: boolean
}) {
  return (
    <ContextMenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      data-inset={inset}
      className={cn(MENU_ROW, MENU_ROW_CHECKABLE, className)}
      {...props}
    >
      <span className={MENU_INDICATOR}>
        <ContextMenuPrimitive.RadioItemIndicator>
          <CheckIcon className={MENU_MARK} />
        </ContextMenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  )
}

function ContextMenuSeparator({
  className,
  ...props
}: ContextMenuPrimitive.Separator.Props) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn(MENU_SEPARATOR, className)}
      {...props}
    />
  )
}

function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn(MENU_SHORTCUT, className)}
      {...props}
    />
  )
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
}
