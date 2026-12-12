# What matters heading

> ok lets do that

Use the approved “43 unread. Only 3 need you.” for plan 398’s What matters section and translate it into Spanish. Keep the hero and its animation unchanged. Check both languages, desktop and mobile wrapping, site rendering and typecheck. Copy only, no runtime work.

## Revisions after the Codex review

Verified the quoted text is calm.problem.title in Letter and Lumen. The suggested whatMatters.title is a different field. Spanish reads “43 correos sin leer. Solo 3 necesitan tu atención.”

## Verification

The first mobile screenshot left “Only” on the first line. Grouped the second sentence in Horizon so it stays together when space allows. Checked the result at 390 px in English and Spanish and at 1440 px in light and dark. The build, typecheck, lint and 183 rendering tests passed. The copy review found no defects.

The layout review identified an extra Spanish line at 430 px and a missing wrap regression test. Reproduced three lines in Chromium and limited the inline block to English. The new test failed before the change and passed after it, checking the exact English lines at 390 px and two Spanish lines at 430 px. Rechecked the screenshot, navigation, typecheck, build and lint.
