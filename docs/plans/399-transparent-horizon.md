# Transparent Horizon artwork

> i think our current picture because it's so much empty space it makes it worse [Image: CleanShot 2026-12-11 at 15.42.09@2x.jpg; ref=image_a38eeaa7-2119-4f68-b536-47237cd159be] , can we try with a transparent background

Plans 377 and 398 put a paper canvas and outer frame around the Inbox and What matters. Let the landscape show through by dropping the paper, grain, rim and enclosing CSS shadow. Keep the real windows, their shadows, the three threads and responsive 1×–3× WebP delivery. Check other consumers, contrast against the ridges and enlarged view. No changes to copy, navigation or app behavior.

Regenerate from the seeded local demo with the existing script. Test clear gaps and opaque windows in both modes, inspect desktop and mobile, run site typecheck, lint, rendering and focused browser tests. No extra requests or client work.

## Revisions after the Codex review

Keep one shared transparent artwork, check Lumen too and remove the lightbox shadow for this artwork alone. Use a pale outline behind the blue-gray curves so they read over light and dark backgrounds. Check the 320 px composition before changing spacing. Test alpha in all six files and both frame shadows.

## Code review and verification

The review caught invisible click targets in the lightbox. The new test reproduced the failure before the fix. A click on the enlarged hero now checks the single pixel under the pointer so clear space dismisses it, while either window stays open. The browser test also checks the gap and both individual shadows in all six files. No extra network requests. Checked the desktop and phone captures, Lumen, dark preview and enlarged view. Kept the original spacing. Site typecheck, lint, 182 rendering tests and six targeted browser tests passed.

## Follow-up on the threads

> i think the thread now lookks weird beause of its outlines

The white underlay extends past both edges of the blue curve. Use one fine continuous stroke per connection, with matching endpoints, and keep the transparent background and window geometry. Check the six regenerated assets, the ridge background at desktop and mobile widths, the dark preview, Lumen and the enlarged view. No new runtime work.

### Revisions after the Codex review

Keep anchor positions and dot radii, use the same color for each curve and its endpoints. Check the dark preview at 320 px as well as desktop.

### Follow-up review and verification

Code review caught low contrast when switching the picture mode independently of the page or opening the lightbox. The new exported-image test failed at 1.75:1 on the first pass. Midtone blues now clear 3:1 against both solid backdrops. The test also verifies three curves and limits the middle stroke width to prevent the outline returning. Inspected light and dark desktop and phone screenshots. Site typecheck, lint on the changed files and six targeted browser tests passed.
