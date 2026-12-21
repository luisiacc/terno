"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { cn } from "cn"
import { FLOAT_INSET } from "../lib/float-inset"
import { keyboardOpened, StillPopup } from "../lib/still-popup"

function Popover({ onOpenChange, ...props }: PopoverPrimitive.Root.Props) {
  // plan 460: opened from the keyboard (Enter or Space on its trigger), it's there at once
  const [still, setStill] = React.useState(false)
  return (
    <StillPopup.Provider value={still}>
      <PopoverPrimitive.Root
        data-slot="popover"
        onOpenChange={(open, details) => {
          if (open) setStill(keyboardOpened(details.event))
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </StillPopup.Provider>
  )
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

const POPOVER_MOTION =
  "duration-base data-closed:duration-fast ease-spring data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.97] data-closed:animate-out data-closed:fade-out-0 data-closed:ease-exit"

function PopoverContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 8,
  anchor,
  collisionPadding = FLOAT_INSET,
  sticky = false,
  still: stillProp,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "anchor" | "collisionPadding" | "sticky"
  > & {
    /** plan 460: opened by a key, it's there at once and goes at once. By default as its root heard it open; one the app
     * opens itself (a shortcut setting `open`) says so here */
    still?: boolean
  }) {
  const opened = React.useContext(StillPopup)
  const still = stillProp ?? opened
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        anchor={anchor}
        // plan 160: what floats keeps --float-inset from the window's edges (a popover that stands on a card nearer
        // an edge may keep the card's line there instead)
        collisionPadding={collisionPadding}
        sticky={sticky}
        className="isolate z-50"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            // BoardUI's popover (plan 125): 320 px, 12 px between its parts, 8 px off its trigger (10 with an arrow)
            "z-50 flex w-80 origin-(--transform-origin) flex-col gap-3 rounded-2xl bg-popover p-3 text-sm text-popover-foreground shadow-menu outline-hidden",
            !still && POPOVER_MOTION,
            className
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

/** Points at the anchor: a square turned 45°, half under the popup's edge, its two outer sides drawn as the popup's hairline. */
function PopoverArrow({ className, ...props }: PopoverPrimitive.Arrow.Props) {
  return (
    <PopoverPrimitive.Arrow
      data-slot="popover-arrow"
      className={cn(
        "size-2.5 rotate-45 bg-popover hairline-strong",
        "data-[side=right]:-left-[5px] data-[side=right]:hairline-l data-[side=right]:hairline-b",
        "data-[side=left]:-right-[5px] data-[side=left]:hairline-t data-[side=left]:hairline-r",
        "data-[side=bottom]:-top-[5px] data-[side=bottom]:hairline-t data-[side=bottom]:hairline-l",
        "data-[side=top]:-bottom-[5px] data-[side=top]:hairline-b data-[side=top]:hairline-r",
        className
      )}
      {...props}
    />
  )
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-sm", className)}
      {...props}
    />
  )
}

/** The popover's actions, at its end */
function PopoverFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-footer"
      className={cn("flex justify-end gap-2", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: PopoverPrimitive.Description.Props) {
  return (
    <PopoverPrimitive.Description
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverArrow,
  PopoverContent,
  PopoverDescription,
  PopoverFooter,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
