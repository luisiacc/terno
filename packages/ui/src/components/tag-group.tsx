"use client"

import { Toolbar as ToolbarPrimitive } from "@base-ui/react/toolbar"
import { cn } from "cn"

import { buttonVariants } from "@terno/ui/components/button"

/**
 * BoardUI's Tag Group (plan 339): a set of short labels to pick from. BoardUI's keyboard: the group is one Tab stop,
 * arrows move between tags, Space or Enter picks. Ported as action tags only (a tag acts when pressed), on Base UI's
 * Toolbar; selection and remove are BoardUI's too, ported on first use.
 *
 * A tag is the secondary's surface (its edge, lift and states, so it holds on every card and design) at the small
 * control's height, in the pill BoardUI's tags are, in regular weight so a row of them stays quieter than the buttons.
 * A label longer than the row wraps and the tag grows, never cut: its words are what's picked (plan 339, Codex review 9).
 */
/** named, by its own label or by the words it finishes */
function TagGroup({ className, ...props }: ToolbarPrimitive.Root.Props & ({ "aria-label": string } | { "aria-labelledby": string })) {
  return <ToolbarPrimitive.Root data-slot="tag-group" className={cn("flex flex-wrap items-center gap-2", className)} {...props} />
}

function Tag({ className, ...props }: ToolbarPrimitive.Button.Props) {
  return (
    <ToolbarPrimitive.Button
      data-slot="tag"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-auto min-h-7 max-w-full min-w-0 rounded-full px-3 py-1 text-start font-normal leading-snug whitespace-normal text-foreground", className)}
      {...props}
    />
  )
}

export { Tag, TagGroup }
