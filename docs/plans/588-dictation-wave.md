# Plan 588: while you dictate, a sound wave, Discard and Done

- **Builds on:** plan 587 (dictation in a draft and in Ask), 494 (the phone's wave).

## The request

> we need to improve the ux when i click the microphone, a soundwave like claude or chatgpt do, current one is not intuitive

## What exists

Pressed, the microphone keeps its place among the tools and a faint disc grows behind its 16 px glyph. Nothing says it's hearing you, that the same icon now stops it, or that what was said can be thrown away. `subscribeLevel` already gives the loudness of each captured frame.

## Design

The row changes while someone dictates, as in ChatGPT and Claude: the tools give their place to a **sound wave** with **Discard (×)** and **Done (✓)** at its end. What is ours stays: the words show where they will go as they're heard.

- **In a draft** (new, inline, pinned): `[Send] ▁▃▅▇▅▃▁▂▅ × ✓`. Send stays (it waits for the last words). The other tools, the pin and the bin are hidden, not unmounted: an open format bar or a menu's state is as it was.
- **In Ask**: `words…  ▁▃▅▇▅▃ × ✓` at the field's end, in place of the microphone and of the page's own back and ×, so there aren't two × side by side (an answer's header keeps its own: Ask can always be closed). The keys' line says what Return and Esc do now.
- **The wave** is one canvas: a rounded bar per captured frame, the newest at the right, moving left; a dot for silence, so a flat row of dots is "it's on and hears nothing". It shows at once on the press, before the microphone is open. While the last words come it stands still, dimmed, and ✓ is a spinner.
- **Done** and Esc end it and keep the words, as before. **Discard** takes out what this dictation wrote and only that: phrases in a draft go as one undo step (⌘Z brings them back), what a phrase replaced returns, and a phrase changed by hand since is the person's and stays. In Ask the field is as it was.
- A double-click on ✓ or × ends dictation and nothing else: its second click would land on the bin or Ask's ×, which come back under it.
- Focus is in the text throughout. Pressed from the keyboard, the buttons give it back.

## Performance

Drawn from the frames, never through React; an animation frame is asked for only while a bar slides to its place (64 ms), so silence or a hidden window draws nothing. With motion reduced or off, the wave steps without sliding.

## Tests

Unit: bar heights, discarding in the editor (phrases, a replaced selection, a changed phrase, undo) and in a field. E2E (`dictation.spec`): the wave draws a voice, Discard and Done in both places, the double-click, focus, axe in both modes. The packaged smoke stops with ✓.

## Out of scope

The phone (it has its wave), a timer, choosing a microphone.

## Revisions after the Codex review (of this plan)

The wave subscribes again once listening; Discard is its own ending (never the flush or the drop others use) and works while Send or Return waits; every phrase keeps its place and its way back; one made bold counts as changed; Ask's field returns whole, selection and direction; the buttons keep Enter and Space from the palette; a draft that couldn't be saved says so during dictation (`data-urgent`); a row of dots draws nothing.

## What the code review changed (Codex)

1. A word written on to after a phrase ("report" + "s") keeps the phrase: Discard left the "s".
2. The second press of a double-click on ✓ doesn't focus the bin.
3. Discard applies the inverse of the step that wrote the phrase, so a list replaced is one list again.
4. Esc from ✓ or × gives focus back to the text.
5. With motion off, a hidden window draws nothing.
6. The save-failure test makes a real one.

Left: a phrase undone and redone while still dictating stays on Discard (nothing is lost). An answer's header keeps its ×.

Found in the packaged app with a real voice: every bar stood at its top, because the loudness scale ended at -15 dB. It now runs from -50 to -5 dB.
