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
