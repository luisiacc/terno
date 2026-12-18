# 493. Hold to create a 15-minute event

## Request

> i can't create 15min events because it just stays waiting for me to drag, there has to be like a delay where if 2s pass, it recognizes that it wants a 15min event

## Design

Day and Week share TimeGrid. The pointer-down preview selects a quarter hour, but releasing within four pixels is a click and discards it. On an empty slot, keep that preview and open its normal unsaved, title-focused 15-minute draft after two seconds with the pointer still down. Consume the release. Start at the quarter-hour boundary under the original press. Allow small pointer jitter. A normal drag still sets its own duration immediately. Quick clicks, double clicks, event hit areas and moving or resizing events keep their behavior.

Cancel a pending hold on drag, release, lost capture, pointer cancellation, Escape, window blur, navigation or unmount. Use one temporary timeout only during a qualifying press. No automatic save, background polling, storage changes or changes to other views.

## Verification

Exercise the real grid with the browser clock, including early release, motion, opening before release, duration, focus, cancellation and a longer drag. Inspect both themes and run affected calendar checks, web type checking and lint.

## Revisions after the Codex review

Only arm on empty primary presses. Exclude macOS control-click and extended hit areas around short events. Ignore jitter on both axes and latch movement past four pixels. Track the pointer that started the gesture, cancel the preview as well as the timer on interruption, and test title focus after release. Use the normal editor handoff so existing drafts and scope decisions stay guarded.

## Revisions after the code review

A pressed event can disappear during a refresh. Listen for capture loss on the document during an active gesture, including when the target has disappeared. Ignore secondary touch pointers and suppress the double-click that can follow a held second click. Keep an ordinary double-click available for the next press.

The original build never focused a title on a stationary press. The first revision reproduced the capture-loss problem. The browser test now checks both views, a quick release, small movement across a boundary, lost capture, secondary touch, the second click, Escape, navigation, longer drags and saving the chosen duration.

## Verification

All 53 Calendar browser checks passed across six designs. Lint, web type checking and 104 targeted unit tests passed. Inspected light and dark screenshots of the 10:15–10:30 draft and preview. The broader Calendar rating gate on 9c70234fd recorded 313 scores below 9 and five missing Claude reports due to the weekly quota.

## Follow-up during plan 494

Two full Calendar runs opened a 10:15–10:30 draft after the document reported lost capture. The existing test advances the clock immediately after the interruption. React can defer cleanup of the previous gesture until after the deadline. Clear the existing timeout in the cancellation handler too, keeping the same cleanup on render and unmount. Verify repeated capture loss in the browser test and rerun the Calendar suite.

The capture-loss check passed nine repeated runs with immediate cancellation. Code review found no further issues.
