# Plan 541: setup opens like an app worth opening

## The request (owner, 2026-12-22, verbatim)

> i love this onboarding, see how we can copy its feeling and things inside on our own onboarding, thisis the most importantstep

(with a recording of Arc's first launch, then:)

> sry it was this video i meant

With a 9 s screen recording of Rex (a terminal) being opened for the first time. Rex is the one this plan follows.

## What Rex does, frame by frame

| When | What |
| --- | --- |
| 0 ms | The whole window is one gradient. No text, no controls. |
| 150–300 ms | Its mark pops in, white, a little past its size and back. |
| 580–670 ms | It blinks. Nothing else moves. |
| 750–950 ms | It pulls back (anticipation). |
| 950–1300 ms | Its outline becomes a hole in the gradient and grows past the window: the first step was behind it all along. There the same mark now holds the gradient. |
| then | One centred thing: the mark, a title, a line, Continue, and Skip under it. |
| Continue, ~450 ms | The mark, the title and Continue travel to their places on the next step; the rest fades in. |
| Look step | Choices are small pictures (a window in light, dark or both; a window with its bar on each side). A palette repaints the whole window, the button included. |

So: one moment, once; then one thing at a time; parts that travel rather than pages that swap; the window itself is the preview.

## What exists

`first-run.tsx`: a dialog (1360 × 860 at most) over a dimmed, empty Inbox. Every step is a 380 px column of words beside the app's
picture. The first thing a new person sees is five paragraphs and a grey window behind. The step's content fades in 75 ms; nothing travels.
Plans 98, 297, 306, 500 and 501 hold what the steps say and why; none of that is reopened here.

## Design

Steps, their order, their gates, their copy's promises, Back, Skip, Esc, reload and the preview from Help stay as they are.

### 1. Setup is the window

`DialogContent` fills the window (no scrim showing, no card, no radius): `bg-background`, the title bar's strip draggable and clear of the
traffic lights and of Windows' controls. The dots sit in the middle of that strip on every step. Still a dialog (focus, Esc, axe, `ModalHost`).
A palette picked now repaints the window whole, as in Rex.

### 2. The opening (`setup-opening.tsx`, 1.72 s, once)

Over the first step, which is mounted and complete under it:

1. The window is Terno's **dawn**: a gradient from the brand's blue, one definition in `packages/ui/src/brand/` (art, not a theme's color).
2. The white **T** pops in; the envelope draws itself around it: the mark, made in front of you.
3. A beat. It pulls back, the envelope fades.
4. The **T becomes a doorway**: its shape is cut out of the dawn and grows from its crossing point past the window's corners. The first step
   is seen through it.

- Web Animations; the doorway is one `clip-path: path()` whose keyframes are the T at exponentially growing sizes (a steady zoom to the eye).
- **Once:** only when setup was never begun (no stored place). Its start stores the first step, so neither a reload halfway nor another window
  plays it again. Dev Stuff → Show Setup Again… plays it.
- Any key or press ends it at once, and does nothing else (a ⌘ shortcut ends it and still does its own thing). Motion off or reduced: never drawn. Hidden from assistive tech; the dialog's title is focused under it from
  the start, so a screen reader doesn't wait.
- It leaves nothing: the cover unmounts, no timers.

### 3. The first step says one thing

Centred: the mark in the dawn's colors, the title (what Terno is), its line, **Continue**, *Skip setup* under it, the free/AI note, small. Under
them the app itself, rising from the window's bottom edge: the same sample morning that opens when pressed (plan 501), its caption over it
("Here's an ordinary morning: 43 unread emails."). What went: "A few need a payment…" and "Terno's AI can pick out those few", which the next
step shows and says.

Too narrow (< 761 px) or short for a picture: the words alone.

### 4. Parts travel

`setupMove` gets a kind, `step`: what carries `data-setup-glide` (the mark, Continue, the app's picture) goes from where it was to where it is
(FLIP: translate and scale). From the first step the app's picture lifts out of the bottom edge into its place beside the words; Back returns it.
The old words fade as a still copy, as plan 306's do; what wasn't there before (the new words, Back, Skip) fades in after them. Between two steps that share the column nothing is far from its place, so only the words
change, as now.

### 5. "Make it yours" chooses by picture

One row, as Rex's first: **Appearance** (System, Light, Dark) and **Layout** (Split, List), each a small window drawn in the person's own two
palettes on the dawn. They replace the mode's segmented control and the two layout cards. Preview, Style, Colors and Click sounds stay.

## Motion

AGENTS.md caps motion at 100 ms; the owner allowed setup 240 ms (plan 306). This adds, for setup only and by this request: the opening (1.72 s,
once per install, skippable) and the travel between the first step and the next (400 ms). Off with motion off. **It goes past what the owner has
set (240 ms), so it is theirs to confirm.**

## Tests

- unit: the doorway's path (starts at the mark's T, ends past every corner for wide, tall and small windows); when the opening plays.
- e2e: it plays on a new install, not after a reload, not with motion off, not on a later step; a key and a press end it and the press doesn't
  land on what's under; nothing is left; the title has focus. Continue moves the picture and leaves nothing. The dialog covers the window. The
  look's tiles by click and arrows. The existing setup suites, with the changed controls.
- Seen: frames of the opening and the travel, light and dark. Then the UI rating for setup's screens, if it covers them.

## Performance

Nothing loads: no picture files, no video. The opening is one element per layer. No timers after it.

## Out of scope

The phone's onboarding; the steps' copy beyond the first; Pro's step; a sound for the opening.

## Revisions after the Codex review

Of its 12 points, 11 were taken:

1. The empty Inbox could be seen before the opening on a slow start: nothing of it is drawn until setup's state is known, when setup was never begun.
2. The opening is recorded as it starts, not as it ends; another window's progress clears it.
3. Leaving for Settings halfway ends it for good.
4. The step in view stays while setup closes (`done` read as the first step and would have mounted it again).
5. The dialog ignores the band Windows moves dialogs down by; the drag strip is the usual child.
6. The picture's rise ends with the doorway. The motion exception is stated above.
8. Copies keep the scroll position of what they copy.
9. Copies are made only when entering or leaving the first step.
10. A copy that was still fading goes when the next move starts.
11. The morning's caption is outside the live hint.
12. The tests watch the first load, with motion on.

Not taken: 7 (the pictures' heights differ, so their bottom edges don't meet midway): on the first step that edge is outside the window, so it
isn't seen.

## As built

- The mark on every step wears the dawn; `brand.spec.ts` checks its gradient instead of the text color.
- `useTall` (640 px) beside `useWide`: under either, the first step is its words, centred.
- Setup isn't among the rated screens (`docs/ui-rating.md`), so `pnpm ui:rate` doesn't cover it.

## Codex's code review

Nine findings on `eb60947da`; eight fixed:

1. A window too short for the first step's words (or zoomed until it is) scrolls them; Continue and Skip were cut off. (e2e)
2. The dawn's colors live in `packages/ui/src/themes/dawn.ts`, where colors live (`no-hardcoded.test.ts` failed).
3. Esc held down ended the opening and then setup itself: a repeated Esc leaves nothing. (e2e)
4. A preview ended on "What matters" or Pro, in a build that doesn't sell it, wrote a step over a finished setup: `leaveOffer` goes by setup's
   place, not the step still in view. (unit)
5. Windows' caption buttons were lost on the dawn's light corner in the dark: there the light is on the left. (`dawn.test.ts`, Atelier's two
   palettes, which a new install has)
7. A window made small and large again keeps what was opened in the sample morning: the picture is hidden, not unmounted. (e2e)
8. Back halfway: the picture's copy starts at the size it was drawn at, and the copied words as far come in as they were. (e2e)
9. The doorway's tests read the path the browser is given.

Left for the owner: 6, the opening's 1.72 s and the travel's 400 ms, over the 240 ms they had allowed setup. Confirmed by the owner, 2026-12-22.

Found while looking at the frames, before the review: the new step's Back, Skip and footer line were there at once, over the old picture; all
that doesn't travel now fades in.

## The owner's review (2026-12-22)

> lets only make one of the samples be unread, same on the list layout, all unread feels overwhelming

In "Make it yours" the picture's mail is read but for one email, the second, which is the same row in Split and List (`SampleMailbox.unread`);
the counts follow. The first step's morning stays unread: its words count it ("43 unread emails").
