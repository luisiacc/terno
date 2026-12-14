"use client"

import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"
import { FLOAT_INSET } from "../lib/float-inset"
import { keyboardOpened, StillPopup } from "../lib/still-popup"
import { ChevronRight as ChevronRightIcon, Check as CheckIcon } from "@terno/ui/icons"
import {
  MENU_GROUP,
  MENU_INDICATOR,
  MENU_LABEL,
  MENU_MARK,
  MENU_MOTION,
  MENU_PANEL,
  MENU_ROW,
  MENU_ROW_CHECKABLE,
  MENU_ROW_DESTRUCTIVE,
  MENU_SEPARATOR,
  MENU_SHORTCUT,
  SUBMENU_ALIGN_OFFSET,
  SUBMENU_SIDE_OFFSET,
  menuFinalFocus,
} from "./menu-styles"

function DropdownMenu({ onOpenChange, ...props }: MenuPrimitive.Root.Props) {
  // plan 460: opened from the keyboard (Enter, Space or ↓ on its trigger), it's there at once
  const [still, setStill] = React.useState(false)
  return (
    <StillPopup.Provider value={still}>
      <MenuPrimitive.Root
        data-slot="dropdown-menu"
        onOpenChange={(open, details) => {
          if (open) setStill(keyboardOpened(details.event))
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </StillPopup.Provider>
  )
}

function DropdownMenuPortal({ ...props }: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  anchor,
  className,
  finalFocus,
  still: stillProp,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "anchor"
  > & {
    /**
     * plan 460: opened by a key, it's there at once and goes at once. By default, as its root heard it open; a menu its
     * caller opens itself (a shortcut setting `open`) says so here.
     */
    still?: boolean
  }) {
  const opened = React.useContext(StillPopup)
  const still = stillProp ?? opened
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        anchor={anchor}
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        // plan 160: what floats keeps --float-inset from the window's edges
        collisionPadding={FLOAT_INSET}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          // BoardUI's menu (plan 125, menu-styles.ts)
          className={cn("z-50 w-(--anchor-width) min-w-32", MENU_PANEL, !still && MENU_MOTION, className)}
          finalFocus={menuFinalFocus(finalFocus)}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({ className, ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" className={cn(MENU_GROUP, className)} {...props} />
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: MenuPrimitive.GroupLabel.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL, className)}
      {...props}
    />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn("group/dropdown-menu-item", MENU_ROW, MENU_ROW_DESTRUCTIVE, className)}
      {...props}
    />
  )
}

function DropdownMenuSub({ onOpenChange, ...props }: MenuPrimitive.SubmenuRoot.Props) {
  // plan 460: its own way in, as ContextMenuSub's
  const [still, setStill] = React.useState(false)
  return (
    <StillPopup.Provider value={still}>
      <MenuPrimitive.SubmenuRoot
        data-slot="dropdown-menu-sub"
        onOpenChange={(open, details) => {
          if (open) setStill(keyboardOpened(details.event))
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </StillPopup.Provider>
  )
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(MENU_ROW, "data-popup-open:bg-accent data-popup-open:text-accent-foreground data-popup-open:[&_svg:not([class*='text-'])]:text-accent-foreground", className)}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ms-auto rtl:-scale-x-100" />
    </MenuPrimitive.SubmenuTrigger>
  )
}

function DropdownMenuSubContent({
  align = "start",
  alignOffset = SUBMENU_ALIGN_OFFSET,
  side = "right",
  sideOffset = SUBMENU_SIDE_OFFSET,
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      className={cn("w-auto min-w-[96px]", className)}
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={cn(MENU_ROW, MENU_ROW_CHECKABLE, className)}
      checked={checked}
      {...props}
    >
      <span
        className={MENU_INDICATOR}
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon className={MENU_MARK} />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      className={cn(MENU_ROW, MENU_ROW_CHECKABLE, className)}
      {...props}
    >
      <span
        className={MENU_INDICATOR}
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon className={MENU_MARK} />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn(MENU_SEPARATOR, className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(MENU_SHORTCUT, className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
