# Plan 358: Atelier is the default style

## Request (verbatim)

> lets make atelier the default sytle instead of lumen

## What changes

- `DEFAULT_DESIGN` (`packages/core/src/themes.ts`) is `atelier`. Everything that reads it follows: the backend's `DEFAULT_SETTINGS` and its fallback for an unknown stored style, `designById`'s fallback, the generated designs CSS (`:root` takes Atelier's values before `theme.js` runs), and the brand's theme colors (`index.html`'s dark `theme-color` is Atelier's dark background, `#242424`).
- `apps/web/public/theme.js` paints Atelier before first paint: a new install in the GitHub palettes (plan 98, unchanged), and a broken cache, an unknown style or a cache from before designs in Atelier's own colors. `theme-script.test.ts` now checks the script's default against `DEFAULT_DESIGN`, so the two can't drift.
- New installs keep plan 98's GitHub palettes; only the style changes.
- A profile that never chose a style (stored settings have no `design`) now shows Atelier. There are no users yet, so this only touches dev profiles.

## Tests

- Unit: `theme-script.test.ts`, backend `settings.test.ts` and `settings-edits.test.ts`, `brand.test.ts`.
- E2E: `first-run.spec.ts` (the default is Atelier; the palette-memory and "new style in its own colors" checks now go through Lumen, the chips check picks Lumen since Atelier keeps its filters in a menu), `designs.spec.ts` "a new install", and the `first-run-*` baselines in `visual.spec.ts` (light and dark, looked at).

## Out of scope

- The marketing site (`apps/site`) keeps its own Lumen look.
- Style order in the pickers (`DESIGNS`) is unchanged.
