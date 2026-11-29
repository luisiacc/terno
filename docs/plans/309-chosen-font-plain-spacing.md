# Plan 309: a chosen font draws with plain letter spacing

## The request

> on the font changer on settings, are we appliying some kind of letter spacing to them that is appleid to the original font?

> i think when selecting other fonts, we should not apply those tracking letter spacing values, only to the original font

## What exists

- A style's letter spacing is tuned for its own font (plan 15): `tracking.{tight, display, base, wide}` and each type role's `tracking` (`packages/ui/src/designs/*.ts`). Graphite and Relief set `-0.15px` on everything, SF's tightening; Lumen, Luma, Atelier and macOS tighten titles and names for Figtree, Inter, Instrument Sans and SF.
- A font the user gives a style (plans 245, 248) is `data-font` beside `data-design`. Its generated block (`fontBlock`, `localBlock` in `generate.ts`) changes only the stacks and features; `withFont` keeps "every other value the design's". So all of that tracking lands on Inter, Georgia, Menlo or whatever was chosen.
- `data-font` is set only when the font isn't the style's own (`fontPaint`), so `[data-font]` already means "a chosen font".
- One hard-coded value outside the designs: the pane title's `@max-[560px]:tracking-[-0.01em]` (`apps/web/src/lib/pane-lines.ts`), which would survive any reset.

## Design

- One generated block per design, `[data-design="<d>"][data-font]` (any chosen font, bundled or installed), resets the tracking that belongs to the style's font: `--ds-tracking-tight`, `--ds-tracking-display`, `--ds-tracking-base` and every `--type-<role>-tracking` (from `TYPE_ROLES`, so a new role is reset without anyone remembering) become `normal`. Two attributes outrank the design's one, as for the stacks.
- `--ds-tracking-wide` stays the style's where it widens (`0.025em`: small uppercase labels and verification codes, a rule for capitals rather than for a font). Where it doesn't (Graphite's and Relief's flat `-0.15px`, which is SF's), it goes to `normal` too.
- `html, [data-design] { letter-spacing: var(--ds-tracking-base) }` already reads the variable on the element that carries `data-font`, so the root and the Settings previews both follow with no other change.
- The pane title's narrow-width override reads `--pane-title-narrow-tracking` (`-0.01em` beside the other pane lines in `globals.css`, `normal` under `[data-design][data-font]`): the style's own font keeps exactly what it had.
- The rule follows the saved choice: an installed family that's gone draws the style's fallback font, still with plain spacing. Plain-text mail (the `type-body` role) follows the app; HTML mail keeps its frame's own type.
- Nothing changes in the stored settings, `withFont`, `theme.js` or the cache: this is CSS on the attribute that's already painted.

## Tests

- `designs.test.ts`: each design's block resets the three tracking variables and every role's, `--ds-tracking-wide` only where it doesn't widen, and nothing of the font; the design blocks keep their values.
- `designs.spec.ts`: Graphite in SF, then given Inter: the root, the list title (`tracking-tight`), the reader subject wide and narrow, Graphite's and Lumen's cards in Settings, and the font list's samples (Graphite's own SF keeps `-0.15px`, Inter's is plain).
- `designs.generated.css` regenerated; its freshness test covers the rest.

## Performance and resources

A few more custom properties in blocks that already exist; no script, no layout beyond what a font change already does.

## Out of scope

- Per-font tracking tuned for each bundled font (a table in `TYPEFACES`): plain spacing first; tune if a font asks for it.
- HTML mail (its own fixed stack in the frame) and print (its own sheet).

## Revisions after the Codex review of the plan

1. Graphite's and Relief's `wide` is their SF tightening, not caps spacing: it resets too; a positive `wide` stays.
2. A gone installed family still resets (the rule follows the saved choice): said in the design.
3. The narrow pane title keeps its exact `-0.01em` in the style's own font through its own variable, instead of moving to `tracking-tight`; the e2e checks it narrow.
4. The e2e uses Graphite and a bundled font, so the root's base and the `tracking-tight` utility are both exercised (Lumen's base is already `normal`).
5. The e2e checks the computed spacing inside the Settings cards and the font list's samples, not only their attributes.
6. Taken as a note: a hand-seeded launch cache naming the style's own font as its choice would paint `data-font` until the app repaints; normal writes never store it.
7. Plain-text mail follows the app: said in the design.
8. Per-design blocks (one function, from `TYPE_ROLES`) rather than one shared block, since `wide` differs by design.

## The Codex code review

1. The first frame had no spacing check: the e2e now reads the root's spacing at `DOMContentLoaded` after a reload, from the launch cache, in both fonts (`-0.15px` in Graphite's own, `normal` given Inter).
2. Skipped as very rare and not this change's: a composer suggestion copies the editor's type when drawn (`ghost.ts`), so a font change that lands while one shows (a failed save's rollback) leaves it in the old type until it's redrawn; the font family was already copied the same way.
