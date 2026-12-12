# Quote, lists and size on the selection toolbar

> we need to show also the textquote, the list formatting, header size

Extend plan 417 with the existing TextQuote, numbered and bulleted lists, and text size (Small, Normal, Large, Huge). These apply the full bar's email-safe formatting. No new heading nodes, storage or preferences. Keep the editor selection while the size menu owns focus, restore it on dismissal and preserve the keyboard entry point. Wrap related controls in narrow panes. No new document scans or idle work. Check command output, focus, Escape, layouts, themes, axe and the affected tests.

## Revisions after the Codex review

Treat the expanded size trigger as owning its portal. Escape closes the menu and restores editor focus, like the full toolbar. Another Escape dismisses the selection toolbar. Reserve horizontal insets and wrap by group. In a pane too short to fit two rows, keep horizontal keyboard access.
