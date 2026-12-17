# 480. Seamless Calendar event details

## Request

> when changing from seeing one event details to other, it flashes the sidebar instead of just hot swapping, i think we also may need an animation there.
>
> use $emil-design-eng to determine otherplaces in hte calendar that need better transitions

## What exists

Plan 475's shared editor closes the active session before reading a replacement. The surface derives column count, compact sidebar and Day agenda visibility from that session. A slow read makes the intermediate layout visible. Plan 479's context menu, new events and drag edits share that handoff. Plan 460 provides input modality and the app's capped motion tokens.

## Design and motion review

| Before | After | Why |
| --- | --- | --- |
| The editor closes, the layout changes twice and a second event opens | Keep the old editor and selection until a successful swap. Key only the form to reset local fields and scroll | Prevent the flash and protect unsaved work |
| New details appear abruptly | Brief partial opacity transition on pointer entry, with a small horizontal offset on first open only | Reveal the changed content while leaving the header and pane stationary |
| Hover tint and the resize handle pop on and off | Fast interruptible opacity transitions on pointer hover | Ease changes as the pointer travels over events |
| The range and event grid update during navigation and dragging | Keep navigation, dragging, keyboard actions and direct manipulation immediate | Text and time positions must track repeated input |
| Menus and popovers already use their anchor and the motion settings | Keep the shared primitives | Avoid a second layer of movement |

Save the previous editor using the existing rules, keep it for failures and questions, and discard stale responses after later input, close or a newer request. Reuse the same handoff for direct opens and menu actions. No new timers, layout animation, screenshots used as layers, change to calendar sync, or mobile-specific UI. Respect Motion Off, reduced motion and the 100 ms cap.

## Checks

Delay event reads, exercise rapid choices, close during load, failed saves, edits during a swap and recurrence questions. Check the same inspector and grid stay mounted with no sidebar frame in compact and wide windows, including Day, keyboard and menu paths. Verify motion with animation sampling, keyboard and reduced motion, and inspect light and dark screenshots. Run affected unit tests, Calendar end-to-end checks, lint, typechecks and UI rating.

## Revisions after the Codex review

Separate saving from closing and guard all pending replacements with the same counter. Keep menu revalidation intact. Cancel the pending swap on renewed interaction inside the inspector, including uncommitted time input. Capture input modality at the start of the request, separately from whether the title should receive focus. Test equal-time events and drag feedback.

## Code review and verification

The initial regression tests reproduced six failures with the old editor. The review then found that finishing a drag save or delete could cancel a later switch, a refresh could clear the previous selection even when the requested event remained, and a delayed first click could land in a different week. A pending switch now defers automatic cleanup until the replacement succeeds or fails. It checks the requested occurrence against navigation and refreshed ranges. Returning to Calendar with the keyboard also skips the pointer entry motion of a restored inspector. Each review case failed in a regression test before the fix.

351 focused tests passed, including the phone's shared editor checks. All 11 Calendar and mail integration checks passed. The delayed-read and motion scenario also passed in all six browser projects. It checks the original grid and inspector nodes, pointer transitions on the form and hover affordances, keyboard switching and return from Mail, reduced motion and Motion Off. Inspected Day in light and dark with two simultaneous events. Web, client and i18n typechecks and lint passed.

## Calendar rating

The full Calendar rating ran on e5c4750a1 before the review fixes. All five Codex reports completed. The gate failed with 305 scores below 9 and five missing Claude reports due to its weekly limit. Feedback included the size of short events' resize targets and a change in selection styling when a new draft saves. These remain separate from switching between events. None of the reports identified a sidebar flash.
