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
