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
