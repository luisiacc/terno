# Plan 450: What matters on the phone, the when as a footnote

## The request

> i want to improve this screen here, i think the time is taking too much space, and maybe the text is too big, but i don't want to decrease it too much, i want to see 5 proposals from fable, neon and astra

Fifteen proposals were drawn on one template (same rows, Atelier light and dark). The owner picked:

> lets do fable 1, with maybe the text being 2 or 3px smaller

Fable 1 ("Footnote"): the when always sits under the sentence as a small line in its tone, so the sentence has the row's full width and every row has the same shape.

## What exists

- `apps/mobile/src/ui/feed-row.tsx`: the row (plan 375 §4). The sentence is 17/22 medium. The when is 15/22 and sits beside the sentence when it has 12 characters or fewer (`whenBeside`, `ui/row-layout.ts`), otherwise under it. A beside when ("since Dec 10") takes about 80 px, so a sentence wraps early and its two-line clamp cuts it ("Van los datos, Luis: Finca / La Ventana, 1,450 m,…").
- The same row draws Earlier's faded lines, the newsletters' row (`DigestItem`, sharing `styles.sentence`) and the onboarding reel's stills (`FeedItemStill`, `matters-reel.tsx`).
- The screen's lead ("1 missed and 1 to do today. 3 waiting on you.") is 17/22 medium in `(matters)/index.tsx`.
- `whenBeside` is also used by the person card's rows (`screens/person.tsx`); that screen isn't part of this request and keeps it.

## Design

- **The when always goes under the sentence.** It's 13/18 with 2 px above it, in its tone as today: missed in red and medium, today in the read ink and medium, the rest quiet. It keeps `tabular-nums`. The row's face stays centred on the words and the when together.
- **The sentence is 15/20**, medium, with -0.23 tracking (iOS's subheadline), 2 px under today's 17. It stays at two lines at most and now gets the full width (about 301 px on a 393 pt phone).
- **The lead and the newsletters' row follow at 15/20**, so the screen keeps one text size. Earlier's lines take the same shape (when under, faded).
- Row padding stays at 14 (the owner prefers airy rows). The face stays at 40.
- Nothing in `packages/client` changes: the when's words and tones are the same.

## Tests

- `feed-row.tsx` is drawn by React Native styles and has no logic left to test: `whenBeside` leaves it, and its test stays with the person card that still uses it. The row's text (`row-text.test.ts`) doesn't change.
- Typecheck and lint for apps/mobile, plus `row-text.test.ts` and `row-layout.test.ts`.
- **The simulator** (Release build, light and dark): the five kinds of row (missed, today, waiting, a long when, Earlier) and the newsletters row, aligned with the lead's left edge, nothing clipped.

## Performance

Style constants only. Rows stay the same in number and no less dense than before.

## Out of scope

- The person card's rows (`screens/person.tsx`), which keep their beside-or-under rule.
- The desktop's What matters.
