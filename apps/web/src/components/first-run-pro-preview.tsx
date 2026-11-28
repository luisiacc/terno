import type { ThemeMode } from "@terno/core";
import { t } from "@terno/i18n";
import type { DesignDefinition } from "@terno/ui/designs/index";
import type { Theme } from "@terno/ui/themes/registry";
import { cn } from "@terno/ui/lib/utils";
import { useMemo } from "react";
import { PreviewSurface } from "./preview-surface";
import { PRO_FEATURE_N, type ProFeature } from "./first-run-pro";
import { PRO_EXAMPLES } from "./first-run-pro-examples";
import { proSample } from "./first-run-pro-sample";

/** The example's page: wide enough for the feature at its real size and its notes beside it; scaled to the panel. */
const CANVAS_W = 1040;
const CANVAS_H = { min: 640, max: 900 };

interface Props {
  feature: ProFeature;
  design: DesignDefinition;
  theme: Theme;
  base: string;
  mode: ThemeMode;
}

/**
 * Plan 297: one of Pro's six, as the app draws it, on the setup's sample mailbox. As plan 98's preview: its own appearance
 * subtree (the style and colors just picked), inert and hidden from assistive tech (the left column says it all in words),
 * no store, no backend, no icons, no timers. The pain says itself first, then the feature, then two or three notes.
 */
export function ProPreview({ feature, design, theme, base, mode }: Props) {
  // built once while the step shows: its dates don't move under it
  const sample = useMemo(() => proSample(), []);
  const n = PRO_FEATURE_N[feature];
  const Example = PRO_EXAMPLES[feature];
  const notes = ([1, 2, 3] as const).map((i) => ({ title: t(`firstRun.pro.${n}.note${i}.title`), body: t(`firstRun.pro.${n}.note${i}.body`) }));

  return (
    <PreviewSurface width={CANVAS_W} height={CANVAS_H} design={design} theme={theme} base={base} mode={mode} className="flex flex-col" data={{ "data-testid": "first-run-pro-preview", "data-feature": feature }}>
      <header className="max-w-[44rem] shrink-0">
        <p className="text-sm font-medium text-primary">{t(`firstRun.pro.${n}.label`)}</p>
        <h3 className="mt-1 text-2xl font-semibold tracking-tight text-balance">{t(`firstRun.pro.${n}.headline`)}</h3>
        <p className="mt-2 text-base text-pretty text-muted-foreground">{t(`firstRun.pro.${n}.line`)}</p>
      </header>
      <div className="mt-6 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_15rem] items-start gap-8">
        {/* the feature on the app's own surface, as a pane of the window would hold it */}
        <div data-testid="first-run-pro-example" className="max-h-full min-h-0 overflow-hidden rounded-2xl bg-pane shadow-modal">
          <Example sample={sample} design={design} />
        </div>
        <ul className="grid gap-4 pt-1">
          {notes.map((note, i) => (
            <li key={note.title} className={cn(i < notes.length - 1 && "hairline-b pb-4")}>
              <p className="text-sm font-medium">{note.title}</p>
              <p className="mt-1 text-sm text-pretty text-muted-foreground">{note.body}</p>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-4 shrink-0 text-center text-xs text-muted-foreground">{t("firstRun.pro.sampleNote")}</p>
    </PreviewSurface>
  );
}
