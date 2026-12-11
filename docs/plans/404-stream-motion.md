# Draft and Ask streaming

> for this video, the spinner is not rotating, it needs to rotate, also improve the animation when text is streaming in(in the real app to, lets also change the streaming animation of the ask ai while doing that) so when we record it it looks smooth

Plans 133, 141, 163 and 401. The still capture settings disable both CSS motion and spinner rotation. The draft preview replaces the last paragraph while Ask fades whole chunks. Give both the same short, soft leading-edge reveal on appended text only. Keep settled paragraphs intact, bound active spans, respect motion off and reduced motion, never gate actual delivery or change editor state, saves, cancellation, citations or announcements. No new model calls. Record both real app flows with motion on using the local showcase, in both palettes, at 30 fps. Verify spinner rotation and progressive text, inspect frames, test preview changes and affected flows, run typecheck, lint and site build.

## Revisions after the Codex review

Override both still defaults in the video runner only. Apply a short feathered CSS mask to the visible suffix of a normalized paragraph, settling old spans into plain text. Keep six recent Ask pieces keyed by character offset with citations intact. Test motion preferences and geometry. Check the actual encoded videos and reuse their final frames as posters.

## Code review and verification

Review found that completed draft paragraphs retained animated spans. Consolidate them as soon as the stream moves on, with a 100-paragraph regression test. A recording now fails at its frame budget before the final wait, and each run gets a unique directory so FFmpeg cannot mix frames. The capture clock excludes screenshot overhead from the slow-response timer. The site requests versioned URLs to bypass the old one-day clip cache.

The 190 affected app unit tests, five app browser scenarios, seven site scenarios, site rendering, design source scan, both typechecks, lint and site build passed. Inspected light and dark frames, tested handoff geometry with motion on and off, and checked rotation on consecutive frames of each 30 fps MP4. The separate architecture scan still matches the pre-existing blog table label “Direct cached fetch (Terno)” as a network call. The transient stream is outside the static AI rating shots, which show the prompt and finished messages.
