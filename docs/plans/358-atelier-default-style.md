# Plan 358: Atelier is the default style

## Request (verbatim)

> lets make atelier the default sytle instead of lumen

> if atelier is the default, its own style colors palette should be the default too, not github light

## What changes

- `DEFAULT_DESIGN` (`packages/core/src/themes.ts`) is `atelier`. Everything that reads it follows: the backend's `DEFAULT_SETTINGS` and its fallback for an unknown stored style, `designById`'s fallback, the generated designs CSS (`:root` takes Atelier's values before `theme.js` runs), and the brand's theme colors (`index.html`'s dark `theme-color` is Atelier's dark background, `#242424`).
- New installs start in Atelier's own colors ("Style colors", `lightTheme`/`darkTheme` = `design`), not plan 98's GitHub palettes. A profile that never chose a palette follows; one that chose keeps its choice.
- `apps/web/public/theme.js` paints Atelier in `atelier-light` / `atelier-dark` before first paint, for a new install and for a broken cache, an unknown style or a cache from before designs alike (plan 98's separate new-install defaults are gone). `theme-script.test.ts` checks the script's default against `DEFAULT_DESIGN` and that style's palette, so the two can't drift.
- A profile that never chose a style (stored settings have no `design`) now shows Atelier. There are no users yet, so this only touches dev profiles.

## Tests

- Unit: `theme-script.test.ts`, backend `settings.test.ts` and `settings-edits.test.ts`, `brand.test.ts`.
- E2E: `first-run.spec.ts` (the default is Atelier in Style colors; the palette-memory check picks GitHub Light for Atelier, goes to Lumen and back, the "new style in its own colors" check goes through Lumen, the chips check picks Lumen since Atelier keeps its filters in a menu), `designs.spec.ts` "a new install", and the `first-run-*` baselines in `visual.spec.ts` (light and dark, looked at).

## Out of scope

- The marketing site (`apps/site`) keeps its own Lumen look.
- Style order in the pickers (`DESIGNS`) is unchanged.
