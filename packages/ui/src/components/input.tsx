import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

/** `surface="sidebar"` (plan 465): a field on the sidebar (Settings' search), on the sidebar's field in its inks */
function Input({ className, type, surface = "page", ...props }: React.ComponentProps<"input"> & { surface?: "page" | "sidebar" }) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      // The filled field (plan 118): the fill carries it at rest, its border comes back on hover, focus and error.
      // Unavailable (plan 125, BoardUI): the same wash, its text muted, no opacity. Sunk as the design's depth says (plan 208)
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-transparent bg-field shadow-(--depth-field) px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-placeholder hover:border-input focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:text-muted-foreground aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        surface === "sidebar" && "bg-sidebar-field text-sidebar-accent-foreground placeholder:text-sidebar-placeholder focus-visible:border-sidebar-ring focus-visible:ring-sidebar-ring disabled:text-sidebar-muted",
        className
      )}
      {...props}
    />
  )
}

export { Input }
