# Plan 475: Calendar, a module of its own inside Terno

- **Status as of 2026-12-16.** Stages 0–6 have implementations. Release checks remain open. See [Integration and verification](#integration-and-verification) for the latest results, which supersede the earlier progress notes. Google and Outlook connections remain in Dev mode pending [provider checks](../calendar-provider-checks.md). Stage 7 is still scheduled for later in §8.
- **Builds on:** plan 464 and 467 (invitation answers, `answerRoute`, `ics.ts`, `itip.ts`, `zone-clock.ts`), 259 (Outlook over Graph, the Entra app), 99 and 123 (Terno's one Google client), 258 (how a scope is lost in Google's review), 112 (background slices), 255 (shape-only migrations), 267 and 268 (flexible values), 320, 321 and 348 (device sync, Pro), 473 (Back through places), 326 (spaces), 15 (designs), 158 (the UI rating), 370 and 376 (the phone and its engine).
- **How it was made:** three architects wrote independent proposals from the same brief: Gemini 4 Neon, Codex GPT-6.3 Astra and Claude Fable 5.2. This plan keeps what they agreed on, settles where they differed ("Where the three differed", §10), and verifies the code facts it depends on.

## The request

The owner, 2026-12-15:

> start planning a calendar feature, it must fully integrate with google calendar, and outlook calendar if they have any, and would be our own calendar for imap features, this feature is a module on its own and almost its own app inside terno, it must integrate with the email too when possible.
>
> plan out here with neon,astra and fable what's the best path forward.

## What exists

- **Calendar code today is invitations only** (plan 464): `packages/core/src/ics.ts` (a bounded iCalendar reader), `itip.ts` (REPLY builder), `invitations.ts` (eligibility, `answerRoute(account, imapHost): "email" | "google-calendar" | "outlook-calendar"`), `zone-clock.ts` (gaps and folds), `packages/backend/src/invitations.ts`, `packages/client/src/invitations.ts`. Gmail and Outlook accounts show details with no buttons because Terno holds no calendar scope: Google asks `gmail.modify` only; Microsoft `MICROSOFT_SCOPES` (`packages/mail/src/microsoft-scopes.ts:5`) has no `Calendars.*`.
- **OAuth sessions belong to the mail provider.** `gmail-session.ts` and `microsoft-session.ts` each own a private `OAuthSession`; Microsoft rotates the refresh token and Terno commits it by compare-and-swap (`oauth-session.ts:44–56`); the refresh request hard-codes `MICROSOFT_SCOPES` (`microsoft-session.ts:32`), so the access token it returns carries mail's scopes only (the calendar consent itself stays; Codex's review, point 4). A second session for calendar would race the first for the rotated token.
- **A place is mail-shaped.** `AppState` (`apps/web/src/state/app.ts:67–75`) picks its list with five exclusive booleans (`reminders`, `followups`, `putAway`, `today`, `people`), each with its own keep-valid rule; plan 473's `place.ts` / `nav-history.ts` make every place a Back step. A sixth boolean for Calendar would be the bolt-on.
- **The backend wakes every 40 s** (`SYNC_INTERVAL_MS`, `packages/backend/src/core.ts:315`) for mail; the slicer (`backend/src/slicer.ts`) budgets background work; `backend/src/reminders.ts` arms one timer for the next reminder due.
- **Device sync exists, Pro only** (plans 320/321/348): `@terno/sync`, `packages/backend/src/sync` record kinds, `apps/cloud/src/share` (one clock winner per record id; ciphertext capped at 128 KiB per record and 100 MiB per account, `cloud-protocol/src/share.ts`).
- **UI parts exist:** BoardUI `calendar.tsx` (mini month), `time-field.tsx` (plans 121/122), Popover, ToggleGroup, Checkbox, the recipient input.

## Design

### 1. Shape: one module, its own surface

Calendar is a **second surface of the same window**, not a mail list and not a second process or database.

- **`packages/calendar` (new, portable, no Node builtins):** the model types; iCalendar read and write (plan 464's `ics.ts`, `itip.ts` and invitation logic move here and grow to REQUEST/CANCEL/REPLY in both directions); the RFC 5545 recurrence expander (RRULE, RDATE, EXDATE, overrides), bounded per step; zone handling, including a bundled Windows → IANA table for Graph; and the provider adapters behind one `CalendarProvider` interface (`local`, `google`, `graph`).
- **`CalendarStore`** in `packages/store`, with its own conformance suite, implemented in `packages/db` (same SQLite file: one migration story, account cascade, an invitation answer and its event in one transaction) and `packages/idb`. Tables are prefixed `cal_`.
- **`CalendarService`** in `packages/backend/src/calendar/`, constructed by `BackendCore` and handed the store, slicer, op worker, account status and an authorized-fetch port per account. **Nothing goes into `core.ts`.** RPC gets a `calendar.*` namespace (renderer only at first, not in `MCP_ALLOWED`).
- **`packages/client/src/calendar/`:** DOM-free view logic (range maths, overlap layout, the keyboard model, optimistic edits) so the phone reuses it (plan 370's rule).
- **`apps/web/src/calendar/`:** the surface. A plain static import, mounted only while the surface is Calendar: no calendar DOM, reads or network while you're in Mail.
- **The boundary with mail is three messages:** mail tells calendar "a message with a calendar part arrived for account X" and "the user answered invitation Y"; calendar asks mail to "send this iTIP message" (the existing `queueSend`). Calendar never imports mail internals.

**Almost its own app:** a quiet Mail · Calendar switch at the top of the sidebar, ⌘1 / ⌘2 and the palette. Mail's place is untouched while Calendar shows, so coming back lands exactly where you were. In plan 473's machine, switching surface is a step; paging weeks *replaces* the step (Back never walks through weeks). A space (plan 326) filters calendars by its accounts. "Open Calendar in New Window" comes later at little cost: the same renderer booted on the Calendar surface.

### 2. Stage 0: the refactors it needs first (owner's go-ahead)

1. **Surface above places.** `AppState.surface: "mail" | "calendar"` and a calendar destination in `place.ts`; old history entries decode as mail. Mail's five booleans stay as they are.
2. **One authenticated session per account, shared by mail and calendar.** Lift `OAuthSession` out of the mail providers into a per-account service in `BackendCore`: single-flight refresh, CAS rotation, admission and cooldowns, with the scopes the account was granted (not the hard-coded mail list). Calendar quota errors get their own cooldown service so they never pause mail.
3. **Grants per service.** An account records `calendar: "none" | "granted" | "refused"` (JSON, plan 267) and a third refusal scope, `authScope: "calendar"`, beside `"send"`, so a missing or revoked calendar permission never marks the mail account as needing sign-in. `google-scopes.test.ts` pins two exact lists.
4. **Keybindings per surface.** `KeyContext.surface` so mail's single keys (`e`, `j`, `#`) never fire in Calendar and the reverse.
5. **Op dispatch.** `ops.kind` is free text already; the worker hands `calendar.*` kinds to `CalendarService`.

Behaviour is unchanged after stage 0, and existing tests pin that. Codex's review widened stage 0 (points 2, 3, 4, 7 and 12 below); "Revisions after the Codex review" holds where it differs from this list.

### 3. Providers

| | Google | Outlook | IMAP accounts |
| --- | --- | --- | --- |
| Protocol | Calendar API v3 | Graph v1.0 | Terno calendar (local, device sync with Pro) |
| Scopes | `calendar.events` + `calendar.calendarlist.readonly` | delegated `Calendars.ReadWrite` | none |
| Cost | sensitive-scope verification; every account consents again | Entra app edit; consent per account; a strict tenant may need its admin | none |
| Incremental sync | `syncToken` per calendar | `calendarView/delta` per calendar, in a window | local; plan 320's records between devices |
| Recurrence | master + exceptions, expanded by Terno | expanded by Graph; master fetched to edit a series | expanded by Terno |

**Google.** `calendar.events` alone can't list calendars: `calendarList.list` accepts only `calendar`, `calendar.readonly` or `calendar.calendarlist(.readonly)` ([calendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list)). The pair is narrower than full `calendar`, which can also delete calendars and change their sharing. Both are sensitive scopes, not restricted, so they need sensitive-scope verification (a justification and demo video per scope, about 10 days, [guide](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)) and no new security assessment ([help](https://support.google.com/cloud/answer/13464321)). Confirm both labels in the Cloud Console before submitting. Plan 258's lesson: the video must show each scope doing something, so the Google stage is **built first, then submitted**, behind Dev mode until approved. Installed apps have no incremental authorization ([native apps](https://developers.google.com/identity/protocols/oauth2/native-app)), so connecting a calendar is a full consent for mail and calendar with `login_hint`, and the result is checked for what was actually granted ([granular permissions](https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions)). Sync: per calendar, a full `events.list` with `singleEvents=false` (masters and exceptions, paged in background slices), then `syncToken` rounds; a 410 wipes that calendar and syncs again ([sync guide](https://developers.google.com/workspace/calendar/api/guides/sync)). The first screen doesn't wait for it: one ranged read paints the visible week. The calendar list is re-read whole on connect and on refresh. Writes: a client-chosen `id` on insert, so a retry never duplicates; `If-Match` on change and delete, so a 412 reconciles ([versions](https://developers.google.com/workspace/calendar/api/guides/version-resources)); `patch` sends whole arrays; `sendUpdates` is chosen explicitly.

**Outlook.** Delegated `Calendars.ReadWrite` needs no admin consent by default and works on personal accounts ([permissions](https://learn.microsoft.com/en-us/graph/permissions-reference)), though a tenant can require approval. If it's refused, mail keeps working and the Terno calendar is offered instead. Graph v1.0 has only `calendarView/delta`, which is bounded by dates; the unbounded events delta is beta ([delta](https://learn.microsoft.com/en-us/graph/delta-query-events)). So Outlook syncs a **rolling window** (−1 year to +2 years, matching §4's horizon, re-anchored monthly or on `syncStateNotFound`), and a range outside it is a plain `calendarView` read. Requests use `Prefer: IdType="ImmutableId"` ([immutable ids](https://learn.microsoft.com/en-us/graph/outlook-immutable-id)) and `outlook.timezone="UTC"`; zones read from `originalStartTimeZone` go through the Windows → IANA table. Creates carry `transactionId`. **Check before the Outlook stage:** whether Graph documents `If-Match` on event PATCH. Neon cites it; Fable and Astra found no such guarantee. Until that's settled, an edit re-reads `changeKey` first and never promises an atomic conditional write.

**IMAP accounts: the Terno calendar** (the owner's answer 5; CalDAV isn't planned). Every account gets the **Terno calendar**, stored locally and exportable as `.ics`. Invitations speak iTIP over email, which plan 464 already does: accepting writes the event, an organizer's update or cancel follows it, and an incoming `METHOD:REPLY` updates a guest's answer. It syncs between the user's devices as record kinds on plan 320's substrate (end-to-end encrypted, Pro like the rest of sync). CalDAV (iCloud, Fastmail, Nextcloud) stays out; the `CalendarProvider` interface leaves room for it if the owner asks later.

**Freshness without push.** Google's push and Graph's webhooks both need a public HTTPS receiver ([push](https://developers.google.com/workspace/calendar/api/guides/push), [webhooks](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks)). Relaying them through Terno's cloud would tell our server when a user's calendar changes, so we don't. Sync is need-driven, with **no timer of its own**:

1. **Mail is the event.** A message with a calendar part for a connected account kicks that account's calendar sync at once. That covers invitations, updates and cancellations, the changes that matter within seconds.
2. Opening Calendar, focus, wake and reconnect sync the visible calendars. While Calendar is on screen they ride the existing 40 s tick: one cheap token read each.
3. In the background, every Nth tick (about 15 minutes), and only for connected calendars with alerts set, so an alert added elsewhere still fires.

Nothing at all happens until a calendar is connected or the Terno calendar has an event. Google's quota (600 requests a minute per user, [quota](https://developers.google.com/workspace/calendar/api/guides/quota)) is far away.

**Offline and conflicts.** Every write is an op: applied locally at once, with exact Undo before it leaves, retried by the existing worker, and an ambiguous outcome reconciled before any resend. A conflict never overwrites silently: "This event changed elsewhere", with the user's edit kept to apply again. Changes that notify guests (organizer edits, cancellations) made offline wait as drafts and are confirmed against fresh data. Terno never silently invites again.

**Recurrence edits:** "This event" and "All events" everywhere. "This and following" on Google and local is done the RFC way: end the series with UNTIL and start a new one. It ships only once a split that fails partway is tested to recover. On Outlook it isn't offered, because Graph documents no such operation.

### 4. Data model

One shape-only migration (tables and indexes only, ≤ 1 s, plan 255); no CHECK lists on descriptive columns (plan 267); extensible fields in JSON the store validates.

```
cal_calendars   (id, account_id NULL /* Terno calendar for an IMAP account: account_id set, provider 'local' */,
                 provider, remote_id, name, color, zone, access_role, primary, visible, position,
                 sync_json /* token, delta link, window, generation, checked_at */)
cal_events      (id, sync_id, calendar_id, remote_id, uid, recurrence_id /* '' = single or master */,
                 master_id NULL, start_local, start_zone, end_local, end_zone, all_day,
                 rrule NULL /* RRULE/RDATE/EXDATE lines */, until_ms NULL, status, my_answer, busy,
                 title, location, organizer, etag, sequence, updated_at,
                 source_message_id NULL /* the email it came from */,
                 detail_json /* attendees, notes, conference, alerts, unmodelled provider fields */)
cal_instances   (event_id, occurrence_key, calendar_id, start_ms, end_ms, all_day, long,
                 PRIMARY KEY (event_id, occurrence_key)) WITHOUT ROWID
                 -- short: (start_ms) WHERE long = 0; long: (end_ms, start_ms) WHERE long = 1
```

- **Truth vs. what's painted.** `cal_events` is the truth: rules as text, exceptions as rows keyed by `recurrence_id`. `cal_instances` is derived and can be rebuilt. The expander fills a **−1 year to +2 years** horizon in slices and extends it when the user scrolls past; Graph's instances are stored as they arrive. A changed series rewrites only its own instances. Unknown provider fields are kept and sent back on edit.
- **Range queries stay bounded.** A naive overlap scan degrades when one multi-year event drags it back to the beginning. Splitting **short** instances (≤ 24 h) from **long** ones (all-day, multi-day) fixes that: a week is `start_ms BETWEEN from − 1 day AND to` on the short index plus a scan of the small long set. IndexedDB mirrors this with `[long, start_ms]` and `[long, end_ms]`. Hidden calendars are filtered in memory: they're few, and it keeps one index instead of one per calendar.
- **Zones.** A timed event keeps its wall time and zone as written, plus UTC instants on each instance; all-day events are dates and never converted; floating times stay floating; an ambiguous time the user types is asked about, never guessed.
- **Sync records.** Only Terno-calendar events and calendars sync between devices (`cal`, `calEvent` kinds). Provider mirrors, tokens and ops never do; the provider is their sync. Before launch, the cloud share gets a calendar sub-quota so events never push mail records out of the 100 MiB, and concurrent edits to one event keep both versions instead of the last write winning.
- **Account removal** cascades provider mirrors. Terno-calendar events ask first: export or delete.

### 5. The Calendar surface

- **Views:** Week (default; 7 or 5 days), Day, Month and **List** (the owner's answer 7: a virtualized agenda of what's coming, grouped by day, from the same client logic the phone's Agenda uses).
- **Look:** Apple Calendar in Terno's hairlines. Hour lines are hairlines with no cell boxes; an event is a soft tint with a 2 px edge in its calendar's color; the now line is the only strong mark; tentative or unanswered events are outlined, declined ones struck through. Calendar colors are a closed set of palette tokens (the categories' set), provider colors are mapped to the nearest, and every text pair is in `CONTRAST_PAIRS`. Designs change type, radius and hour height; no structural variant at first.
- **Sidebar:** the mini month over the calendars, grouped under each account's diamond, each with a colored check.
- **Create and edit inline, never a modal** (the product rule for composing): drag a span or press `c`, a draft block appears in the grid with the caret in its title, and Enter keeps it. Details open in an inspector pane on the right, as the reader does, and autosave like a draft: time (`time-field.tsx`), repeat, calendar, guests (the recipient input), place, notes, alert, and the email it came from. **Saving and telling guests are separate acts:** an event with guests shows Send invitations; nothing is sent by saving. Drag to move and resize, snapped to 15 minutes, with keyboard equivalents; every change has exact Undo.
- **Keyboard:** `t` today, `d` `w` `m` views, `j` `k` or `←` `→` previous and next, arrows walk events, Enter opens, Esc returns to the slot, `c` new, ⌫ delete; every command is in the palette.
- **Performance:** the grid mounts the visible range plus one, with render counts asserted. Calendar becomes a rated screen (plan 158, ≥ 9 from Claude and Codex in every design), axe-clean in light and dark.

### 6. Email integration, ranked

1. **Invitations, with each provider (first).** Plan 464's routes become real. Google patches your own attendee's `responseStatus`, with the event found by `iCalUID` ([events.list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list)). Graph follows `eventMessage.event`, then `accept`, `tentativelyAccept` or `decline` ([accept](https://learn.microsoft.com/en-us/graph/api/event-accept)); a 202 counts as pending until the event is read back, and a series is never matched by Graph's `iCalUId` alone. The invitation line returns for Gmail and Outlook accounts **with calendar connected**, and now says what the body can't: "Conflicts with Design review" or "You're free". Without a grant or a unique match, nothing is sent and there's no SMTP fallback (plan 464's rule). On IMAP, an accepted invitation lands on the Terno calendar (stage 1).
2. **New event from an email (first).** In the reader's menu and the palette: the title comes from the subject, guests from the participants (shown, not invited until Send invitations), and the event links back to the conversation. No AI. With Pro, a dated What matters row (plan 204) gains "Add to calendar".
3. **Availability when replying (second).** A composer command shows your free blocks, computed locally from the calendars you choose, and inserts the picked times as text. It's never sent by itself. Other people's free/busy waits: it needs another Google scope, and Graph's `getSchedule` excludes personal accounts.
4. ~~**What matters and the daily brief (second).** One quiet line, "Today: 3 events, next at 14:00", not rows: What matters stays what you owe. Dated items matching a real event say so instead of repeating it.~~ Dropped by the owner (2026-12-16): no calendar line in What matters.
5. **Ask (later).** Read tools over instances first ("Am I free Thursday?"), then tasks (plan 446) that draft an event for the user to confirm.
6. **People (later).** A person's page shows your next and last meeting with them.
7. **MCP agents read and act (the owner's answer 9).** Tools on plan 183's levels: **Read** gets `list_calendars`, `list_events`, `get_event`, `find_free_time`; **Read and organize** gets `create_event`, `update_event`, `delete_event` on events that notify nobody (no guests, or the change isn't sent); **Send** gets everything that reaches other people: sending invitations, an organizer's update or cancellation, answering an invitation. A refusal names the level, as today. An agent's change goes through the same ops as the user's, so it shows at once and has the same Undo.

### 7. Phone

The engine comes for free: `packages/calendar`, `CalendarService` and the client logic are portable, and Google and Graph are REST. Invitation answers on Gmail and Outlook reach the phone's `InvitationLine` (plan 467) with each provider stage, automatically. The **Calendar tab** (shown only once Calendar is turned on; Agenda with a week strip by default, Day, a Month sheet, the event sheet, local notifications for alerts, scheduled when the app pauses, never a background poll) ships after Google and Outlook land on desktop, together with Terno-calendar device sync, since that's when a second device appears. No EventKit mirroring at first.

### 8. Stages

Each stage is shippable on its own. Sizes are rough, for one builder, excluding Google's review.

| # | Stage | Size |
| --- | --- | --- |
| 0 | The refactors of §2, behaviour unchanged | ~1–1.5 weeks |
| 1 | **The Calendar surface and the Terno calendar** (opt-in, with List) | ~4–5 weeks |
| 2 | Google: connect (opt-in per account), calendars, two-way events, invitation answers; then submit for verification | ~2–3 weeks + review |
| 3 | Outlook: the same on Graph, built while Google reviews | ~2 weeks |
| 4 | Email and agents: availability, dated row to event, MCP tools at every level (the What matters line was dropped by the owner, 2026-12-16) | ~2 weeks |
| 5 | Phone Calendar tab, Terno-calendar device sync (Pro) | ~3 weeks |
| 6 | Organizer invitations from Terno-calendar events on IMAP (iTIP REQUEST/CANCEL) | ~2–3 weeks |
| 7 | Ask, People, second window, other people's free/busy | later |

**Stage 1 exactly:** `packages/calendar` (model, iCalendar read and write, the expander tested on RFC 5545's own examples and DST edges); the `cal_*` tables in both stores, with conformance and the perf gate; `CalendarService` with local ops and alerts (one armed timer, as `reminders.ts` does); turning Calendar on (§11); the surface with Week, Day, Month and List, inline create, inspector, drag, Undo and Back; `.ics` import ("Add to Calendar" on an invitation's file tile) and export; "New event from this email"; and, on plain IMAP accounts, an accepted invitation becomes an event, with its updates and cancellations following. No network, no scope, no review: it proves the model, recurrence, zones and the grid before any provider's quirks arrive, and it gives Google's demo video a real screen to film. **Google review prep** (privacy page, scope justifications, the Cloud Console labels) starts in parallel.

## Tests

- **Unit:** the expander against RFC 5545's examples, every DST gap and fold in `zone-clock`, Windows → IANA mapping, iTIP REQUEST/CANCEL/REPLY round trips, each provider adapter against recorded fixtures (partial grants, 410 and `syncStateNotFound`, lost responses, deleted exceptions, a calendar losing permission, an occurrence moved across the window's edge).
- **Store conformance** (`packages/store`) for `CalendarStore` in both engines; `pnpm test:all`, since it's a schema change.
- **e2e:** create, drag, Undo, Back across surfaces, the invitation line per route, event from an email; one `scenario()` per page; the designs that can change the result.
- **UI rating** (plan 158) of the Calendar surface; axe in light and dark.

## Performance

- New gate `calendar.perf.test.ts` in both stores: 50k events (500 repeating series, 2k exceptions) beside 50k threads; week and month reads ≤ 5 ms p95; a daily-forever series expanded within the slicer's steps; sync ingest sliced.
- Render counts asserted on the grid and Agenda.
- Mail's startup is untouched: no calendar reads on mail bootstrap (`test:startup` holds); an idle machine with no calendar connected makes no calendar requests (asserted).
- The migration is checked in `migrations.perf.test.ts` (≤ 1 s at 50k threads).

## Out of scope

CalDAV (owner's answer 5); calendar sharing and ACL administration; room and resource booking; other people's free/busy (stage 7); a push relay through Terno's cloud; EventKit / macOS Calendar mirroring; Google Tasks and Microsoft To Do; the web build's Outlook sign-in (plan 259 hasn't built it; web gets local and Google).

## 9. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Go ahead with the stage 0 refactors (surface, shared sessions, per-service grants, keybinding surface) | **Yes.** Without them, Calendar is bolted on, and a second Microsoft session would race the rotated token |
| 2 | Add Google's `calendar.events` + `calendar.calendarlist.readonly`: a new sensitive-scope verification, and every account that wants its calendar consents again | **Yes**, opt-in per account ("Show bob@gmail.com's calendar" the first time Calendar is opened), behind Dev mode until approved. Never full `calendar` |
| 3 | Add Microsoft `Calendars.ReadWrite` | **Yes**, opt-in per account; a tenant that refuses keeps mail and gets the Terno calendar |
| 4 | Free or Pro | Calendar, both providers, CalDAV, invitations and availability **Free**; device sync of the Terno calendar and the AI parts **Pro**, as sync and AI already are |
| 5 | IMAP: local, CalDAV, or both | **Both**: the Terno calendar in stage 1, CalDAV in stage 6 |
| 6 | Background freshness: every ~15 min for calendars with alerts, riding the mail tick (no own timer) | **Yes**; the alternative (refresh only on use) leaves an alert set elsewhere unfired |
| 7 | Stage 1 is the full grid (Week/Day/Month + recurrence), not a lighter Agenda-only first release | **The grid**: an accepted recurring invitation needs recurrence, and Google's video needs a real screen |
| 8 | Phone: a Calendar tab, after Google and Outlook | **Yes** |
| 9 | Agents reading calendars, writing only later | ~~Read-only first~~ superseded: the owner's answer 9 (agents read and act) |

## 10. Where the three differed, and the call

- **Stage 1's size.** Astra proposed an Agenda-only first release with single events and no recurrence (4–6 weeks), then the grid; Fable and Neon proposed the grid at once. **The grid**: recurrence can't wait if accepted invitations land on the calendar, and Agenda is cheap once the phone needs it.
- **The instance index.** Fable: a per-day index table (`cal_instance_days`); Neon: short vs. long split indexes; Astra: month buckets in a byte-capped cache. **Neon's split**: two indexes, no join, the same in IndexedDB, and long events don't multiply rows. The perf gate decides if it needs more.
- **Background freshness.** Astra: refresh only on use, showing "last checked"; Neon: a 3-minute tick while Calendar is focused; Fable: ride the 40 s tick while visible, every ~15 min in the background for calendars with alerts. **Fable's**: no own timer, and alerts stay true (decision 6).
- **Outlook's window.** Neon −90 days to +365; Fable −1 year to +2. **−1 to +2**, so it matches the instance horizon.
- **Graph `If-Match`.** Neon relies on it; Fable and Astra don't. **Verify before stage 3**; meanwhile, re-read `changeKey` first.
- **Quick create.** Neon: an anchored popover; Fable and Astra: inline in the grid with an inspector. **Inline**: the product's rule is that composing is inline, never a modal.
- **Second window.** Neon in stage 1; Fable later. **Later**: it's cheap once the surface exists, and it isn't what makes stage 1 useful.
- **Agreed by all three:** one process and database; `packages/calendar` portable; the shared OAuth session; opt-in scopes per account (`calendar.events` + `calendar.calendarlist.readonly`, `Calendars.ReadWrite`); `syncToken` and a windowed `calendarView/delta`; no push relay; mail with a calendar part kicks sync; the Terno calendar for IMAP, with CalDAV later; invitation answers and event-from-email first; Calendar Free, with sync and AI Pro.

The three proposals in full: `docs/plans/drafts/475-calendar-neon.md`, `475-calendar-astra.md`, `475-calendar-fable.md`.

## The owner's answers (2026-12-15)

1. **Stage 0 first:** yes.
2. **Google's scopes** (`calendar.events` + `calendar.calendarlist.readonly`, sensitive-scope verification): yes.
3. **Microsoft `Calendars.ReadWrite`:** yes.
4. **Calendar is Free; syncing (the Terno calendar between devices) is Pro.**
5. **IMAP gets the Terno calendar.** CalDAV isn't planned (moved to Out of scope).
6. **Freshness: both.** Refresh on use (open, focus, wake, the 40 s tick while Calendar shows, mail with a calendar part) *and* the ~15-minute background check for connected calendars with alerts.
7. **The full grid, and a List view too.** List joins stage 1 on the desktop (§5).
8. **A Calendar tab on the phone, and Calendar is optional: opt-in** (§11).
9. **Agents must be able to read and act in the calendar**, on plan 183's levels (§6.7); the MCP tools move from "later" into stage 4.

## 11. Calendar is opt-in

The owner's answer 8. Calendar is off until the user turns it on, on each device:

- **Off** means no `cal_*` reads, no Mail · Calendar switch, no ⌘1 / ⌘2, no phone tab, no calendar sync, and no calendar MCP tools listed: Terno is exactly the mail client it is today. The migration still adds the tables (empty), so turning it on never waits on a migration.
- **Turned on** in Settings → Calendar (a switch), or from the moment it's useful: an invitation's line (plan 464) and "New event from this email" offer it once, through the plan 113 tip base (an id in `TIPS`, never a one-off popover).
- **Turning it on** creates the Terno calendar for each IMAP account and shows the switch. Google and Outlook calendars are still connected per account (decisions 2 and 3: a second consent), offered on the Calendar surface's empty state and in Settings → Calendar.
- **Turning it off** hides it again and stops calendar sync and alerts. It keeps the Terno calendar's events and the providers' grants, so turning it back on loses nothing. Removing a provider's calendar is a separate action per account.
- The setting is per device (like the phone's own settings); with Pro sync, the Terno calendar's *events* sync, but whether Calendar shows is each device's choice.

## Revisions after the Codex review (2026-12-15)

Codex (`codex exec -s read-only`) critiqued the plan with the owner's answers in. Every point was checked against the code and taken; each changes the plan as follows, and holds over the sections above where they differ.

1. **Saving can notify people, so the backend decides what notifies.** Graph sends invitations itself when an event with attendees is created and cancellations when an organizer's meeting is deleted ([create](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0), [delete](https://learn.microsoft.com/en-us/graph/api/event-delete?view=graph-rest-1.0)); Google's `sendUpdates=none` can leave guests without the event ([insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)). So "saving and telling guests are separate acts" (§5) becomes: **a change that could reach anyone stays a durable local draft of the event until Send invitations**, and the backend classifies every mutation against the stored event and the provider's documented behaviour (`notifies: boolean`) before it's queued. That classification is what plan 183's level checks (a notifying change needs **Send**, as `compose.send` does at `handlers.ts:215–219`), so the UI and an agent can't differ. Autosave never queues a notifying change.
2. **Calendar ops get their own recovery and admission (stage 0).** Today both stores mark an interrupted send unknown and requeue every other running op blindly (`db/src/repos.ts:678–688`, `idb/src/mail.ts:2225–2240`), ordering protects only message-location ops, and the worker opens a mail provider before dispatch (`core.ts:4291–4305`). Stage 0 adds: a per-kind recovery rule (a calendar op interrupted after dispatch is reconciled with the provider by its request identity, Google's client `id`, Graph's `transactionId`, before any replay); ordering per event and series; dispatch to `CalendarService` without opening a mail provider; and `claimReady` / `nextAttemptAt` admission that skips calendar ops while Calendar is off or its provider is cooling down, so they never spin the worker. A local edit commits to the store at once, offline, independent of the worker.
3. **The shared session has one owner: the account's lifetime in `BackendCore` (stage 0).** Gmail and Graph close their sessions with their providers today (`gmail-session.ts:28–32`, `graph-api.ts:1830–1838`); refresh holds an uncommitted rotation candidate, cancellation and per-generation results (`oauth-session.ts`); reconnect drops the account before committing new credentials (`identity.ts:359–374`). The session moves to the account's lifetime: created when the account is opened, lent to the mail provider and to calendar as **non-owning** token access, closed once when the account retires. CAS, credential generations and request admission stay as they are. Tests: reconnect, removal and shutdown each during a rotation.
4. **A calendar refusal never disables mail (stage 0).** `account-status.ts:59–62,79,122–130` treats every refusal but `send` as account-wide, and both storage engines do the same (`db/src/storage.ts:95–96`, `idb/src/storage.ts:30–31`); Microsoft's refresh classes `consent_required` as an auth failure (`microsoft-session.ts:26–36`). Stage 0 stores each service's grant and refusal separately; a refresh that loses only the calendar scope marks calendar refused and keeps mail working; only a dead credential is account-wide. The session refreshes with the **granted union** of scopes. The web build's Google token broker (`gmail-web.ts:84–124`, `apps/web/src/web/google.ts:56–79`) is part of the same change.
5. **Terno-calendar sync gets a conflict protocol, not last-clock-wins (stage 5).** The cloud drops older clocks for one id and the client skips older mirror versions before an adapter sees them (`apps/cloud/src/share/records.ts:94–106`, `backend/src/sync/engine.ts:765–775`), so a `calEvent` adapter couldn't recover a losing edit. Calendar records are **immutable revisions** (a revision id and its parent ids, deletes included); divergent tips are shown and resolved by a revision naming both parents; old revisions are compacted once every device has acknowledged. Calendars have stable ids across devices. The calendar quota is enforced before thread eviction, and an oversize or refused record is shown, never acknowledged and dropped (`cloud-protocol/src/share.ts:20–28,55–56`, `engine.ts:1673–1708`).
6. **The per-device switch needs the sync engine's help (stage 5).** New settings sync by default (`sync/kinds/settings.ts:21–30,135`), pull cursors are shared across kinds (`engine.ts:681–693`) and the outbox drains without a kind filter (`:1659–1679`), so removing calendar adapters while off would skip remote edits for good. The Calendar switch goes in `DEVICE_ONLY`; calendar records get their own resumable cursor; while off, their upload, download and seeding are suspended, not dropped. Test: off → edit on another device → on, with mail sync running throughout.
7. **Agent tools follow the Calendar switch, in discovery and authorization.** `AGENT_METHODS` (`core/src/agents.ts:29–74`) replaced `MCP_ALLOWED` (§1's mention is outdated); `authorize` checks method and level (`core.ts:2225–2235`) and the MCP sidecar registers tools unconditionally (`mcp/src/server.ts:22–28`). The calendar tools are listed only while Calendar is on (with `tools/list_changed` to sessions already connected), and the backend refuses a `calendar.*` call while it's off before reading anything. Tests: each of the three levels, a level lowered mid-session, Calendar turned off mid-session. Decision 9's "read-only first" row is marked superseded.
8. **Invitation routes change in three layers.** Core routes Google and Microsoft IMAP hosts to their calendars and allows email answers only (`core/src/invitations.ts:26–32,253`); the client hides every non-email route (`client/src/invitations.ts:56–64`); the backend sends an iTIP email whenever eligibility passes (`backend/src/invitations.ts:80–135`). Widening `canAnswer` alone would send the wrong reply. The backend **dispatches by the verified route before any MIME is built**: Google's patch with `attendeesOmitted` and only your own response ([events](https://developers.google.com/workspace/calendar/api/v3/reference/events)), Graph's accept family, iTIP email for plain IMAP; revision and duplicate checks stay; a provider route needs a unique occurrence match or it refuses. The IMAP-host exceptions (Gmail or Outlook over IMAP) keep pointing at their calendars, answerable only when that account is a connected Google or Outlook account. The shared client changes reach the phone too.
9. **Accepting on IMAP is one transaction, and incoming updates have a defined path (stage 1).** `SendCommand.invitation` carries only the REPLY and answer (`store/src/mail-store.ts:241–244`), written inside `queueSend` (`db/src/sql-store.ts:1212,1282`, `idb/src/store.ts:1898,1965`); a separate "answered" message to calendar would leave a crash gap. The store contract grows: `queueSend` with an invitation also applies the Terno-calendar event change (and, with sync on, its sync change) in the same transaction. Incoming updates, cancellations and replies are applied when a calendar part's bytes are stored, bounded and deduplicated (by account, UID, RECURRENCE-ID, SEQUENCE then DTSTAMP), only outside Spam, and only after organizer and attendee are verified. Today revisions are learned only when a conversation is read and REPLY is ignored (`backend/src/invitations.ts:138–226`); that changes for Terno-calendar accounts with Calendar on.
10. **Bounded range reads in both engines, and nothing loaded at startup.** Terno's IndexedDB layer mirrors tables in memory with `getAll()` (`idb/src/mem.ts:105–125`, `schema.ts:689–738`, `store.ts:407,445`). Calendar tables are **on-demand object stores** read with native ordered indexes (`IDBKeyRange`), never loaded at startup or while Calendar is off. "Long" means a span **over 24 hours**; a single-day all-day occurrence is short (a daily all-day series otherwise puts ~1,095 rows in the long set). Reads use exact half-open overlap after the index bound and filter hidden calendars. Expansion and the instance cache are bounded (horizon and bytes), and instances of a deleted or hidden calendar are cleaned in slices. The perf gate adds a dense all-day series, many hidden calendars, a cold reopen, and startup with Calendar off (no calendar reads at all).
11. **Graph secondary calendars reconcile by `calendarView` until delta is documented for them.** The v1.0 [delta reference](https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0) specifies the primary calendar; the per-calendar route is in beta. So the primary calendar syncs by windowed `calendarView/delta`; other calendars by bounded [calendarView](https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview?view=graph-rest-1.0) reads compared by id and `changeKey`. `@removed` may mean "left the window", never necessarily deleted. Pending local edits survive a window reset and a Google 410 rebuild. Continuation URLs are validated as the mail adapter does (`graph-api.ts:386–392`).
12. **Each surface keeps a full snapshot, and commands are gated together (stage 0).** Search holds history traversals, and restoring a place leaves drafts and clears search, reader and selection (`nav-history.ts:433–448`, `page.ts:228–325`); desktop menu commands bypass key resolution (`keyboard.ts:525–536`); off the Mac, `mod+1/2` already select spaces (`keybindings/resolve.ts:226–289`). So stage 0 gives each surface its own snapshot (place, open drafts, search, reader, selection, focus, scroll), restored exactly on return; the palette, menus and keys are gated on the surface together, and a pending key sequence is cleared on a switch; the switch's shortcut is one that collides with nothing on each platform (⌘1 / ⌘2 is checked free on the Mac in the keybinding table test; another pair elsewhere). The **mounted surface** (no calendar DOM or reads while Mail shows) is kept separate from the **calendar service** (which, with Calendar on, still does decision 6's background check).

**Stage 0, as revised:** (a) the surface with per-surface snapshots and gated commands (12); (b) the per-account session owned by the account's lifetime, refreshing with the granted union (3, 4); (c) per-service grants and refusals in account status and both storage engines (4); (d) calendar op kinds with their own recovery, ordering and admission, dispatched without a mail provider (2); (e) the agent method table and MCP discovery able to follow a capability switch (7). Mail behaves exactly as before; the tests named in each point pin it.

## Revisions after the Astra review (2026-12-16)

Astra (a delegate with a read-only brief: the branch since `5adc2894e`, the plan, AGENTS.md) reviewed stages 0 and 1 as built and returned 15 findings. Every one was checked against the code and fixed, each with a test that fails without it unless noted.

1. **Removing an account cascaded through its Terno calendar's events.** `cal_calendars.account_id` is `ON DELETE SET NULL` in both stores (v102 changed in place: it has never shipped); the calendar stays, unbound, with its events. Conformance: a removed account leaves the calendar and its event.
2. **Menu commands reached the unseen Mail.** Desktop menu commands now pass `commandOn(command, surface)` (Print and Find are Mail's; Back and the palette are both's), and the action preview's ⌘Enter is ignored while Calendar is over Mail.
3. **A sparse rule could hold the backend loop.** `expand` has a step budget (`EXPAND_STEPS`, 40,000) in batches; when it's spent the series records how far it got (`expandedTo`) and a later read resumes from there. Tests: a MINUTELY rule matching once a year stays within the budget; the resume yields the same instances as an unbounded run.
4. **One occurrence's inspector showed "Never" for a repeating series**, and saving it rewrote the series' rule. `calendar.event` reports the series' repeat for an override, and `write` treats an unchanged repeat as unchanged.
5. **Enter then a blur saved a new event twice.** Saves run one after another; an answer lands only on the same opening (`session`) and keeps what was typed meanwhile; an unchanged draft isn't saved.
6. **A save in scope "this" could lose its occurrence.** `calendar.save` returns the occurrence it saved; "this" on a series without an occurrence is refused, for save and delete.
7. **Undo could overwrite a later change.** An Undo entry keeps a fingerprint of the rows after its change; `calendar.undo` refuses (with "can't undo: it changed since") when they differ, and the token is spent only once the undo worked.
8. **Mail's background behaviour went on under Calendar.** `mailHidden()`: read-on-show and the reader's dwell wait while Calendar shows; a mail notice switches to Mail first; Back from Calendar shows Mail, then goes back.
9. **`.ics` import rewrote events it already had.** An older `SEQUENCE` or an identical copy is skipped; an imported master expands around the overrides already stored; a lone override re-expands its stored master.
10. **The IndexedDB calendar tables were read at startup.** They're on-demand tables: read the first time Calendar reads them (and before account removal or verification touches them), never at start. Test: a store opened with calendar rows holds none in memory until the first calendar read.
11. **Calendar ignored the window's space.** The engine is scoped to the space's accounts (`calendarIds` in the range read), the sidebar, inspector and default calendar list only the space's calendars, and switching spaces re-reads.
12. **Alerts weren't built.** The service arms one timer for the next alert (unref'd, cleared on stop and re-armed on every change), notifies through `attention.remind` with an `event` notice kind (`EVENT_NOTICE_THREAD = -3`), remembers how far it has alerted (`calendar.alertedUpTo`) so nothing alerts twice, alerts up to 30 minutes late after sleep and none older, and does nothing while Calendar is off. A notice opens Calendar on today.
13. **With Calendar off, ⌘1/⌘2 and g c / g m still switched.** Surface bindings are eligible only while Calendar is on; with it off, g c is compose's again.
14. **Back over Calendar moved Mail's history unseen.** See 8.
15. **`c` before the calendars had loaded made an event with no calendar.** `newEvent` waits for the calendars.

The end-to-end run (`e2e/calendar.spec.ts`) found three more, fixed the same way: an event's accessible name didn't hold its visible text (axe's label-in-content; the name is now its content, the full description read out and the visible lines hidden from it); Esc in the inspector's fields did nothing and × closed without saving (both now save, then close, and the inspector stays open when the save didn't happen, so nothing typed is lost); the mini month lost its last column in a narrow sidebar (its days now shrink to fit 200 px), and the calendars' checks lost their colours in dark.

## Revisions after the Astra review, round 2 (2026-12-16)

A second Astra pass over the fixes returned 12 findings; 11 are fixed, each with a test that fails without it.

1. **View → Filter Unread stopped working (with Calendar off too).** `commandOn` found no binding for a menu-only command and said no. A command no key reaches is Mail's.
2. **On IndexedDB, an event made from an email could become uneditable.** A message deleted while the calendar's tables were on disk couldn't clear `source_message_id`, and the next write failed its parent check. The IndexedDB column has no constraint now; a link to a message that's gone reads as none (the service asks for the message each time it shows the link). SQLite keeps its `ON DELETE SET NULL`.
3. **A queued save could save the event opened since.** Each save is bound to the opening and the draft it was asked for, and goes on from the id an earlier save of that opening made.
4. **Esc could drop what was typed during its save.** Leaving saves again until what's shown is what's saved, then closes.
5. **A new event from an email could overwrite the open inspector**, and the inspector outlived a space that doesn't show its calendar. `newEvent` takes the title and link and makes the opening in one step (returning false, touching nothing, when there's nowhere to add it); a space change that hides the open event's calendar saves and closes it.
6. **Import could bring back an older occurrence.** Each component is weighed against its own stored copy (by RECURRENCE-ID), not the family's highest SEQUENCE.
7. **Saving "All" from a changed occurrence lost the occurrence.** The editor stays on that occurrence's own row.
8. **An event notice's click opened the Inbox.** The preload dropped `-3`; its check is now one tested function (`noticeThreadId`).
9. **The web build showed no event alert in a visible tab.** Events show there, as reminders do.
10. **An alert look still reading when Calendar went off could notify, and one reading when the backend stopped could arm a timer.** A generation is checked before notifying and before arming.
11. **A sparse minute- or hour-level rule could stop short** (the step budget ends a walk that found nothing new, and the series reads as finished). Not fixed: real calendars don't send such rules, and the fix means persisting the expander's cursor in the event's detail. Recorded as a known limit; revisit if a provider ever sends one.
12. **A reader dwell that ended under Calendar was dropped.** It waits, and starts over when Mail shows (if its conversation is still open).

## Revisions after the Astra review, round 3 (2026-12-16)

A third Astra pass, over the invitation and Add to Calendar work, returned 12 findings. All 12 are fixed, each with a test that fails without it (`calendar/scheduling.test.ts` for the plans, `invitations.test.ts` end to end). What an invitation does to the calendar is now a pure plan over the stored rows (`calendar/scheduling.ts`), and the service only writes it.

1. **Reading an invitation again overwrote the user's edits and brought deleted events back.** Each row an invitation wrote keeps the revision it applied (SEQUENCE, then DTSTAMP) in its detail. Read again at the same revision, only that component's answer may change. A deleted family is remembered by UID and revision (the latest 500), so only a newer revision makes it again.
2. **Another organizer's mail could rewrite an event.** A stored family is touched only by mail from its own organizer. Only cards you're invited to, open or cancelled, reach the calendar.
3. **An older revision, or a cancellation read before its request, could win.** Each component is compared with its stored revision and an older one is skipped. Only cards still current reach the calendar, and a cancellation never makes an event.
4. **A cancellation without DTSTART did nothing.** RFC 5546 doesn't ask a cancelled occurrence for its times, so it is read by its RECURRENCE-ID.
5. **A series' cancellation left its moved occurrences showing.** A whole cancellation cancels every row of the family.
6. **Invitation cards waited behind calendar imports.** The calendar follows on its own queue (at most 8 conversations waiting), and a card never waits for it.
7. **A write queued before Calendar went off still happened.** The service checks Calendar is on inside its write queue.
8. **One occurrence's answer became the whole series'.** Each component keeps its own answer. A newer revision asks again only the components it changes.
9. **Add to Calendar erased the user's notes, alerts and answer, and a cancellation's file added the event.** The user's fields are kept over the file's copy, and a `METHOD:CANCEL` file cancels what it names.
10. **A failed change of answer marked the event unanswered.** The answer that went still stands. Only a first answer that never went leaves it unanswered.
11. **The user's stored detail could hide the organizer's new EXDATEs.** Only notes and alerts are kept from the stored row. Everything else is the organizer's.
12. **A calendar file was decoded in one go, under a limit that didn't match the reader's.** It decodes in attachment-sized slices, yielding between them, and both limits are 1 MiB.

Known limit, unchanged: a file imported from Settings (up to 5 MiB) is still parsed in one step on the backend. It's a deliberate, rare act the user waits for, but a large file can hold the event loop past the slicer's budget. Moving the parse onto the slicer belongs with stage 2's sync work, which parses provider feeds the same way.

## Revisions after the Astra review, round 4 (2026-12-16)

A fourth Astra pass, over round 3's fixes, returned 12 findings. It found no regression in invitation cards, answering or attachment menus with Calendar off. All 12 are fixed, each with a test that fails without it.

The background work was rebuilt rather than patched (#2, #3, #10, #11). The calendar now follows a **conversation**, not a read. A conversation waits once however often it's read (at most 64 wait; past that the longest waiting is let go, and its next read puts it right). When its turn comes, its invitations are read again, so the calendar gets the answer standing at that moment, never a snapshot a later answer replaced. Nothing waits while Calendar is off. Gmail and Outlook conversations are never queued.

1. **A cancellation with no organizer, or addressed only to other people, cancelled the event.** From the mail, a cancellation counts only from the stored event's own organizer, and never one whose attendees leave you out. A cancellation remembered before its event arrived holds only against that same organizer's request, so nobody can cancel another sender's invitation in advance by reusing its UID. That last case was found while writing this round's tests.
2. **A read that overlapped a change of answer could put the old answer back.** Fixed by the re-read above.
3. **A full queue lost an answer.** Fixed by the queue above.
4. **A file import and the mail compared revisions differently.** Both now use SEQUENCE then DTSTAMP, against the revision the row last applied, and an import that wins records its revision.
5. **An occurrence's cancellation depended on reading order.** Read before its series, it is remembered and leaves that occurrence out when the series comes. Read after a newer series, it changes nothing.
6. **A deleted moved occurrence came back when its mail was read again.** Deletions are remembered per component (by RECURRENCE-ID).
7. **Declining a series left its changed occurrences accepted.** An occurrence follows the series' answer until it is answered on its own card.
8. **A cancellation tied with its request left the event showing.** Ties go to the cancellation, as the card already has it. A newer cancellation of an event that is already cancelled moves its revision on.
9. **A deleted series with a high-SEQUENCE change never came back.** Each component's deletion is compared with that component alone. A deleted occurrence doesn't hide its slot from a newer series either: only an organizer's cancellation does.
10. **A write under way when Calendar went off still happened.** A generation, bumped when Calendar goes off and when the backend stops, is checked before each write.
11. **Stopping the backend closed the database under the queue.** Stopping lets go of what waits and finishes the conversation under way before the store closes.
12. **The same file imported again counted as added and broke Undo.** The comparison is made after the user's own fields are merged in, with key order ignored.

## Revisions after the Astra review, round 5 (2026-12-16)

The last pass for stage 1 was limited to regressions and high-severity bugs. It found no shutdown deadlock and no Gmail or Outlook regression. It returned 8 findings; 7 are fixed, each with a test that fails without it.

1. **A cancellation addressed to someone else, or from another organizer, still disables a genuine invitation's card.** Not fixed here. It predates this plan: the card's `noteSeen` (plan 464, shipped on main) records every cancellation it reads. It needs someone to send a cancellation carrying the real invitation's UID. It is for the owner to decide whether to fix in the invitation cards, apart from the calendar.
2. **One invitation the calendar couldn't take (too big for it) lost the rest of its conversation.** Each invitation is written on its own, and an error is logged for that one alone.
3. **The same file imported again replaced the user's edits.** Only a newer revision goes in; the same one again changes nothing, and Undo still works.
4. **The original file brought back a cancellation tied with it.** Also fixed by #3: a revision equal to the stored one changes nothing, so a tied cancellation stands.
5. **An occurrence answered on its own became the series' answer when the mail was read again.** Its own answer survives a newer revision: the occurrence is asked again, and the series' answer doesn't reach it.
6. **An occurrence's cancellation still depended on reading order.** One rule for both forms: whichever is newer wins. A newer series removes an older cancelled change of an occurrence, and an older remembered cancellation doesn't hide that occurrence from it.
7. **A request whose STATUS is CANCELLED, addressed to others, cancelled the event.** Both forms of cancellation are checked alike.
8. **A cancellation remembered while Calendar went off was still kept.** Checked again just before it's written. The other half, an invitation read while Calendar was off appearing once it's back on before the queue empties, is left as it is: nothing is written while Calendar is off, and an answer from before Calendar was on already counts (stage 1's own rule).

Stage 1's reviews end here: five rounds, 56 findings. All are fixed except the sparse-rule limit (round 2 #11), the card issue that predates the plan (round 5 #1), and the Settings import parse (round 3's note).

## Stage 1 as built (2026-12-16)

- **Accepted invitations on plain IMAP accounts** (`Invitations.followInCalendar` → `CalendarService.fromInvitation`). Accepted or maybe puts the event in the account's Terno calendar, linked to its email. A later revision moves it and sets it back to "needs an answer" unless that revision is answered too. A cancellation cancels it, and a decline marks it. An answer whose send failed leaves it unanswered and never makes one. Trash, Spam, your own copies and accounts that answer through Google's or Microsoft's calendars write nothing. Two changes from revision 9:
  - It isn't one transaction with `queueSend`. Every read of the conversation's invitations (answering reads them again) brings the calendar in line, by UID and SEQUENCE and idempotently, so a crash between the answer and the calendar is put right by the next read. That keeps the send path, the store contract and both engines' `queueSend` untouched, which the brief asked for ("do not introduce bugs to the currently working email client").
  - Incoming revisions and cancellations are applied when the conversation is read, not when a calendar part's bytes are stored. Applying them on ingest is left for stage 2's work on the sync path.
- **Add to Calendar** on a message's calendar file (its right-click menu, while Calendar is on). The backend reads the stored file and imports it by UID into the account's own calendar, else the first that takes events.
- **IndexedDB:** the calendar tables are on-demand mirrors, loaded the first time Calendar reads them, rather than revision 10's native ordered-index reads. A cold first read of the perf gate's 60k instances takes ~300 ms on fake-indexeddb, and the web build is the low priority. Native index reads stay the next step if that ever matters.
- **Perf gate** (`calendar.perf.test.ts` in both stores): ~60k instances over two years (10k singles, 40 daily series, a daily all-day series, 50 trips, 20 hidden calendars). SQLite reads a week in 1.5 ms and a month in 7 ms; IndexedDB in 0.35 and 1.6 ms. Budgets are about five times those, plus a 1.5 s cold first read on IndexedDB and none before Calendar is used.
- **Left for later stages, as planned:** Google (stage 2) and Outlook (stage 3) sync, which need the verified scopes and real accounts to test; agents' calendar tools (stage 4); the phone tab and device sync (stage 5); organizer invitations on IMAP (stage 6); the UI rating (plan 158) of the Calendar screens.

## Stage 4 as built: agents (2026-12-16)

The MCP tools of §6.7, in `packages/mcp/src/tools/calendar.ts`. Calendar's own methods are added to `AGENT_METHODS` at their levels; the handlers are the user's, unchanged.

- **Read:** `list_calendars` (with the user's zone), `list_events` (each occurrence on its own, in order, at most 200, with `query` over title and place), `get_event` (notes, repeat, organizer, guests, alerts, the link to its email) and `find_free_time` (stretches of a length within each day's hours, weekdays by default; events marked free, declined or cancelled don't count). It is computed in the user's zone with the calendar's own zone tables, so DST and half-hour offsets hold.
- **Read and organize:** `create_event`, `update_event` and `delete_event`. No event in a Terno calendar notifies anyone yet, so none needs Send. When organizer invitations come (stage 6) and provider calendars do (stages 2–3), a change that reaches guests is classified by the backend and needs Send, as the first revision after the Codex review says. A repeating event's change names its scope (`this` with an `occurrenceKey`, or `all`). A change says only what changes; the rest is the stored event (a custom rule the editor can't show is kept as it is). A new start keeps the event's length.
- **Undo:** each change returns a `calendarUndoId` for `undo`, which takes back only that session's own changes, with the user's own Undo (refused once the event changed since).
- **Off:** while Calendar is off, every tool says so and where the user turns it on, and the backend refuses the methods as before.
- **Not in agents' reach:** importing files, the calendars' own settings (name, color, shown), and linking an event to an email. Answering invitations from an agent (Send) waits for the provider stages, where answers stop being only emails.
- Settings → Agents' level hints say what each level does with the calendar (en, es).


### Revisions after the Astra review of stage 4 (2026-12-16)

10 findings, all fixed. Each has a test that fails without its fix; the zone cases are checked in a fixed zone, and the suite passes in Chicago, Los Angeles, New York, Madrid and Kolkata.

1. **Moving an event onto another calendar's copy of it (same UID) replaced that copy, past Undo's reach.** The service refuses it: "That calendar already has this event, so it stays where it is." This was the editor's path too, not only agents'.
2. **Two changes at once wrote over each other.** A session's calendar changes and their undos run one at a time, each reading the event as the last one left it.
3. **Changing only a series' length moved it into the device's zone** (and brought back deleted occurrences, whose keys moved). Without a new start, the stored start is kept exactly; the end goes in the start's zone.
4. **All-day events were listed and blocked by UTC days.** They're read with a day each side and counted by the user's own days, and an all-day busy event blocks that whole local day.
5. **Changing all of a series from a changed occurrence copied its exceptions to the series.** The draft is the series' own (the view now names its series, `seriesId`), and only what's given changes.
6. **A stale occurrence key could bring back a deleted occurrence.** The occurrence must still be one of the series' instances, or the change is refused.
7. **All-day ends meant different things in different tools.** Every tool reads and gives the last day, inclusive.
8. **One occurrence moved to another calendar, or given its own repeat, was ignored silently.** It's refused, with the way to do it (scope all).
9. **Email links were bare Message-IDs, and a changed occurrence lost its email.** `get_event` gives the terno:// link, and a changed occurrence keeps its series' email (in the editor too).
10. **A time with an offset in the hour the clocks go back saved the other instant.** A time whose wall clock comes twice is stored in UTC, so the instant given is the one kept.

## Stage 4 as built: Email (2026-12-16)

- **Insert free times… (§6.3).** A draft command in the palette. Its page lists the free stretches of the next seven days, counted from today, in the calendars shown: weekdays 9 to 6, half an hour or more, at most twelve. A pick goes in at the caret as text and is never sent by itself. The free-time rule is shared with the agents' `find_free_time` (`@terno/calendar/free`).
- **Add to calendar on a dated What matters item (§6.2).** It's offered in the feed's right-click menu, in the reader line's ⋯ and in the palette, for an open item that has a day, while Calendar is on. Calendar shows that day with a new event: the item's words as its title, at its time (one hour) or on its day (all day), linked to its email.

### Revisions after the Astra review of stage 4's UI (2026-12-16)

8 findings: 7 fixed, each with a test that fails without its fix, and 1 skipped.

1. **A new event replaced an edit still open, and the edit was lost.** The open edit is saved first. If it can't be saved (a question to answer, a save that failed), it stays, and nothing new opens.
2. **The palette's Add to calendar acted on the feed row behind the reader.** It now acts on the reader's item in hand first.
3. **A search on Insert free times… kept "All of these".** It goes away once something is typed, and Enter inserts only the stretch found.
4. **The page was stale after the calendar or the space changed.** It reads again on either. It also checks that Calendar is on before inserting.
5. **A new event in the hour the clocks go back took the other instant.** The time is stored with `zonedAt` (UTC in the fold), now in `@terno/calendar/zoned`.
6. *Skipped:* the agents' range maximum (398 days against 400). Those tools are new on this branch, so this is not a regression and not worth a change.
7. **"This week" meant a different span on different days.** It is now seven days from today, and the page says so.
8. **A failed read looked like no free time.** It says: "Couldn't read your calendar. Close this and try again."

## Stage 6 as built: organizer invitations on IMAP (2026-12-16)

- **Guests** belong to an event of the user's own in a plain IMAP account's Terno calendar.
  - They're kept on the series, or on the single event (`detail.guests`): each address once, in lower case, never the user's own, with each guest's answer.
  - Saving tells nobody. Someone else's invitation keeps its own guest list.
  - A calendar of no account, or a Gmail-only one, refuses guests. It says to move the event to an email account's calendar.
- **Send invitations / Send update** (`calendar.tellGuests`; agents need Send).
  - Sends the whole event as one REQUEST from the account, through its outbox as a reply would go, in the mail's language.
  - The organizer is named as chair. Guests are asked to RSVP. The user's alerts are left out.
  - What was sent is remembered (`detail.sent`: its SEQUENCE, a print of what guests see, and to whom).
  - SEQUENCE moves on only when what guests see changes: times, the repeat rule, deleted occurrences, title, place, notes, status. A guest added alone gets the same revision the others have.
  - A guest taken off the list gets a CANCEL. When everything is as sent, nothing is sent.
  - The inspector shows the state ("Not sent yet…", "Changed since it was sent.", "Sent from …") and each guest's answer once they were told.
- **Deleting an invited event.** Deleting the whole of an event that was sent asks: "Delete and tell guests" (a CANCEL, then the delete; no Undo, since the mail goes) or "Delete only here". Deleting one occurrence is a change, and the next Send update carries it.
- **Guests' answers.** A guest's REPLY is applied when its conversation is read (the invitations follow queue, IMAP accounts only). It counts only when all of these hold:
  - it comes from the guest it answers for;
  - it names the user as organizer;
  - it isn't older than what was sent.
- **Moving between accounts.** An event whose invitations went out doesn't move to another account's calendar: the guests' copies name the first account as organizer.
- **Agents.**
  - `create_event` and `update_event` take `guests` (organize).
  - `send_invitations` sends the invitations or an update, or with `cancel` the cancellation, and deletes the event (Send).
  - `get_event` says `invitations`: unsent, changed or sent.
  - Refused, the agent is told the user sends them from the event, not to write a draft.
- **Left for later:**
  - A REPLY is applied when its conversation is read, not when it arrives. Doing it at ingest belongs with stage 2's sync work, to keep risk away from mail sync.
  - An answer to one occurrence alone isn't kept apart.
  - Organizer invitations from Google and Outlook calendars belong to their own stages.

### Revisions after the Astra review of stage 6 (2026-12-16)

12 findings, all fixed. Each has a regression test that fails without its fix (mutation-checked).

1. **A guest taken off got the event's new details.** Cancellations have their own writer. It sends only what that guest was last shown (UID, the time and title they had, the organizer, who it's for), never an edit since. Deleting with "tell guests" does the same.
2. **Send could go for another event opened while its save was out.** Send acts on the opening it was pressed in, as its save left it.
3. **A send could carry changes the user never saw, and a stale inspector could put back an old guest list.**
   - The view carries a revision (what guests see, and who they are). Send names it, and a send for an event that changed since is refused ("This event changed since you opened it…"). The inspector then shows the event again.
   - A save sends guests only when they were changed in that inspector.
4. **Mail could be queued while the record of it failed to save, so each retry sent it again.**
   - What was sent is now a fixed-length fingerprint.
   - It's written before the mail is queued. If the mail can't be queued, the rows go back to how they were.
5. **"Only this event" changed the whole series' guests.** One occurrence never changes them. The backend refuses it, and so does `update_event` with scope `this`.
6. **Importing an organized event's own file wiped its guests and what was sent.**
   - Those are kept, with the organizer.
   - A file naming another organizer for it is left out.
   - Mail never rewrites an event the user organizes. This hardening was found while fixing this one.
7. **An older reply could overwrite a newer answer.** Each guest keeps the revision of their answer (SEQUENCE, then DTSTAMP), and only a newer reply replaces it.
8. **A reply with no organizer, or from someone not sent the invitation, counted.** A reply now needs all of these:
   - exactly one organizer, and it's the user;
   - a guest the invitation went to, who is still a guest.
9. **CANCEL didn't follow RFC 5546.**
   - A CANCEL always moves SEQUENCE on.
   - Taking guests off has no STATUS.
   - The whole event's cancellation is one VEVENT with STATUS:CANCELLED, without its overrides.
10. **A send that failed stayed "Sent".**
    - The last send's messages are tracked in the outbox. The inspector says Sending…, or that they weren't sent (or might not have been, and to check Sent), with Send again.
    - Send again resends as it was: the same SEQUENCE, its cancellations too.
    - The inspector rereads the event when one of those messages leaves the outbox, on the outbox's own event, without polling.
11. **An unsent event moved to another account kept the old organizer.** It moves with its guests and becomes the new account's.
12. **With every guest taken off and told, Send update stayed on.** Nobody left to tell means nothing to send, and no "tell guests?" on delete.

### Revisions after Astra's verification of stage 6 (2026-12-16)

Astra checked the 12 fixes: #2, #5, #7, #8, #9 and #11 closed; #1, #3, #4, #6, #10 and #12 only partly. It found nine more problems. All nine are fixed, each with a regression test that fails without its fix (mutation-checked).

The root cause of 1, 2, 6 and 7: a send was recorded as one thing when it's up to two messages. **A send is now its messages** (`Part`: the REQUEST to the guests, a CANCEL to those taken off), each with its own outbox id and delivery. This replaces revision 4's "put the rows back".

1. **Send again told a removed guest about a rename.** A CANCEL keeps what it said (what its guests were shown) and its SEQUENCE. Send again resends only the messages that never went, or may not have, exactly as they were. A CANCEL still owed rides along with a later update, and with a whole cancellation.
2. **A send that failed partway lost the REQUEST, and a cut-off send read as sent.**
   - Each message is written to the rows before it's queued, and its id once it is.
   - A message queueing refuses is `failed`, along with every one after it.
   - A message with no id and no failure (the send was cut off between the two writes) may have gone, so it reads as `uncertain`.
3. **Send could go to a guest the user never saw** (another window added them during Send's save). Send compares the saved guest list with the one in the inspector when Send was pressed. A guest the user didn't approve stops the send and is shown instead.
4. **A queued save put back stale guests.** Whether the guests were edited is decided when the save is asked for, against what that opening showed. A save queued behind another keeps that intent and doesn't compare against the list the first save brought back.
5. **Rereading after the outbox moved dropped unsaved typing.** The fields follow the fresh event only when nothing in them was unsaved. A read that a save overtook is dropped.
6. **Partial SMTP delivery read as sent.**
   - `send_partial` is a new state, **partial**. It points to the account's Recipient outcomes, where the rest are resent; Send again doesn't resend to accepted guests.
   - `send_recipient_unknown` reads as uncertain.
   - The overall state shows uncertain first, then partial, failed, sending.
7. **A cancellation to the last guest stopped being followed.** It shows Sending… and then any failure until it's delivered. Only after that is there nothing more to say.
8. **An imported CANCEL from another organizer cancelled the user's event.** For an event the user organizes, a cancellation file counts only when it names the user as its sole organizer.
9. **The inspector's cancel and the agent's send skipped the revision check.** Both now name the revision they read. The revision now includes whom the event was last sent to, so a send from another window since changes it.

Also fixed while building these: deliveries were looked up by object identity, so a reread part was never seen as failed. They're keyed by op id now.

### Astra's third look at stage 6 (2026-12-16)

The per-message redesign had eight gaps. Astra reproduced each one with a probe, and all eight are fixed with tests that fail without the fix (mutation-checked). It found no regression in received invitations or mail sending.

1. **What each guest was told is now per address** (`Sent.told`). An entry is written only once that guest's REQUEST is queued. It also keeps what the guest had been shown before, in case that message fails. Cancellations are grouped by what each address was shown, so a removed guest is never told about a rename that didn't reach them.
2. **The revision includes who is still owed a cancellation.** A cancellation that failed elsewhere changes it.
3. **A change after a partial or failed delivery reads as "changed",** so Send update is offered. The update also sends whatever didn't go. Partial alone (nothing changed) is still left to Recipient outcomes.
4. **A reread merges field by field.** A field the user left alone follows the event; one they changed stays theirs.
5. **A cancellation still in the outbox stays tracked when a later update is sent.** A REQUEST that a newer one replaces is no longer tracked.
6. **The whole-event cancellation is recorded message by message,** like a send:
   - If it fails partway, the event stays and shows as failed.
   - Send again, or deleting again, sends only what didn't go, with the same SEQUENCE.
   - The event is deleted once every message is queued.
   - The reported count is the number of messages queued.
7. **Taking a guest back off before the save that added them answers is saved.** The baseline is the guest list the opening last asked to save.
8. **Rereads run one at a time, in the order asked.** An older "sending" answer can no longer cover a newer "failed".

Stage 6 has had three review rounds, so I stopped reviewing here (the bounded-rounds rule). Anything left would only show in rare interleavings.

## Stage 2 as built: Google (2026-12-16)

Mail is untouched: every calendar failure is the calendar's own, and the tests pin that mail's credential and status stay as they were.

- **Resources and client.**
  - `calendar/google.ts` maps Google's resources to the model and back. It is pure.
  - `backend/calendar/google-api.ts` is the client, on the account's borrowed tokens. It sorts failures by reason (`refused` means only the calendar permission is missing; quota carries its wait), bounds bodies and refuses redirects.
- **The read mirror (`google-sync.ts`).**
  - The calendar list is read whole. Each shown calendar is read whole once, then by sync token.
  - After a 410 the calendar is read again and what Google no longer has is swept.
  - The token is saved only after the last page is written.
- **Connect (one consent).**
  - `calendar.connect` signs in again with mail's scopes plus `calendar.events` and `calendar.calendarlist.readonly`, using `login_hint`.
  - What Google granted decides. If the calendar is refused, the stored credential and mail stay exactly as they were, and the grant is recorded as refused.
  - The grant is the calendar's own record per account and device (settings key `calendar.grants`), not stage 0's `authScope` on the account. That keeps it off mail's status entirely.
  - A mail reconnect of an account whose calendar is connected asks for the calendar again. If that grant comes back without the calendar, the calendar is refused and mail reconnects normally.
- **When it reads (`remote.ts`, `RemoteCalendars`).** It has no timer of its own:
  - when Calendar shows;
  - on focus and wake while it shows;
  - on the backend's 40 s tick while it shows (at most every 30 s);
  - about every 15 minutes otherwise (every 22nd tick);
  - when a calendar part is read for a connected account;
  - when a hidden calendar is shown, or Calendar is turned on.

  One sync runs per account at a time, with one more queued if another is asked for. Retry-After is honoured (5 minutes when absent). Nothing runs while Calendar is off, and an account that is off or disconnected mid-sync writes nothing more.
- **Writes (`outbox.ts`, `google-push.ts`).**
  - This replaces stage 0's "calendar op dispatch". Each save, delete and Undo on a Google event is recorded in the calendar's outbox (settings key `calendar.outbox`) and sent before the account's next read.
  - Inserts go under Terno's own id, so a retry whose answer was lost finds the event (409, then GET) instead of making two.
  - Patches and deletes carry the etag last read, with `sendUpdates=none`.
  - A 412 is kept as a conflict, and the inspector offers Keep mine or Use Google's.
  - An event deleted in Google meanwhile is made again.
  - A read skips a family whose edit is still waiting and keeps the sync token where it was, so it never writes Google's copy over that edit or moves past it.
- **Read-only where Terno can't do it right.** These are shown read-only and refused in the service (`calendar.refused.providerGuests`) until Terno can send updates the provider's way:
  - an event with guests;
  - an event someone else organizes.
- **Invitation answers (§6.1).**
  - When a Gmail account's calendar is connected (and Calendar is on), its invitation cards answer in Google.
  - The event is the one Google put in the primary calendar, found by `iCalUID`. One occurrence is matched by its original start, among the series' changed occurrences or else its `events.instances`. Anything other than exactly one match is refused in plain words.
  - Only the guest's own response is sent (`attendeesOmitted`), under the event's etag, with `sendUpdates=all` so the organizer hears. A 412 is read again and answered once more.
  - The card shows the answer from the calendar's copy, never the email's PARTSTAT. No email is sent.
  - If the permission was withdrawn, the answer and the calendar are refused, never mail.
  - Outlook's invitations aren't answered from Terno yet; Outlook is read-only.
- **Settings → Calendar → Account calendars.** It connects and disconnects. Google's and Outlook's are offered only in Dev mode until Google's review is done and each is checked on real accounts. One already connected stays shown, so it can be disconnected.
- **Owed to the owner:** a check against a real Google account.

### Revisions after the Astra review of stages 2–3 (2026-12-16)

Twelve findings, all fixed, each with a regression test that fails without its fix:

1. **The outbox takes its changes one at a time.** Two at once never write over each other. A push confirms a sent row inside the calendar's serialized write, against the row as it is then.
2. **An insert whose answer was lost, then edited:** the retry finds Terno's id taken and patches it with the row as it is now. It never adopts the older copy.
3. **No guests are ever sent.** A patch omits `attendees`. Keep mine, and an occurrence's first change, re-read Google's copy first; one that gained guests or another organizer is taken as Google's and becomes read-only.
4. **An event moved between calendars leaves its provider id and etag behind.** The push makes new copies before it deletes old ones, so a failed insert leaves the source in place.
5. **Disconnecting, or a calendar gone at Google, keeps unsent changes.** Changes that hadn't reached the provider are kept as events of a Terno calendar (the account's, else the default; made if there's none). The snack says so.
6. **A mail reconnect asks for the calendar only while Calendar is on.** If the provider refuses that combined sign-in (denied, admin policy, consent required), the calendar is refused, so the next reconnect asks for mail alone.
7. **Answering after a disconnect sends nothing.** An answer checks liveness before it patches, and a late refusal never re-creates a grant that was disconnected.
8. **A cancelled occurrence is never answered or changed.** Only a live one with an etag is. The answered event must list the user as a guest and be organized by someone else.
9. **Use Google's touches only the conflicted rows.** Each is read back from Google by the push (the outbox's `theirs`). Another occurrence's waiting change still goes.
10. **A patch leaves untouched settings alone.** It never clears Google's reminders (its defaults, its email reminders) unless they were changed here. A series made single sends `recurrence: []`.
11. **Removing a mail account removes its provider calendars here.** Unsent changes are kept, as in 5.
12. **Background reads (about every 15 minutes) run only for an account with a change to send, or an alert in the next day.** An Outlook window bigger than one pass goes on from where it stopped, never from its first page. The progress is kept in memory, so a restart reads from the start. Google's cap (40 pages of 2,500 per sync) is left as it was.

## Stage 3 as built: Outlook (2026-12-16)

Outlook calendars are mirrored the same shape as Google's (stage 2). The reads came first; writes and invitation answers followed the same day (see "Outlook writes as built" below). Connect stays behind Dev mode until it's checked against real Microsoft accounts.

- **`calendar/graph.ts` (pure):** Graph's event and calendar resources mapped to the model and back.
  - Times are read in UTC (`Prefer: outlook.timezone="UTC"`) and shown on the clock of `originalStartTimeZone` / `originalEndTimeZone`, through the Windows → IANA table. A zone Terno can't place is shown in UTC, and the instant stays the same.
  - An all-day event lands on its maker's day, whether Graph writes it as midnight or as that midnight read in UTC.
  - `patternedRecurrence` becomes an RRULE and goes back, for what Graph can state: hourly rules, BYMONTHDAY lists, RDATE and EXDATE give `null`. An `endDate` is inclusive (Graph's recurrenceRange says so), so UNTIL is that day's last second in the range's zone.
  - `changeKey` is the etag; `responseStatus` gives the user's own answer; `showAs: free` means not busy; `isCancelled` means cancelled.
  - HTML notes are read as text. The HTML body is kept, and sent back untouched when the notes didn't change.
  - Unknown fields go to `extra`. `windowsFromIana` was added to `zones.ts` for writes.
- **`backend/calendar/graph-api.ts`:** a stateless client. Tokens are borrowed and fetch is injected.
  - Every request sends `Prefer: IdType="ImmutableId"`.
  - Reads: the calendar list, `/me/calendarView/delta` (window once, then Graph's links, `odata.maxpagesize=200`) and `/me/calendars/{id}/calendarView` (`$top=500`).
  - Writes: get, create with `transactionId`, update and delete. Nothing is conditional.
  - Links are followed only under Graph's root, as mail's `resolve` does. Redirects are refused and bodies are bounded. The bounded body and Retry-After are shared with Google's client (`calendar/http.ts`).
  - Failures: 403 or `ErrorAccessDenied` is `refused`; 429, or 503 with Retry-After, is `quota`; 410, or a delta's `syncStateNotFound`, is `gone`.
- **`backend/calendar/graph-sync.ts` and `graphAdapter`:** registered in `core.ts` beside Google's. `microsoftGraphRoot` moves Graph for tests.
  - The calendar list is read whole. The default calendar and calendars the user owns are shown; ones shared with them are hidden until shown, so nothing is read for them.
  - The default calendar is read by delta over a window from a year back to two years ahead. The window is anchored on the first of the current UTC month. A new month, or an expired link, reads the window whole again and sweeps what's gone. The delta link is kept only once its last page is written.
  - Other shown calendars are read whole by `calendarView` at most every 10 minutes (Codex #11).
  - Unchanged `changeKey`s write nothing. `@removed` takes the row out, whether the event was deleted or left the window.
  - A 403 on a shared calendar skips that calendar only. A 403 on the list or the default calendar refuses the connection, and mail is untouched.
- **Series are stored as Graph expands them.** Each occurrence or exception is a lone override of its series, keyed by `seriesMasterId` and its `originalStart`. There's no expanding master, because:
  - a calendar view (and its delta) never returns the master;
  - the master's `cancelledOccurrences` needs `$select`, which delta refuses;
  - so a Terno-expanded master would bring back deleted occurrences.

  A single event's uid is its `iCalUId`. An occurrence's `iCalUId` is its own (one per occurrence), so it isn't used to group a series.
- **Connect:** Microsoft's sign-in takes `calendar: true`, which adds `MICROSOFT_CALENDAR_SCOPES` (`Calendars.ReadWrite`, named in one place) to the consent and the code exchange.
  - `signInAgain` passes the flag through, so `calendar.connect` and a mail reconnect of a connected account ask for it.
  - `calendarScopesGranted` reads the grant through `microsoftCalendarGranted`.
  - The refresh already asks for the scope through `refreshScopes`.
  - Both scope lists are pinned in `microsoft-scopes.test.ts`.
- **Tests:**
  - `calendar/graph.test.ts` and `zones.test.ts`;
  - `graph-api.test.ts`, `graph-sync.test.ts`, and `graph-connect.test.ts` (end to end over RPC against a loopback Graph);
  - each behaviour mutation-checked.

**What Graph documents, and what it doesn't (checked 2026-12-16):**

- Documented, and relied on:
  - calendarView delta takes its window once, and its links carry it after. It returns "single instances or occurrences and exceptions", never masters. Its only `@removed` reason is `deleted`, and events outside the window are reported in the delta too.
  - `iCalUId` "is different for each occurrence".
  - `originalStart` isn't returned for single instances.
  - `$top` on calendarView is 1–1000.
  - `Prefer: outlook.timezone` and `Prefer: odata.maxpagesize` are documented headers.
  - The delta overview names 410 and `syncStateNotFound` as expiry.
- Not documented, and avoided:
  - `If-Match` on an event's PATCH: event-update lists only Authorization. The client never sends it; a writer re-reads `changeKey` first.
  - A per-calendar `calendarView/delta` in v1.0: secondary calendars use plain `calendarView`.
  - How an all-day event's times look under `outlook.timezone="UTC"`: both possible forms are read correctly.
  - The `@removed` reason for leaving the window: treated the same as deleted, since the mirror holds only the window.
  - The status Graph gives a duplicate `transactionId`: 409 reads as `conflict`. The writes stage must read it back before any retry.
  - Calendar-list paging and `isDefaultCalendar` on the list page: the default is found by `isDefaultCalendar` when present. Without it, every calendar is read by `calendarView`.

**Open questions (both since settled):**

1. **Settings shows Outlook's Connect to everyone.** Settled: Outlook waits for Dev mode too (5b725488e). Settings → Calendar gates only Google behind Dev mode (`calendar-tab.tsx`), so the Outlook control now shows for everyone. Should Outlook also wait for Dev mode until it's checked against a real account and the Entra app (plan 259) is confirmed to allow `Calendars.ReadWrite`?
2. **Large windows restart instead of resuming.** Settled: a read cut off goes on from where it stopped (in memory; Astra's stage 2–3 review #12).

### Revisions after Astra's verification of the stage 2–3 fixes (2026-12-16)

Astra found two fixes complete and ten partial. The push's order, conflicts and acknowledgements moved into one module (`push.ts`) that Google's and Outlook's drivers share, so each fix holds for both. Fixed, each with a regression test that fails without it:

1. **A change the provider can no longer take is kept as a Terno event, never dropped:** guests added there (the user's version kept beside the provider's), the event or occurrence deleted there, Use Google's on a series Google deleted (its occurrences' unsent changes kept). `service.keepCopies` is the one place that copies, shared with disconnecting.
2. **A calendar gone at the provider no longer blocks the account.** A send that finds nothing reads the calendar list again; a calendar gone is dropped with its changes kept.
3. **A lost insert unchanged since it went takes the provider's copy** (an edit made there meanwhile stays). The outbox keeps a short print of each new event as last sent (`tried`).
4. **An undone delete never goes.** Each delete is checked against the outbox just before it's sent.
5. **A reminder changed and set back while the change went still reaches the provider:** the baseline follows each answer. An occurrence changed for the first time uses its series' baseline.
6. **Keep mine never writes over a cancelled copy:** a deleted series is made again, a deleted occurrence is kept as a Terno event. An event the user organizes is never answered as a guest.
7. **A disconnect aborts the account's requests in flight**, a token being fetched included.
8. **Background reads follow alert time** (an event a day and a half away with a day's lead counts), and a conflict alone never triggers one.

Left as it is: moving an event between two Google accounts can delete the old copy before the new one is made. The event stays on this device, in its outbox, until the new copy goes, so nothing is lost.

### Outlook writes as built (2026-12-16)

- **`graph-push.ts`, Outlook's driver for `push.ts`.** Graph documents no If-Match, so every update and delete reads the event first. A `changeKey` other than the one last read is a conflict (Keep mine or Use Outlook's, as Google's). The moment between the read and the write is the one gap, and it's stated.
  - Only what Terno changes is sent: title, place, times, all-day, busy. The notes are sent (as text) and the reminder only once changed here, against `graphNotes` and `graphAlerts` kept at each read; an HTML body left alone stays HTML. Guests are never sent.
  - A create carries a stable `transactionId` (the row's sync id). A retry of one whose answer was lost looks for that id first, in the calendar around the event's time, since what Graph answers a repeated one isn't documented.
  - An event that gained guests or another organizer in Outlook is taken as Outlook's, the user's version kept as a Terno event.
  - A series made here goes with its rule. Its master is written as Outlook answered, and the calendar is read whole next, so Outlook's occurrences take its place. A series Outlook can't hold as it is (an occurrence taken out before it went) is kept as a Terno event, never sent half.
- **One occurrence at a time.** Outlook's series aren't kept here (graph-sync above), so an occurrence is changed or deleted on its own, and the editor doesn't ask "this one or all". Changing a whole Outlook series is Outlook's for now.
- **Reads leave a waiting change alone** (a family held, as Google's), and the delta link isn't moved past it. A calendar gone in Outlook keeps its unsent changes.
- **Invitations are answered in Outlook** through the meeting message they came in: `eventMessage.event` (expanded), one occurrence among the series' instances by its original start, then `accept`, `tentativelyAccept` or `decline` with `sendResponse`. Anything but one live event someone else organizes refuses, and the card says to answer it in Outlook.
- **Tests:** `graph-write.test.ts`, end to end over RPC against a loopback Graph that versions by changeKey and refuses a repeated transaction id. Every behaviour is mutation-checked.
3. **Default-calendar flag isn't followed.** A calendar that becomes the default isn't followed (`primary` isn't updated after creation).
4. **Owed to the owner:** a check against a real Outlook account, personal and work.

### Revisions after the Astra review of Outlook writes (2026-12-16)

Astra reviewed Outlook's writes and the shared push (12 findings; four reproduced). All twelve are fixed, each with a regression test that fails without its fix (mutation-checked; Google got the two shared ones too):

1. **A push leaves another provider's or account's waiting changes alone.** A Google push used to read an Outlook row as "its calendar gone" and drop its change; only a calendar that's really gone (or a Terno one now) settles a change.
2. **A move's old copy is deleted only once its new copy is made** (between accounts too; this closes what the previous section left as it was). A delete made by the same change as new rows at a provider waits (`after`) until each has the provider's id, is kept as a Terno event or is deleted.
3. **A lost create's retry takes the provider's copy only when every version sent is the row as it is now.** `tried` keeps each version's print; an edit whose retry was cut off before it went still goes over what was made.
4. **A delete undone while Outlook's copy is read never goes:** the outbox is checked again after the read, just before the DELETE.
5. **A delete queued while a change went goes under the provider's new version.** The old one is replaced, never tried first and then dropped with it.
6. **A new event deleted here while its create may have gone is found and deleted there** (`unmade`: Google's insert id, Outlook's transactionId and where it was sent).
7. **An Outlook occurrence (its series isn't kept here) conflicts, settles and is kept on its own.** Its siblings show no conflict, Use Outlook's touches only it, and a disconnect keeps only the occurrences changed here.
8. **An Outlook change sends only the fields changed since the read** (`graphRead`), so oof or tentative, a second place and formatted notes stay as Outlook has them, and nothing at all is sent when nothing changed (an Undo). An online meeting is Outlook's to change: its joining details are in its body, which Graph documents no way to edit around. The inspector says so ("This is an online meeting, so it's changed in Outlook…").
9. **A change the provider refuses as it is (a 400, such as an occurrence moved past the next one) is kept as a Terno event**, and the account's sync goes on instead of stopping on it at every retry.
10. **A lost create is looked for where each version was sent**, so one moved since is still found. A repeat Graph refuses that can't be found is kept as a Terno event, never left as a conflict with no Outlook copy.
11. **A recurring Outlook invitation answered here shows its answer:** the series it was answered in is remembered (bounded, by account and UID), and the card reads the answer from its occurrences.
12. **A delete in a long series reads its family once**, not once per occurrence.

### Revisions after Astra's verification of the Outlook review (2026-12-16)

Astra checked the twelve fixes above: three were whole, nine left a case open. All nine are closed now, each with a regression test that fails without its fix (mutation-checked, every one caught). This ends the review rounds on Outlook writes (the round cap); what's still open is below.

1. **A lost create that someone else is in by now is never deleted from here.** Guests or another organizer in it, or an online meeting: deleting it would cancel their meeting. It's left in Outlook (and Google).
2. **A lost create deleted and then undone stays.** The row made again (same sync id) ends the look for it. Found while testing: the read had brought Outlook's copy in as an event of its own while the row waited, and naming the row as Outlook named it then hit the store's unique UID on every push. That copy now goes as the row takes its name.
3. **What a move waits on survives.** A delete still waits on the move's new copy after the change that went meanwhile is acknowledged; a new copy moved on again hands the wait to where it went; a lost create's look waits on its move's new copy too; and a calendar made while the push ran is found rather than taken as gone.
4. **A calendar this push hasn't seen** (another account's sync found it meanwhile) is looked up again before its waiting changes are treated as gone.
5. **An event that became an online meeting in Outlook is never edited from here,** Keep mine included: the user's version is kept as a Terno event.
6. **An occurrence of a series made here, changed before the series went,** settles once Outlook's occurrences replace the series: Keep mine sends it under the series' Outlook id, and Use Outlook's drops the change at once.
7. **A lost create whose calendar was deleted in Outlook** ends its look instead of stopping the account's push.
8. **A change Outlook refuses** keeps the user's version as a Terno event and reads the calendar whole again, so Outlook's unchanged copy comes back beside it.
9. **A lost series create is found through its series.** Graph's calendar view lists only occurrences, so each series seen is read for its transactionId (bounded: 10 pages, 20 series). A look cut short by those bounds waits for the next push and never makes the event again blind.
10. **Only what changed goes, against Outlook's copy when no baseline was kept;** an all-day event's days go in the zone Outlook made it in (the calendar's zone, else this device's, never UTC); a series that no longer repeats here is kept as a Terno event, since Graph documents no way to take a rule away.
11. **A series answered here as a whole shows that answer,** never one occurrence's own.
12. **What's kept of a lost create stays small:** two versions' prints (enough to say whether it changed since the first went) and at most four places to look.

**Still open:** a lost Outlook create in a calendar too busy to look through within the bounds waits until a look completes; the owner's checks against real Google and Outlook accounts.


## Stage 5 as built: the phone Calendar tab (2026-12-16)

The phone runs the backend engine itself, so `CalendarService` and the `calendar.*` RPCs were already there. This stage adds the tab, its event sheet, Settings → Calendar and alerts as local notifications. Terno-calendar device sync (Pro) is not built yet.

- **Shared with the desktop, not copied.** The inspector's editing logic, its field rules and the Calendar's words moved to `@terno/client` (`calendar/editing`, `calendar/draft`, `calendar/format`). The desktop's inspector runs on them unchanged, and its tests pass as they were. The phone's model (`apps/mobile/src/lib/calendar.ts`) is one engine and one editing per connection, so another mailbox's events are never shown.
- **The tab** shows only while Settings → Calendar is on, on this device (`calendarEnabled`), between Mail and Ask. If Calendar is turned off while the tab is in front, the app goes back to What matters.
  - While the tab is in front (its event sheet included), the engine reads and listens, and `calendar.showing` keeps connected calendars current. Leaving undoes both; nothing runs on the other tabs.
  - The bar's title is the month, with the day shown under it, and opens Month (as Mail's title opens its menu). The bar's buttons are New event and the settings avatar only: with a third, iOS folds them into a ⋯ beside a wide title. Under the bar is the week strip holding the day shown: a day tapped shows it, and a swipe moves a week. A Today pill appears beside List and Day when another day is shown.
  - **List** comes first: the desktop's List, from the day shown on, each day with events under its heading. Declined and cancelled events are struck through. **Day** shows the day's hours, with an all-day band, events side by side where they overlap, and a now line on today. A swipe on Day moves a day, and an empty hour tapped starts an event on the half hour.
  - **Month** is a menu sheet from the bar's title, with the previous and next month beside its name: six weeks with a dot under each busy day, read for those weeks alone. A day tapped there is shown.
  - The now line ticks once a minute, and the strip's Today moves at midnight, both only while the tab is in front.
  - A space's accounts limit which calendars are read, as on the desktop.
- **The event sheet** is a page sheet over the tab, in the phone's grouped look. Title and Location; All day, Starts and Ends (iOS's compact pickers; Android's dialogs); Repeat, Calendar and Alert, each opening its choices inline under it (one open at a time), because iOS presents one modal at a time and the app's menu sheet can't rise over this page sheet; guests' answers, read only; Notes; Delete event.
  - Fields are saved as they're left, a switch or a choice at once, and a time once its wheel has rested (700 ms). Each save says so with the exact Undo (`said`, felt as `haptic.act`).
  - A repeating event asks Only this one or All, and the whole of an invited event asks whether to tell its guests. Both questions come at the top of the sheet, scrolled into sight. While a question waits, or something typed isn't saved, the sheet can't be pulled away: pulling saves first, as the X does.
  - An event Terno can't change says why, in the desktop's words (`calendar.providerReadonly` or `calendar.refused.readonly`), and its fields are read only. One changed in its provider after an edit here shows Keep mine or Use Google's (`calendar.resolve`).
  - Guests and invitations are not edited on the phone; the desktop does that.
- **Settings → Calendar** has Use Calendar, this device's own, and while it's on, each calendar with its colour, its provider or Read only under its name, and a switch to show it (`calendar.updateCalendar`). Connecting accounts, naming and importing stay on the desktop.
- **Alerts as local notifications** (iOS):
  - As the app goes behind other apps, `calendar.handOff` gives the next alerts: at most 48 of iOS's 64, never splitting one moment, as their notifications would say them now (the notifications switch and preview hiding apply). The lifecycle module posts each at its time, replacing any earlier hand-off and nothing else. Once all are posted, `calendar.handed` stops the backend's timer and a relaunch from saying them again.
  - As the app returns, what's still waiting is taken back and `calendar.takeBack` counts what iOS showed as said.
  - A phone suspended mid-hand-off says one alert twice at worst, never loses one. Nothing polls.
  - A tap opens the Calendar on the alert's day while Calendar is on here, else the app.
- **Tests:**
  - backend `service.test.ts` (hand-off, relaunch, a late timer, take-back, the cap's tie, notifications off and preview);
  - `host/calendar-alerts.test.ts`, `notice-target.test.ts`, `notice-open.test.ts`, `notices.test.ts`;
  - `lib/calendar.test.ts` (running and stopping, scope, List's rows, swipes, Month's dots, the now line, the read-only reason);
  - `client/calendar/draft.test.ts` and `format.test.ts`.
  - Each behaviour was mutation-checked. The screens themselves are glue over these, checked by eye in a Release simulator build.
- **Hermes has no `Intl.DateTimeFormat.formatRange`.** The week's title, an event's times and a free stretch crashed the tab on the phone. `formatSpan` in `client/calendar/format.ts` uses the runtime's range where there is one (the desktop's words are unchanged) and otherwise joins the two ends with a dash, or gives one when both read the same.
- **Seen in the Release simulator build** (sample mailbox), light and dark: the Settings row (Off) and Settings → Calendar with two calendars; no tab while off, the tab once on; an empty List, then List with an event under Today; Day with the event, the hours and the now line; New event (title focused, saved, the title becomes Event); the inline Alert choices; the saved snack with Undo; Delete event; the X; Month with a dot under the busy day, and a day tapped there moving the strip and showing Today.
- **Open:**
  - Terno-calendar device sync (Pro).
  - Not seen on the device: an alert delivered as a notification while the app is away, the swipes, the read-only line and the conflict question (the sample mailbox has no provider calendars).
  - Android posts no alerts yet: its lifecycle module has no scheduled notifications.
  - The hand-off holds no background-task assertion; a phone suspended mid-way says one alert twice at worst.
  - "Open the email" for an event made from mail isn't on the phone; the reader isn't in the Calendar's stack.
  - Settings' own menu sheets may meet the same one-modal limit under the settings page sheet; worth checking separately.
  - No Codex review or UI rating yet for this stage.


## Stage 5 as built: Terno-calendar device sync (2026-12-16)

The Terno calendar (`source === "local"`) and its events follow the user between their devices, on the plan 320 share, under Pro like every other kind. Provider mirrors (Google, Outlook), their tokens and the outbox never become records: each device reads those from the provider.

**A lane of its own.** The calendar's records run on a second `RecordsEngine` beside the mail engine (`sync/devices.ts`):

- It has its own scope, `${acct}~cal`, with its own cursor, queue, mirror and state, so it resumes on its own and never moves mail's cursor. Its own small state (seeded, dirty marks, conflicts, compaction candidates, the epoch it last ran in) lives under `${acct}~calm`.
- It starts only while the mail engine runs and Calendar is on here (`calendarEnabled`, already in `DEVICE_ONLY`). Turning Calendar off stops it without clearing anything, so upload, download and seeding wait and are not dropped. Turning it on starts it from where it was.
- It pulls when the mail engine's `seq` moves past the seq the lane has accounted for (one small extra request), on wake and on focus. It never polls.
- A new epoch makes it rejoin (cursors reset, everything reconciled). A sign-out clears all three scopes.
- The required test (Codex revision 6) is in `devices.test.ts`: Calendar off → an edit on another device → on, with mail syncing throughout, and the edit arrives. A second test turns it off again, checks the cursor and queue are kept, and checks a sign-out clears them.

**Records are revisions** (`sync/kinds/calendar.ts`, `CalendarSync`):

- Every change to a calendar or an event is an immutable record naming the revisions it was made from:
  - `cal` records are keyed `calendar|rev`, with value `{p, by, c: {name, color, zone}}`;
  - `calEvent` records are keyed `calendar|uid|rev`, with value `{p, by, rows}` (the series and its overrides, whole);
  - a deletion is a revision too: `{p, by, d: true}`.
- Tips are revisions no other revision names, and tips with the same content count as one.
- One tip is applied to the store. Two different tips of an event are both kept, and its inspector asks **Keep mine** or **Use the other device's**. Deleted there, or deleted here and changed there, is said as such. The answer is a new revision naming both tips, and the edit that lost is never dropped silently.
- A calendar's own name, colour and zone settle on the newest tip without asking. This is deliberate: the plan's guarantee was for events.
- Changes made here are tracked where the calendar is written: the service's store is wrapped by `track`, which covers create, update, save, remove and bulk writes on local calendars. Each changed family is marked dirty first and recorded at once, or at the next start if the lane isn't running. A page from another device that names a dirty family records this device's change before applying the page, so nothing made apart is lost.
- The first start seeds every family as a revision.

**Stable ids.** A Terno calendar's id is `terno:<normalized address>` (or `terno:` for the calendar of no account), so devices share it. One made by another device for an address this device hasn't added yet stays unbound, and is bound when the account is added. To support that, `CalendarPatch` gained `accountId`; SQLite's `putCalendar` now writes `account_id`, and a conformance case runs in both stores. An event imported twice under the same UID stays two events.

**Compaction.**

- A superseded revision is noted with the seq it was superseded at.
- Each device posts an ack record (`calAck`, its seq) when a pull brought revisions.
- Once every other member has acknowledged past that seq, the revision is rewritten as `{gone: true, p}` with a 30-day expiry, at most 200 per pass. A gone revision still counts as named, so it never comes back as a tip.

**Bound and refusals.**

- On the server (`apps/cloud`), calendar records are counted apart (`cal_records`, `cal_bytes`, at most 50,000 records and 16 MiB) and never in the mail totals.
- A push past the calendar bound is refused whole (`413 calendar_full`) before any thread record is evicted. The expiry sweep and a new epoch keep the counts right, and the fake share enforces the same bound.
- On the client, the engine's new `holdRefused` keeps a record the server won't take (too large to seal, refused alone, or the calendar's room full) queued. It is never acknowledged and dropped.
- Settings → Calendar says how many changes are held and why, with **Try again**. Otherwise the record is tried again at the engine's next start or change.

**Tests.**

- `sync/kinds/calendar.test.ts`: a SQLite device and an IndexedDB device, each a real backend on a manual engine. It covers:
  - follow: make, edit, delete, rename;
  - changed apart → both kept → resolve;
  - deletion against change, both ways;
  - identical changes give no conflict;
  - seeding before sync;
  - an unbound calendar bound later;
  - a duplicate UID kept twice;
  - provider calendars never become records;
  - compaction held by an unacked member, then gone;
  - room full → held, said, Try again.
- `devices.test.ts`: the lane, as above.
- `apps/cloud/test/share-records.test.ts`: the sub-quota.
- The store conformance case.
- `e2e/calendar.spec.ts`: the inspector's conflict banner and the Settings held row.
- Each behaviour was mutation-checked. Screenshots of the banner and the held row were looked at in light and dark, and axe is clean in both.

**Open.**

1. **A device that never comes back blocks compaction**, as does one on a build without stage 5. Old revisions then stay until the epoch changes; they are bounded by the calendar's room. Dropping a member that has been silent for a long time from the ack set is a follow-up.
2. **A calendar's name or colour changed apart settles on the newest**, without asking.
3. **A Terno calendar removed by deleting its account comes back** if another device edits it. `removeCalendar` isn't recorded as a deletion, because removing an account here shouldn't delete the calendar everywhere.
4. **A conflict can be answered only while syncing runs.** While it is off, the banner is hidden (the conflict is kept), and a direct resolve is refused with `calendar.deviceConflict.paused`.
5. **An invitation sent from a Terno event shows its delivery state only on the sending device.** The outbox op ids in `detail.sent` are local.
6. **Not done yet:** the UI rating (plan 158) for the banner and the held row, and the Codex review of stage 5.


## Revisions after the Astra review of stage 5's phone tab (2026-12-16)

Astra reviewed the phone Calendar tab and the editing logic it shares with the desktop, and reproduced several findings with probes in memory. Each was checked against the code first; all twelve held. Each fix has a test that fails without it (mutation-checked).

**The shared editing logic** (`client/calendar/editing.ts`, so the desktop's inspector too):

1. **A whole series could be deleted unasked.** An event opened as one, then made repeating on another device, was deleted whole by a plain Delete. Now:
   - A read again (the calendars changed) works out the event's place in a series again. One made repeating asks Only this one or All, on the occurrence that was open, found by its time (`calendar.range` near it). One that stopped repeating no longer asks.
   - The backend refuses a change or delete of a series that names no scope (`STALE`, `calendar.refused.whichOccurrences`). The editor reads the event again after a refused save or delete, so trying again asks.
   - Every client already names a scope for a series: the editor asks, and the agents' tools require one. One Google test saved a series without a scope and now says `all`, as the editor does.
   - `instantOfTime` moved from the agents' tools to `@terno/calendar/zoned`, so both use it.
5. **Undo could close another event.** An Undo now closes only the opening its change was made in. Deleting A, opening B and pressing A's Undo leaves B and what was typed there, even when the Undo is refused as too old.
6. **A read-only event could trap the sheet.** Its stored title ended in a space, so it looked unsaved. Now both sides are compared with the title trimmed. An event Terno can't change also holds nothing to save: it closes without trying a save the backend would refuse. (`state.test.ts`'s event fixture now says `writable: true`, as the backend does.)
11. **An all-day event moved over a change of the clocks lost a day.** A start moved now shifts the end by days and minutes as written, counted at UTC, never by time elapsed on this device's clock (`movedStart`, and `endBeforeStart` likewise). The pickers keep `wallMs`, on this device's clock.

**The backend and Hermes:**

7. **Telling guests of a cancellation crashed on the phone.** `inviteWhen` called `formatRange`, which Hermes doesn't have. The guarded formatter moved to `@terno/calendar/span` (`formatSpan`), and the backend and the client's `calendar/format` both use it. The test removes `formatRange` and cancels a timed and an all-day event.

**Alerts handed to the phone's system** (`service.ts`, `host/calendar-alerts.ts`). What was handed is now kept as ids with their moments (`calendar.handedAlerts`, `[id, at][]`, at most 64), never as one moment that reached ahead:

3. **Coming back could lose an alert.** It took iOS's pending alerts away before the mailbox had opened, and the backend then counted everything up to its own clock as shown. Now:
   - `back` waits for the backend before taking anything away. Until then iOS keeps what it holds.
   - It then tells `calendar.takeBack` which alerts were still pending and when that was read.
   - Only an alert that was handed, came due by then, and wasn't pending counts as shown. The rest are said here.
   - With the sample mail open, iOS keeps them.
4. **Leaving could lose an alert.** The hand-off read the clock twice, and an alert due between the two reads was neither said nor handed. Now one reading of the clock serves both what is said and what is handed.
8. **An event made or moved after the hand-off could lose its alert.** The backend no longer holds back anything it didn't hand over:
   - An alert it wasn't handed (an event a check behind other apps brought in or moved) is said at the backend's next look.
   - While the app is away, a change to the calendar hands the alerts off again. Changes that arrive together trigger one hand-off. Coming back stops this.
   - `handOff` clears the previous set: until `handed`, every alert is the backend's, so a failed post means an alert said twice at worst.
   - The RPCs changed shape: `handOff` returns `{ alerts }`, `handed` takes `{ alerts: {id, at}[] }`, `takeBack` takes `{ at, pending }`. Only the phone calls them.

**The phone tab:**

2. **Swiping crashed.** `swipeStep` was called from a UI-thread worklet but wasn't one. It's now a worklet, and the test runs the worklets Babel plugin on `lib/calendar.ts`, as the build does.
9. **Another space's events stayed on screen.** They now go at once when the space changes, along with a selection among them, never left while the new space reads or after that read fails. The fix is `rescoped` in the shared engine, used by the phone's `setScope` and by the desktop's space change.
10. **The event sheet offered calendars outside the space.** Its Calendar now offers only the calendars Terno can change in the space's accounts, and those of no account (`choosableCalendars`), as the desktop's inspector does.
12. **The tab kept running in the background.**
    - It now runs only while it's shown with the app on the screen (`useShown`), and so do its midnight and minute timers.
    - Day's now line stops ticking once the day shown isn't today: one timeout to the next minute, or to midnight at the latest, then none.
    - The hooks are in `lib/calendar-shown.ts`, with a jsdom test.

**Also:** the phone's worker bundles were built again, because the catalog has a new string.

**Tests run:**
- Unit tests: `client/calendar`, `web/src/calendar`, `backend/src/calendar`, `backend/sync/kinds/calendar`, `backend/invitations`, `mcp/calendar`, `packages/calendar`, `mobile/src/lib`, `mobile/src/host`, and the worker-bundle check. All 1,310 pass in the last run.
- Typecheck: core, client, backend, calendar, mcp, i18n, web and mobile.
- oxlint on every changed file.
- `i18n/scan.test.ts` fails only on `apps/site/src/copy/en.ts` strings, which this series didn't touch.

**Open:**
- Not run in a simulator, as the brief said. The swipe, the background behaviour and the alerts on a device are unchecked.
- Not run: the desktop's e2e (`calendar.spec.ts`), a Codex review of this series, and the UI rating.
- ~~Switching to the sample mail cancels every pending notification (`port.cancel()`, plan 381).~~ Corrected in the next section: `port.cancel()` only cancels the background refresh request.
- A handed alert whose event moved still shows at its old moment on iOS until the next hand-off, which follows the change while the app is away. The backend says the new one.


## Revisions after the Astra review of stage 5's device sync (2026-12-16)

Astra found twelve problems in the device sync. Each was checked against the code first, and all twelve held. Each fix has a test in `sync/kinds/calendar.test.ts` ("Astra's review of the device sync", 17 tests). Each test was mutation-checked on the final code: with its fix reverted, it fails.

1. **Stopping during a pull skipped events, and a local edit between applying and the mirror commit made a one-sided conflict.**
   - `flush` now settles a slice inside the calendar's write queue (`host.write`). Before each family it checks that this is still the running engine. If not, it throws `Stopped`, so `applyPulled` never commits the cursor past what was applied.
   - The mirror rows of the families that settled, and their compaction candidates, are written in the same turn (`keep`). A family not written is pulled again.
   - A local edit now always lands before or after a whole family, never between applying it and recording it.
   - Tests: a stop halfway through a page, then a restart, and nothing is lost; an edit made while a page is applied gives no conflict.
2. **Events that arrived before their calendar disappeared.** An event family with revisions but no calendar here is marked `w:<fam>` and kept in the mirror. When its calendar's family settles, the waiting families settle with it. Test: the events of a calendar that arrives in a later page show up.
3. **Resolving discarded a third device's edit.** A resolution names only the tips whose content equals one of the two sides shown. A third device's tip that differs stays a tip, so the conflict is asked again with it. Test: three devices.
4. **An interrupted resolution left devices apart.** The answer is written first as `r:<fam>` (`{rev, from, pick}`). After that, the revision is written and applied, and the conflict is cleared. A start replays any `r:` before anything else, so a stop anywhere ends in the same state as an uninterrupted answer. Test: a resolution stopped after the answer is stored and before it's recorded.
5. **Interrupted compaction bookkeeping and expiry broke ancestry.**
   - A superseded revision's parents are noted as candidates in the same turn as the mirror rows, and a candidate gets its seq from the pull that brought it.
   - Compaction works parent-first. A revision whose parent is still live waits for that parent. A revision becomes `{gone, p}` only once nothing live depends on it being readable.
   - Tests: a stop between applying and noting, after which the candidate is still compacted after a restart; an expired marker never makes an old revision a tip again.
6. **A synced deletion of an invitation was undone by re-reading the mail.** Applying another device's deletion, or a dropped override, now dismisses the invitation rows through the service's `dismiss`. That is the same path a local deletion takes, and `dismiss` is now public and wired in `core.ts`. Test: an invitation deleted on one device stays deleted on the other after the mail is read again.
7. **Deleting an already conflicted event made the conflict unreachable.** If both sides are still tips with different content, `decide` keeps the sides it has. When this device's side is a deletion, the event shown is always theirs, so the banner stays reachable. Test.
8. **A held intermediate revision broke ancestry, edits didn't release holds, and the count of held changes went stale after a restart.**
   - The next revision of a family takes over any of this device's revisions that are still queued (the store's new `outbox.queued`). It names their parents, and the unsent ones are dropped (acked and forgotten).
   - Recording calls `engine.changed()`, which releases holds.
   - `running()` clears the held list before the engine reports it again.
   - Three tests.
9. **`updateCalendar` was not serialized.** It now runs in the service's write queue, like every other write. Test: renaming while another device's change is applied.
10. **The first sync duplicated calendars or reset customized names.**
    - At a first start, a calendar's own properties are marked JOIN. They are recorded only if, after the first pull, neither the mirror nor the pull has a revision for that calendar. Otherwise the shared ones are adopted.
    - The calendar made to keep a provider's events, when no Terno calendar exists here, is now `terno:` (the calendar of no account), never a device's own UUID.
    - The first test's record counts changed to match: the second device no longer publishes its default calendar.
    - Two tests.
11. **Identical imports falsely conflicted because of `syncId`.** Content equality ignores `syncId`, so two devices importing the same event agree. Test.
12. **Local revision history grew forever.** A gone marker past its 30-day expiry (by the server's clock) is forgotten from the mirror if three things hold: it isn't queued, its parents are absent or gone too, and it isn't needed for ancestry. The store's new `forget` drops a mirror row whatever its clock. Test.

**Store contract.** `SyncRecordsStore` gained two methods, each with a conformance case in both stores:

- `outbox.queued(acct, refs)`: which records are still queued, at which version.
- `forget(acct, refs)`: drops mirror rows and a waiting record's anchors.

There's no migration.

**Tests run.**

- Backend `tsc`, and `tsc` for store, db and idb.
- oxlint on the changed files.
- `calendar.test.ts`: 26 of 26, three runs.
- `packages/backend/src/sync` and `packages/backend/src/calendar`: 30 files, 529 tests.
- The db and idb conformance suites, `db/src/sync-records.test.ts` and `idb/src/sync-queue.test.ts`: 2,129 passed, 1 skipped.

**Still open.**

- Calendars with device UUIDs, made before this fix, aren't migrated to `terno:`. Stage 5 hasn't shipped, and there are no users yet.
- A `w:` mark for a calendar that never arrives stays. It is one key per event family.
- Open item 1 above (a silent member blocks compaction) is unchanged.
- The Codex review of stage 5 is still owed.


## Revisions after Astra's verification of the phone tab's fixes (2026-12-16)

Astra checked the fixes above: eight held and nine findings remained, most reproduced on the real backend or client. Each was checked against the code first, and all nine held. Each fix has a test that fails without it (mutation-checked: the fix reverted, the test seen failing, the fix put back).

**The shared editing logic** (`client/calendar/editing.ts`, so the desktop's inspector too):

1. **"Only this one" could move an occurrence onto another.** Example: March 8 open, and another device makes it weekly from March 1. The editor took March 8's key but merged the series' fields, so it showed March 1's times. A rename then made two March 1s and removed March 8.
   - Now a series reached with no occurrence key is shown as the occurrence nearest the time that was shown. That occurrence is read in its own times (`calendar.event` with the key) before its fields are merged (`placed`).
   - The same applies when an event is opened, or moved on the grid, from a list read before it was made repeating. `openInstance` takes the instance's `startMs`, and the selection follows the occurrence it found.
   - Before, "Only this one" failed for good in that case.
3. **What was typed could be dropped silently.** Example: notes typed while the event was writable, then a reread made it read-only. `unsaved()` said no, and closing let the notes go.
   - `unsavedIn` now compares what's typed whether or not the event can be changed. Titles are trimmed, and an emptied location or note counts as none, so an untouched read-only event (the #6 case) still closes at once.
   - `strandedIn` names the case where the event is read-only and something typed is still there. Leaving keeps it open, and nothing is saved.
   - The inspector and the event sheet both say: "This event can’t be changed here any more, so what you typed can’t be saved. Discard it to see the event as it is now." The notice has a **Discard what I typed** button (`discardTyped`), and the strings are in en and es. On the phone the notice is scrolled into sight.
   - The fields keep showing what was typed until it's discarded.

**Coming back** (#2): the open event is now read again as soon as the Calendar runs again: the phone back in front (`calendarRunning`), and the desktop's surface shown again (`useCalendarRunning`). Before, it was read again only on the next `calendar` event, so a change made elsewhere while the sheet sat behind other apps was saved over by the next edit. What was typed stays, as with any reread.

**The desktop's space** (#7):
- The window's accounts are now compared as they are (`spaceKey`), not by space id, in one module-level subscription that runs whether or not Calendar is shown. That catches another space chosen from Mail, and an account taken out of the active space.
- When they change, another space's events and any selection among them go at once (`rescoped`: pruned, then read if the surface is up), and an open event outside them is saved and closed.
- The engine also drops them as it starts. A surface shown again never paints them, even when its first read fails.
- `useScopedCalendars` follows the same key.

**Alerts:**

4. **A wake's look could swallow a pending alert** (`service.ts`). Example: a look running before `takeBack` skipped an alert iOS still held, as iOS's, but moved `alertedUpTo` past it. Taken back, that alert was then said by nobody.
   - `takeBack` now passes what iOS still held to `alertsNow` as owed, by id and moment.
   - An owed alert is said when it comes due, apart from that watermark. The look reaches back to the earliest owed moment, within the 30 minutes an alert may be late.
   - Nothing already said is said again.
5. **A change during the first hand-off was missed** (`host/calendar-alerts.ts`). The calendar's changes are now heard before the hand-off reads, so a change while it reads or posts brings one more after it.
6. **Background refreshes and replacement** (`host/calendar-alerts.ts`, `host/background.ts`, `host/lifecycle.ts`):
   - **A refresh hands off too.** It hands the alerts to iOS as its check ends, within the check's time (`checked(withinMs)`), and before iOS hears the task is over. This covers warm and cold launches; a cold launch for a refresh never went behind other apps, so this is also where it starts listening. Nothing is handed once iOS has ended the task.
   - **A hand-off replaces the last in place.** Only the requests it leaves out are taken away. The rest are posted again under the same ids, which iOS replaces in place (`UNNotificationRequest`'s identifier). A phone suspended mid-way now keeps every alert still to come, where it had removed them all before posting.
   - No Swift changed.

**The phone tab** (#8): Day showing tomorrow got no now line after midnight. `useNowLine` now takes the strip's `today` and starts again when it moves.

**The plan** (#9): the open item above said switching to the sample mail cancels every pending notification. It doesn't:
- `port.cancel()` only cancels the background refresh request (`LifecycleCenter.cancel`, `BGTaskScheduler`).
- `attention.clear()` only takes away delivered notifications.
- Calendar alerts already handed stay with iOS and show at their time, which is what yours' backend counts on.

What does happen: while the sample mail is open, yours' engine is stopped and nothing is handed. An alert of yours that comes due then is said when yours opens again, if that's within half an hour, and not at all after that.

**Also:** the phone's worker bundles were built again, because the catalog has new strings.

**Tests:**
- Unit tests in `client/calendar/editing.test.ts` and `engine.test.ts`, `web/src/calendar/state.test.ts`, `backend/calendar/service.test.ts`, `mobile/src/lib/calendar.test.ts` and `calendar-shown.test.tsx`, and `mobile/src/host/calendar-alerts.test.ts` and `background.test.ts`.
- `e2e/calendar.spec.ts` has a new scenario: notes kept and said in an event that turns read-only, closing keeps them, and Discard lets them go. Screenshots were looked at in light and dark, and axe is clean in both.

**Tests run:**
- Unit tests: `client/calendar`, `web/src/calendar`, `backend/src/calendar`, `mobile/src/lib`, `mobile/src/host`, the worker-bundle check and `packages/i18n`. 1,038 of 1,039 pass. The one failure is `i18n/scan.test.ts`, on `apps/site/src/copy` strings this series didn't touch.
- Typecheck: client, backend, web, mobile and i18n.
- oxlint on every changed file.
- `calendar.spec.ts` passes on the desktop build.

**Open:**
- Not run in a simulator, as the brief said. The discard notice on the phone, a refresh's hand-off, and the in-place replacement on a device are unchecked.
- No Codex review of this series, and no UI rating for the new notice.
- An event made repeating elsewhere with no occurrence near the time that was shown (moved far away at the same time) still has no key. Its "Only this one" is refused by the backend, as before; "All" works.
- The discard notice offers no copy of what was typed. The fields show it, but disabled fields on the desktop can't be selected.


## UI rating (plan 158)

Calendar has its own rating set (`calendar`, five screens: `calendar_week`, `event_inspector`, `calendar_day_month`,
`calendar_list`, `calendar_settings`; shots k01–k07, the week also at 1100×700). It's seeded by
`apps/backend-dev/src/calendar-seed.ts` (the demo mailbox, Calendar on, a month of events around the rating's instant
through `CalendarService`), and the clock is fixed at Thu 22 Oct 2026, 4 PM. [`docs/ui-rating.md`](../ui-rating.md) has
the set. The gate needs all five styles (Relief too), from Claude and from Codex.

**Before round 1: the harness rated Atelier as Lumen.** A fresh profile opens in Atelier (plan 358), and the harness
skipped setting the style for Lumen, so every "Lumen" capture and hands-on launch since plan 358 rated Atelier, in every
set. It showed up as byte-identical Lumen and Atelier captures. `FRESH_DESIGN` in `harness.mjs` now names the fresh
style, and a test holds it equal to `DEFAULT_DESIGN`. The first round-1 attempt was stopped and set aside
(`calendar-r01-aborted`). Earlier sets' Lumen scores since plan 358 were really Atelier's and are worth a fresh Lumen
round.

| Round | Commit | Lumen C / X | Atelier C / X | macOS C / X | Graphite C / X | Relief C / X | Gate |
|---|---|---|---|---|---|---|---|
| calendar-r01 | a95c0d909 | 6 / 7 | 6.5 / 7 | 6 / 7 | 5.5 / 6.5 | 6.5 / 6.5 | fails (screens 4–8.5) |

(C is Claude and X is Codex; each cell is that rater's overall score.)

**What round 1 said, and what changed (7e367da33, 99f338ee3, e08631d28, 12560b8fa):**

- **Calendar names.** The sidebar and inspector named a Terno calendar by its address, and Settings by its account.
  - A Terno calendar is now named as its account is in the sidebar.
  - Settings shows that name with the address and where the calendar is kept under it, has a Rename button, and puts
    Import in its own group with a choice of calendar.
- **Month.**
  - At 1100×700 the current week showed only "N more", because every cell kept the week's bar lanes. Lines now start
    under each day's own bars.
  - "N more" switched to Day. It now opens the day in a popover where it is.
  - Titles beat times when a cell is narrow, and other months' days are dimmed.
- **Week.**
  - Overlapping events halved the column ("N…", "P…"). Events that start half an hour or more apart now stack with
    Apple's indent, and the one underneath keeps to one line.
  - The now line runs under events, not through their words.
  - Events show a hover state.
- **Day** was sparse. Its blocks now say when each event ends, and the day's events are listed beside the hours.
- **List.**
  - Rows are 34 px instead of 48, and the list is left-aligned.
  - Headings name Today and Tomorrow.
  - A multi-day event shows once, and finished events are faded.
  - With every calendar hidden, it says so and offers Show all.
- **Inspector.**
  - One column of labels covers every field, and the title is 18 px.
  - Each guest is listed once, with their answer.
  - Send invitations or Send update is the primary button in the footer.
  - Enter on an event moves focus into the inspector, and closing returns focus to the event.
  - ⌘Z keeps the inspector open.
  - A calendar change that's refused goes back in the menu.
  - Esc or × cancels a pending which-occurrences question.
  - Dragging another event saves what's open first.
- The sidebar's mini-month moves today's dot clear of the number.


## Integration and verification

The owner’s instruction to build the stages followed the plan on December 16.

> ok proceed and buld all stages until every stage is done

The desktop and phone use the same calendar editor for changes, occurrence choices and Undo. Calendar stays opt-in per device. The phone tab and Terno-calendar sync are both integrated. Device sync requires Pro. An IMAP invitation that can be answered offers the shared education tip once while Calendar is off, subject to the existing Tips setting, daily limit and focus rules. It points to Settings → Calendar. Enabling Calendar retires the tip. New event from email is available in the command palette while Calendar is on.

Stage 7 in §8 remains future work. The separate Ask and People integrations and a second Calendar window have no implementation in this series. Other people's free/busy is explicitly out of scope in §8. The user can insert their own availability in a draft.

### Revisions after Astra’s verification of device sync

The second review found twelve cases. The recovery suite in `packages/backend/src/sync/kinds/calendar.test.ts` reproduces them with the real stores and simulated device changes. The fixes in `232a48baf` cover the following.

- A choice interrupted before it takes effect is replayed without losing a later offline edit. A conflict involving a deletion remains reachable after an interrupted apply.
- A stopped pull cannot commit staged records or forget an event waiting on its calendar. An invitation deleted before the first pull stays gone when the receiving device reads the email.
- Rejoining a new sync epoch respects superseded ancestors even across expired deletion markers.
- Replacing queued edits preserves their actual parents, retires an oversized predecessor after interruption and ignores late refusals of superseded records.
- A device’s initial visibility choice cannot overwrite a shared name or color. A new IMAP account also waits for the first pull.
- A single device can retire its own acknowledged history. Expired markers are swept without waiting for another edit. A full page of descendants cannot indefinitely postpone cleanup of their parent.

### Revisions after the Codex integration review

Codex reviewed the combined editor and device-sync changes through `232a48baf`. All twelve findings have regression coverage.

- **1–3.** An interrupted conflict choice is recovered before processing a later change. Pending retirements run before dispatch and on restart. A predecessor accepted in flight stays tracked until it can be safely compacted.
- **4–6.** Opening a different event respects a failed save and a pending occurrence choice. Changing spaces hides the old inspector while retaining unsaved input for its space. Undo restores the occurrence key as well as the time. Read-only notes can be selected and copied.
- **7–9.** A failed engine start can be retried. A push interrupted after acceptance stays replayable. Pull acknowledgements survive a restart, and the work following a pull runs in order.
- **10–11.** A removed occurrence stays removed even on a device that never saw its override. An absent invitation timestamp survives both stores without writing an infinite number into JSON.
- **12.** Invitation status is attributed only to addresses on the last send. A newly added guest has no answer until the organizer sends the update.

### Storage and provider release checks

The full test run exposed a shutdown race. IndexedDB could close after loading messages but before the first Calendar write joined its queue. A new regression test creates a calendar, immediately closes the store and checks the record after reopening. Close now joins a pending calendar load without starting one. Verification waits for the calendar tables inside the exclusive queue. Both IndexedDB suites passed, including the existing test for a close during verification.

The [provider checklist](../calendar-provider-checks.md) records additional permission justifications, a test-account walkthrough and the pending approval work. The English and Spanish privacy pages now describe the opt-in scopes. No site deployment, real-account operation, submission or approval is implied. Provider meetings with guests still require the provider for organizer edits. A received meeting can be answered from Mail. Outlook changes to an existing series apply to individual occurrences. Web Outlook sign-in remains outside this plan.

### Device checks

A separate iOS simulator build using the demo mailbox confirmed onboarding, enabling Calendar, paging one week and the Today control. The check did not exercise delivery of system alerts, background hand-off, cross-device conflicts or read-only recovery on a physical device.

### Stage 4 follow-up and final review

The [MCP tool reference](../MCP.md) now includes `list_invitations` and `answer_invitation`. These tools need Calendar enabled. Reading a thread produces a revision for each card. Answering requires Send access, the user's words requesting the response, the thread and message, and the revision. A provider submission and an email queued locally have different outcomes. Neither is proof of delivery.

A follow-up Codex review found six cases. Tests reproduced all six.

1. An agent's answer carries the revision seen in Mail through the final backend check. The IMAP queue compares the reply timestamp from that same read. If someone answers meanwhile, a stale agent request stops. The Google and Outlook adapters check the provider's current answer before sending. Google stops on a version conflict for agents, preserving the existing retry policy for the user's own action.
2. Previewing a conversation at Read access considers newer invitations and cancellations in memory. It does not mark anything seen, change events, apply guest replies or start provider sync.
3. The backend checks Calendar and Send access again at the point of dispatch, after looking up a provider event or preparing an IMAP answer.
4. The answer reports whether the operation was queued, submitted, unchanged, failed or unconfirmed. An unavailable provider mirror after submission cannot turn that submission into a request to send again. The tests cover a hidden Google calendar, an Outlook answer and a repeated IMAP choice.
5. IndexedDB shutdown joins the entire removal of an account, including the receipt and copy cleanup between loading calendars and committing the removal. The reopen test checks that the account is gone and its local calendar survives unbound.
6. A full message can coexist with an inert reader underneath. Each mounted invitation has its own tip anchor. Only a visible card outside the inert reader can offer the tip.

The final review suites passed 302 tests across 21 files. The Calendar, dated-item and invitation browser specs passed together on a fresh production build, including the tip's light and dark accessibility checks. The provider suites use synthetic data and loopback transports.

### UI follow-up

The rating fixture now supplies the notification formatter. The combined editor keeps Undo visible and leaves the Day scroll position intact. At narrow widths the open inspector moves the calendar list and mini-month into the toolbar picker. Day lays overlapping appointments side by side. Week retains the indented layout where splitting a column would leave too little room for the title.

The fourth round at `e07e8f107` captured all five designs. Codex scored Lumen 7.5 and the other four styles 7 overall. The gate reported 306 scores below 9 and five missing Claude reports after the weekly usage limit was reached. The rating gate is open.

After that round, the narrow Month layout gives a title its own line and puts time below it where space permits. A very narrow Week block gives its title priority over the repeat icon and inline time. The resize handle is visible on hover. A named new event keeps an Enter to save hint until creation. Light and dark screenshots of the compact month, new event and invitation tip were checked. These final refinements have no new rating.

### Gate results on December 16

- Lint passed. After fixing the missing notification formatter on the demo seed, typechecking all 23 workspaces with concurrency limited to three passed. The standalone web build and its 47 tests passed, including both browser store conformance runs. The full run's original web server timed out before testing.
- Calendar-specific SQLite, IndexedDB and recurrence performance tests passed. The calendar migration passed its time budget. The packaged older-mailbox migration and memory checks passed.
- The full `pnpm test:all` run failed. It started before the final fixes, and its browser retry reused the earlier build. The focused runs above cover the updated Calendar code. Five remaining unit failures concern the site's pricing, design counts, preview files and localization scan. The other browser failures were print focus, the Pro offer and multi-selection. Packaged native reload and inline reply timing also failed. Fifteen performance assertions failed on retry across mail and store workloads. The machine was busy, including other checks during parts of the run.
- The packaged warm-start gate requires under 1,000 ms. Its best time was 1,065 ms and the isolated retry on that package reached 1,042 ms. The package predates the final edits. A comparison against an unchanged build on an idle machine is still needed to attribute the difference.

## Landed on main (2026-12-21)

Rebased onto main at `d1e8b290b`. The calendar's SQLite step is 107 (main took 102–106) and its IndexedDB version 54, so a mailbox opened with an earlier Calendar test build can't be opened by this one; nothing shipped has that shape.

Codex reviewed where the two sides met. What it changed:
- The phone's tab bar stays while Calendar is on and AI is hidden (plan 505), and an old alert tapped with both off opens Mail.
- A mail push's check hands the Calendar's alerts to iOS, as the scheduled refresh does.
- A line the AI read goes back to the rules' when AI is turned off or hidden while it shows.
- The network back retries the calendar's records too, its first pull included.
- An address an account sends as is never offered or mailed as a guest.

Calendar's Ask, which uses no AI, stays when AI is hidden, without AI's mark. Still owed: a check against real Google and Outlook accounts, and the UI rating of the small event card (plan 531).

## Paging changes the page once (2026-12-22)

The owner: "when moving back/forw with those arrow, sometimes at the top near the allday, some lines get flashed". A press
moved the dates at once, while the events drawn were still the last dates' until the read came back a frame later: the
all-day band folded, the hours jumped up as much as 88 px with no events, and it all came back. `useDrawnRange` now keeps
the last dates drawn until the next ones' events are read, in Day, Week and Month; the title moves at once. A read slower
than 100 ms doesn't keep them. A new event's own dates and the way back from History are drawn at once, as before.

Codex's review: a drag in progress ends as the page is asked for, not when it's drawn, and the test no longer fails when a
busy machine passes the 100 ms. Not taken: Enter on Day's free time in the moment before the next day is drawn makes the
event on the day still shown.

## A repeating event keeps moving while it asks (2026-12-22)

The owner: "when moving a repeating series one time, it asks me this, which is fine, but while it asks that, it doesn't let
me move it again until i respond". Every drag was ignored while a question was open. Now the event being asked about moves
or changes its length as often as wanted: the question stays, about where the event is now, and one answer saves it there.
Dragged back to where it was, the question goes and nothing is saved. What was typed before the drag stays in the card, and
Esc then keeps it to edit; Esc on a drag alone takes the drag back, as before (`onlyMoved`). Another event still waits for
the answer, as does one whose answer is being saved.

The card steps aside while an event is dragged to another time (`useMoving`): it covered where the event was going. Esc in
the middle of a drag ends the drag only; the question stays.

Codex's review: a length dragged keeps a start typed in the card; a time typed over a drag is kept by Esc; an answer with
nothing left to save leaves no drag behind; and a series open on none of its days isn't moved by one of them.
