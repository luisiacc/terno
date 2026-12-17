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

## Four rating rounds

Each round used `pnpm ui:rate --screens calendar` and `pnpm ui:gate` on a separate frozen revision. Each style had 16 reference captures, plus hands-on checks in a throwaway profile. Scoring overlapped later iterations. I worked from the current round's light and dark captures and incorporated independent reports as they arrived.

| Round | Rated revision | Atelier | Graphite | Lumen | macOS | Relief |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | `bd8e1a6c0` | 7 | 7 | 7 | 7 | 7 |
| 2 | `0af42764f` | 7 | 7 | 7.5 | 7 | 7 |
| 3 | `0f9a5dd89` | 7.5 | 6.5 | 7.5 | 7 | 7 |
| 4 | `4764f925d` | 7 | 6.5 | 7 | 7 | 7.5 |

These are Codex overall scores out of 10. All four gates failed. Claude hit its weekly usage limit and supplied no reports. The final fixes have not been rated. Compact Week and Month can still truncate busy titles. Shared placeholder and switch colors follow the existing design decisions in plans 118 and 125. The guest action is now on a normal contrast label.

| Before | After | Why |
| --- | --- | --- |
| Round 1 showed a Tuesday overlap hiding an event's identity and resize handle | Independent lanes, more width when adjacent lanes are empty, full hover and focus summaries, direct Week to Day navigation | Keep each appointment reachable |
| Round 2 showed Month cutting titles despite empty lines and Day repeating the date | Allocate spare lines to longer titles, align List locations, open a date in Day and let Day hide its agenda | Make scanning easier in smaller windows |
| Round 3 showed a tall editor and List losing its position after Mail | Align form controls, shorten guest rows, grow notes with content, clarify autosave and restore the List offset | Keep controls and the user's place in reach |
| Round 4 found the first typed character could disappear, and highlighted short targets, recurrence, resizing and import feedback | Focus on mount, make common repeat choices directly selectable, show the new end and duration, expand click targets, keep List dates visible and explain unchanged imports | Improve precision and remove extra steps |

The guest suggestion issue found in round 3 came from the shared recipient list in plans 18 and 34. The list now opens above the row when needed, respects the window inset, scrolls when neither side fits and reveals the active keyboard choice. Mail and Calendar use the same behavior.

## Revisions after the code review

The read-only Codex review identified eight issues. The fixes and their browser checks cover the following.

- A drag in the extra click area creates a range in the empty time. A click there still opens the event.
- List keeps its position when visibility changes. The virtual list retains the current date heading as it scrolls.
- A collision appearing or disappearing preserves the event button and keyboard focus. Keyboard activation of a date puts focus on Day.
- Hover preserves the opacity of the Month bar's text. Today's date retains the primary text and background pair while pressed in both themes.
- Returning from Mail keeps the editor still even after pointer editing. Day's agenda uses a CSS entrance so the global motion override cancels it immediately.

One Atelier reviewer reported losing sight of a freshly saved event after dragging. I could not reproduce the disappearance. The test now checks a first move after creation, renaming and hiding and showing the calendar in dark mode, and verifies the destination and Undo. Separate frame-by-frame checks cover pending saves and recurrence scope.

## Verification

- 394 focused unit tests passed, including calendar logic, translations, contrast, source rules and recipients.
- 61 browser checks passed across Calendar, autocomplete and attachments. Design-tagged Calendar cases ran in six Playwright projects. The first combined run exposed a test that assumed Projects began checked after it had been hidden. The corrected test waits for each visibility change and the full rerun passed.
- Reviewed light and dark screenshots of the main views, compact overlaps, title entry, the expanded form, resizing, guest suggestions, recurrence choices and import settings.
- Both recipient performance checks initially missed their budgets. The list now chooses the roomier side at opening, avoids remeasuring on each result and skips a redundant render when both result sets are empty. The final unmodified performance run passed with zero dropped frames in the 200-chip test and a 16.5 ms suggestion paint p95. The four affected browser flows passed again after that adjustment.
- Web, client, mobile and i18n type checks, repository lint and whitespace checks passed.
