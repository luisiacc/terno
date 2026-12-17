# 485. Keep a dropped event in place

## Request

> moving an event, flashes the event quickly after i end the drag, from the position where it was before, this should not happen ever, it should end the drag and drop over, no flashes

## Existing behavior

Plans 475, 480 and 483 keep the saved range on screen during reads. Day and Week clear the drag preview on pointer release. The event read, save and range refresh come later, so the grid can paint the original block again. A closed inspector can also briefly open while a drag saves.

## Design

On a changed, writable move or resize, immediately project the dropped interval onto the matching occurrence in the normal layout. Keep the authoritative range intact. Track pending changes by occurrence and operation so stale reads or the completion of a superseded request cannot restore the old placement. Hand off to the first accepted range read started after a successful save. Preserve an already open editor. Keep a drag from opening a transient details card, but show decisions and errors. Keep the projection during a recurring scope choice and roll it back on cancellation or failure. Preserve Undo and existing access and scope checks.

## Tests, performance and scope

Delay reads and saves in the browser. Observe every frame after pointer release, including the refresh. Cover resizing, recurring choices, cancellation, stale reads, failure and Undo. Verify screenshots in both themes and run affected unit and browser tests, lint and typechecks. No animation, timers, extra requests, storage changes or new mobile gestures. Use the existing layout and avoid extra work when idle or during pointer motion.

## Revisions after the Codex review

Track each projection in the engine with its own completion handle. Keep the latest source range for rollback. A committed projection expires with the next accepted read started after the save, including a superseding read or Undo. Match existing occurrences only, so the new identity of a detached occurrence or a shifted series replaces the old block. Keep the same operation through a scope question. Release it on every rejected switch, cancellation or failure. Distinguish an editor opened only for saving from one the user opened. Exercise rapid drops, early range results and the position during a delayed save.

## Revisions after the code review

- Ignore the Delete shortcut during an unselected background save. The original focused button can disappear on a cross-day move.
- Match a single appointment by event ID across a time change. A second resize made before the first move saves survives the replacement of its time-based key. Recurring siblings still match by occurrence key.
- Cancel an abandoned projection as soon as its read is superseded. A late response from a first drop cannot bring it back over a saved second drop.
- Keep the recurring projection once the user has submitted the scope choice. Escape while the write is pending cannot undo that decision. An early range containing the new series time already has the intended placement, even if a preceding sibling inherited the old key.
- Keep the details card in read mode during a drop. A recurring decision shows the updated time alongside the scope buttons. A failed save restores the previous block and opens the draft for correction.

## Verification

The original Week behavior reproduced on the first frame after release, one column and 48 pixels away from the intended position. The browser test holds the event read, save and range response independently and samples every animation frame through the next refreshed range. It checks Undo, then resizes a weekly occurrence in Day and cancels the scope question. Inspected light and dark captures of both stages. The regression passed in all six styles. All five review findings have focused regression tests. All 123 targeted unit tests, the shared client, web and mobile typechecks, and repository lint passed.

All 33 Calendar browser tests passed on the final code. The broader Calendar rating started on 7256fea99 before the follow-up fixes. The gate failed on the available reports. Four styles scored 6.5–7.5 overall, including feedback on short resize targets and narrow Week text. Claude's quota blocked its five reports. The Lumen rating was still running at handoff, with a gate rerun scheduled by the same command when it finishes.
