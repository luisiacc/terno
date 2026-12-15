# Plan 464: answer calendar invitations inside the email

- **Status:** built (2026-12-14). Where this plan and "Revisions after the Codex review", "What was built" or "What Codex's code review changed" differ, the later section holds.
- **Builds on:** plan 96 (unsubscribe by mailto: a send the backend makes for one explicit click), plan 116 (forwarding: a send without a draft), plan 259 (Outlook over Graph), plan 272 (Show original), plan 97 (privacy), plan 15 (designs), plan 158 (the UI rating).

## The request

The owner, 2026-12-14:

> open another thread for accepting invitations when possible.

Why: another Mac mail app's r/macapps post led with "Invitations get Accept, Maybe and Decline inside the email". Our notes (`docs/marketing/reddit-macapps-post.md` §5): "Worth a plan: invitation answers inside the email first, a calendar view much later if ever. The answer card is the part people feel." This plan is answering an invitation, not a calendar.

## What exists

- **No calendar code anywhere.** No iCalendar parser, no iTIP, no `text/calendar` handling, no calendar OAuth scope (Google asks `gmail.modify`, `packages/mail/src/gmail-api.ts:34`; Microsoft `Mail.ReadWrite Mail.Send`, `packages/mail/src/microsoft-scopes.ts:5`). `.ics` appears only in file-type lists (`packages/core/src/attachment-open.test.ts:9`, `packages/mcp/src/attachment-content.ts`).
- **Every account kind downloads the whole message and parses it once** (`parseRaw`, `packages/mail/src/mime.ts:147`, postal-mime): Gmail through the Gmail API (`format=raw`, not IMAP), Outlook through Graph's `/$value` (MIME), IMAP its source. postal-mime never takes `text/calendar` as body text, even inside `multipart/alternative`: it becomes an attachment, decoded to text, with `method` (REQUEST, CANCEL…) read from its content-type. `mime.ts:168` keeps `filename, mime, size, contentId, bytes` and drops `method`.
- **So an invitation is already stored, as an attachment:** an `attachments` row (`mime = text/calendar`; an unnamed inline part is called "attachment", `core/src/attachments.ts:19`) with its bytes staged in the asset store (`attachment_assets`/`_chunks`/`_bytes`, `packages/store/src/attachments.ts`). The reader shows it as a file tile named "attachment" and the list shows a paperclip. `MessageDetail.attachments` (`core/src/types.ts:299`) carries `{id, assetId, contentId, filename, mime, size}`; the bytes are read locally (`attachments.read`), never from the provider.
- **The send path:** every provider sends raw MIME built by one of two builders: `buildRaw` (`packages/mail/src/compose.ts:20`, nodemailer's MailComposer: desktop) and `buildRawPortable` (`compose-portable.ts:111`, hand-made: web and phone). Gmail posts it to `messages/send`, Graph to `/me/sendMail` (MIME), IMAP over Terno's SMTP client, then APPEND or the server's own copy. A send is an `ops` row (`kind: "send"`) made by `store.compose.queueSend` (`packages/db/src/sql-store.ts:1187`, `packages/idb/src/store.ts:1876`), which also writes the local copy in Sent at once; the worker retries what's retryable and never resends an ambiguous send (`core.ts:4276–4470`); a failed send gets the renderer's snack (`apps/web/src/lib/boot.ts:241`).
- **A send without a draft already exists:** plan 96's mailto unsubscribe (`handlers.ts:1182`) calls `queueSend` with `recordReply: false`, then `kickWorker`. Forwarding (plan 116) does the same.
- **The reader:** one message is `Message` (`apps/web/src/components/reader.tsx:467`); its open body is at `:546` (body, then `ReaderAttachments`, then `ForwardLine`). The full-message view (`full-message.tsx`) has the same slots.
- **Small app state in the store:** `store.settings.get/set/update(key, …)` is a key/value table in both stores (`mail-store.ts:1195`), already used for state that isn't a setting (the AI usage book, demo edition).

## What answering means, per provider ("when possible")

The portable way to answer is **iTIP over email**: an iCalendar `METHOD:REPLY` with the attendee's `PARTSTAT` (RFC 5546 §3.2.3), sent as email to the organizer's `mailto:` in a `text/calendar; method=REPLY` part (RFC 6047 §2.4). The question for each provider is whether the **user's own calendar** would agree with an answer sent that way.

| Account | Where the invitation also lives | What's documented | This plan |
| --- | --- | --- | --- |
| **Outlook.com / Microsoft 365** (Graph, plan 259) | On the user's Exchange calendar, as tentative, before they answer | Graph: "the meeting request arrives in an invitee's mailbox as an eventMessage … Outlook automatically creates an event instance in the invitee's calendar, with the showAs property as tentative" ([eventMessage](https://learn.microsoft.com/en-us/graph/api/resources/eventmessage?view=graph-rest-1.0)). Answering is `POST /me/events/{id}/accept · tentativelyAccept · decline`, permission **Calendars.ReadWrite** ([event-accept](https://learn.microsoft.com/en-us/graph/api/event-accept?view=graph-rest-1.0)). Microsoft warns that a reply sent only by email leaves "the invitee's Calendar and the status information that the invitee reports to the organizer … in conflict" ([EAS interoperability](https://learn.microsoft.com/en-us/previous-versions/office/developer/exchange-server-interoperability-guidance/hh428685(v=exchg.140)), [MS-ASCMD](https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-ascmd/9e79c273-3d4e-4b42-a635-d7b11266ab59)). | **Details, no buttons.** We don't hold Calendars.ReadWrite; an email answer would leave their Outlook calendar saying tentative. The card says to answer in Outlook. |
| **Gmail** (Gmail API) | On the user's Google Calendar: by default "All invitations are automatically added to your calendar" ([Google Calendar help](https://support.google.com/calendar/answer/13159188)) | Google documents answering "from Google Calendar or Gmail" ([help](https://support.google.com/calendar/answer/37135)), and the Calendar API's `events.patch` of your own attendee's `responseStatus` (scope `calendar.events` or `calendar.events.owned`, a **sensitive** scope: Google's review before any account can grant it; [events.patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch), [sensitive scopes](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)); the event is found by `events.list?iCalUID=` ([events.list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list)). **Not documented:** that an email REPLY from another app updates the attendee's own Google Calendar. | **Details, no buttons.** The card says to answer in Google Calendar. |
| **A Google or Microsoft mailbox over IMAP** (`imap.gmail.com`, `outlook.office365.com`, `imap-mail.outlook.com`) | The same calendars as above | As above | **Details, no buttons**, by the IMAP host. |
| **iCloud** (IMAP) | iCloud delivers invitations "as a notification in the Calendar app, or as an email"; by email "you can reply to the event invitation in the email" and "update your reply … in the original email invitation" ([iCloud](https://support.apple.com/guide/icloud/mm4a440a7b64/icloud), [iCloud](https://support.apple.com/guide/icloud/mm6b1a8534/icloud)) | An invitation that arrives as email is answered by email | **Accept, Maybe, Decline** by iTIP email. |
| **Any other IMAP/SMTP** | Unknown: Terno can't see whether the host keeps a calendar | iTIP/iMIP (RFC 5546, RFC 6047), what Apple Mail and Thunderbird do | **Accept, Maybe, Decline** by iTIP email. |

The **organizer's** side: an RFC REPLY is what Google Calendar ("After a guest responds to your event … your event updates with their RSVP status", for guests "even if they don't have Google Calendar", [help](https://support.google.com/calendar/answer/37161)) and Exchange (the REPLY's `PARTSTAT` becomes `IPM.Schedule.Meeting.Resp.Pos/Tent/Neg`, [MS-OXCICAL METHOD](https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcical/7befe35d-0652-447f-a780-d5fd5b879d38)) read from outside guests. We build the REPLY to MS-OXCICAL's stricter rule too: exactly one `ATTENDEE`, exactly one event.

**Making Gmail and Outlook answer too is the owner's decision**, not this plan's: it needs `calendar.events.owned` (Google: a sensitive scope, a new verification, every account asked again) and `Calendars.ReadWrite` (Entra app change, every account asked again, some work tenants need an admin's consent). The design keeps that a second route beside email (`answerRoute`, §2), so adding it later changes the route function and one transport, not the card.

## Design

### 1. Which invitations get a card

A message gets a card when it has a calendar part (an attachment with `mime` `text/calendar` or `application/ics`, or a name ending `.ics`) that parses (§3) as `METHOD:REQUEST` or `METHOD:CANCEL` with one event (one `UID`; an update to one instance carries `RECURRENCE-ID`). Not in Spam (the owner's rule: mail in Spam reaches no offer, by hand only; its file tile stays) and not in Trash's offers either (Trash keeps the card's details without buttons).

What it shows depends on the invitation and the conversation (the backend works it out, §4):

- **REQUEST to one of your addresses** (an `ATTENDEE` whose `mailto:` is the account's address, compared as plan 278 compares addresses): the details and the three answers, on accounts whose route is email.
- **REQUEST not naming you** (sent to a list you're on, or forwarded): the details, no buttons, "You're not on the guest list." (RFC 5546 allows a "party crasher" reply, but the organizer didn't ask, and a list's reply would answer for the list's address.)
- **You are the organizer** (your address is `ORGANIZER`): the details only.
- **An update** (a newer `SEQUENCE`, or the same `SEQUENCE` with a later `DTSTAMP`, RFC 5546 §2.1.5) **in the same conversation**: the older invitation's card says "Updated: see the newest invitation." and has no buttons; the newest has them. Answering the newest answers that revision (its `SEQUENCE` is in the REPLY).
- **A cancellation** (`METHOD:CANCEL`, or `STATUS:CANCELLED`) shows "Cancelled" with the details; an invitation in the same conversation with the same `UID` (and `RECURRENCE-ID`, if the cancel names one) shows "This event was cancelled." and no buttons.
- **Ended** (its end, or its start when it has none, is past and it doesn't repeat): the details, "This event has ended.", no buttons.
- **Already answered:** the answer is shown chosen, and the other two stay available to change it (§5). Where the answer comes from: what you answered in Terno (§4), else your `PARTSTAT` in the invitation itself when it isn't `NEEDS-ACTION` (an organizer's update repeats the answers it has).

Updates and cancellations in **other** conversations aren't looked for (that would be reading every invitation in the mailbox, §7). Google and Outlook thread an event's mail together by subject, which is where updates live.

### 2. The route

`answerRoute(account, imapHost): "email" | "google-calendar" | "outlook-calendar"`, one function in core:

- `gmail` → `"google-calendar"`; `outlook` → `"outlook-calendar"`;
- `imap` at `imap.gmail.com` → `"google-calendar"`; at `outlook.office365.com` / `imap-mail.outlook.com` → `"outlook-calendar"`;
- any other `imap` → `"email"`.

Only `"email"` has buttons today. The other two show the line "Answer in Google Calendar: it already has this invitation." / "Answer in Outlook: it's already on your calendar." The renderer never decides this; the backend's view carries `canAnswer` and why not.

### 3. The parser (`packages/core/src/ics.ts`)

A small, total iCalendar reader for one purpose: no library (the ones on npm parse everything and expand recurrences; we need one event's few fields), never throws (bad input is `null`), bounded.

- **Lines:** CRLF or LF; unfolding (RFC 5545 §3.1); property name, parameters (quoted values, several values), value; text unescaping (`\n \, \; \\`). At most 256 KB of text and 4,000 lines are read; past it, `null`.
- **What it keeps:** `METHOD`; the first `VEVENT`'s (and, if more than one with the same `UID`, that's still one event: the master and its overrides; a message carrying two different `UID`s is `null`, as MS-OXCICAL's "exactly one appointment") `UID`, `RECURRENCE-ID`, `SEQUENCE` (default 0), `DTSTAMP`, `DTSTART`, `DTEND` or `DURATION`, `SUMMARY`, `LOCATION`, `STATUS`, `RRULE` (its `FREQ` and `INTERVAL` only, for "Repeats weekly"), `ORGANIZER` (address, `CN`), `ATTENDEE`s (address, `CN`, `PARTSTAT`, `RSVP`); and each `VTIMEZONE`'s raw lines (for the REPLY) and rules.
- **Times.** `DATE` (all day), UTC (`Z`), floating (no zone: read as the user's own zone, RFC 5545 §3.3.5), and `TZID`. A `TZID` that `Intl` knows (an IANA name) is used directly. Otherwise the message's `VTIMEZONE` for that `TZID` decides: its `STANDARD` and `DAYLIGHT` parts, each with `TZOFFSETTO` and an `RRULE` of `FREQ=YEARLY;BYMONTH=…;BYDAY=…` (`1SU`, `-1SU`, …) or a single `DTSTART`: the observance in effect at that local time. This is what Outlook sends ("Eastern Standard Time" with its rules); no Windows-to-IANA table. A `TZID` with neither is read as UTC and the card shows the zone's name as written, so the time is never silently wrong without a sign.
- **Addresses:** `mailto:` stripped, case ignored; anything else (an `urn:`, a `sip:`) never matches an account.

A message's calendar part is parsed only when its conversation is opened in the reader (§4, §7).

### 4. The backend

- **`invitations.read({ threadId })`** → `InvitationView[]`, one per message of the conversation with a calendar part that parses, at most the newest **20** such messages (a conversation with more is an event's long history; the newest are the ones that matter). For each: read the part's bytes from the local asset store (never the provider; a part not stored yet, or over the cap, gives no card), parse, and work out the view (§1, §2): `{ messageId, attachmentId, method, title, start, end, allDay, zone (the event's IANA name or label), repeats, location, organizer {name, email}, you (the matching attendee's address), status: "open" | "updated" | "cancelled" | "ended" | "notInvited" | "organizer", route, canAnswer, answer: "accepted" | "tentative" | "declined" | null, answering (an answer still on its way) }`.
- **`invitations.answer({ messageId, answer })`** → the new view. The backend reads the invitation again from its own copy (the renderer never sends iCalendar), checks it can be answered (§1, §2; a refusal says why, §6), builds the REPLY (§4.1) and the email (§4.2), and queues it with `store.compose.queueSend` as plan 96 does (`recordReply: false`), threaded under the invitation (`inReplyToMessageId`), then records the answer and kicks the worker. Renderer origin only (not in `MCP_ALLOWED`): agents don't answer for the user in this plan.
- **The answers kept** (`store.settings`, key `invitations.answers`): a list, newest first, of `{ accountId, uid, recurrenceId, partstat, sequence, at, opId }`, at most **500** (older ones drop: by then the invitation's own `PARTSTAT` in later updates carries it). Written in one `settings.update` after the send is queued. When the view reads an answer, an answer whose op **failed** doesn't count (the card shows what was answered before it), one still `queued`/`running` shows as answering. A JSON value in the existing key/value table: no migration, both stores already have it.

#### 4.1 The REPLY (`packages/core/src/itip.ts`)

RFC 5546 §3.2.3, kept to MS-OXCICAL's exactly-one rules:

```
BEGIN:VCALENDAR
PRODID:-//Terno//Terno//EN
VERSION:2.0
METHOD:REPLY
<each VTIMEZONE the copied DTSTART/DTEND/RECURRENCE-ID name, as it came>
BEGIN:VEVENT
UID:…                          (as it came)
RECURRENCE-ID…:…               (only when the invitation has one)
SEQUENCE:n                     (the invitation's)
DTSTAMP:<now, UTC>
DTSTART…, DTEND… or DURATION…  (as they came: the organizer's software matches on them)
SUMMARY:…                      (as it came)
ORGANIZER…:mailto:…            (as it came)
ATTENDEE;PARTSTAT=ACCEPTED;CN=…:mailto:<you, as the invitation spelled it>
END:VEVENT
END:VCALENDAR
```

Lines CRLF, folded at 75 octets without splitting a UTF-8 character (RFC 5545 §3.1); the copied properties are re-serialized from their parsed parts (never raw text with injected line breaks); `CN` quoted when it needs it. `PARTSTAT` is `ACCEPTED`, `TENTATIVE` or `DECLINED`.

#### 4.2 The email

- **From** the account's address (the attendee), **To** the organizer's address. **Subject** `Accepted: {title}` / `Tentative: {title}` / `Declined: {title}` in the account's language for mail (`L()`, as plan 96's unsubscribe mail), `es` "Aceptado: …", "Provisional: …", "Rechazado: …". **Body** one line, `{name} accepted this invitation.` (`es` "{name} aceptó esta invitación."), with the name the account sends as.
- **MIME:** `multipart/alternative` of the text and the REPLY as `text/calendar; method=REPLY; charset=UTF-8` (RFC 6047 §2.4: the parameter equals `METHOD`), base64 (§2.5). `SendPayload` and `SendCommand` gain `calendar?: { method: "REPLY"; ics: string }`; `queueSend` carries it into the op's payload (both stores); `buildRaw` gives it to MailComposer's `icalEvent` (an alternative), `buildRawPortable` adds it as the third alternative by hand. One change per builder covers Gmail, Graph and SMTP, though only SMTP sends it today.
- **In Sent** like any send (the local copy at once, then the server's).

### 5. Undo, change, errors

- **An answer goes at once**, as Apple Mail's, Outlook's and Google Calendar's do: it isn't held for Undo Send (that window is a draft's schedule, plan 158; an answer has no draft, and holding it in the renderer would lose it if Terno quit inside the window). **It can't be taken back, only changed:** the card keeps all three answers, the chosen one marked; picking another sends a new REPLY with a later `DTSTAMP`, which the organizer's calendar takes over the earlier (RFC 5546 §2.1.5). Picking the chosen answer again does nothing.
- **The snack** after an answer: "Accepted. The organizer will get your answer." (Maybe: "Maybe. …", Decline: "Declined. …"), no Undo, since there is nothing to undo exactly.
- **While it's on its way** the chosen answer shows at once (the view the backend answers with); if the send **fails** (the worker's ordinary failure, which already says "Couldn't send …" in the snack, `boot.ts:241`), the card shows the answer before it again and a line under the answers: "Your answer wasn't sent. Check your connection and pick it again." An ambiguous send (`unknown`, never resent) keeps the answer chosen: it most likely went, and picking again is harmless.
- **Refusals** (the backend's, in plain English, `L()`): "This invitation can't be answered from here." (route not email), "This invitation was cancelled.", "There's a newer version of this invitation.", "You're not on the guest list.", "This event has ended.", "Terno couldn't read this invitation."

### 6. The card (`apps/web/src/components/invitation-card.tsx`)

Apple Mail's invitation banner, in Terno's hairlines: a band above the message's body, inside the message's column (the body's margins and content line, never its own), separated from the body by a hairline, no box.

```
[CalendarIcon]  Design review                                    ← title (the reader's subject role, one step down)
                Tuesday 15 December · 10:00–11:00                ← your zone
                16:00–17:00 London time                          ← only when the event's zone differs at that time
                Repeats weekly · Room 4 / https://…               ← muted; a URL is a link (the reader's link opening)
                Ana Ruiz invited you                              ← organizer (name, else address)
                [ Accept | Maybe | Decline ]   Open in Calendar   ← segmented control; link button
                Answer in Google Calendar: it already has this invitation.   ← when there are no buttons, the why
```

- **Controls from the BoardUI port:** the three answers are the **Segmented Control** (`toggle-group.tsx`, `variant="segmented"`, one value, the answer chosen or none), named "Your answer" for screen readers; each item says what it does ("Accept", "Maybe", "Decline"). **Open in Calendar** is a `link-secondary` Button that opens the `.ics` with the system (the existing `openAttachment`): it's how a user without a calendar sync puts the event in Calendar.app. The icon is `Calendar03` (or the nearest calendar glyph already in `@terno/ui/icons`; a new one is a catalog line), `1.15em`, muted, as an icon beside a label.
- **The calendar part's file tile** is left out of the message's files when the card shows (the card stands for it, with Open in Calendar); a message whose part doesn't parse keeps its tile.
- **States:** the status lines of §1 in the muted text role; "Cancelled" also strikes nothing and uses no red (calm: the word says it).
- **Motion:** none beyond the segmented control's own (within `--motion`, none when reduced).
- **Keyboard and screen readers:** the segmented control is one Tab stop with arrows (Base UI), Open in Calendar a Tab stop; no shortcuts (owner: no new AI shortcuts; none needed here either). Focus rings only with Tab (plan 54).
- **Every design:** the card uses type roles, the radius ladder and tokens only, so the five designs and their palettes change it as they change the reader; no structural variant.
- **Full-message view** (`full-message.tsx`) shows the same card in its controls slot.

### 7. The renderer's data

`lib/invitations.ts`: `useInvitations(thread)`: when the open conversation has a message with a calendar part (the renderer knows from `MessageDetail.attachments`, no extra read), one `invitations.read` for it, cached by thread id and the thread's message count, read again after an answer and when an `op` event names an answer's op. Nothing for a conversation without one; nothing in the list.

### 8. Copy (en / es)

| key | en | es |
| --- | --- | --- |
| `invitation.label` | Invitation | Invitación |
| `invitation.answer` | Your answer | Tu respuesta |
| `invitation.accept` / `.maybe` / `.decline` | Accept / Maybe / Decline | Aceptar / Quizás / Rechazar |
| `invitation.invitedBy` | {name} invited you | {name} te invitó |
| `invitation.allDay` | All day | Todo el día |
| `invitation.otherZone` | {time} {zone} time | {time} hora de {zone} |
| `invitation.repeats.daily` … `.yearly` | Repeats daily / weekly / monthly / yearly | Se repite cada día / semana / mes / año |
| `invitation.repeats.every` | Repeats every {count} {unit} | Se repite cada {count} {unit} |
| `invitation.openInCalendar` | Open in Calendar | Abrir en Calendario |
| `invitation.cancelled` | Cancelled | Cancelado |
| `invitation.wasCancelled` | This event was cancelled. | Este evento se canceló. |
| `invitation.updated` | Updated: see the newest invitation. | Actualizada: mira la invitación más reciente. |
| `invitation.ended` | This event has ended. | Este evento ya terminó. |
| `invitation.notInvited` | You're not on the guest list. | No estás en la lista de invitados. |
| `invitation.organizer` | You organized this event. | Tú organizaste este evento. |
| `invitation.inGoogle` | Answer in Google Calendar: it already has this invitation. | Responde en Google Calendar: ya tiene esta invitación. |
| `invitation.inOutlook` | Answer in Outlook: it's already on your calendar. | Responde en Outlook: ya está en tu calendario. |
| `invitation.sent.accepted` / `.tentative` / `.declined` | Accepted. The organizer will get your answer. / Maybe. … / Declined. … | Aceptada. El organizador recibirá tu respuesta. / Quizás. … / Rechazada. … |
| `invitation.failed` | Your answer wasn't sent. Check your connection and pick it again. | Tu respuesta no se envió. Revisa tu conexión y elígela de nuevo. |
| backend `invitation.subject.*`, `invitation.body.*`, `invitation.refused.*` | as §4.2, §5 | as §4.2, §5 |

## Tests

- **core** `ics.test.ts`: unfolding, parameters with quotes and commas, escapes; DATE, UTC, floating, IANA `TZID`; Outlook's "Eastern Standard Time" `VTIMEZONE` on both sides of a DST change; a `TZID` with no `VTIMEZONE`; `RRULE` frequency; `ORGANIZER`/`ATTENDEE` with `CN` and `PARTSTAT`; master plus override with one `UID` kept as one event, two `UID`s refused; caps (size, lines); garbage and truncated input give `null`, never a throw. Fixtures: an invitation as Google sends it, as Outlook sends it, as iCloud sends it (fictional, written for the tests).
- **core** `itip.test.ts`: the REPLY has `METHOD:REPLY`, one `VEVENT`, exactly one `ATTENDEE` with the `PARTSTAT` and no `RSVP`, the invitation's `UID`, `SEQUENCE`, `RECURRENCE-ID` only when it had one, a fresh UTC `DTSTAMP`, the referenced `VTIMEZONE`s; CRLF; folded at 75 octets without splitting a multi-byte character; a `CN` or `SUMMARY` with a line break or `;` can't inject a property; it parses back with `ics.ts`.
- **core** `answerRoute`: each kind and IMAP host.
- **mail** `compose.test.ts` / `compose-portable.test.ts`: a payload with `calendar` gives `multipart/alternative` with `text/calendar; method=REPLY; charset=UTF-8`, the REPLY intact after decoding; without it the output is unchanged.
- **store** (both stores, the conformance suite): `queueSend` with `calendar` keeps it in the op's payload.
- **backend** `invitations.test.ts`: read gives the views (§1: open, updated, cancelled by a later CANCEL in the conversation, ended, not invited, organizer; routes for Gmail, Outlook, Google over IMAP, iCloud); Spam gives none; answer queues one send to the organizer from the account with the REPLY, threaded under the invitation, and records it; changing the answer sends another and the view follows; a failed op's answer doesn't count, the earlier one shows; refusals for each case, and nothing queued; a part over the cap or not stored gives no view; the 500-answer cap.
- **e2e** `invitations.spec.ts`, one `scenario()`: an iCloud-style IMAP account's invitation: the card's details (time in the page's zone, the other zone line), the tile left out, Accept → the snack, Accept chosen, the op's payload carries the REPLY (backend-dev's send log); Decline changes it; an older update shows Updated without buttons; a Gmail account's invitation shows the details and the Google line, no buttons; axe on the card, light and dark (`design-axe.spec.ts` line). Screenshots light and dark, looked at, in macOS and Atelier.

## Performance

- **No ingest change, no migration, no list work.** The part is already stored. Reading happens only when a conversation with a calendar part is opened: ≤ 20 parts of ≤ 256 KB each, parsed in well under the slicer's budget (a 256 KB part is a few thousand lines; `ics.test.ts` times nothing, the bound is the cap). The answer is one `settings.update` and one queued send.
- No timers, no polling: the card reads again on the `op` event it waits for.
- The reader's render: one more component per message with a part; messages without one render exactly as now.

## Out of scope

- Answering Gmail and Outlook invitations through their calendars (the owner's decision above).
- A calendar view, free/busy, conflicts with other events.
- Answering with a comment, proposing a new time (`COUNTER`), delegating.
- Showing a guest's REPLY to the user's own invitation ("Ana accepted").
- Updates and cancellations that arrive in another conversation.
- The phone (its reader has no attachment card yet); MCP agents answering.

## Revisions after the Codex review

Codex's critique of the plan (12 points), all taken, two in part. These override the sections above where they differ.

1. **No "Open in Calendar".** Opening a calendar file is refused on purpose (`core/src/attachment-open.ts`, `apps/desktop/src/opened-attachments.ts:79`). The invitation's file tile stays as it is (Save works); the card doesn't hide it.
2. **The MIME is built by hand in both builders, the same shape:** `multipart/alternative` of `text/plain` (and `text/html` when there is one) and exactly one `text/calendar; method=REPLY; charset=UTF-8`, base64. MailComposer's `alternatives` (not `icalEvent`, which adds a second `application/ics` attachment and a `multipart/mixed`). Tests assert the whole structure in both builders.
3. **The answer is bound to what the user saw.** The card's answer sends `{ messageId, attachmentId, uid, recurrenceId, sequence, stamp, answer }`; the backend re-reads the part and refuses ("This invitation changed. Look at it again.") when any differs. The organizer is exactly one valid `mailto:` address (`isValidEmail`), else no buttons; the card shows its address beside the name. A message with calendar parts for different events gets no card.
4. **The answer and its send are one transaction**, with a duplicate check. A new table, `invitation_events` (both stores), §R1; `SendCommand.invitation` makes `queueSend` write the answer in the same unit as the op, and refuse a second identical answer whose send hasn't failed (it answers the existing op). The handler keeps plan 96's `categorizer.apply`, `notifyChanged`, `kickWorker`.
5. **A newer request asks again.** The answer is kept with the request revision it answered (`SEQUENCE` and `DTSTAMP`). When the invitation shown is newer than the one answered, nothing is chosen and the card says "You answered an earlier version." (all three send). Each REPLY's `DTSTAMP` is later than the event's previous one (at least a second after it, as `DTSTAMP` counts seconds), so quick changes stay ordered for the organizer.
6. **Delivery is in the view:** `delivery: "sending" | "sent" | "failed" | "uncertain" | null` and the op's id, from the op's state (`queued`/`running`, `succeeded`, `failed`, `unknown`). Sending: the answer chosen and "Sending your answer…"; failed: the previous answer chosen and "Your answer wasn't sent. Pick it again to retry."; uncertain: the answer chosen and "Terno isn't sure your answer was sent. Check Sent before picking it again." The card reads again on the `op` event for its op. The snack says "Accepted. Sending your answer to {organizer}." (no Undo).
7. **Each message is judged on its own:** a message in Spam gets no card, in Trash details only, a draft or a message you sent (an organizer's own copy) details only. The renderer's cache is keyed by the conversation's calendar parts (message id, attachment id, asset id) and their messages' places, so a part that finishes downloading, or a message moved, reads again.
8. **Revisions and cancellations beyond the conversation, as far as Terno has seen them (in part).** `invitation_events` also keeps, per account and event (`UID`, `RECURRENCE-ID`), the newest request revision and whether a cancellation was seen, recorded whenever an invitation is read. An older invitation opened after a newer one (or after its cancellation) was read, in any conversation, shows Updated or Cancelled. Not taken: parsing calendar parts at ingest to know of revisions never opened (ingest work for every message's parts; an answer to an older revision is one the organizer's calendar sets aside, RFC 5546 §2.1.5, not a wrong answer). The copy never claims the newest: "Updated: see the newest invitation." shows only when a newer one is known.
9. **The parser keeps every component of the event:** the master (no `RECURRENCE-ID`) wherever it is in the file, and each override's `RECURRENCE-ID`. A REQUEST with a master answers the series; one with a single override answers that instance; several overrides without a master (an ambiguous answer) show details only. A CANCEL may list several instances and needs no `DTSTART`; each named instance is recorded cancelled.
10. **Times are never invented.** An all-day `DATE` without an end lasts one day (RFC 5545 §3.6.1); ends are exclusive. A time in a zone Terno can't resolve (neither IANA nor a usable `VTIMEZONE`) is shown as written with its zone's name, never converted, and counts as ended only once it is past in every zone (its wall time plus 14 hours). The conversion reuses `packages/ai/src/dated.ts`'s zone arithmetic where it fits, moved into core.
11. **Outgoing words in the mail's language** through forwarding's locale resolver and `tIn()` (`backend/src/forwarding.ts:401`), tested in Spanish. The provider lines don't claim the invitation is on the calendar: "Answer in Google Calendar to keep your calendar right." / "Answer in Outlook to keep your calendar right."
12. **Tests and gates:** e2e through `smtpCapture: true` (the REPLY read off the captured message); the part read through the store's yielding attachment reader; at most 20 parts tried per read, invalid ones counted; `ics.perf.test.ts` times the worst-case part (256 KB) against the slicer's budget; `pnpm test:all` for the store change; the UI rating if the rated screens include an invitation (§R2).

### R1. `invitation_events` (both stores)

```sql
CREATE TABLE invitation_events (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  recurrence_id TEXT NOT NULL DEFAULT '',  -- '' the series
  seen_sequence INTEGER NOT NULL,          -- the newest request revision read
  seen_stamp TEXT NOT NULL,                -- its DTSTAMP (UTC, iCalendar form)
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  answer TEXT,                             -- the store checks: accepted, tentative, declined (plan 267: no list)
  answer_sequence INTEGER,
  answer_stamp TEXT,                       -- the request DTSTAMP answered
  reply_stamp TEXT,                        -- the last REPLY's own DTSTAMP
  answered_at INTEGER,
  op_id TEXT,
  PRIMARY KEY (account_id, uid, recurrence_id)
) WITHOUT ROWID;
```

Shape only (a new table). Bounded by the invitations the user opens; an account's rows go with it. IndexedDB: the same records in a `invitation_events` store keyed `[account_id, uid, recurrence_id]`, removed with the account. The store's `invitations` module: `get(accountId, keys)`, `noteSeen(accountId, revisions)` (keeps the newest revision and any cancellation, never goes back), and `queueSend`'s `invitation` field writing the answer in the send's transaction. Conformance tests cover each in both stores.

### R2. The UI rating

The rated screens (`docs/ui-rating.md`) are checked when building: if none shows an invitation, the card changes none of them and the rating isn't run; the card's light and dark screenshots, in every design, are looked at instead.

## What was built

Twelve commits on `t3/invitation-answers`: the plan; core (the parser, the REPLY, the card's view, zone arithmetic shared with plan 210); mail (the REPLY as the last alternative in both builders); the store (`invitation_events` in SQLite v101 and IndexedDB v50, the answer written in the send's transaction, conformance); the backend (`invitations.read` / `invitations.answer`, renderer only); the reader's card; three commits of fixes from Codex's two code review rounds; this write-up; the phone's worker bundles regenerated; and the renumbering. The plan was numbered 458, 459, 460 and 463 in turn while other work took those numbers on main; it landed as 464.

Where it differs from the design above:

- **§6: no Open in Calendar** (revision 1), and the card is a hairline box (the radius and border of Put away's box, plan 282) above the body, not a band: the content line is the card's own, as Put away's is. The file tile stays.
- **§5: a failed send** shows the answer that stood before it (Terno's earlier answer whose send didn't fail, else the invitation's own word for you), and "Your answer wasn't sent. Pick it again to retry." The snack is "Accepted. Sending your answer to {name}." (revision 6).
- **§7: the renderer's data** (`apps/web/src/lib/invitations.ts`): read each time a message with a calendar part shows (one read a conversation, the other messages of the render joining it), when its parts or place change, when a send a card shows moves on, and after an answer; one read in flight a conversation; 12 conversations kept, so going back shows what was read at once and then what's true.
- **§8: the copy** is the catalog's `invitation.*` keys (en and es); the other zone reads "4:00 – 5:00 PM (Central European Time)", the zone's name as Intl gives it in the reader's language, or the VTIMEZONE's name as written.
- **The full view** (`full-message.tsx`) shows the card above the mail, through `HtmlBody`'s `fullHeader`.
- **The REPLY** leaves out DTSTART, DTEND and DURATION when DTSTART names a zone the request didn't define (Google's and Apple's IANA names without a VTIMEZONE): a REPLY must define each zone it names (RFC 5546 §3.2.3) and those times are optional in a REPLY. The RECURRENCE-ID stays as written: the organizer matches the instance on it.
- **Only the shown event's times are resolved** (the series, else the first instance): the other instances carry their revisions, which is all a card needs of them.

## What Codex's code review changed

Codex reviewed the six feature commits (15 findings). Thirteen were fixed, each with a regression test (the test for #1 was checked to fail without its fix):

1. A REPLY (your answer synced back into Sent, or a guest's) was recorded as a revision and made the invitation look Updated: only REQUEST and CANCEL parts are noted (backend test).
2. The send didn't re-check what another window may have read since the card: `checkAnswer` refuses, in the send's transaction, an answer to a revision a newer one or a cancellation (the event's, or the series' for an instance) has overtaken (conformance, both stores).
3. `mailto:` addresses are percent-decoded (RFC 6068), and one that decodes to more than one address or a control character is none (core test).
4. A changed answer whose send failed erased the one that stood: `invitation_events` keeps the answer behind the latest (`prev_answer`, `prev_answer_sequence`, `prev_answer_stamp`, `prev_op_id`, added to the unreleased v101), and the card shows it while the latest one's send has failed (core, conformance and backend tests).
5. A reschedule that repeats your old PARTSTAT no longer reads as answered: once Terno answered an earlier revision, the invitation's own word doesn't stand in (core test).
6. Hundreds of zoned instances took 143–613 ms to parse: zone formatters are kept (64 at most), and only the shown event's times are resolved (perf gate with 300-odd moved instances).
7. The renderer kept a conversation's first read: now it reads again each time a message with a calendar part shows (back from Trash, reopened after a cancellation was read elsewhere), and a failed read is retried on the next showing (web test).
8. A send that settled before the card knew its op could leave it at Sending, and reads could cross: one read in flight a conversation, one more after it when asked meanwhile, and a read after every answer (web test).
10. Two different calendar parts with one UID were collapsed into one card: only identical scheduling messages (method, instances, revisions) collapse; parts that differ make no card, and every request and cancellation read is still noted (backend test).
11. A REQUEST without DTSTART, or without a UTC DTSTAMP, has no buttons; a date no calendar has (February 30) is no date (core tests).
12. The REPLY named zones it didn't define: see "What was built" (core test).
13. A DURATION's days now count on the event's calendar and its hours as elapsed time, so a day across a DST change is 23 or 25 hours, for IANA zones and VTIMEZONEs alike (core test).
15. The full-message view had no card: it has it, answerable from the keyboard (e2e).

Not taken, as rare: **9**, a cancellation of "this and future" instances (`RANGE=THISANDFUTURE`) cancels only the instance it names; **14**, a time inside the hour a VTIMEZONE's clock skips (an event set at 2:30 on the spring-forward night, in an Exchange-defined zone) reads with the new offset rather than the old one. The IANA path handles that hour already.

### The second round

Codex then checked the fixes (8 findings; #1, #2, #5, #13 and #15 held). Fixed, each with a regression test that fails without it:

- **#3 again:** the card named you as the invitation spelled it (`Sam%40example.com`), so the backend couldn't find the attendee to answer as: `you` is the decoded address; the REPLY keeps the invitation's spelling.
- **#4 again:** two quick changes that both failed lost the answer that had gone: an answer still on its way doesn't displace one known to have gone.
- **#11 again:** a DTSTAMP that names no real time (`20270230T120000Z`, `BAD`) is no revision: never recorded, and the request has no buttons.
- **#12 again:** an instance whose RECURRENCE-ID names a zone the invitation doesn't define has no buttons: the REPLY must name the instance as the organizer did, and can't define that zone.
- **#8 again:** a send that settles while a read is out is read again, and a read that began before an answer never shows over the answer's card.
- **#7 again:** after a reconnection the conversations kept are read again (a card on screen stays mounted, so nothing else would ask).
- **#6 again:** a conversation's many repeats of an event are recorded as one revision each (one row lookup an event).
- **#10 again, in part:** a message the 20-part cap cuts short gets no card. Not taken: two parts that agree on UID, SEQUENCE and DTSTAMP but differ in content (an organizer contradicting itself within one revision).

Review rounds stop here: what's left is rare.

## Checks

- Unit: core (ics, itip, invitations), mail (compose-portable, compose-wire), backend (invitations, forwarding, architecture), web (invitations, invitation-time), ai (dated: the shared zone arithmetic), db (migrations, migrations-shipped), idb (the upgrade tests), ui (source-scan); the store conformance for plan 464 on SQLite and IndexedDB.
- e2e `invitations.spec.ts` (macOS): the iCloud card's details, Accept, the REPLY read off the captured SMTP message, a reload keeping it, Decline, the same answer again sending nothing, the full view answered by the keyboard, Gmail's details-only card; axe in light and dark.
- Perf: `ics.perf.test.ts`, the largest part the caps allow at p50 3.5 ms and 334 moved instances at 1.3 ms (≤ 5 ms each); `migrations.perf.test.ts`, v101 within its second.
- Screenshots in light and dark, macOS and Atelier, looked at.
- The UI rating wasn't run (R2): no rated screen shows an invitation.


## The owner's review: one line, only where Terno answers

The owner, on the screenshots: "i'm concerned about google calendar invitations and other invitations that already tell this information , and we would be duplicatingit basically". Google Calendar's and iCloud's invitation emails already carry the title, the time, the place, the guests and their own answer links, so the card repeated the body. Asked between one line, answers only, a card only when the body lacks details, and keeping the card, the owner picked **one line**:

- **Plain IMAP accounts (the email route):** one row above the body on the body's content line, with no box and a hairline under it. It holds a calendar icon, the time in the reader's zone (with "your time" when the event's own zone keeps another clock, since the body may show that one), and Accept · Maybe · Decline at the end of the line. The title, the event's own zone, repeats, the place and the organizer are gone: the body says them.
- **When the row says something the body can't:** an invitation updated or cancelled since this email keeps the row, with that line in place of the answers. A failed, uncertain or still-sending answer, or an answer to an earlier version, adds one muted line under the row.
- **No row at all:** in Gmail and Outlook (their calendars already hold the invitation, and Google's body links answer in Google Calendar). Also none for the cancellation itself, an ended event, your own event, one you aren't invited to, one Terno can't answer, and in Trash. Each of these emails says what it is itself.
- **The `.ics` tile stays:** opening it is how a plain IMAP user puts the event in Calendar.app (Terno doesn't sync calendars). So the tile is kept, not hidden as the question first proposed.
- **Copy:** `invitation.yourTime` "your time" / "tu hora". The keys only the old card used are removed from both locales.

### What Codex's review of the one line changed

Five findings, all fixed. Each has a test in `apps/web/src/components/invitation-card.test.tsx`, and the three new behaviours' tests fail without their fix:

1. **A failed or uncertain answer** disappeared once the event ended or went to Trash. Such an answer now keeps the line, whatever the state.
2. **The organizer was hidden.** The answer goes to the organizer, who isn't always the sender (an assistant, a shared calendar). When they differ, the line says "Your answer goes to {who}." before anything is picked.
3. **"Pick it again to retry"** showed with no answers left to pick. With none, it says "Your answer wasn't sent." or "Terno isn't sure your answer was sent. Check Sent."
4. **"Answer the newest one"** showed to someone who isn't a guest (a forwarded invitation). The line now needs you on the guest list.
5. **The e2e check that Gmail shows no line** could pass before the read landed. The component test sets the views by hand, so an absent line there is a decision, not a wait. The e2e spec dropped the Gmail check and gained the updated-since scenario.
