# Format selected draft text

> also lets make it so, when the formatting bar is not visible, lets have it showin as a popupwhen user select some text, whatever format makes sense for that, beceuase not all formats will make sense, this is how a lot of places work, like linear or notion, lets make it work like that and make it work really good

Plan 16 uses ProseMirror and the shared toolbar. Plan 158 keeps the full bar behind Aa. When hidden, show a compact toolbar for editable body text selections in inline, pinned and new drafts. Reuse Bold, Italic, Underline, Strikethrough and Insert link. Keep paragraph tools and history in Aa. Preserve existing link controls. Avoid duplicating controls while dragging, composing, sending or editing links. Escape dismisses first. Keyboard users can reach the toolbar. Keep the selection and focus while applying marks. No preference, storage, schema or sending changes.

Use existing scheduled editor updates, bounded endpoint geometry and local positioning within scroller bounds. Listen for movement only while needed. Test selection, formatting, links, dismissal, toolbar toggle, scroll, focus, both themes, accessibility and typing performance.

## Revisions after the Codex review

Use the editor frame scheduler for pointer release, focus, composition and selection changes. Keep dismissal until the range changes. Support Alt+F10 in lists as well as normal Tab where it moves focus. Applying a mark returns focus to the selected text. Put existing link actions in the selection toolbar, keeping the caret bubble. Bound placement to visible endpoints, clear of the sticky header and footer.
