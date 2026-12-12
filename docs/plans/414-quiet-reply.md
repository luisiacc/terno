# Quiet reply

> lets go with your recomendation, also lets keep our ux for deleting a contact from the cc, in here it looks like it removes with  a click, but on the current you have to click.
>
> lets make sure to keep our ux good things we have so make sure to take note of those first and not lose thos equick wins.
>
> i do not like that 'pin' is inside the 3 dots menu, so remove that 3 dots menu and put the things that were there before minux the 'save and close 'button, that one can be removed

## Keep first

Plan 411 already has the important interactions. RecipientInput selects a chip on pointer down, reveals its own remove control, supports keyboard deletion, editing, multi-select, paste, suggestions and invalid addresses. Clearing a whole Cc/Bcc row offers Undo. Preserve those, sender choice and locks, visible identity for ambiguous accounts, revealable fields, error notes, quote and attachments. Keep the real split Send and clock, sticky actions, link, signature, formatting, pin/unpin, discard confirmation, escape to save and collapse, autosave feedback, restore and focus. Keep AI details, warnings, exact Undo, rewrite, Stop, fill and replacement guards reachable.

## Change

Use study 02 in docs/designs/draft-states.html for visual hierarchy across new, inline and pinned composers. Quiet the field labels and AI bar. Move attribution out of its separate row into the AI controls. Keep the AI changes menu separate from the footer. Remove only Save and close from the existing direct toolbar. Correct the study's destructive first click too.

## Verification and scope

Test chip selection then removal, Escape, toolbar visibility, spacing, AI controls and draft recovery in composer specs. Inspect narrow and wide light and dark views, run lint, typecheck, focused unit and browser tests and ratings. No change to storage, network, providers, sends or recipient state machines. No polling, new subscriptions or document scans.

## Revisions after the Codex review

Keep ordinary replies switchable and follow-ups fixed. Show the full sender in the menu and disambiguate duplicate display names. Keep direct Link and Signature as space permits and Unpin on the pinned header. Recovery still owns its draft. Escape keeps its ordering (clear the prompt or stop generation before closing, step out of a pinned draft). Offer Save and close in the command palette so a running AI draft can still be put away without stopping. Keep its independent close callback. Use the sparkle as the AI detail trigger, including fills and confirmations, outside the inert commands. Keep progress by Send. Test Cc separately, use a real footer geometry anchor and verify translated controls.

## What the code reviews changed

- Show the actual sending email when names collide (ignoring case and spacing) or look like addresses. Keep the account name and address together when an attachment locks the menu. Test the locked trigger and both collapsed and expanded reply identities.
- Give recipient values and validation one column. Verify alignment across To, Cc and Bcc. The standalone comparison returns focus to the originating panel after selecting or removing a chip.
- Keep AI details on the sparkle during confirmation, keep Undo beside the prompt, and use quick changes for Regenerate. The command palette can put a streaming draft away. Escape still stops a run.
- The last format icon was cut off by 13 px in the new-message capture. Measure the spacing between groups, reserve one icon button for More and use consistent separator widths across displays. Verify the full bar fits, including the 574 px case where Font still fits.
- The pinned test sometimes started at the end after a paste. Place the caret in the first paragraph after parsing and verify it is visible before starting the long fill. Scope the large draft readiness check to the app shell because Send also becomes ready.

## Verification

Inspected light and dark demo captures, including English and Spanish with Cc selected, Bcc and formatting. Typecheck, lint and 587 focused unit checks passed. The broad draft run passed 127 checks, skipped three optional captures and hit the ambiguous readiness selector. After correcting it the affected test passed three times. All 19 final targeted browser checks passed, including composer accessibility in four variants. The draft command palette flow passed. Two unrelated Search mail selection failures also reproduced on unchanged main. The stub AI round captured its composer but failed waiting for the separate demo follow-up Nudge.

All five targeted composer performance tests passed. The everyday rating round on 5ccbea53b produced all ten reports, below the required 9. Reply drafts scored 7–7.5 and new messages 6.5–7.5. That build preceded the sender, alignment and format-width fixes. The final revision has no passing visual gate.
