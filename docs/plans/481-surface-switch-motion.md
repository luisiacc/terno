# 481. Sliding Mail and Calendar switch

## Request

> make the switch there be animated

The arrow points at plan 477's Mail and Calendar title bar control. The Mail switch stays mounted in an inert tree under Calendar. The Calendar switch mounts in either its sidebar or its compact toolbar. A transition on a single button cannot cross those trees.

## Design

Use the existing ToggleGroup and keep its two hit areas, accessible names and focus behavior. On a pointer choice pass the visible pill's position within the track to the incoming control for one render. Before paint, slide the selected fill, icon and label together to their resting position using a transform, the app's easing and motion setting (100 ms maximum). Keep the text on its contrast pair and the buttons clickable throughout. Measure relative to each track for the narrow Spanish sidebar, compact toolbar and a quick reversal in mid-flight. No animation for shortcuts, keyboard activation, initial display, resizing, unrelated navigation, reduced motion or Motion Off. No page animation, layout animation, new controls, copy, persistent data or idle work.

## Verification

Check the switch in both directions, a fast reversal, compact toolbar, keyboard and motion settings. Exercise the existing narrow label, window-button alignment, focus and tooltip tests. Inspect light and dark screenshots. Run affected tests, web typecheck, lint and the Calendar rating.

## Revisions after the Codex review

Use the ToggleGroup's click detail to distinguish pointer input. Ignore its empty selection. The covered Mail tree must never consume Calendar's incoming animation. Disable inherited button color transitions and translate only the non-interactive pill. Reuse motionNow and motionToken. Pause the slide during a browser test so the direction reversal is deterministic.

## Revisions after the code review

Reproduced and fixed two edge cases. A failed Calendar mount left an unused starting position that animated a later keyboard retry. The handoff now expires after the switch commit. A change to reduced motion while the pill was moving left the script animation running. It now listens only during playback and cancels on a motion override.

The reversal check now clicks while the moving pill still covers the other button's center. The animation probe survives reload for Motion Off, and the narrow Spanish check measures the icon and label inside the pill in both fonts. All 18 Calendar, add-from-mail and Spaces browser checks passed, including both switch tests across six browser projects. The 365 focused unit tests, typechecks and lint passed. Inspected the moving and resting switch in light and dark, including the compact inspector toolbar.

## Calendar rating

The Calendar rating ran on 81e010fad before the review fixes. All five Codex reports completed. The gate missed its target with 310 scores under 9 and five Claude reports missing due to the weekly limit. The macOS and Relief reports again found the switch's selected color prominent compared with the view selector. Kept plan 477's existing contrast and label for this motion change.
