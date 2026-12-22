import type { ThemeMode } from "@terno/core";
import { DAWN } from "@terno/ui/themes/dawn";
import { RadioCard } from "@terno/ui/components/radio-group";
import { cn } from "@terno/ui/lib/utils";
import type { Theme } from "@terno/ui/themes/registry";
import { ownTokens } from "./settings/appearance-cards";

/** A palette as a tile draws it: the theme, and the [data-theme] it builds on. */
export interface Paint {
  theme: Theme;
  base: string;
}

const LINE = "h-0.5 rounded-full bg-muted-foreground/60";

/** Terno's window, very small, in one palette: its sidebar, then the list with a message beside it, or the list alone. */
function MiniWindow({ paint: { theme, base }, layout, className }: { paint: Paint; layout: "split" | "list"; className?: string }) {
  return (
    <span data-theme={base} style={ownTokens(theme)} className={cn("absolute inset-x-1.5 top-1.5 bottom-0 flex overflow-hidden rounded-t-md bg-pane shadow-md", className)}>
      <span className="flex w-1/4 shrink-0 flex-col gap-1 border-r border-sidebar-border bg-sidebar px-1 pt-1.5">
        <span className="h-0.5 w-full rounded-full bg-primary" />
        <span className={cn(LINE, "w-3/4")} />
        <span className={cn(LINE, "w-3/4")} />
      </span>
      <span className={cn("flex flex-col gap-1 px-1 pt-1.5", layout === "split" ? "w-[30%] shrink-0 border-r border-border" : "min-w-0 flex-1")}>
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className={cn(i === 0 ? "h-0.5 rounded-full bg-foreground" : LINE, "w-full")} />)}
      </span>
      {layout === "split" && (
        <span className="flex min-w-0 flex-1 flex-col gap-1 px-1 pt-1.5">
          <span className="h-0.5 w-2/3 rounded-full bg-foreground" />
          <span className={cn(LINE, "w-full")} />
          <span className={cn(LINE, "w-4/5")} />
        </span>
      )}
    </span>
  );
}

/**
 * Plan 541: a choice of setup's look step as a small picture on the dawn: the window in one palette or (System) in both, cut
 * across; in Split or in List. Its name is under the picture; what it does more fully (`says`) is only read out.
 */
export function SetupTile({ value, testId, label, says, paint, other, layout = "split" }: { value: string; testId: string; label: string; says?: string; paint: Paint; other?: Paint; layout?: "split" | "list" }) {
  return (
    <RadioCard value={value} data-testid={testId} className="min-w-0 flex-col gap-1 rounded-lg p-0.5 pb-1">
      <span aria-hidden className="relative block h-11 w-full overflow-hidden rounded-md" style={{ backgroundImage: DAWN }}>
        <MiniWindow paint={paint} layout={layout} />
        {other && (
          <span className="absolute inset-0 [clip-path:polygon(56%_0,100%_0,100%_100%,44%_100%)]">
            <MiniWindow paint={other} layout={layout} />
          </span>
        )}
      </span>
      <span className="max-w-full self-center truncate px-0.5 text-xs font-medium">{label}</span>
      {says && <span className="sr-only">{says}</span>}
    </RadioCard>
  );
}

/** the paints of a mode's tile: its own palette, or both (light first) for System */
export const modePaints = (mode: ThemeMode | "system", paints: Record<ThemeMode, Paint>): { paint: Paint; other?: Paint } =>
  mode === "system" ? { paint: paints.light, other: paints.dark } : { paint: paints[mode] };
