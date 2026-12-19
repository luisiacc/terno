# Plan 306: setup moves (the preview's lines, Split and List, Pro's examples) and the Look step stops flashing

## The request

> ok now we'll work a bit on the setup screen with the multiple steps. we need to add animations, smooth and clean.
>
> for example [screenshot: the layout step, Preview None / 1 line / 2 lines] here clicking on none/1line/2lines should have an animation inside the panel when the lines show or are added, like a real component, and smoothly , this is the 1st screen they open, so it must have impact.
>
> same when they change between split/list we must have a nice animation there for that transition.
>
> for the personalization of the appearance on the next step, we don't need animations, but right now it kind of flashes the screen everytime i make a change, so lets remove that weird flash, it feels weird.
>
> for the step with the pro upgrade screen , we need a small transition when they click on the steps and the right preview section changes. lets make them super clean and smooth, so they get a premium feeling.

Asked here about the 100 ms cap (AGENTS.md: motion within `--motion`, ≤ 100 ms). The owner chose **"Up to ~250 ms, setup only"**: an exception for the first-run setup screen alone, while the app keeps its cap. There is still no motion with Motion off or reduced.

## What exists

- **`FirstRun`** (`components/first-run.tsx`) draws the right panel as a keyed wrapper with `animate-in fade-in-0 duration-base`:
  - `FirstRunPreview` is keyed by layout, preview lines, design, theme and mode;
  - `ProPreview` is keyed by feature.

  **Every choice remounts the picture and fades it in from transparent over 75 ms, showing the panel's tint for a moment: that is the flash.** On the Look step it also lands on the window's own repaint: the palette changes the whole window in one frame (`applyAppearance`, `data-theme-switching`), and then the picture alone fades in after it. Split/List and the lines get only that same fade.
- **`FirstRunPreview`** (`components/first-run-preview.tsx`) draws the real `ThreadRowView` rows, each placed by `transform: translateY(top)` and `height` (`rowHeight` by lines and layout). The list pane and the reader sit in a grid (three columns in Split, two in List). It all lives inside `PreviewSurface`, a scaled, inert canvas with an appearance of its own.
- **Choices are optimistic and synchronous:** `pick` → `updateAppearance` → `show()` sets the store and applies the appearance in the same task. A design waits for its faces first, but that is the Look step, which doesn't move.
- **`applyAppearance` turns every CSS transition off** for the frames of a layout or lines change (`data-theme-switching`). So a CSS transition on the rows would never run. A view transition's pseudo-elements aren't elements, so that rule doesn't reach them.
- **`lib/morph.ts`** (plan 251) already runs app changes as view transitions at `--motion`, with cropping groups (`morph-crop`) and the motion-off and paused gates. It names every `[data-morph]` in the document, and its CSS pins every group to `--motion`.

## Design

**One helper for setup's moves:** `lib/setup-motion.ts`, `setupMove(kind, update)`.

- **Gates.** Motion off (`motionMs() === 0`, which covers reduced motion), paused, or no View Transition API: it runs `update` at once. A move while one is running starts the new one, and the browser ends the old one where it stands.
- **Naming.** It names only what's inside the setup picture (`[data-setup-morph]` under `[data-setup-preview]`), never the app behind the dialog, and with prefixed names (`setup-row-<id>`, `setup-list`, `setup-reader`, `setup-pro`). So nothing collides with plan 251's names. Elements are named before the change, and again after it for what was drawn anew (the reader coming back). The names exist only while the move runs.
- **Timing.** `:root[data-setup-move]` marks the move for its CSS: **240 ms**, `--motion-ease-drawer` for what moves and resizes, a strong ease-out for what enters.
  - Everything unnamed (the root: the dialog, the rest of the window) changes at once, not cross-faded. The left panel's own controls keep their own feedback.
  - `--motion-setup: min(240ms, calc(var(--motion) * 1000))` on `:root`, so Motion off is 0 in CSS too.

**The four changes:**

1. **Preview lines (None / 1 line / 2 lines).** Each row is its own group with the cropping class (its pictures neither scaled nor stretched, cropped at the top left). Its height and place glide on the drawer curve while the old and new pictures cross-fade.
   - Going up, the first line is the same in both pictures, so it holds still. The new line is uncovered as the row grows and fades in, and the rows below slide down to make room.
   - Going down, the line fades as the row closes over it.

   It's like a list resizing its rows, not a picture swapped.
2. **Split ↔ List.**
   - To List: the list pane widens from its column to the full width, cropped like a row (its header keeps its left edge), and the rows widen with it, their content cross-fading. The reader slides 24 px right and fades.
   - To Split: the list narrows, and the reader comes in from 24 px right, fading in.

   The sidebar doesn't move.
3. **Look step:** no motion. The picture's keyed remount and fade go, so a palette, style or mode change repaints the picture in the same frame as the window.
4. **Pro's examples.** `setup-pro` cross-fades: the old one fades out (in 120 ms of the 240) while the new one fades in rising 6 px. Arriving on the step from Look keeps the step's own fade.

**Performance.** A view transition is composited snapshots: about 11 groups (8 rows, the list, the reader), for 240 ms, a few times per setup. Nothing runs at rest, and nothing is added to the app outside setup.

## Tests

- **`setup-motion.test.ts`** (jsdom with a fake `startViewTransition`):
  - Motion off, paused or no API: the update runs at once, nothing is named.
  - Otherwise, only `[data-setup-morph]` inside `[data-setup-preview]` is named (an app `[data-morph]` element is not), the marker is on `:root` while it runs, and names and marker are gone after it finishes, or fails.
  - Elements drawn by the update are named after it.
- **First-run unit and e2e:** a palette, style or mode change doesn't remount the picture (the same node before and after). Preview lines and layout still update the picture, with motion on and off.
- **Seen, not only asserted:** each move recorded frame by frame with playback slowed (the plan 271 way: CDP `Animation.setPlaybackRate`), in light and dark, and looked at. No empty frame, no doubled words, no stretched text.

## Out of scope

- The steps' own slide.
- The app's 100 ms cap: this exception is setup only.
- Animating the Look step: the owner asked for none.

## Revisions after the Codex review of the plan

Twelve points: eight taken, one taken in part, three not needed.

1. **Element-scoped view transitions (`Element.startViewTransition`), never a document one.** Chromium 156 in Electron 45 and Playwright has them. The app behind the dialog, the dialog and plan 251's morphs are out of every capture, and names can't collide. *(Points 1, 6.)*
2. **The scale:** the scope is inside the scaled canvas, and the groups follow it. Checked in recorded frames.
3. **A row's words must not double.** A row's lines keep their place as it grows (`rowHeight` adds exactly the preview's line), so a cropped row cross-fades cleanly. The avatar (centred) and the subject (4 px lower with no preview) glide as one picture each.
4. **The commit boundary:** the choice runs inside the transition's callback under `flushSync`. It is the appearance's synchronous optimistic commit; persistence stays outside.
5. **Interruption:** a second choice skips the first, whose update still runs (the choice stands). Names belong to the latest move only. *(Points 5 and 2 of the code review.)*
6. **Setup's CSS is on the scope's own pseudo-elements** (`[data-setup-scope]::view-transition-*`), so the app's `--motion` rules and `data-morph-still` don't reach it. *(Point 7.)*
7. **Taken in part:** a new move is gated on motion. A move already running when motion is turned off finishes its 240 ms.
8. **Not needed:** the flash's cause. It was confirmed as the keyed remount: the test that a Look choice keeps the same picture node fails with the key put back.
9. **Narrow Pro scope** fixed (point 9 of the code review).
10. **Tests** with motion opted in, asserting real pseudo-elements and lengths (point 11 of the code review).
11. **Not needed:** a perf gate. Nothing runs at rest, and a move is about 23 composited groups for 240 ms, a few times per setup.

## Built

- **`lib/setup-motion.ts`:** `setupMove(scope, kind, update)`, with these gates:
  - motion off, reduced or paused, or no API, runs the choice at once;
  - a hidden picture (the narrow window's panel) runs it at once too;
  - a transition refused at the start still applies the choice.
- **`first-run.tsx`:**
  - the layout radio and the lines control go through `setupMove(appScope, …)`, and Pro's choices through `setupMove(proScope, "pro", …)`, wide or narrow;
  - the right panel's picture is keyed by step, not by every choice.
- **`first-run-preview.tsx`:** the scope (`data-setup-scope`), the list, its rows and the reader marked (`data-setup-morph`).
- **`thread-row.tsx`:** `data-row-avatar`.
- **`globals.css`:**
  - `--motion-setup` (`min(240ms, --motion × 1000)`);
  - the scope's timing (drawer curve), with the root unanimated;
  - `setup-crop` (pictures at their own size, cropped top left);
  - `setup-glide` (one picture);
  - `setup-clip` (the rows' group clips its children);
  - `setup-through` (old fades out evenly by 45%, new fades in from 25%);
  - `setup-side` (the reader 32 px and a fade);
  - Pro's fade-through with a 6 px rise.

Recorded with playback slowed 20× (CDP `Animation.setPlaybackRate`), light and dark, and looked at:

- **Lines up:** each row grows with its new line fading in and the rows below sliding.
- **Lines down:** the line fades as the row closes over it.
- **Avatars and subjects:** never doubled.
- **Split ↔ List:**
  - the reader slides out and fades;
  - the list widens;
  - its rows fade through, never two shapes at once at full strength, never an empty list.
- **Pro:** the old example goes and the new one rises in.
- **Look step:** the picture repaints in the window's own frame, with no fade.

## Codex code review (2026-11-28)

Eleven points: eight taken, one taken in part, two declined.

1. **Declined:** a choice made again within the same frame (about 16 ms), before the first one's callback runs, is not seen as a change by the radio. Too rare to restructure the controls for.
2. **A skipped move's update ran after the next move named its elements, and cleared or overwrote those names:** taken. Only the latest move touches names.
3. **Declined:** closing a Show Setup Again preview within the same frame as a choice. Same rarity as point 1.
4. **Taken in part:** turning motion off mid-move. New moves respect it; a running one finishes.
5. **The `ready` rejection of a skipped move reached error reporting, and a hidden picture started a move:** taken. `ready` is caught, and hidden scopes are skipped.
6. **Named rows escaped the list's clip:** taken. They nest in the rows' own group (`view-transition-group`), whose children are clipped.
7. **The subject ghosted between None and 1 line:** taken. It glides as one picture.
8. **The fade-through nearly blanked:** taken. The old picture now fades linearly to 45% and the new one comes from 25%; seen in frames.
9. **Narrow Pro faded its card:** taken. The scope is the inner wrapper.
10. **Back from Look snapped the picture's mode:** taken. The picture is keyed by step, so it comes in with each step and stays through its choices.
11. **The tests:** taken. They assert each row's, subject's and avatar's group at 240 ms, the reader leaving and coming back, both layout ends, the Pro example shown, and the final lines with motion off.

Tests: `setup-motion.test.ts` (7, the skipped-move test failing without its guard) and `first-run.spec.ts` (21, including the Look-step remount test, which fails with the old key back).

## The picture stops jumping (the owner, 2026-12-19)

> when changing the 'preview' lines the actual preview on the right kind of jumps and it looks super weird, like the entire screen jumps

**Cause.** A view transition draws its whole scope as images while it runs, the parts that don't change too. Setup's picture is the app scaled down (about 0.73), so those images were softer than the real thing and up to a pixel off. The sidebar, the toolbar and the open email all shifted when a move started and snapped back when it ended. Measured in a 1440 × 900 window: thousands of their pixels changed during the move, none after it.

**Change.** The three moves are Web Animations on the picture's own rows and panes (`lib/setup-motion.ts`); what a choice doesn't change is never touched. The 240 ms, the curve and the gates are as before. This replaces everything above about names, groups and pseudo-elements, and their CSS is gone.

- **Lines:** each row slides from where it was. Its new line is uncovered as it grows, or a copy of the line that goes closes and fades. The selection's fill and the hairline keep to the row's foot; a centred avatar and the subject glide.
- **Split and List:** copies of the old panes fade over the new ones. The list opens from its old width, or its copy closes to the new one; the rows and the reader come in at 25%.
- **Pro's examples:** a copy of the old one fades and the new one rises.
- **Copies** are inert, hidden from assistive tech, without ids or field names, and gone when their fade ends.

**Codex code review** (seven points, all taken):

1. Pro's copy sat 24 px off: its box had no positioning of its own.
2. List then Split at once snapped the list open: it now closes from as far as it had opened.
3. A second number of lines at once dropped the words that were going: copies now finish their own fade.
4. Two quick Pro choices flashed the one between: a copy starts at the opacity its original had.
5. The click-sound trial could hear a copy: `drawnAt` skips them.
6. The layout test lost one of the old list's two moves.
7. The rows' shapes weren't covered: Lumen's avatar and macOS's hairline are.

**Tests:** the sidebar, the list's header and the open email are compared pixel for pixel, mid-move and after, at each number of lines (`first-run.spec.ts`); `setup-motion.test.ts` covers the gates, the copies and interruption.
