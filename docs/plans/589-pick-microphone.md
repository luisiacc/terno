# Plan 589: pick the microphone you talk into

- **Builds on:** plans 587 and 588 (dictation and its wave).

## The request

> we need a small icon for them to select the mic to talk from, its an easy fix foran annoying problem, that selection we need to remember it if that mic is available

## Design

- A small microphone with a chevron at the start of the wave, in drafts and Ask. Its menu: **System default** (with the name of what that is now), then every microphone connected; the check is on the one listening. Its tooltip names it.
- Picking one moves to it while the person talks: the new one opens, then the old one closes, in the same session, so no word already heard is lost. If it can't be opened the old one goes on, and it says so.
- **Remembered** on this device (id and name, localStorage). Used whenever it's connected: found by id, or by name if the id changed and only one has that name. Not connected, or not opening: the system's own listens and the pick is kept for when it's back. Choosing System default forgets it.
- Esc in the menu closes the menu, not the dictation. Focus goes back to the text.
- The list is read when listening starts and when a device comes or goes while it does; never while idle. With nothing picked, starting costs nothing more.

## Tests

Unit: which device a pick finds, opening with fallback, moving between microphones in the source. E2E: pick, remembered over a reload, gone and back, one that fails, Esc, focus, axe. Names stay on this device: none is logged or sent.

## Out of scope

A row in Settings, input level per device, switching by itself when the remembered one is plugged in mid-sentence.

## What the code review changed (Codex)

1. Discard while the list of microphones is read opens nothing afterwards.
2. Switching hands over the old microphone's last samples, then what the new one heard meanwhile: 56 ms were lost.
3. Of two picked quickly, the one that lost neither shows as listening nor says it failed.
4. The menu waits until it's listening, and "still listening with the one before" goes when dictation ends.
5. The packaged test reads the name on the real track.

Left: a browser whose permission ran out hides the devices until it's asked again, so the first dictation there uses the system's. The desktop always knows them.
