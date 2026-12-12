# Quote, lists and size on the selection toolbar

> we need to show also the textquote, the list formatting, header size

Extend plan 417 with the existing TextQuote, numbered and bulleted lists, and text size (Small, Normal, Large, Huge). These apply the full bar's email-safe formatting. No new heading nodes, storage or preferences. Keep the editor selection while the size menu owns focus, restore it on dismissal and preserve the keyboard entry point. Wrap related controls in narrow panes. No new document scans or idle work. Check command output, focus, Escape, layouts, themes, axe and the affected tests.

## Revisions after the Codex review

Treat the expanded size trigger as owning its portal. Escape closes the menu and restores editor focus, like the full toolbar. Another Escape dismisses the selection toolbar. Reserve horizontal insets and wrap by group. In a pane too short to fit two rows, keep horizontal keyboard access.

## Code review and verification

A short, narrow pane could hide the toolbar when only one row would fit. Measure placement against the actual selection and retry with compact controls. Keep related actions together and separate groups with spacing so a divider cannot wrap by itself. Checked 248 px widths with both wrapped and compact layouts, including keyboard access. Escape leaves the menu before the toolbar even as menu focus moves.

19 browser checks across styles (including axe in light and dark), 27 unit cases, web typecheck, lint and the 2 MB draft selection performance check passed. Inspected light, dark, wrapped and compact screenshots. The everyday app rating from plan 417 does not capture the selection popup.
