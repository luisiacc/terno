# Horizon drafting example

> for the drafting section 'Half of email is staring at a blank reply.' i think we need a small animation or small gif that shows how you say something like 'thank him and tell him we remember the detail he said last week' and then it does it and it crafts a message greeting them and with some content that wouldbe what was said last week

Plans 398 and 133. Replace Horizon’s static reply shot with a localized HTML illustration showing Theo’s note from last week in the same thread, a short instruction typed into the draft prompt, then a greeting and a reply that uses the specific detail. Leave the draft unsent. Keep Lumen and Midnight intact. No model call, app changes or extra media.

Reveal words once when in view in under five seconds, with optional replay. Reserve space and expose the complete text for screen readers, reduced motion and no script. Test both languages, sequence, replay, reduced motion and mobile layout. Inspect both themes, run site tests, lint and typecheck.

## Revisions after the Codex review

Swap only the Letter slot, update shared picture assertions, show Enter between prompt and draft, and start only in a visible tab with the example in view. Hide replay without script or with reduced motion. Check the static version separately.

## Code review and verification

Review and a failing 320 × 200 browser test confirmed that 45% of the entire thread might never fit in a short window. Observe the smaller instruction area instead. All three drafting scenarios passed after the fix. The 14 related layout and accessibility scenarios, 191 site unit tests, build, typecheck and lint passed. Inspected desktop and phone layouts in light and dark, including Spanish at 320 px.
