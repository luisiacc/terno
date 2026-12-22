import { CUSTOM_PREFIX, THEME_TOKENS } from "@terno/core";
import { themeName, type Theme } from "@terno/ui/themes/registry";
import { cn } from "@terno/ui/lib/utils";
import { RadioCard, RadioDot } from "@terno/ui/components/radio-group";
import { t } from "@terno/i18n";
import { SceneSwatch } from "../sidebar-scene";

/** a custom theme's full token map, set through React's style (CSSOM), never as CSS text; a built-in's is its [data-theme] */
export const ownTokens = (theme: Theme) => (theme.id.startsWith(CUSTOM_PREFIX) ? (Object.fromEntries(THEME_TOKENS.map((k) => [`--${k}`, theme.tokens[k]])) as React.CSSProperties) : undefined);

/**
 * A live mini-mock of the app in a theme, as wide as its card: sidebar, three rows (one
 * unread), the selected row with its rail and a primary pill. Tokens only,
 * inside its own [data-theme], so any theme renders next to any other.
 */
export function ThemePreview({ theme, base }: { theme: Theme; base: string }) {
  return (
    <div data-theme={base} style={ownTokens(theme)} className="flex h-[84px] w-full overflow-hidden rounded-md border border-border bg-background font-sans text-foreground" aria-hidden>
      <div className="flex w-[24%] shrink-0 flex-col gap-1 border-r border-sidebar-border bg-sidebar p-1.5">
        <span className="h-2 rounded-sm bg-primary" />
        <span className="h-1 w-4/5 rounded-full bg-muted-foreground" />
        <span className="h-1 w-3/5 rounded-full bg-muted-foreground" />
        {/* plan 465: a palette with a scene shows its fir where the category dots would be */}
        {theme.scene ? (
          <SceneSwatch scene={theme.scene} />
        ) : (
          <>
            <span className="mt-1 size-1.5 rounded-full bg-cat-amber" />
            <span className="size-1.5 rounded-full bg-cat-emerald" />
          </>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-pane">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={cn("relative mx-0.5 flex h-[18px] shrink-0 flex-col justify-center gap-0.5 rounded-sm pr-1.5 pl-2", i === 1 ? "bg-row-selected" : "hairline-b")}>
            {i === 0 && <span className="absolute top-1/2 left-1 size-1 -translate-y-1/2 rounded-full bg-unread" />}
            <span className={cn("h-1 rounded-full", i === 1 ? "w-1/2 bg-row-selected-foreground" : "w-2/5 bg-foreground")} />
            <span className="h-0.5 w-5/6 rounded-full bg-muted-foreground" />
          </div>
        ))}
        <div className="flex flex-1 items-center justify-end px-1.5">
          <span className="h-2 w-7 rounded-full bg-primary" />
        </div>
      </div>
    </div>
  );
}

/** A palette as one of its mode's choices: a radio card (in a `RadioGroup` whose value is the palette's id). */
export function ThemeCard({ theme, base, value, note, name, testId }: { theme: Theme; base: string; value: string; note?: string; name?: string; testId?: string }) {
  const label = name ?? themeName(theme);
  return (
    <RadioCard value={value} data-testid={testId ?? `theme-card-${theme.id}`} className="min-w-0 flex-col gap-1.5 p-1.5">
      <ThemePreview theme={theme} base={base} />
      <span className="flex w-full items-center gap-1 text-xs">
        <span className="truncate font-medium">{label}</span>
        <RadioDot className="invisible ml-auto group-data-checked/radio:visible" />
      </span>
      {note && <span className="text-2xs">{note}</span>}
    </RadioCard>
  );
}

/**
 * A palette in setup's narrow column, seven to a row so a mode's are all in view at once: its sidebar, its page, a line of
 * text and its accent. Its name is read out and on hover; the chosen one's is written above them (first-run.tsx).
 */
export function ThemeSwatch({ theme, base, value, name, testId }: { theme: Theme; base: string; value: string; name?: string; testId?: string }) {
  const label = name ?? themeName(theme);
  return (
    <RadioCard value={value} aria-label={label} title={label} data-testid={testId ?? `theme-card-${theme.id}`} className="min-w-0 rounded-lg p-0.5">
      <span aria-hidden data-theme={base} style={ownTokens(theme)} className="flex h-7 w-full overflow-hidden rounded-md bg-pane">
        <span className="w-[30%] shrink-0 border-r border-sidebar-border bg-sidebar" />
        <span className="flex min-w-0 flex-1 flex-col items-start justify-center gap-1 px-1">
          <span className="h-0.5 w-full rounded-full bg-foreground" />
          <span className="h-1.5 w-3 rounded-full bg-primary" />
        </span>
      </span>
    </RadioCard>
  );
}

/**
 * Plan 465: a group's heading inside a palette grid (the Christmas palettes, first in December), across the grid's whole
 * row; the cards after the group start a row of their own. Inside the radio group, so arrow keys still run through every
 * card in order
 */
export function ThemeGroupHeading({ group }: { group: "christmas" }) {
  return (
    <p className="col-span-full text-xs font-medium text-muted-foreground" data-testid={`theme-group-${group}`}>
      {t("ui.theme.group.christmas")}
    </p>
  );
}

/** the row break after a group: what follows starts on a row of its own (a little apart from the group) */
export function ThemeGroupEnd() {
  return <span aria-hidden className="col-span-full -mb-0.5" />;
}
