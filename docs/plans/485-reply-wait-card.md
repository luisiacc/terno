# Plan 485 — Show reply waits a day before they’re due

## Request (verbatim)

> as soon as i wrote a message tosomeone i got this [Image: CleanShot 2026-12-17 at 10.17.09@2x.jpg; ref=image_7e78d00b-969a-49d0-9a3d-12f4d162ac08] , that should not show immediatly, it should show a bit closer to the date that is set, like 1 day earlier, not right away as i sent a message to them

## What exists

Plan 142 tracks an unanswered message immediately. In the shared desktop and web reader, useFollowupCards gives every active wait to the card, the header count (plan 296) and the first-use tip. The separate Follow-ups list (plan 350) includes upcoming waits and relies on the reader for their actions.

## Design

In ordinary conversations, show an open awaiting row from the same local time one calendar day before dueAt, inclusive. Use calendar arithmetic as followupDue does. Due rows, either person's promises and the explicit Follow-ups view keep their existing behavior. Filter before the count and tip. Later moves the threshold with dueAt. A reply removes the wait as usual. Keep the rating capture's fresh wait accessible by opening it in Follow-ups.

## Tests and performance

Cover the boundary, a new date, cancellation, mixed rows and early access. Inspect the reader in light and dark. Only an open conversation with a hidden wait needs a one-shot wake at the nearest threshold. Recheck on return, clean up on changes and guard long delays. No polling, backend changes or extra reads.

## Out of scope

Changing tracking, notices, due dates, the list, onboarding samples or the separate native phone reader.

## Revisions after the Codex review

Keep the wake in the reader hook even when the cards are collapsed. Use the same filtered rows for the tip and count, and let the reply tip appear only beside a visible card so it can't scroll a draft away. Test successive thresholds, rescheduling and cancellation with a controlled clock. Verify the early wait through the command palette, also the rating capture's route when More is closed.
