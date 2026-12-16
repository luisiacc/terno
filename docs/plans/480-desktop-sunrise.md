# 480 · The sun rises on the desktop too

## The request (owner, 2026-12-16, verbatim)

> for the sun rising, lets do that for desktop too

The phone's sunrise (plan 477 §2): when What matters goes clear while you watch, the sun rises from under the horizon,
its glow coming up with it.

## What exists

- `components/what-matters/clear-sky.tsx` (plan 222): the horizon, an SVG with the sun (two circles, the glow and the
  disc) inside a clip that ends at the horizon line, placed by the clock (`sunPlace`, `ARC` in `lib/clear.ts`). Before
  6:00 and after 18:00 the sun rests half-hidden at the track's foot.
- `components/what-matters/feed.tsx`: the clear sky is the feed's first virtual row. A layout effect already knows the
  moment: an answer saying something needed you, then one saying nothing does, while the feed is mounted
  (`clear && wasBusy.current`). It settles the horizon in there, once, before paint (`arrive(el, { spring, inPlace })`,
  plan 198's arrival, within the 100 ms cap). Navigating to the feed, or its first answer, draws it still.
- `lib/flash.ts`: script motion (WAAPI) that follows the motion setting (`motionNow()`: 0 when off, reduced by the OS, or
  paused), its curves read from `globals.css` (`motionToken`). Plan 352's new-mail slide is the owner's exception to the
  100 ms cap, scaled by the setting (`slideInMs`: 175 / 263 / 300 ms at 50 / 75 / 100).

## Design

`riseSun(el)` (in `clear-sky.tsx`, beside the horizon it moves) runs where the feed already calls `arrive` for the
clearing, on the same element:

- **By day** (the sun up): the sun's group (both circles) rises from one disc radius under the horizon line to its place
  (`translate: 0 <drop>px` to `0 0`; SVG lengths, so the drop is in the drawing's own units, computed by `Horizon` and
  carried on the group as `data-drop`). The glow fades in over the same time on its own circle. The clip at the horizon
  hides the sun until it rises over the line.
- **At night** (resting at the foot): it only fades in, at half the time. A sun climbing at night reads wrong (plan 477
  revision 10).
- **Time**: the owner's exception to the 100 ms cap, as plan 352's slide: a sunrise can't be seen in 100 ms. It follows
  the setting, `sunriseMs`: 300 / 450 / 600 ms at 50 / 75 / 100, the phone's 600 at full. None when motion is off or
  reduced (`motionNow() === 0`): the sun is simply there.
- **Curve**: the motion ease (`--motion-ease`, `cubic-bezier(0.2, 0.8, 0.2, 1)`: an ease-out; the desktop has no stronger token).
- The words and the clear day count keep the horizon's existing arrival (the block settles in, under 100 ms).

Only that one moment: never on opening the feed, scrolling the row back into view (a virtual row drawn again), a space
switch, or the first answer. A second clearing cancels a rise still running (`id: "sunrise"`) and starts again.

The sun's place reads the moment `ClearSky` drew (`useClearMoment`), so the drop matches what's painted.

## Tests

- `clear-sky.test.tsx` (new): `riseSun` on a horizon by day animates the sun group from its drop and the glow from 0, for
  `sunriseMs`; at night it only fades; nothing when motion is off; a second call cancels the first. WAAPI mocked
  (`animate`, `getAnimations`).
- `flash`-style unit: `sunriseMs` at 0 / 50 / 75 / 100.
- `feed.test.tsx`: busy then clear while mounted rises once; clear from the first answer doesn't; another space's first
  answer doesn't; under an `inert` page it doesn't.
- Visual: the web build on the e2e backend, What matters with one item, Done on it, recorded per frame (plan's
  `motion-verify-by-frames`: rAF capture and CDP playback rate), light and dark.

## Performance

Two WAAPI animations (the sun's group, its glow) on a small SVG, once per clearing. A transform on an SVG group may
repaint that SVG each frame rather than composite; it's a few hundred pixels for at most 600 ms. Nothing at rest.

## Out of scope

- The phone (plan 477 §2).
- Any other change to the horizon.

## Revisions after the Codex review

The critique changed:

1. **A space switch isn't a clearing** (#1): switching to a space with nothing waiting is busy then clear in one commit.
   The effect also remembers which answer it last saw (`useList`'s `itemsKey`, published in the same commit as the
   counts) and rises only when the answer is the same list's.
2. **Only where it can be seen** (#2): no rise when the window is hidden, the feed is under a page (an `inert`
   ancestor), or the clear row is scrolled out of the feed's pane. It's simply there.
3. **The drop is tested on the real drawing** (#5): `Horizon` at four hours, the drop puts the disc's centre one radius
   under the line.
4. **Curve**: `--motion-ease` (the desktop has no `--motion-ease-out`).
5. **Performance** (#7): the claim of a composited animation softened (above).

Skipped: motion switched off mid-rise (rare, and it ends within 600 ms), and the leaving copy of the row (plan 198's
`leaveCopy`), which is unchanged.

## What the film showed

The web build on the e2e backend at the test clock's 9:00, motion at full, one item, Done on it, light and dark: the
sun rises from under the line to its place as the glow comes up, while the horizon does its existing settle. Opening the
feed already clear is covered by `feed.test.tsx`, not filmed.

## What the Codex code review changed

No production bugs. Three tests were weaker than they claimed, each now made to fail without its guard:

1. `clear-sky.test.tsx`: the WAAPI mock returned every animation wherever it ran. It now answers as the browser does
   (an element's own, its subtree's only with `subtree`), and the test checks that a second rise cancels only the first
   rise's two animations, never the horizon's own arrival.
2. `feed.test.tsx`: the first answer is now one that arrives while the feed is mounted (it was mounted already answered),
   and a later clear answer with fresh rows doesn't rise again.
3. `feed.test.tsx`: jsdom's empty rectangles meant `inPane` always took its fallback. A new test gives the pane and the
   horizon real rectangles: inside the pane it rises; drawn below it (overscan), or with the window hidden, it doesn't.
