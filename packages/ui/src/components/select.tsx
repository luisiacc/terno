"use client"

import * as React from "react"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { cn } from "cn"
import { FLOAT_INSET } from "../lib/float-inset"
import { keyboardOpened, StillPopup } from "../lib/still-popup"
import { ChevronDown as ChevronDownIcon, ChevronUp as ChevronUpIcon } from "@terno/ui/icons"
import { MENU_GROUP, MENU_LABEL, MENU_MOTION, MENU_PANEL, MENU_ROW, MENU_SEPARATOR } from "./menu-styles"

function Select<Value, Multiple extends boolean | undefined = false>({ onOpenChange, ...props }: SelectPrimitive.Root.Props<Value, Multiple>) {
  // plan 460: opened from the keyboard (Space, Enter or an arrow on its trigger), its list is there at once
  const [still, setStill] = React.useState(false)
  return (
    <StillPopup.Provider value={still}>
      <SelectPrimitive.Root<Value, Multiple>
        onOpenChange={(open, details) => {
          if (open) setStill(keyboardOpened(details.event))
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </StillPopup.Provider>
  )
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-1.5", MENU_GROUP, className)}
      {...props}
    />
  )
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("flex flex-1 text-left", className)}
      {...props}
    />
  )
}

/** The select (plan 118): drawn as the secondary button, its value in medium weight; unavailable, the field wash under its
 * border with muted text (plan 125, no opacity) */
const TRIGGER_FIELD =
  "rounded-lg border border-(--depth-edge) bg-card bg-(image:--depth-raised-sheen) py-2 pr-2 pl-2.5 shadow-(--depth-raised) [text-shadow:var(--emboss)] hover:border-(--depth-edge-firm) hover:bg-muted disabled:bg-field disabled:bg-none disabled:shadow-none aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-[size=sm]:rounded-[min(var(--radius-md),10px)]"

/**
 * Plan 469: a word inside a sentence ("In 2 weeks"): no border or shadow, a flat muted fill (the foreground on muted, a
 * checked pair; Codex review), so the words read as one line and only the field beside them is a field
 */
const TRIGGER_INLINE =
  "rounded-md bg-muted px-2 text-foreground hover:bg-[color-mix(in_oklab,var(--muted),var(--foreground)_6%)] data-popup-open:bg-[color-mix(in_oklab,var(--muted),var(--foreground)_6%)] disabled:bg-field"

function SelectTrigger({
  className,
  size = "default",
  look = "field",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default"
  look?: "field" | "inline"
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "group/select-trigger flex w-fit items-center justify-between gap-1.5 text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-muted-foreground data-placeholder:text-placeholder data-[size=default]:h-8 data-[size=sm]:h-7 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        look === "inline" ? TRIGGER_INLINE : TRIGGER_FIELD,
        className
      )}
      {...props}
    >
      {children}
      {/* BoardUI's: the chevron turns over while the list is open */}
      <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground transition-transform duration-base ease-motion group-data-popup-open/select-trigger:rotate-180" />
        }
      />
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = false,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  >) {
  const still = React.useContext(StillPopup)
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        // plan 160: what floats keeps --float-inset from the window's edges
        collisionPadding={FLOAT_INSET}
        className="isolate z-50"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          // BoardUI's select (plan 125): the menu's panel 4 px below the trigger, at least as wide, rather than over it
          data-align-trigger={alignItemWithTrigger}
          className={cn("relative isolate z-50 w-auto min-w-(--anchor-width) data-[align-trigger=true]:animate-none", MENU_PANEL, !still && MENU_MOTION, className)}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List className={MENU_GROUP}>{children}</SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn(MENU_LABEL, className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      // the chosen row filled, as BoardUI's (no check), still aria-selected
      className={cn(MENU_ROW, "w-full data-selected:bg-accent data-selected:text-accent-foreground", className)}
      {...props}
    >
      <SelectPrimitive.ItemText className="flex flex-1 shrink-0 items-center gap-2 whitespace-nowrap">
        {children}
      </SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none", MENU_SEPARATOR, className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 inset-x-0 z-10 flex cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronUpIcon
      />
    </SelectPrimitive.ScrollUpArrow>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 inset-x-0 z-10 flex cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronDownIcon
      />
    </SelectPrimitive.ScrollDownArrow>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
