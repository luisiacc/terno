# 497. See all calendars

## Request

> let's have a 'see all' button that shows when at least one of them is unselected [Image: CleanShot 2026-12-18 at 22.14.35@2x.jpg; ref=image_1956290f-2490-4510-925e-9d4658df21b5] , make it so when it shows the ui doesn't jump

## Design

Plan 496 already restores all calendars listed in the active Space from the context menu. Add the same action at the trailing edge of the Calendars heading when any scoped calendar is unchecked, including children of collapsed groups. Reserve the button's place beside the heading at all times. Keep the hidden control out of keyboard navigation and the accessibility tree. Use a short English and Spanish label. Preserve focus in the sidebar on keyboard activation.

## Tests and cost

Extend the existing grouped calendar browser scenario to compare heading and checkbox positions before hiding, when hidden and after restoring. Verify the action in narrow Spanish layout and inspect light and dark screenshots. Use the existing list and one visibility request. No new subscriptions, timers, changes to the context menu, or provider changes.

## Revisions after the Codex review

Keep the section label on the heading alone. Use the sidebar link button with an invisible resting state to reserve space. When the focused action disappears, move focus to the first calendar control without scrolling or stealing focus from elsewhere. Check keyboard activation, collapsed accounts, accessibility and narrow Spanish geometry.
