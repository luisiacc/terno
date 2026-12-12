# Draft rewrite menu

> lets remove this line, and add those items as just a menu in the 3 dots button

Plan 414 opens a second row with Shorter, Warmer and Regenerate. Use the shared dropdown anchored to More changes for these same commands, keeping focus handling, Undo, the prompt and Fill again. Delete custom expansion, focus and scrolling logic. No extra work when closed. No data or AI behavior changes.

Check keyboard navigation and dismissal, stable layout, both themes, language, narrow panes and the existing guarded rewrite tests.

## Revisions after the Codex review

Align the popup to the end of the trigger and size to translated labels. The confirmation strip remounts with its own key, closing the portal. Escape returns to the trigger and a selection respects the next editor or confirmation focus.

## Code review and verification

Reproduced both review findings. Backspace could act on the mailbox before the menu highlighted an item. Selecting Shorter could also leave the editor unfocused during the request. Mark the menu open for mailbox shortcuts until close or unmount, identify the portal as part of this AI row, and let the menu finish the click before starting the rewrite. Added checks for Backspace and focus during generation.

13 targeted browser checks passed across designs, including the composer axe sweeps. Inspected light and dark screenshots at 1100 and 1440 pixels. Lint and typecheck passed. The AI stub rating stopped at the follow-up Nudge capture again, leaving the gate incomplete.
