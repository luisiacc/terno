# 499. Add and remove calendars

## Request

> we need to be able to add calendars too, and remove calendars as well, if our permissions allow that

## Design

Plans 475, 484 and 496–498 give us the scoped account list, calendar ownership, provider connections and a shared menu. Add a plus to the Calendars heading, an account picker and name dialog, and an account shortcut from the menu. Offer deletion on owned secondary rows only, behind a confirmation that names the calendar and warns about losing its events. Keep checkboxes and the show-only commands independent. Protect primary, read-only, shared, unknown and disconnected provider calendars. Use English and Spanish strings and BoardUI controls.

The backend derives capabilities and rechecks targets on each write. Use opaque stable identity alongside the row ID for deletion. Create secondary Terno calendars under a local primary with unique sync IDs. Keep simulated Google accounts offline and restore simulated membership on restart. Track custom Terno calendars in device sync with their own ID namespace, preserving account association and primary status. Only a custom calendar can have a synced deletion. Never remove a provider mirror by deleting a local calendar. Do not delete over unsaved edits or queued invitations.

For Outlook, reuse the existing Calendars.ReadWrite grant, live account session and Graph adapter. Require fresh explicit ownership, writable and non-default status before DELETE. Reconcile via provider list sync after mutations, without retrying uncertain POSTs. For Google, existing permissions cover events and reading the list only. Direct eligible users to Google's create and calendar settings pages on explicit click. No broader grants, altering subscriptions or manipulating real accounts in tests.

## Tests and cost

Use RPC, device sync and mock provider tests for permissions, stale targets, restart, creation and removal. Exercise creation, cancellation, deletion and keyboard navigation on the demo sidebar with screenshots in both modes. No new polling, store schema or permission prompts. Keep network work outside the local write queue.

## Revisions after the Codex review

Check both outboxes and reserve an Outlook calendar through reconciliation. Serialize account mutations with list sync and check live Graph fields, independent of sharing permissions. Report a stale list separately from a failed write. Identify targets by stable ID and confirmed name. Check draft state and Space changes. Use a distinct namespace for secondary calendars, track removals durably, prefer deletion over simultaneous property changes and guard primary binding and invitation routing.

## Code review and revisions

- The review found that checking just the current editor missed other windows. Windows now report the calendar IDs of open and suspended edits when those IDs change. The backend clears them on disconnect and checks them before deletion.
- Deleting a custom calendar now retires its synced event families, including after an offline restart. Receiving devices defer deletion while an invitation is in flight or an editor is open. The calendar is removed only after the events have settled, so a concurrent event edit can still be resolved.
- A confirmed Outlook deletion drops the exact mirror through the normal outbox cleanup path. It no longer depends on an immediately consistent list. A known successful write with an incomplete local update is reported separately. Bound the provider operation within the RPC deadline and honor throttling without retrying the write.
- Look up incoming organizer changes by UID and organizer across siblings and continue past an imported copy when processing a guest reply. Added regression coverage for a moved invitation, a duplicate UID, queued invitations, another window, a blocked remote request, stale permissions, throttling and offline deletion.

## Verification

Inspected light and dark captures of the plus button, context actions, account picker, name field and confirmation. All 53 Calendar Playwright cases across six designs passed on a two-worker rerun. The first broader run timed out in the grouped-calendar scenario under high load. All 248 tests in 21 targeted unit files passed, including the RPC and architecture checks that timed out on the first concurrent run. Lint and type checks for core, client, backend, i18n and web passed. Provider tests used synthetic accounts and local HTTP servers. No live calendars were changed.

The Calendar rating ran on aeccd6bb8, before the final provider and device-sync fixes. All ten reports across five styles completed. The gate failed with 627 scores below 9 and no missing or malformed reports. The reports cover the broader Calendar screens. None identified a specific problem with adding or deleting a calendar.
