# 495 · Swipe back from Ask to the Inbox on iPhone

## Request (verbatim)

> going back with the swipe should go to the inbox

The screenshot shows the empty Ask tab on iPhone.

## What exists

Ask is the root of a native tab with its own stack (plans 431 and 438). History, people and sources have the system Back gesture. The root has nothing to pop. Tapping Ask again clears the conversation. Mail has its own stack with the Inbox at `/mail` and separate lists under the Inbox pills (plan 419). It may still have a search or mailbox over it.

## Design

On the iOS Ask root, recognize a one-finger rightward swipe starting in the leading 24 points already reserved for Back by the phone's rows. Use Gesture Handler's pan on the page, including the empty and unavailable states. Yield to vertical scrolling and ignore short, reversed and cancelled gestures. Commit a deliberate pull or quick flick on release, only if the root is still in front.

Dismiss the keyboard, give Back feedback (plan 437) and use Expo Router's `dismissTo("/mail")` to select Mail and return to its existing root, including when another page was open there. Show the Inbox pill in the selected account or Space and preserve the list's place. Keep Ask mounted with its chat and unsent question intact. Use the native tab change with no extra animation.

## Tests and performance

Exercise accepted and rejected swipes, focus, routing and the Inbox selection. Check the sample mailbox on an iPhone simulator in light and dark, including returning to Ask, swiping out of history and returning with a page open in Mail. Run focused mobile tests, typecheck and lint. The recognizer lives only on Ask. No React state changes or JS calls per movement, new data reads or timers.

## Out of scope

Android system Back, gestures on other tabs, nested screen navigation, tab taps, chat actions and desktop or web changes.

## Revisions after the Codex review

- Keep the detector mounted on iOS with focus controlling recognition. Recheck focus on the JS thread before dismissing the keyboard, giving one Back haptic and routing. Only focus the question field while Ask is visible.
- Start after 8 points right, fail at 8 left or 10 vertically before activation. iOS resets translation on activation. From there require 90 points, or at least 28 at 500 points per second. Reject vertical finishes, a flick back, cancellation and additional touches.
- Use Mail's existing explicit Inbox selection. When the scope stays the same, keep every visited pill mounted on selection so its scroll position survives. A change of scope still drops the previous lists.
- Check the native tab switch with Mail unvisited and with a page over a scrolled Inbox. Expo Router 58 propagates the pop into Mail's stack. Check for another page appearing during the switch and for native Back returning only to Ask from a screen pushed over it.

## Code review and verification

The read-only Codex review of `5ad761b5c..cf5726166` found four issues. All four regression tests failed before their fixes.

1. A diagonal start could take the drag from scrolling. Activation now uses the rows' 14-point horizontal threshold, beyond the 10-point vertical limit.
2. iOS applies gesture hit slop to each touch, hiding a second finger outside the edge. The gesture now checks the first touch's position and rejects additional touches anywhere on the page.
3. A recording showed Search sliding over the Inbox during the tab change. iOS uses the departing screen's animation, so Mail disables stack animations while its tab is hidden. A second recording showed the Inbox in place throughout the switch, without Search.
4. Reapplying the account choice could clear a selection made in the other mailbox. Back now requests the Inbox pill without writing the account. An explicit notification target still sets its account.

Reproduced the original failure on an iPhone 17 Pro Max simulator running iOS 26.1. Used a separately installed copy of the simulator release app with the rebuilt JS bundle and sample mail. Checked light and dark screenshots, swipes with the keyboard up and down, an unvisited Mail tab, Search over Mail, saved Inbox and Newsletters scroll positions, an unsent question and follow-up, and native Back from history and a source. Short, vertical and off-edge drags stayed on Ask. Removed the test app and restored the simulator appearance.

The 108 focused tests in 12 files, mobile typecheck and lint passed. Early checks caught unrelated dictation edits in progress and passed on rerun. The desktop rating suite has no iPhone screens.
