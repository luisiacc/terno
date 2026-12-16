# Plan 482: People and the two recordings on stages (the site)

## The request

After plan 479 put “What matters” on a stage, I listed the other pictures that could take the treatment: People first
(the same whole window at about 9 px), then the Replies and Ask recordings (near reading size, but bare white cards on
a white page). The owner:

> ok do those 3

## What exists

- **People** (“Every conversation. In context.”, `#people`, a `horizon-wide` part): `AppWindow` with `ai-people`, the
  whole 1280 × 800 window (sidebar, People list, Isabella's page) at 940 px, text at about 9 px. Lumen (a preview) shows
  it the same way; Midnight shows it wide in its Pro section (`PRO_PEOPLE`), and the Lumen switch e2e uses it.
- `ai-people` is a real-model picture (`shots:ai`, plan 388): the owner's rule is that every AI picture comes from Pro's
  real routing and nothing in it is edited by hand. Its raw capture isn't kept (the folder's is an older run), so a
  sharper split needs a new run.
- **Replies** and **Ask** (`horizon-story` parts): `Recording`, the final frame (`demo-draft`, 660 × 596; `demo-ask`,
  680 × 440) in `.letter-detail` (12 px radius, the page's shadow) with the player over it, at 603 px in the story's
  52 fr column, and Transcript and Replay under it. Letter only.
- Plan 479's `ShotStage` and `STAGE` (one composition), the sky and shadows in `styles.css`.

## Design

**One geometry per stage.** `STAGE` becomes `STAGES` (`wm`, `people`), each in px of a 1160 px stage, drawn in cqw
under `[data-stage="<name>"]`; `ShotStage` takes `stage`. The shared look (sky, ring, shadows, the dark rule, the phone
rule) stays on `.shot-stage`.

**People.** The same idea as “What matters”: the People list behind (its rows, Isabella's selected), her page in front,
larger than the app's size, lifted over the list's right part, so the picture reads as “the list, and one person's page
from it”. Phone: the page alone. Both layers from a new 3× split in `shots:ai` (below). Letter and Lumen; Midnight keeps
`ai-people` (and so does the Lumen switch test's subject, which moves to the new front).

**The recordings.** A stage with one picture (`SoloStage`, `data-stage="solo"`): the recording's card on the same sky,
36 px of sky around it (the phone rule's padding on a phone), a shadow that ends inside the sky. To keep the card the
size it is now inside the sky, the story column widens for these parts (40 fr / 56 fr and a 4.5 % gap from 901 px; the
text column stays wide enough for each title on its lines). Transcript and Replay stay under the stage; the player
sits over the card as before.

**The People capture.** `shots:ai` opens a second window on the same app at 3× (its own clock, the same backend) once
the person is picked, opens the same person by key, and takes, light then dark, `people-list` (the list's painted pane
to the window's foot) and `people-page` (the page from its header to “All conversations”, 40 px around, the pane's
width). They go in `.shots-raw-ai/x3/` and are encoded at 3× on their own; `people.json` records the picked row's
place, so the stage can be checked to show it. Only from a page at the bar (no earlier pair to keep).
`--only=people-list,people-page` runs every state (they build on each other) but writes only these.

## Tests

- `render.test.ts`: every stage in `STAGES` is drawn in styles.css by its own numbers; People's stage like
  “What matters”' (layers, alts, 3×, files' widths, sizes, back before front, the front ends above the foot, the picked
  row above the foot); the recordings sit in a solo stage with their player inside the front and their caption after.
- `e2e/site.spec.ts`: People's stage on a desk (geometry, the back not clickable) and on a phone (the list never
  fetched); the recordings' card keeps its size on a desk and fits the stage; the phone checks (every picture whole, no
  cuts) and the switch test cover the new pictures.
- Visual: 1440, 1024, 800, 390 and 320 px, light and the dark preview, looked at.

## Performance

People: two lazy images in place of one 1280 × 800 window, the list not fetched on a phone. The recordings: no new
image; the column's `sizes` follow the new width.

## Out of scope

Midnight's sections, the blog's pictures, re-recording the recordings.

## Revisions after the Codex review (of the plan)

1. The People capture's measuring code had named helpers inside `page.evaluate`, which tsx wraps in `__name` (absent in
   the page): the first run would have died at People after twenty minutes of models. Stopped, and rewritten with plain
   loops.
2. People's stage sat in `.horizon-art`, capped at 940 px: the cap lifts for an art holding a stage, asserted equal to
   the follow-ups' panel in e2e.
3. The recordings shrank (574 px against 603): the column is 38 fr / 58 fr with a 4.5 % gap and the sky 5 % of the stage
   (`padding: 5%`, `SOLO_PAD`), so the card is 603 px at 1440 again (and 412 at 901, as before); asserted.
4. `--only` with one layer could pair a new page with an older list: the two are one capture, taken and encoded together.
5. A run that didn't take the stage could republish an older pair from the raw folder: encoded only when this run took it,
   and a run that asked for it and didn't take it fails.
6. The generic pick (the most different asks among the first eight) needn't be Isabella, and the alt names her: the
   stage opens her by her key and checks her name.
7. The bar was checked on the 2× page: rechecked on the 3× window, her asks two or more, all different, and the same
   words in light and dark, or nothing is taken.
8. "All conversations" could fall below the window: a longer page gets a taller window, and the crop must lie inside
   the pane and the window.
9. Her row's place is checked in the capture against `STAGES.people` (above the foot, her name clear of the page in
   front), in both modes, as `shots:stage` checks the Inbox's three rows.
10. Lumen's People sits in `px-6` on a phone, not `px-4`: its phone slot is `calc(100vw - 4.5rem)`.
11. The switch e2e: People's front in the calm designs (Midnight keeps `ai-people`), the back found from the switched
    shot's own stage, other stages unchanged; the Lumen lightbox expects `people-page-dark@3x`; the render test's
    "no 3× file" example moves to `ai-promise`, and the AI-placement check includes `people-*`.
12. e2e checks the player lies exactly over the card, and the card inside the sky, at 1440, 1024, 640 and 390 px.

## What was built

- **People:** `STAGES.people`, 1160 × 860: the list at 0.98 (382 px) top left, Isabella's page at 700 px (1.09× the
  app's size) from the right edge, 92 px down, just over the list's right edge (every name and date in the list stays
  clear). Her page is near square (644 × 661), so the stage is taller than “What matters”' and the list ends on it rather
  than running off. The real run (`--only=people-list,people-page`, 310 requests, US$0.08 by the app's usage book) gave
  her three asks, open for 11 days, first in the list.
- **Recordings:** 38 fr / 58 fr, a 4.5 % gap, the sky 5 % of the stage: the card is 603 px at 1440 as before.
- Letter's and Lumen's `AppWindow` went with their last use (and Lumen's hero-window shadow tokens).

## What the Codex code review changed

1. The capture checked her page fit the window, not the stage: it now checks the page ends 24 px above the stage's foot.
2. The alts named her asks, their age and her place in the list, which another run can change: they now say only what
   every capture keeps (her asks, a line each with their age; her three conversations, by subject, which the capture
   checks), and so the Spanish one no longer misstates the payment.
3. e2e compares the player's whole box with the card's and checks it paints over the picture.
4. e2e checks a phone's front exactly 12 px in from each side of its stage, in Letter and Lumen.
5. The switch test snapshots every other stage's layers (fronts, backs, the recordings'), not just the backs.

Also: the picture-slot e2e counted a recording's film aborted by the next page load as a failed picture (a flake seen
in both rounds); aborted `.mp4` requests no longer count.

## Tests

- `render.test.ts`: 186 pass; the 4 failures are HEAD's (theme counts after the Christmas themes).
- Site e2e: 103 pass; the 9 failures at 320 px (scrollWidth 337) are HEAD's; the picture-slot test passed 8 of 8 after
  the change above. The suite's own web server loops on a 301 since 4d108c754 (the Worker sends plain http on terno.app
  to https; under `wrangler dev` the request carries terno.app's host and the redirect comes back to the local address):
  run here with `--local-upstream 127.0.0.1:<port>` added in a local copy of the config, not committed.
- Looked at: Letter 1440, 1024, 800, 390; the dark preview; Lumen.

## Deploying (2026-12-16)

The deploy runs the site's unit tests first, and four had failed since plan 465: they counted every palette in core
(26 with First Snow and Glass Bauble) against the site's 24 and its gallery. The site counts and shows the palettes as
setup lists them (the owner, plan 465: a new user meets the Christmas palettes through the December card, never as a
pick), so the tests now count core's palettes less `CHRISTMAS_THEMES`; the copy and gallery stay as they are.
