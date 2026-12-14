"use client"

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-1 rounded-lg text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity] outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent aria-pressed:bg-muted data-[state=on]:bg-muted",
        // BoardUI's segmented control (plan 120), an item on ToggleGroup's track: the chosen one a raised thumb, card on
        // the field wash (light), the field wash on the background with an inner highlight (dark, where the track is darker;
        // plan 160: muted sat 1.2:1 on it, under the tint floor).
        // Plan 125: regular weight, the chosen one medium; a text label's medium width is held (data-label) so nothing shifts.
        // Plan 208: the thumb's lift, its light and its pressed-in words are the design's depth
        segmented: "bg-transparent font-normal text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:font-medium data-label:flex-col data-label:gap-0 data-label:after:invisible data-label:after:h-0 data-label:after:overflow-hidden data-label:after:font-medium data-label:after:content-[attr(data-label)] aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-(--depth-segment) dark:aria-pressed:bg-field dark:aria-pressed:shadow-(--depth-segment-dark) aria-pressed:bg-(image:--depth-raised-sheen) aria-pressed:[text-shadow:var(--emboss)]",
      },
      size: {
        default:
          "h-8 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        sm: "h-7 min-w-7 rounded-[min(var(--radius-md),12px)] px-2.5 text-[length:var(--ds-text-control)] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 min-w-9 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
      },
    },
    // Terno's height inside the track (h-7 in an h-8 control), corners concentric with the track's
    compoundVariants: [{ variant: "segmented", class: "h-7 min-w-0 rounded-md px-2.5 text-sm [&_svg:not([class*='size-'])]:size-[1.15em]" }],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      data-ui-sound="button"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
