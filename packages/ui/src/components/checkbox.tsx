import type * as React from "react"
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { cn } from "cn"
import { Check as CheckIcon, Minus as MinusIcon } from "@terno/ui/icons"

const BOX = [
        "group/checkbox peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-control-edge transition-colors outline-none group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-control-edge after:absolute after:-inset-x-3 after:-inset-y-2 hover:not-data-disabled:not-data-checked:not-data-indeterminate:border-control-edge-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary bg-card shadow-(--depth-box) dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "data-checked:border-primary data-checked:bg-primary data-checked:bg-linear-to-b data-checked:from-highlight data-checked:to-transparent data-checked:text-primary-foreground data-checked:shadow-(--depth-box-on) group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary",
        "data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:bg-linear-to-b data-indeterminate:from-highlight data-indeterminate:to-transparent data-indeterminate:text-primary-foreground data-indeterminate:shadow-(--depth-box-on) dark:data-indeterminate:bg-primary",
].join(" ")

/**
 * The box drawn inside a 24 px target (plan 161): the same box, its states read from the target (`group/checkbox`), so the
 * control a pointer hits and a screen reader names is the 24 px element itself, not a pseudo-element around a 16 px one.
 */
const TARGET_BOX = [
  "relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-control-edge bg-card shadow-(--depth-box) transition-colors",
  "group-focus-visible/checkbox:border-ring group-focus-visible/checkbox:ring-3 group-focus-visible/checkbox:ring-ring group-data-disabled/checkbox:opacity-50",
  "group-data-checked/checkbox:border-primary group-data-checked/checkbox:bg-primary group-data-checked/checkbox:bg-linear-to-b group-data-checked/checkbox:from-highlight group-data-checked/checkbox:to-transparent group-data-checked/checkbox:text-primary-foreground group-data-checked/checkbox:shadow-(--depth-box-on) dark:group-data-checked/checkbox:bg-primary",
].join(" ")

/**
 * Plan 161, pass 3: the same target, quiet, for a long column of boxes that start ticked (the digest), where sixteen solid
 * squares outshouted what they're beside. Outlined in both states, at the hover's firmer edge so an unticked one doesn't
 * fade; ticked is the ink's mark on the card.
 */
const QUIET_BOX = [
  "relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-control-edge-hover bg-card text-foreground shadow-(--depth-box) transition-colors",
  "group-focus-visible/checkbox:border-ring group-focus-visible/checkbox:ring-3 group-focus-visible/checkbox:ring-ring group-data-disabled/checkbox:opacity-50",
].join(" ")

/**
 * Plan 355 (the owner): a to-do's tick, round as a checklist's (Reminders'), in BoardUI's radio and checkbox family (the
 * owner, iteration 3: "more premium"): white over a contact shadow at rest, its edge firming on hover with the tick there
 * faintly (what a click does); ticked, the accent lit from the top, the tick scaling in.
 */
const ROUND_BOX = [
  "relative flex size-4 shrink-0 items-center justify-center rounded-full border border-control-edge bg-card shadow-(--depth-box) transition-[border-color,background-color,box-shadow] duration-fast",
  "group-hover/checkbox:not-group-data-disabled/checkbox:border-control-edge-hover",
  "group-focus-visible/checkbox:border-ring group-focus-visible/checkbox:ring-3 group-focus-visible/checkbox:ring-ring group-data-disabled/checkbox:opacity-50",
  "group-data-checked/checkbox:border-primary group-data-checked/checkbox:bg-primary group-data-checked/checkbox:bg-linear-to-b group-data-checked/checkbox:from-highlight group-data-checked/checkbox:to-transparent group-data-checked/checkbox:shadow-(--depth-box-on) dark:group-data-checked/checkbox:bg-primary",
].join(" ")

/** The round tick's mark: faint and muted on hover, white and whole once ticked, scaling in. */
const ROUND_MARK = [
  "size-3 scale-50 text-muted-foreground opacity-0 transition-[opacity,scale] duration-fast [--icon-line:2px]",
  "group-hover/checkbox:not-group-data-disabled/checkbox:scale-100 group-hover/checkbox:not-group-data-disabled/checkbox:opacity-60",
  "group-data-checked/checkbox:scale-100 group-data-checked/checkbox:text-primary-foreground group-data-checked/checkbox:opacity-100",
].join(" ")

function Checkbox({ className, target, ...props }: CheckboxPrimitive.Root.Props & { /** a 24 px target of its own, its hover a fill the target's size (plan 161); `quiet`, outlined when ticked (pass 3); `round`, a to-do's tick (plan 355) */ target?: boolean | "quiet" | "round" }) {
  if (target)
    return (
      <CheckboxPrimitive.Root
        data-slot="checkbox-target"
        data-quiet={target === "quiet" || undefined}
        data-round={target === "round" || undefined}
        className={cn("group/checkbox grid size-6 shrink-0 place-items-center rounded-md outline-none transition-colors data-disabled:cursor-not-allowed", target === "round" ? "rounded-full" : "hover:not-data-disabled:bg-row-hover", className)}
        {...props}
      >
        <span data-slot="checkbox" className={target === "quiet" ? QUIET_BOX : target === "round" ? ROUND_BOX : TARGET_BOX}>
          {target === "round" ? (
            // the tick there faintly on hover (what a click does), whole once ticked
            <CheckIcon aria-hidden className={ROUND_MARK} />
          ) : (
            <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-content-center text-current transition-none [&>svg]:size-4 [&>svg]:[--icon-line:2px]">
              <CheckIcon />
            </CheckboxPrimitive.Indicator>
          )}
        </span>
      </CheckboxPrimitive.Root>
    )
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      // The checkbox (plan 118): white over a contact shadow, its border firming on hover (plan 125), then the accent lit
      // from the top, checked or partly (indeterminate)
      className={cn(BOX, className)}
      {...props}
    >
      {/* BoardUI's marks (plan 125): the tick or the dash filling the box, at a 2 px line */}
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none [&>svg]:size-4 [&>svg]:[--icon-line:2px]"
      >
        <CheckIcon className="group-data-indeterminate/checkbox:hidden" />
        <MinusIcon className="hidden group-data-indeterminate/checkbox:block" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

/**
 * The same box as a picture, for a row that is itself the control (an option's children can't be focusable: plan 143).
 * The pointer's way in; the row's own state and key are what a keyboard and a screen reader get.
 */
function CheckboxMark({ checked, quiet, className, ...props }: React.ComponentProps<"span"> & { checked: boolean; /** plan 162: the digest's quiet box, for a column of rows picked for one batch */ quiet?: boolean }) {
  return (
    <span aria-hidden data-slot="checkbox" data-checked={checked ? "" : undefined} data-quiet={quiet || undefined} className={cn(quiet ? QUIET_BOX : BOX, className)} {...props}>
      {checked && (
        <span data-slot="checkbox-indicator" className="grid place-content-center text-current [&>svg]:size-4 [&>svg]:[--icon-line:2px]">
          <CheckIcon />
        </span>
      )}
    </span>
  )
}

export { Checkbox, CheckboxMark }
