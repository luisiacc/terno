# All accounts social card

> lets do n5 but lets add Private to the text

Plan 415 selected the centered logo provisionally. Replace it with proposal 5's tilted light and dark inboxes and the three lines “One inbox. All accounts. Private.” Keep a single English artwork on all routes as requested, with English and Spanish alt text. Keep the same unpublished URL, metadata and 1200×630 JPEG budget. Check mobile title clearance in light and dark, the generation script, site tests and local Worker. No deployment or app UI changes.

## Revisions after the Codex review

Place the Terno mark at top left and the dark inbox in front of the light one on the right, using the committed @2x captures. Both alt texts convey the headline and both themes. Check all three lines against the mobile overlay in both feed themes and compare the Worker response with the committed JPEG under 200,000 bytes.

## Code review and verification

Reproduced the review's missing-file error running Playwright from the repository root. Resolved the reference JPEG relative to the spec and reran successfully. Verified the 148,565-byte image on light and dark mobile feeds with simulated English and Spanish titles. Site build, typecheck, lint, 192 unit tests and the Worker preview test passed.
