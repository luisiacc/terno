import type { ThemeMode } from "@terno/core";
import { t } from "@terno/i18n";
import type { DesignDefinition } from "@terno/ui/designs/index";
import type { Theme } from "@terno/ui/themes/registry";
import { useMemo } from "react";
import { PreviewSurface } from "./preview-surface";
import { PRO_FEATURE_N, type ProFeature } from "./first-run-pro";
import { PRO_EXAMPLES } from "./first-run-pro-examples";
import { proSample } from "./first-run-pro-sample";

/** The example's page: wide enough for the feature at its real size, its notes in a row under it; scaled to the panel. */
const CANVAS_W = 860;
/** tall enough for the tallest example (Reply ready's buttons) with its notes under it, or without them (plan 348) */
const CANVAS_H = { min: 800, max: 960 };
const CANVAS_H_BARE = { min: 700, max: 900 };

interface Props {
  feature: ProFeature;
  design: DesignDefinition;
  theme: Theme;
  base: string;
  mode: ThemeMode;
  /** the line under it, about whose mail this is (the setup's: yours once you connect; the app's dialog: yours) */
  caption: string;
  /** the three notes under the example (plan 348's dialog has no room for them) */
  notes?: boolean;
}

/**
 * Plan 297: one of Pro's six, as the app draws it, on the setup's sample mailbox. As plan 98's preview: its own appearance
 * subtree (the style and colors just picked), inert and hidden from assistive tech (the left column says it all in words),
 * no store, no backend, no icons, no timers. The pain says itself first (the left column's tab already names the feature,
 * so no label over it), then the feature at the pane's width, then three short notes in a row under it.
 */
export function ProPreview({ feature, design, theme, base, mode, caption, notes: withNotes = true }: Props) {
  // built once while the step shows: its dates don't move under it
  const sample = useMemo(() => proSample(), []);
  const n = PRO_FEATURE_N[feature];
  const Example = PRO_EXAMPLES[feature];
  const notes = ([1, 2, 3] as const).map((i) => ({ title: t(`firstRun.pro.${n}.note${i}.title`), body: t(`firstRun.pro.${n}.note${i}.body`) }));

  return (
    <PreviewSurface width={CANVAS_W} height={withNotes ? CANVAS_H : CANVAS_H_BARE} design={design} theme={theme} base={base} mode={mode} className="flex flex-col" data={{ "data-testid": "first-run-pro-preview", "data-feature": feature }}>
      <header className="max-w-[44rem] shrink-0">
        <h3 className="text-2xl font-semibold tracking-tight text-balance">{t(`firstRun.pro.${n}.headline`)}</h3>
        <p className="mt-2 text-base text-pretty text-muted-foreground">{t(`firstRun.pro.${n}.line`)}</p>
      </header>
      {/* the feature on the app's own surface, as a pane of the window would hold it; it gives way before the notes do */}
      <div data-testid="first-run-pro-example" className="mt-6 min-h-0 shrink overflow-hidden rounded-2xl bg-pane shadow-modal">
        <Example sample={sample} design={design} />
      </div>
      {withNotes && (
        <ul className="mt-6 grid shrink-0 grid-cols-3 gap-8" data-testid="first-run-pro-notes">
          {notes.map((note) => (
            <li key={note.title}>
              <p className="text-sm font-medium">{note.title}</p>
              <p className="mt-1 text-sm text-pretty text-muted-foreground">{note.body}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-auto shrink-0 pt-4 text-center text-xs text-muted-foreground">{caption}</p>
    </PreviewSurface>
  );
}
