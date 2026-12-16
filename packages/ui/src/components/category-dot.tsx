import { cn } from "cn"
import type { CategoryColor } from "@terno/core"
import { Badge } from "./badge"

const DOT: Record<CategoryColor, string> = {
  rose: "bg-cat-rose",
  amber: "bg-cat-amber",
  lime: "bg-cat-lime",
  emerald: "bg-cat-emerald",
  cyan: "bg-cat-cyan",
  brown: "bg-cat-brown",
  violet: "bg-cat-violet",
  slate: "bg-cat-slate",
}

const SOFT: Record<CategoryColor, string> = {
  rose: "bg-cat-rose/15 text-cat-rose-ink",
  amber: "bg-cat-amber/15 text-cat-amber-ink",
  lime: "bg-cat-lime/15 text-cat-lime-ink",
  emerald: "bg-cat-emerald/15 text-cat-emerald-ink",
  cyan: "bg-cat-cyan/15 text-cat-cyan-ink",
  brown: "bg-cat-brown/15 text-cat-brown-ink",
  violet: "bg-cat-violet/15 text-cat-violet-ink",
  slate: "bg-cat-slate/15 text-cat-slate-ink",
}

const EDGE: Record<CategoryColor, string> = {
  rose: "border-cat-rose",
  amber: "border-cat-amber",
  lime: "border-cat-lime",
  emerald: "border-cat-emerald",
  cyan: "border-cat-cyan",
  brown: "border-cat-brown",
  violet: "border-cat-violet",
  slate: "border-cat-slate",
}

/** A category's mark: a small filled dot. */
function CategoryDot({ color, className, ...props }: { color: CategoryColor } & React.ComponentProps<"span">) {
  return <span data-slot="category-dot" aria-hidden {...props} className={cn("inline-block size-2 shrink-0 rounded-full", DOT[color] ?? DOT.slate, className)} />
}

/**
 * An account's mark (plan 194, the owner's call): a small filled diamond, so an account never reads as a category's dot
 * where the two share a color. A 7 px square turned 45°: about the dot's area, so neither weighs more.
 * Turned, its tips reach 7(√2−1)/2 ≈ 1.5 px past its box on every side; the margin gives that room back, so where
 * it sits bare on a content line (the reader, Settings) its tip, not its box, meets the line, and the gap after it is the gap.
 */
function AccountMark({ color, className, ...props }: { color: CategoryColor } & React.ComponentProps<"span">) {
  return <span data-slot="account-mark" aria-hidden {...props} className={cn("m-[1.5px] inline-block size-1.75 shrink-0 rotate-45 rounded-[1px]", DOT[color] ?? DOT.slate, className)} />
}

/** Soft pill with a category name. */
function CategoryBadge({ color, children, className, ...props }: { color: CategoryColor; children: React.ReactNode } & React.ComponentProps<"span">) {
  return (
    <span data-slot="category-badge" {...props} className={cn("inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-2xs font-medium", SOFT[color] ?? SOFT.slate, className)}>
      {children}
    </span>
  )
}

/**
 * Plan 310: a dot saying its category for a moment (a filing's): the name in an outlined pill, no fill, that ends in the
 * dot. Its margins put the dot exactly where the bare dot is and keep a mark's 12 px line. It counts as nothing when a
 * line decides what wraps (basis 0), then takes the room left, up to its own width, so nothing beside it moves or wraps;
 * short of room, or a long name, the name truncates. `data-filed` (opening, closing) runs its clip (globals.css).
 */
function CategoryPill({ color, children, className, ...props }: { color: CategoryColor; children: React.ReactNode } & React.ComponentProps<"span">) {
  return (
    <Badge
      variant="outline"
      data-category-pill
      {...props}
      className={cn("-my-0.5 -mr-1 h-4 max-w-fit min-w-0 shrink grow basis-0 justify-end gap-1 rounded-full pr-0.75 pl-1.5 text-2xs leading-none font-medium text-muted-foreground transition-none", EDGE[color] ?? EDGE.slate, className)}
    >
      <span className="max-w-28 min-w-0 truncate">{children}</span>
      <CategoryDot color={color} />
    </Badge>
  )
}

/** Plan 475: a calendar event's soft fill and ink, and its edge, in its calendar's color (the categories' pairs). */
const categorySoft = (color: CategoryColor) => SOFT[color] ?? SOFT.slate
const categoryEdge = (color: CategoryColor) => EDGE[color] ?? EDGE.slate
/** the soft tint's ink alone, for a surface that lays the tint on a layer of its own (plan 475's event blocks) */
const categoryInk = (color: CategoryColor) => categorySoft(color).split(" ").filter((c) => c.startsWith("text-")).join(" ")

export { AccountMark, CategoryDot, CategoryBadge, CategoryPill, categorySoft, categoryEdge, categoryInk }
