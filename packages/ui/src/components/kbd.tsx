import { cn } from "cn"

/** `tone="sidebar"` (plan 465): a key drawn on the sidebar, on the sidebar's field in its quiet ink */
function Kbd({ className, tone = "page", ...props }: React.ComponentProps<"kbd"> & { tone?: "page" | "sidebar" }) {
  return (
    <kbd
      data-slot="kbd"
      // BoardUI's key (plans 118, 125): a flat pill a step darker than what it sits on, its caption semibold. On the field
      // wash rather than BoardUI's grey: muted text on the border's fill fails AA in five palettes (contrast.ts)
      className={cn(
        "pointer-events-none inline-flex h-4.5 w-fit min-w-4.5 items-center justify-center gap-1 rounded-full bg-field px-1 font-sans text-xs font-semibold tracking-normal whitespace-nowrap text-muted-foreground tabular select-none [&_svg:not([class*='size-'])]:size-3",
        tone === "sidebar" && "bg-sidebar-field text-sidebar-muted",
        className
      )}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
