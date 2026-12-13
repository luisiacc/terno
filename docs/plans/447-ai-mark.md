# 447: Terno's own AI mark (Quadrant) in place of the sparkles

## Request

> can we do another icon for this, this icon is so used for ai is cringe, be free ot create your own icon with svg, get astra and neon to do their proposals as well

(The screenshot pointed at the sparkle at the start of the composer's "Ask for a change…" strip.)

After two rounds of proposals (Opus, Astra, Neon: 17 marks) and a round of variations, the owner picked Astra's **Quadrant**:

> lets go with quadrant n1, replace all current ai sparkles in desktop with this icon, make sure its a svg so we can do fun stuff later on like an animation with it

Quadrant: two opposite quarters of a circle (top left, bottom right), drawn in line, and a solid dot in the open top-right quarter. On the 24 grid:

```
<path d="M4 12A8 8 0 0 1 12 4V12H4Z"/>          quarter, top left
<path d="M12 12H20A8 8 0 0 1 12 20V12Z"/>       quarter, bottom right
<circle cx="17.5" cy="6.5" r="1.85" fill/>      the dot
```

## What exists

- Icons come only from `@terno/ui/icons` (plan 92): `iconset/catalog.ts` maps a name to a Hugeicons free-core drawing, `gen:icons` writes one module per icon, and `render.tsx`'s `icon()` draws the node with the design's line (`--icon-line`, non-scaling) by stripping each shape's own stroke width. AGENTS.md: "never import an icon package or paste an SVG".
- The AI mark is `Sparkles` (Hugeicons `SparklesIcon`) in 18 places on the desktop: the ⌘J strip's "About this AI text" (`ai-provenance.tsx`), the composer's and reply bar's AI doors (`composer/ai-slot.tsx`), Send's AI item (`send-button.tsx`), Ask in the sidebar, the Ask page and the pinned Ask card, the palette's AI rows (draft with AI, summarize, Ask, AI filter, "Ask:/Do: …"), the AI filter button, the category menu's "Tell AI what goes here…", the AI settings tab, and the first-run Pro offer (its Ask feature and its examples).
- The reader's Summarize button has its own glyph since plan 162, `SummaryDoc` (Hugeicons `AiContentGenerator01Icon`): a document whose corner is a sparkle.
- `Wand2` (`MagicWand01Icon`, a wand with sparkles) is in the catalog and used nowhere.

## Design

**Drawn icons beside Hugeicons, through the same door.** The catalog gains a second map, `DRAWN`, for Terno's own drawings; each lives in `iconset/drawn/<name>.ts` as the same node shape Hugeicons ships (`[tag, attrs][]`), so `icon()` draws it unchanged: same `svg.icon`, same design line on every stroked shape, same sizes beside labels and in icon buttons. `gen:icons` writes a generated module for a drawn icon as for any other (`icon(aiMark, "AiMark")`), so the UI still imports only from `@terno/ui/icons`, one module per icon. A name is in one map or the other (a test).

**It is SVG built for motion later.** Every shape carries a `data-part` (`quarter-start`, `quarter-end`, `dot`), which `icon()` passes through, so a later animation reaches a part with no new drawing, scoped to the control that's animating (`[data-thinking] [data-part=dot]`), never every mark on the page. The shapes stay the svg's own children (the design's line reaches only those), and a part turned or scaled on its own uses `transform-box: fill-box; transform-origin: center`. Nothing animates now.

- `AiMark` (Quadrant) replaces `Sparkles` everywhere it appears. The two quarters are stroked (`stroke="currentColor"`, so the design's line reaches them), the dot is filled with its stroke off (`fill="currentColor" stroke="none"`: the svg's own stroke would otherwise draw round it) and keeps its size in every style.
- `SummaryDoc` becomes a drawn icon: Hugeicons' document and its three lines as they were, with a Quadrant (radius 4.75, dot 1.2) in the corner where the sparkle was, the page's edges and last two lines stopping short to make room (a radius of 3.75 blurred at 1×). Summarize keeps its own glyph (plan 162) and wears the mark.
- `Sparkles` and `Wand2` leave the catalog. A test keeps the AI clichés out of it: no Hugeicons name with `Sparkle`, `MagicWand`, `Magic` or an `Ai` prefix.
- AGENTS.md's icon rule says where Terno's own drawings live (`iconset/drawn`, through the catalog), so "never paste an SVG" stays true for the UI.
- Comments and test names that say "the Sparkles" say "the AI mark"; `docs/ui-rating.md`'s capture notes likewise. Test ids are unchanged (none named the glyph).

Out of scope: the phone (`apps/mobile` doesn't use `@terno/ui/icons`; its Ask tab has its own mark, plan 431), terno.app, the app icon, and any animation.

## Tests

- `packages/ui/src/icons.test.tsx`: generated modules up to date for both maps; names never in both; no AI-cliché drawing in `ICONS`; `AiMark` renders an `svg.icon` whose quarters are stroked with no stroke width of their own and whose dot is filled, each with its `data-part`; `SummaryDoc` carries the mark's three parts.
- Unit tests that render the Sparkles (`announcement.test.tsx`, `ai-provenance.test.tsx`) pass with `AiMark`.
- Typecheck and lint (an import of `Sparkles` anywhere fails the build once it's gone).
- e2e: `controls.spec.ts`, `graphite.spec.ts` and `relief.spec.ts` (they render `e2e/helpers/controls-markup.ts`, outside the web typecheck, which imported `Sparkles`); `icon-line.spec.ts`; the visual baselines that show the mark (`visual.spec.ts`), looked at and then updated; the AI door specs whose names mention the glyph still pass (`ai-draft.spec.ts` plan 163 scenario, `summaries.spec.ts` plan 161 pass 3); nothing there selects by glyph.
- Visual: screenshots of the composer strip, the reply bar, the reader's Summarize, the sidebar and the palette, light and dark.

## Perf

Two small data modules; the generated modules stay one per icon. No runtime cost.

## Revisions after the Codex review

Codex's critique of the plan (seven points):

1. **The dot inherited the svg's stroke** (`render.tsx` sets `stroke` and a width on the svg), which would draw a line round it and nearly double Summarize's small dot. Both dots now say `stroke="none"`; the unit test asserts it.
2. `e2e/helpers/controls-markup.ts` imported `Sparkles` outside the web typecheck: replaced, and its three specs are in Tests.
3. The design-line test now checks every outlined shape of both drawn icons as the svg's own child, stroked in currentColor with no width of its own (`icons.test.tsx`, parsed rather than matched).
4. The small mark on Summarize's page is checked at its real sizes (the reader's 16 px button, the first-run Pro offer at 1.15em), light and dark.
5. Baselines in `visual.spec.ts` that show the mark are looked at and updated. The UI rating (`pnpm ui:rate`, `ui:gate`) is owed: the change is one glyph, and the owner chose it from drawings at its real size.
6. The drawn icons' generated modules are checked to be pure factories of their own files, as Hugeicons' are.
7. The animation note is scoped to the animating control, with `transform-box: fill-box` for parts (above, and in `drawn/ai-mark.ts`).

## Codex's code review

1. **Baselines still showed the sparkle.** Screenshots allow 0.2 % of their pixels to differ, so a few 16 px glyphs changing passed without the baseline being rewritten. Every screenshot spec's baselines were regenerated, the pixel-identical ones put back, and the rest looked at. Some also carry other plans' earlier changes (People and "Ask your mail" in the sidebar, the Accounts heading) that hadn't crossed the tolerance either.
2. **The ⌘J strip's button wasn't checked for its mark**, the surface the owner pointed at: `ai-provenance.test.tsx` now asserts the decorative `svg.icon` with the three Quadrant parts (it fails with the glyph removed).
3. **The cliché guard missed `WandIcon` and `StarsIcon`**: it now rejects `Spark`, `Stars`, `Magic`, `Wand` and Hugeicons' `Ai…` drawings (the mail star, `StarIcon`, stays).
4. The UI rating is owed (recorded above).
