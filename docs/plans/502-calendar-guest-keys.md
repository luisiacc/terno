# 502. Optional guest keyboard focus

> lets fix that issue and run the calendar test team again
>
> and add audio for the video please and divide in sextions with whats what, its confusing

Plan 500 protects keys inside the optional guest popup. Pressing M while opening it can still switch Week to Month before focus reaches a checkbox. Reproduce the handoff in the existing scheduling scenario, guard the opening trigger and keep the popup’s own keyboard handling. Verify Escape, native selection and normal shortcuts once closed. Keep the change local, with no idle work, new timers, copy or layout changes.

Run Calendar e2e, typecheck and lint. Reuse plan 501’s team on the fixed checkout. Deliver a separate narrated, chaptered video with synthetic data and labelled provider simulations. No deployment, real sends, live accounts or implementation of unrelated study feedback.

## Revisions after the Codex review

Test M directly on the expanded trigger before the checkbox gets focus. Verify Week remains selected, Space can change attendance, Escape restores focus and the shortcut works again after dismissal. Keep the guard local to the open picker. The existing control marker alone does not prevent character shortcuts.
