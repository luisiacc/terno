# 488. Calendar polish and four rating rounds

## Request

> lets use $emil-design-eng to see on the calendar all places that could benefit from some nice designs decisions and nice transitions and animations, to make this feel very premium.
>
> after that this needs a ui rating round, or at least 4 more iterations of rating rounds and fixes, lets do like 4 iterations of rating and fixes

## Design review

Plans 475, 480, 481, 483 and 487 give Calendar its anchored editor, motion limits and instant keyboard and drag paths. Use the existing BoardUI controls and the app's motion and theme tokens. Preserve the editor, anchors and scroll.

| Before | After | Why |
| --- | --- | --- |
| Four loose view buttons and a small plus | Segmented views with a moving selection for pointer input, a clearer create action and a brief range title transition | Locate the active view and confirm navigation while the grid responds immediately |
| Headers, sidebar and rows give uneven feedback | Clear day targets, consistent hover feedback, alignment and pressed states | Make the next action apparent without moving the content |
| Overlaps obscure events, short blocks can hide text, Month truncates despite room | Prioritize identity and time in the available space and keep every collision accessible | Help people scan busy schedules |
| Details, form and guest lists compete for attention | Align fields, improve contrast and hierarchy and keep actions in reach | Keep the eye on the event during edits |
| Day, List and settings vary in density | Refine grouping, labels and column alignment based on the ratings | Reduce scanning effort |

## Iterations and checks

Make a first pass, then freeze four separate Calendar rounds with the repository rating tools. Review the evidence and make targeted fixes in each iteration. Keep the rubric and seed unchanged. Record missing reports and defects honestly. Inspect light and dark captures, including compact windows. Run focused unit, browser, motion, keyboard and accessibility checks, typecheck and lint. Check direct manipulation and switching on every frame where appropriate.

Keep the 100 ms cap, reduced motion and Motion Off. Avoid translating or fading entire grids, per-event animation work, blanket transitions, polling or new dependencies. No provider, data format or mobile changes.

## Revisions after the Codex review

Keep the segmented view control on BoardUI and test reversal, shortcut and motion overrides. Preserve the creation anchor and editor handoff. Check staggered and deep collisions, Month line budgets and overflow counts. Rerun the editor geometry tests on every style. The four iterations are improvement passes. The separate release gate requires both raters to pass twice at the same commit.
