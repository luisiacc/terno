# Draft demo pause and click

> lets have a small pause for 1.5s after writing the ordder, then have the mouse go and click the button to generate it, so it looks more natural

Plan 404 submits by keyboard after six frames. Hold the typed instruction for 45 frames at 30 fps, ease a visible pointer to the real composer action, press and release it, then let the normal spinner and streaming capture continue. Record both palettes with the current plan 411 composer, check framing and the final poster. Keep Ask and the app unchanged. No extra runtime work. Verify timing, click target, spinner, completed text, playback, reduced motion, typecheck, lint and build.

## Revisions after the Codex review

Wait for the real note state and validate the button lies within the recording. Paint the shared pointer at the mouse coordinates only during capture. Give Draft its own longer frame limit and retain Ask’s original limit. The first recording showed the current composer’s saving indicator briefly wrapping the toolbar, so allow more width and wait for the save before the hold.

## Code review and verification

Review flagged that duration alone did not test the pause and that the fallback image could still be cached. Added an encoded-frame test covering the end of typing, hold, cursor travel and generation, and versioned the fallback along with the responsive and enlarged posters. Updated the existing hero fallback assertions to match the shared versioning.

Both 1320×1192 recordings last 182 frames at 30 fps. Frames 28–72 hold the complete instruction. The cursor appears on frame 73, moves for 17 frames, presses for three frames and releases on frame 93. Inspected the delivered frames in light and dark and exercised playback, replay, reduced motion and no-script fallback on the local site. Ask and the app are unchanged.

Site build, lint, typecheck, 183 rendering tests and nine targeted browser tests passed.
