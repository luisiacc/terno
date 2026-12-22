# 477. Mail and Calendar in the title bar

## Request

> those icons need to look way better and they need to say which one is active, and more aligned with the 3 buttons from mac

## Existing layout

Plan 475's two small outline icons use a muted pressed background on the sidebar. Both sidebars start inside the shell's 4 px top inset and have a 52 px title band. The switch centers at 30 px and the macOS window buttons at 26 px (19 px inset, 14 px tall). The Mail row also holds plan 326's optional Spaces controls. A narrow Calendar inspector puts the switch in the main toolbar.

## Design

Use the shared BoardUI ToggleGroup and Terno icons. Put the localized name and icon together on a contrasting selected segment. Give the other icon a tooltip and keep both pressed states accessible. Keep the group width and the surrounding layout stable between views. Center the switch on the macOS window buttons and keep their click and drag regions clear. Share the layout between sidebars and support the compact toolbar. Fit both languages at the 200 px sidebar minimum and keep Spaces usable. Calendar off retains the old layout. No change to native controls, view state, shortcuts or persisted settings.

## Verification

Exercise click and keyboard navigation, visible text, pressed state, narrow layout, Spaces and compact inspector. Check macOS geometry, English and Spanish, light and dark screenshots, accessibility, typecheck, lint and the Calendar UI rating. Use CSS layout without resize listeners or new animation. No hot mail paths or store changes.

## Revisions after the Codex review

Give the group a consistent width independent of the selected name. At the narrow end, reduce the icon-only segment's padding and label size. Test Spanish with the sidebar at 200 px and the compact toolbar at the 980 px window minimum. Give Spaces a separate scrollable row when both features are on. Keep the tooltip trigger and toggle a single button. Scope focus and selection checks to the visible surface because Mail stays mounted behind Calendar.

## Revisions after the code review

- Move Mail's tooltips below the optional Spaces row. Keep the row mounted across Calendar availability changes so an unfinished Space keeps its name, account choices and focus.
- Tighten the narrow layout and bound custom-font overflow. Check that the built-in labels fit in all six designs and that even a wide monospace font stays inside the selection.
- Apply the sidebar focus token in the compact toolbar too. Test the First Snow theme with different page and sidebar inks.
- Respect disabled character shortcuts in the hints. Test a non-Mac platform with letter keys turned off.

## Checks

The web build, typecheck, lint, 307 focused unit tests and all nine Calendar and Spaces end-to-end cases passed. Inspected Electron screenshots of Mail and Calendar in light and dark, English and Spanish, with the sidebar and the compact inspector at 980 px. The macOS window controls and switch center at y = 26 px. The design source check exposed an existing guest placeholder using a different ink, corrected separately. The repository localization scan also flags the existing two site catalogs and twenty demo appointment titles.

The separate add-from-email end-to-end case also passed. An Electron sweep of every whole switch width from 108 to 136 px found no clipping of Calendario in the six built-in styles.

The Calendar rating on e19a9b4a8 did not pass. Across five screens, 311 scores were below 9. Claude's weekly limit left five reports missing. The Lumen and Relief reviews preferred less emphasis on the active switch. After looking at the small-window shots, we kept the label and contrasting fill to make the current view immediately identifiable. The selected segment is 28 px high like Today. The other findings concern the wider Calendar experience, including event readability and focus restoration.

## The whole row on one line (2026-12-22)

The owner, on Calendar with its sidebar hidden: the buttons beside the switch "needs to be aligned with the toggle button
and that row, aligned center so it looks more polished". Only the switch was lifted to the window buttons' line, so the
sidebar button, Today, the arrows and the rest sat 4 px under it. The bar that holds the switch is lifted now
(`WINDOW_BUTTON_LINE`), not the switch. With the sidebar open Calendar's bar stays level with Mail's.
