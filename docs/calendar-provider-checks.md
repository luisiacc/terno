# Calendar provider release checks

Calendar is off on each device until it is enabled in Settings → Calendar, or an account is added with **Email + Calendar**, which turns it on. The Google and Outlook connection buttons are available in Dev mode pending live verification. Add account asks for the calendar only when the person picks **Email + Calendar** (plan 533, Dev mode too); **Email** asks for mail alone. [Plan 475](plans/475-calendar.md) records the scope decisions and implementation.

## Consent and review copy

Use the existing Terno mail application registration for each provider. The permission strings below are the additional scopes requested when the person chooses **Connect** for an account in Settings → Calendar → Account calendars, or **Email + Calendar** when adding the account (one consent for both).

| Provider | Permission | Purpose |
| --- | --- | --- |
| Google | `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Terno lists the calendars the user can see, shows their names and colors and uses their access roles to distinguish writable calendars. This lets the user choose which calendars appear alongside mail. |
| Google | `https://www.googleapis.com/auth/calendar.events` | Terno reads events into its calendar views, saves edits to writable events, creates and deletes events at the user's request, and records the user's answer to a meeting invitation opened in mail. Read access alone cannot save those changes. |
| Google | `https://www.googleapis.com/auth/calendar.events.freebusy` | Check shared availability for the guest and room addresses the organizer explicitly selects. Existing grants without this permission still support private Calendar sync. |
| Microsoft | `Calendars.ReadWrite` (delegated) | Terno shows Outlook calendars and events, syncs edits in both directions and sends the user's meeting responses through Microsoft Graph. |

The source lists are in [gmail-api.ts](../packages/mail/src/gmail-api.ts) and [microsoft-scopes.ts](../packages/mail/src/microsoft-scopes.ts). The English and Spanish privacy pages describe the calendar consent, local copies and disconnect behavior. Publish and check both pages before referring reviewers to the change.

## Demonstration and acceptance

Use a clean test profile with synthetic events and consenting test recipients. Keep all addresses, codes, tokens and unrelated mail out of recordings. Repeat on Google, Outlook personal and Microsoft 365 work accounts. Record the build, platform, account type, date, results and any failure for each run.

1. Add mail with Calendar off. Show mail working and the separate Calendar switch. Turn Calendar on, choose the test account and show the additional consent prompt. Decline it once and confirm that mail still works. Then remove the account, turn Calendar off and add it with Email + Calendar: once allowing everything, once leaving the calendar unticked (Google), and once with an account whose organization blocks it. Mail comes in and Calendar goes on in the first two; the third says to choose Email.
2. Connect successfully. Compare the primary calendar and another calendar with the provider. Toggle visibility, check colors and confirm a read-only calendar cannot be edited. This demonstrates the calendar-list permission.
3. Create an event without guests in Terno. Verify it in the provider. Move it in the provider, return to Calendar and check the new time. Edit its title in Terno, check the provider and then delete it. This demonstrates event access.
4. Check all-day dates, a series spanning a daylight-saving change, a moved occurrence and a cancelled occurrence. Compare the original and changed times in both directions. Only use actions offered for the selected event.
5. Open a test invitation in Mail and answer it. Confirm the provider shows that answer and the organizer receives one response. Check that a provider meeting with unsupported edits explains where it can be changed.
6. Disconnect the network, edit an event, restore connectivity and check that the edit arrives once. Repeat with a concurrent provider edit and verify the conflict controls. Use only synthetic events for this check.
7. Turn Calendar off and back on. Confirm the calendars return. Disconnect the provider and verify its events remain at the provider, local mirrors go away, and mail still works. Confirm an unsynced edit survives in a Terno calendar.

## Release record

| Check | Status |
| --- | --- |
| Automated provider fixtures and local transport tests | Covered by the Calendar suites |
| Google consent, live sync and review recording | Pending |
| Google scope submission and approval | Pending |
| Microsoft registration and live personal and work checks | Pending |

Keep the provider controls in Dev mode pending these checks. A successful fixture run cannot confirm the registration, consent screens, delivered mail or provider approval.
