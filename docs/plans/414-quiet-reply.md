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
