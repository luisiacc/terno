# Sharp theme windows and motion

> in here [Image: CleanShot 2026-12-11 at 16.27.36@2x.jpg; ref=image_1c639b0c-e096-4f19-b371-358cbd420a1d]  these look with low quality when they are not the centered one, lets not d othat.
>
> lets also have a nice transition animation while switching

Plan 402 uses 384px thumbnails behind the center. Use the same responsive app captures across the five stage positions, keeping the small strip and low request priority. Move matching windows to the new positions with translation and scale and ease new windows into the stack. Keep navigation and zoom targets stable for keyboard, touch, wraparound and distant jumps. Respect the motion cap and reduced motion. Test resolution, requests, navigation and transitions, inspect desktop and phone in both palettes, run site build, typecheck, lint, render and browser tests. No new assets or mail app changes.

## Revisions after the Codex review

Keep the anchors fixed and track each moving window by its full image URL. Measure only visible windows. Supply the same source candidates on first paint and navigation. At phone widths use the thumbnail for the two hidden slots. Verify keyboard focus and selected zoom after wrap and direct selection.

## Code review and verification

Review found a direct jump could update the label and zoom before the next capture decoded. Keep the existing selection while the new center loads and drop stale results. Covered that with a held image request and a newer selection. The reduced-motion test also caught an in-flight transition on a detached window. Cancel animations before moving frames and on changes to motion preference.

Verified all 24 themes, initial requests (five desktop, three mobile), 2× sources on Retina, responsive layouts, intermediate frames, speech labels, keyboard, swipe, zoom and motion off. Site build, typecheck, lint, 183 render tests and 21 browser tests passed.
