# Format selected draft text

> also lets make it so, when the formatting bar is not visible, lets have it showin as a popupwhen user select some text, whatever format makes sense for that, beceuase not all formats will make sense, this is how a lot of places work, like linear or notion, lets make it work like that and make it work really good

Plan 16 uses ProseMirror and the shared toolbar. Plan 158 keeps the full bar behind Aa. When hidden, show a compact toolbar for editable body text selections in inline, pinned and new drafts. Reuse Bold, Italic, Underline, Strikethrough and Insert link. Keep paragraph tools and history in Aa. Preserve existing link controls. Avoid duplicating controls while dragging, composing, sending or editing links. Escape dismisses first. Keyboard users can reach the toolbar. Keep the selection and focus while applying marks. No preference, storage, schema or sending changes.

Use existing scheduled editor updates, bounded endpoint geometry and local positioning within scroller bounds. Listen for movement only while needed. Test selection, formatting, links, dismissal, toolbar toggle, scroll, focus, both themes, accessibility and typing performance.

## Revisions after the Codex review

Use the editor frame scheduler for pointer release, focus, composition and selection changes. Keep dismissal until the range changes. Support Alt+F10 in lists as well as normal Tab where it moves focus. Applying a mark returns focus to the selected text. Put existing link actions in the selection toolbar, keeping the caret bubble. Bound placement to visible endpoints, clear of the sticky header and footer.

## Code review and tests

- Keep the recipient row clear when selecting the first line. Show the destination of selected links on Open link, and keep the caret bubble reachable by keyboard.
- Opening Aa from a keyboard-focused popup returns focus to the editor. The popup releases its scroll listener and resize observer on that transition, verified by a mounted editor test.
- Native dragging cancels its pointer before the drop. Wait for drag end. Select All in a blank draft or over images alone has no text to format. Reuse the existing shared-mark scan to detect that case.
- Added regression checks for all five review findings. Verified new, inline and pinned drafts, real pointer selection, keyboard entry, Escape, scrolling, link actions and both themes. All 35 targeted browser cases passed including two optional captures and a rerun after scoping the app-ready selector in the autolink reload test. All 27 unit cases passed including the probe-only test. Lint and typecheck passed.

## Final verification

All five targeted performance cases passed including reruns. The first final-build run had a 1585 ms whole-draft indent with high machine load and an ambiguous readiness locator in the huge-draft fixture. Scoped that locator to the app shell, as in the autolink test. The three 2 MB scenarios passed together on rerun, with indent at 1301 ms against 1500 ms.

The everyday UI rating round on 27d5b857f collected all 10 reports but missed the app-wide 9/10 requirement. It predates the review fixes. The round has no dedicated selected-text screenshot. Inspected the selection popup directly in both themes, including first-line and later text.
