# Plan 475: Calendar, a module of its own inside Terno

- **Status:** proposed (2026-12-15), not built. It waits on the owner's answers to "Decisions for the owner" (§9), including the go-ahead for the stage 0 refactors (principle 1: stop and ask). Codex's critique of the plan comes after those answers, because they change what it critiques.
- **Builds on:** plan 464 and 467 (invitation answers, `answerRoute`, `ics.ts`, `itip.ts`, `zone-clock.ts`), 259 (Outlook over Graph, the Entra app), 99 and 123 (Terno's one Google client), 258 (how a scope is lost in Google's review), 112 (background slices), 255 (shape-only migrations), 267 and 268 (flexible values), 320, 321 and 348 (device sync, Pro), 473 (Back through places), 326 (spaces), 15 (designs), 158 (the UI rating), 370 and 376 (the phone and its engine).
- **How it was made:** three architects wrote independent proposals from the same brief: Gemini 4 Neon, Codex GPT-6.3 Astra and Claude Fable 5.2. This plan keeps what they agreed on, settles where they differed ("Where the three differed", §10), and verifies the code facts it depends on.

## The request

The owner, 2026-12-15:

> start planning a calendar feature, it must fully integrate with google calendar, and outlook calendar if they have any, and would be our own calendar for imap features, this feature is a module on its own and almost its own app inside terno, it must integrate with the email too when possible.
>
> plan out here with neon,astra and fable what's the best path forward.

## What exists

- **Calendar code today is invitations only** (plan 464): `packages/core/src/ics.ts` (a bounded iCalendar reader), `itip.ts` (REPLY builder), `invitations.ts` (eligibility, `answerRoute(account, imapHost): "email" | "google-calendar" | "outlook-calendar"`), `zone-clock.ts` (gaps and folds), `packages/backend/src/invitations.ts`, `packages/client/src/invitations.ts`. Gmail and Outlook accounts show details with no buttons because Terno holds no calendar scope: Google asks `gmail.modify` only; Microsoft `MICROSOFT_SCOPES` (`packages/mail/src/microsoft-scopes.ts:5`) has no `Calendars.*`.
- **OAuth sessions belong to the mail provider.** `gmail-session.ts` and `microsoft-session.ts` each own a private `OAuthSession`; Microsoft rotates the refresh token and Terno commits it by compare-and-swap (`oauth-session.ts:44–56`); the refresh request hard-codes `MICROSOFT_SCOPES` (`microsoft-session.ts:32`), so a refresh would drop a calendar grant. A second session for calendar would race the first for the rotated token.
- **A place is mail-shaped.** `AppState` (`apps/web/src/state/app.ts:67–75`) picks its list with five exclusive booleans (`reminders`, `followups`, `putAway`, `today`, `people`), each with its own keep-valid rule; plan 473's `place.ts` / `nav-history.ts` make every place a Back step. A sixth boolean for Calendar would be the bolt-on.
- **The backend wakes every 40 s** (`SYNC_INTERVAL_MS`, `packages/backend/src/core.ts:315`) for mail; the slicer (`backend/src/slicer.ts`) budgets background work; `backend/src/reminders.ts` arms one timer for the next reminder due.
- **Device sync exists, Pro only** (plans 320/321/348): `@terno/sync`, `packages/backend/src/sync` record kinds, `apps/cloud/src/share` (one clock winner per record id; ciphertext capped at 128 KiB per record and 100 MiB per account, `cloud-protocol/src/share.ts`).
- **UI parts exist:** BoardUI `calendar.tsx` (mini month), `time-field.tsx` (plans 121/122), Popover, ToggleGroup, Checkbox, the recipient input.

## Design

### 1. Shape: one module, its own surface

Calendar is a **second surface of the same window**, not a mail list and not a second process or database.

- **`packages/calendar` (new, portable, no Node builtins):** the model types; iCalendar read and write (plan 464's `ics.ts`, `itip.ts` and invitation logic move here and grow to REQUEST/CANCEL/REPLY in both directions); the RFC 5545 recurrence expander (RRULE, RDATE, EXDATE, overrides), bounded per step; zone handling, including a bundled Windows → IANA table for Graph; and the provider adapters behind one `CalendarProvider` interface (`local`, `google`, `graph`, later `caldav`).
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

Behaviour is unchanged after stage 0, and existing tests pin that.

### 3. Providers

| | Google | Outlook | IMAP accounts |
| --- | --- | --- | --- |
| Protocol | Calendar API v3 | Graph v1.0 | Terno calendar (local); CalDAV later |
| Scopes | `calendar.events` + `calendar.calendarlist.readonly` | delegated `Calendars.ReadWrite` | none (CalDAV: app password) |
| Cost | sensitive-scope verification; every account consents again | Entra app edit; consent per account; a strict tenant may need its admin | none |
| Incremental sync | `syncToken` per calendar | `calendarView/delta` per calendar, in a window | local; CalDAV `sync-collection` |
| Recurrence | master + exceptions, expanded by Terno | expanded by Graph; master fetched to edit a series | expanded by Terno |

**Google.** `calendar.events` alone can't list calendars: `calendarList.list` accepts only `calendar`, `calendar.readonly` or `calendar.calendarlist(.readonly)` ([calendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list)). The pair is narrower than full `calendar`, which can also delete calendars and change their sharing. Both are sensitive scopes, not restricted, so they need sensitive-scope verification (a justification and demo video per scope, about 10 days, [guide](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)) and no new security assessment ([help](https://support.google.com/cloud/answer/13464321)). Confirm both labels in the Cloud Console before submitting. Plan 258's lesson: the video must show each scope doing something, so the Google stage is **built first, then submitted**, behind Dev mode until approved. Installed apps have no incremental authorization ([native apps](https://developers.google.com/identity/protocols/oauth2/native-app)), so connecting a calendar is a full consent for mail and calendar with `login_hint`, and the result is checked for what was actually granted ([granular permissions](https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions)). Sync: per calendar, a full `events.list` with `singleEvents=false` (masters and exceptions, paged in background slices), then `syncToken` rounds; a 410 wipes that calendar and syncs again ([sync guide](https://developers.google.com/workspace/calendar/api/guides/sync)). The first screen doesn't wait for it: one ranged read paints the visible week. The calendar list is re-read whole on connect and on refresh. Writes: a client-chosen `id` on insert, so a retry never duplicates; `If-Match` on change and delete, so a 412 reconciles ([versions](https://developers.google.com/workspace/calendar/api/guides/version-resources)); `patch` sends whole arrays; `sendUpdates` is chosen explicitly.

**Outlook.** Delegated `Calendars.ReadWrite` needs no admin consent by default and works on personal accounts ([permissions](https://learn.microsoft.com/en-us/graph/permissions-reference)), though a tenant can require approval. If it's refused, mail keeps working and the Terno calendar is offered instead. Graph v1.0 has only `calendarView/delta`, which is bounded by dates; the unbounded events delta is beta ([delta](https://learn.microsoft.com/en-us/graph/delta-query-events)). So Outlook syncs a **rolling window** (−1 year to +2 years, matching §4's horizon, re-anchored monthly or on `syncStateNotFound`), and a range outside it is a plain `calendarView` read. Requests use `Prefer: IdType="ImmutableId"` ([immutable ids](https://learn.microsoft.com/en-us/graph/outlook-immutable-id)) and `outlook.timezone="UTC"`; zones read from `originalStartTimeZone` go through the Windows → IANA table. Creates carry `transactionId`. **Check before the Outlook stage:** whether Graph documents `If-Match` on event PATCH. Neon cites it; Fable and Astra found no such guarantee. Until that's settled, an edit re-reads `changeKey` first and never promises an atomic conditional write.

**IMAP accounts: the Terno calendar, then CalDAV.** Every account gets the **Terno calendar**, stored locally and exportable as `.ics`. Invitations speak iTIP over email, which plan 464 already does: accepting writes the event, an organizer's update or cancel follows it, and an incoming `METHOD:REPLY` updates a guest's answer. It syncs between the user's devices as record kinds on plan 320's substrate (end-to-end encrypted, Pro like the rest of sync). **CalDAV comes later** for IMAP users whose calendar already lives on a server (iCloud, Fastmail, Nextcloud): RFC 4791, `sync-collection` (RFC 6578), servers found by RFC 6764 discovery or typed in, never hard-coded, and scheduling settled first (RFC 6638) so the server and Terno's SMTP never both notify a guest. Calendar credentials are never inferred from IMAP ones.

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

- **Views:** Week (default; 7 or 5 days), Day, Month. Agenda (a virtualized list) comes with the phone, where it's the default, and joins the desktop then from the same client logic.
- **Look:** Apple Calendar in Terno's hairlines. Hour lines are hairlines with no cell boxes; an event is a soft tint with a 2 px edge in its calendar's color; the now line is the only strong mark; tentative or unanswered events are outlined, declined ones struck through. Calendar colors are a closed set of palette tokens (the categories' set), provider colors are mapped to the nearest, and every text pair is in `CONTRAST_PAIRS`. Designs change type, radius and hour height; no structural variant at first.
- **Sidebar:** the mini month over the calendars, grouped under each account's diamond, each with a colored check.
- **Create and edit inline, never a modal** (the product rule for composing): drag a span or press `c`, a draft block appears in the grid with the caret in its title, and Enter keeps it. Details open in an inspector pane on the right, as the reader does, and autosave like a draft: time (`time-field.tsx`), repeat, calendar, guests (the recipient input), place, notes, alert, and the email it came from. **Saving and telling guests are separate acts:** an event with guests shows Send invitations; nothing is sent by saving. Drag to move and resize, snapped to 15 minutes, with keyboard equivalents; every change has exact Undo.
- **Keyboard:** `t` today, `d` `w` `m` views, `j` `k` or `←` `→` previous and next, arrows walk events, Enter opens, Esc returns to the slot, `c` new, ⌫ delete; every command is in the palette.
- **Performance:** the grid mounts the visible range plus one, with render counts asserted. Calendar becomes a rated screen (plan 158, ≥ 9 from Claude and Codex in every design), axe-clean in light and dark.

### 6. Email integration, ranked

1. **Invitations, with each provider (first).** Plan 464's routes become real. Google patches your own attendee's `responseStatus`, with the event found by `iCalUID` ([events.list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list)). Graph follows `eventMessage.event`, then `accept`, `tentativelyAccept` or `decline` ([accept](https://learn.microsoft.com/en-us/graph/api/event-accept)); a 202 counts as pending until the event is read back, and a series is never matched by Graph's `iCalUId` alone. The invitation line returns for Gmail and Outlook accounts **with calendar connected**, and now says what the body can't: "Conflicts with Design review" or "You're free". Without a grant or a unique match, nothing is sent and there's no SMTP fallback (plan 464's rule). On IMAP, an accepted invitation lands on the Terno calendar (stage 1).
2. **New event from an email (first).** In the reader's menu and the palette: the title comes from the subject, guests from the participants (shown, not invited until Send invitations), and the event links back to the conversation. No AI. With Pro, a dated What matters row (plan 204) gains "Add to calendar".
3. **Availability when replying (second).** A composer command shows your free blocks, computed locally from the calendars you choose, and inserts the picked times as text. It's never sent by itself. Other people's free/busy waits: it needs another Google scope, and Graph's `getSchedule` excludes personal accounts.
4. **What matters and the daily brief (second).** One quiet line, "Today: 3 events, next at 14:00", not rows: What matters stays what you owe. Dated items matching a real event say so instead of repeating it.
5. **Ask (later).** Read tools over instances first ("Am I free Thursday?"), then tasks (plan 446) that draft an event for the user to confirm.
6. **People (later).** A person's page shows your next and last meeting with them.
7. **MCP agents (later).** `list_events` and `find_free_time`, read-only. Writes only on the owner's decision, off by default as `allowAgentSend` is.

### 7. Phone

The engine comes for free: `packages/calendar`, `CalendarService` and the client logic are portable, and Google and Graph are REST. Invitation answers on Gmail and Outlook reach the phone's `InvitationLine` (plan 467) with each provider stage, automatically. The **Calendar tab** (Agenda with a week strip by default, Day, a Month sheet, the event sheet, local notifications for alerts, scheduled when the app pauses, never a background poll) ships after Google and Outlook land on desktop, together with Terno-calendar device sync, since that's when a second device appears. No EventKit mirroring at first.

### 8. Stages

Each stage is shippable on its own. Sizes are rough, for one builder, excluding Google's review.

| # | Stage | Size |
| --- | --- | --- |
| 0 | The refactors of §2, behaviour unchanged | ~1–1.5 weeks |
| 1 | **The Calendar surface and the Terno calendar** | ~4 weeks |
| 2 | Google: connect (opt-in per account), calendars, two-way events, invitation answers; then submit for verification | ~2–3 weeks + review |
| 3 | Outlook: the same on Graph, built while Google reviews | ~2 weeks |
| 4 | Email: availability, What matters line, dated row to event | ~1–2 weeks |
| 5 | Phone Calendar tab, Agenda on desktop, Terno-calendar device sync (Pro) | ~3 weeks |
| 6 | CalDAV; organizer invitations from Terno-calendar events on IMAP (iTIP REQUEST/CANCEL) | ~3–4 weeks |
| 7 | Ask, People, MCP, second window, other people's free/busy | later |

**Stage 1 exactly:** `packages/calendar` (model, iCalendar read and write, the expander tested on RFC 5545's own examples and DST edges); the `cal_*` tables in both stores, with conformance and the perf gate; `CalendarService` with local ops and alerts (one armed timer, as `reminders.ts` does); the surface with Week, Day and Month, inline create, inspector, drag, Undo and Back; `.ics` import ("Add to Calendar" on an invitation's file tile) and export; "New event from this email"; and, on plain IMAP accounts, an accepted invitation becomes an event, with its updates and cancellations following. No network, no scope, no review: it proves the model, recurrence, zones and the grid before any provider's quirks arrive, and it gives Google's demo video a real screen to film. **Google review prep** (privacy page, scope justifications, the Cloud Console labels) starts in parallel.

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

Calendar sharing and ACL administration; room and resource booking; other people's free/busy (stage 7); a push relay through Terno's cloud; EventKit / macOS Calendar mirroring; Google Tasks and Microsoft To Do; the web build's Outlook sign-in (plan 259 hasn't built it; web gets local and Google).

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
| 9 | Agents reading calendars, writing only later | **Read-only first** |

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
