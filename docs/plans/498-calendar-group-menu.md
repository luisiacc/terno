# 498. Show only a calendar group

## Request

> we need a right click button on these that hold multiple, to show only the ones in that group

## Design

Plans 496 and 497 provide individual calendar menus, a single scoped visibility update, and See all. Right-click or use the menu key on a multi-calendar account heading to choose “Only see this group”. Keep normal disclosure and focus behavior. Offer Show all calendars when anything is hidden. Keep the palette and sharing on individual rows. Use English and Spanish labels.

Extend the visibility target with an account ID. Match calendar records by account inside the current Space's listed IDs, including hidden, shared and read-only calendars. Reject a missing group before writing. Show matching calendars before hiding others. Preserve one notification and provider refresh behavior. Do not change the disclosure state, account settings or provider permissions.

## Tests and cost

Cover scoped account selection, stale targets and single publication at the service. Extend the grouped sidebar browser scenario for expanded and collapsed groups, focus, keyboard, hidden children, restoring everything and regular clicks. Inspect light and dark screenshots. Keep a single menu and one linear bulk operation without additional subscriptions or polling.

## Revisions after the Codex review

Only mark a disclosure trigger for a non-null account with multiple rows. Use a distinct account target so its ID cannot be mistaken for a calendar ID. Close if the group stops qualifying and return focus to the opener. Test the singleton case, absence of per-calendar controls and a failed show before hiding unrelated calendars.

## Code review and checks

Review identified a race when sync removes a member before the visibility request runs. Reproduced the request succeeding with only one matching calendar, then required two scoped matches for an account selection before any writes. The regression now passes. The existing single-calendar and See all paths still accept their original targets.

Inspected light and dark captures. Verified both keyboard and pointer opening, focus return, the collapsed group, hidden read-only members, restoration, and the absence of individual calendar actions. The group scenario passed in six designs and the singleton case passed in the default design. Reran both on the default design after the race fix. The 136 targeted unit tests, lint and affected type checks passed.

The full Calendar UI rating on eefa5a821 returned all ten reports. The gate failed with 629 scores below 9. No report identified a problem with the group action.
