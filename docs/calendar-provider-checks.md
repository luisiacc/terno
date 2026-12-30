# Calendar provider release checks

Calendar is off on each device until it is enabled in Settings → Calendar, or an account is added with **Email + Calendar**, which turns it on. The Google and Outlook connection buttons are available in Dev mode pending live verification. Add account asks for the calendar only when the person picks **Email + Calendar** (plan 533, Dev mode too); **Email** asks for mail alone. [Plan 475](plans/475-calendar.md) records the scope decisions and implementation.

## Consent and review copy

Use the existing Terno mail application registration for each provider. The permission strings below are the additional scopes requested when the person chooses **Connect** for an account in Settings → Calendar → Account calendars, or **Email + Calendar** when adding the account (one consent for both).

| Provider | Permission | Purpose |
| --- | --- | --- |
| Google | `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Terno lists the calendars the user can see, shows their names (in Terno's own colors, not Google's) and uses their access roles to distinguish writable calendars. This lets the user choose which calendars appear alongside mail. |
| Google | `https://www.googleapis.com/auth/calendar.events` | Terno reads events into its calendar views, saves edits to writable events, creates and deletes events at the user's request, and records the user's answer to a meeting invitation opened in mail. Read access alone cannot save those changes. |
| Google | `https://www.googleapis.com/auth/calendar.events.freebusy` | Check shared availability for the guest and room addresses the organizer explicitly selects. Existing grants without this permission still support private Calendar sync. |
| Microsoft | `Calendars.ReadWrite` (delegated) | Terno shows Outlook calendars and events, syncs edits in both directions and sends the user's meeting responses through Microsoft Graph. |

The source lists are in [gmail-api.ts](../packages/mail/src/gmail-api.ts) and [microsoft-scopes.ts](../packages/mail/src/microsoft-scopes.ts). The English and Spanish privacy pages describe the calendar consent, local copies and disconnect behavior. Publish and check both pages before referring reviewers to the change.

### What to paste into Google's form

Google marks only `calendar.events` as sensitive, so its form asks for that one's reason alone (under 1,000 characters). This is the text saved there on 2026-12-22; the other two are kept in case a reviewer asks.

**`calendar.calendarlist.readonly`**

> Terno is a desktop email client with an optional calendar. When a user connects their Google Calendar, Terno calls calendarList.list to show their calendars in the sidebar under the names they already use, let them choose which ones to show, and mark the ones they can't edit as read-only. calendar.events can't list calendars. calendar.readonly is broader (it can read and download every calendar), and calendar.calendarlist can also add and remove subscriptions. The read-only list is the narrowest scope that works. The list is stored only on the user's device and is removed when they disconnect the calendar.

**`calendar.events`**

> Terno shows the user's Google Calendar events next to their email. The user can create, move, edit and delete events in Terno, and answer a meeting invitation they open in their mail; each change is saved to Google Calendar. calendar.events.readonly can't save those changes. calendar.events.owned would leave out shared calendars the user can see or edit. The full calendar scope could also delete calendars and change their sharing, which Terno doesn't do. Events sync directly between Google and the user's device and are stored there. If the user has AI on, then to read an unclear email about a meeting, Terno sends the AI that email with the title and time of up to five events already linked to that conversation. AI tools the user connects on their own computer can also read events. Events are never used for advertising or to train AI models.

**`calendar.events.freebusy`**

> When the user plans a meeting in Terno, they can add guests or rooms and look for a time that suits everyone. Terno calls freebusy.query for only the addresses the user entered, and shows when each one is busy, never the event details. The user can leave this permission unticked and still use the rest of the calendar. calendar.events can't make this request, and calendar.readonly would give access to far more than busy times. The availability is used to show open times.

Before pressing Submit for verification:

- The privacy page live on terno.app names these permissions and what AI is told of events. Reviewers read the live page.
- An unlisted demo video in English shows the consent screen with every permission (Gmail's too), the client ID in the address
  bar, and each permission doing something ([Verification requirements](https://support.google.com/cloud/answer/13464321)).
  The form says it must cover every OAuth client of the project (Terno Desktop and Terno iPhone), and that the unverified app
  screen is expected in it. Until this link is there, Confirm stays off.
- The released app doesn't ask for them. Google warns that a verified app that starts asking before approval shows its users the
  unverified app screen and counts toward the 100-user cap (17 used on 2026-12-22; it lasts the project's life and can't be
  reset)
  ([Changes to approved app](https://support.google.com/cloud/answer/13464018)). The same page says that adding scopes doesn't
  need another security assessment.

## Demonstration and acceptance

Use a clean test profile with synthetic events and consenting test recipients. Keep all addresses, codes, tokens and unrelated mail out of recordings. Repeat on Google, Outlook personal and Microsoft 365 work accounts. Record the build, platform, account type, date, results and any failure for each run.

1. Add mail with Calendar off. Show mail working and the separate Calendar switch. Turn Calendar on, choose the test account and show the additional consent prompt. Decline it once and confirm that mail still works. Then remove the account, turn Calendar off and add it with Email + Calendar: once allowing everything, once leaving the calendar unticked (Google), and once with an account whose organization blocks it. Mail comes in and Calendar goes on in the first two; the third says to choose Email.
2. Connect successfully. Compare the primary calendar and another calendar with the provider. Toggle visibility and confirm a read-only calendar cannot be edited. This demonstrates the calendar-list permission.
3. Create an event without guests in Terno. Verify it in the provider. Move it in the provider, return to Calendar and check the new time. Edit its title in Terno, check the provider and then delete it. This demonstrates event access.
4. Check all-day dates, a series spanning a daylight-saving change, a moved occurrence and a cancelled occurrence. Compare the original and changed times in both directions. Only use actions offered for the selected event.
5. Open a test invitation in Mail and answer it. Confirm the provider shows that answer and the organizer receives one response. Check that a provider meeting with unsupported edits explains where it can be changed.
6. Disconnect the network, edit an event, restore connectivity and check that the edit arrives once. Repeat with a concurrent provider edit and verify the conflict controls. Use only synthetic events for this check.
7. Turn Calendar off and back on. Confirm the calendars return. Disconnect the provider and verify its events remain at the provider, local mirrors go away, and mail still works. Confirm an unsynced edit survives in a Terno calendar.

## Release record

| Check | Status |
| --- | --- |
| Automated provider fixtures and local transport tests | Covered by the Calendar suites |
| Google permissions in the console | Added and saved 2026-12-22: the three above. `calendar.events` is sensitive, the other two aren't. Gmail's approval and the verified brand stay; data access reads as not verified until the review |
| Google Calendar API in `terno-512816` | On since 2026-12-22, with the owner's yes to Google's API, Workspace API billing and AI tools terms (the ones Gmail's API is already under). The project's Standard tier is free, 10,000 requests a minute ([quotas](https://developers.google.com/workspace/calendar/api/guides/quota)) |
| Google consent and live sync, one Workspace account (2026-12-22, Mac, development build of 1.1.14) | Passed: the consent screen lists the three permissions beside Gmail's; the calendar list with its visibility; an event created, moved, renamed and deleted in Terno and seen in Google; a time changed in Google seen in Terno (17 to 36 s); a guest's busy time left out of Find a time. This account belongs to the project's organization, so Google showed no unverified app screen. Still to do: a personal Google account, declining, a repeating series, invitations, offline edits, disconnecting |
| Google review recording | Made 2026-12-22 (2:51, English captions, both clients; the iPhone asks for mail only). Unlisted on the Luisiacc LLC channel: https://youtu.be/fZRrm5A6OeY. A fuller one (5:34) made 2026-12-29 for Google's questions: all four consents, `gmail.modify` and the calendar permissions; unlisted on the same channel, its link kept with the reply rather than here |
| Google scope submission and approval | Submitted 2026-12-23 with the owner's yes to Google's two confirmations; in review (Google's page: a first email in 3 to 5 days, the whole review 4 to 6 weeks; the last approved consent screen stays in use meanwhile). The notes say why the unverified app screen isn't in the video: the account is in the project's organization. If the reviewer objects, film the sign-in again with a personal Google account. Google answered 2026-12-29 asking for a new film, two privacy sections and the list of AI providers ([plan 582](plans/582-google-review-answers.md)); the film, the page and Terno 1.1.16 are out, and the owner sends the reply. Keep the publishing status and user type as they are until the answer |
| Microsoft registration and live personal and work checks | Pending |

Keep the provider controls in Dev mode pending these checks. A successful fixture run cannot confirm the registration, consent screens, delivered mail or provider approval.
