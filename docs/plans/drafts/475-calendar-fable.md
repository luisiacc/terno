# Calendar in Terno: proposal (Fable)

**In one paragraph.** Build the calendar as a second *surface* of the same window, with its own package (`packages/calendar`), its own store contract and its own backend service, sharing only accounts, the op queue, the slicer and device sync with mail. Ship it first on a **local Terno calendar** (no provider approval needed, and it is "our own calendar" for IMAP), then Google, then Outlook, then CalDAV. Sync is incremental and need-driven: tokens and delta links, woken by the mail that announces a change, never a timer of its own. Recurrence is stored as rules and expanded into an instances table that both stores range-scan by day.

## 1. Shape of the module

**Packages**

- `packages/calendar` (new, pure, no Node): the model types; iCalendar read *and* write (plan 464's `core/src/ics.ts`, `itip.ts`, `invitations.ts` move here and grow); the recurrence expander; zone arithmetic (already shared in core since plan 464); and the provider adapters `local.ts`, `google.ts`, `graph.ts`, `caldav.ts` behind one `CalendarProvider` interface (`sync(sink)`, `execute(op)`, `window(range)`).
- `packages/store/src/calendar.ts`: a `CalendarStore` contract with its own conformance suite, implemented in `packages/db` (same SQLite file: one migration story, account cascade, ops in one transaction) and `packages/idb`. Tables are prefixed `cal_`.
- `packages/backend/src/calendar/`: a `CalendarService` that `BackendCore` constructs and hands the store, slicer, op queue, account status and notifier. **Nothing goes into `core.ts`** (4,795 lines already). RPC gets a `calendar.*` namespace, renderer-only at first (not in `MCP_ALLOWED`).
- `packages/client/src/calendar/`: DOM-free view logic (range maths, layout of overlapping events, keyboard model) from day one, so the phone reuses it (plan 370's rule).
- `apps/web/src/calendar/`: the surface's components and state.

**Boundary with mail.** Calendar never imports mail internals. It receives an *authorized fetch* per account (the token, refresh and admission machinery in `gmail-session.ts` / `graph-shared.ts` stays where it is). Mail tells calendar exactly two things: "a message with a calendar part arrived for account X" and "the user answered invitation Y". Calendar tells mail one: "send this iTIP message" (the existing `queueSend` with `calendar`).

**Almost its own app.** `AppState.surface: "mail" | "calendar"`. The shell (`apps/web/src/app.tsx`) renders one surface; the sidebar's top carries a two-item switch (Mail · Calendar). Mail's whole place state is untouched while Calendar shows, so returning lands exactly where you were (principle 2). In plan 473's machine the surface switch is a Back step; moving between weeks *replaces* the step (Back must not walk through weeks). A space (plan 326) filters calendars by its accounts. Shortcuts: one to switch surface (⌘1/⌘2 if free in `keybindings`, plus the palette), and single keys inside Calendar (§4). "Open Calendar in New Window" follows later for free: the same renderer booted with `surface=calendar`.

**Refactors needed first (stop-and-ask items, principle 1):**

1. **Places.** Today a place is `view` plus mutually exclusive booleans (`today`, `people`, `putAway`, `reminders`, `followups`; `state/app.ts:416`, each with a `keepXValid`). A sixth boolean for Calendar would be the bolt-on. Introduce `surface` above them; mail's fields stay as they are.
2. **Account grants.** A Google or Microsoft account becomes "an account with services": a per-account `calendar` grant state (JSON, plan 267) and a third refusal scope, `authScope: "calendar"`, beside `"send"` (plan 184's wrapper), so a missing calendar permission never marks the *mail* account as needing sign-in. `google-scopes.test.ts` pins two exact lists instead of one.
3. **Op dispatch.** `ops.kind` is already free text (`migrations.ts:312`); the worker dispatches `calendar.*` kinds to the calendar provider. Small.

## 2. Providers

| | Google | Outlook | IMAP |
|---|---|---|---|
| API | Calendar API v3 | Graph v1.0 | Terno calendar (local); CalDAV later |
| Scopes | `calendar.events` + `calendar.calendarlist.readonly` | `Calendars.ReadWrite` | none; CalDAV uses a password |
| Cost | verification again; every account consents again | Entra app edit; consent per account | none |
| Incremental sync | `syncToken` | `calendarView/delta` | local; CalDAV `sync-collection` |
| Recurrence | RRULE on the master, expanded by Terno | expanded by the server | RRULE, expanded by Terno |

**Google.** `calendar.events` alone can't list calendars: `calendarList.list` accepts only `calendar`, `calendar.readonly`, `calendar.calendarlist(.readonly)` ([calendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list)), hence the pair, which is narrower than the full `calendar` scope, as policy demands ("the smallest set of scopes", [policies](https://developers.google.com/identity/protocols/oauth2/policies)). Plan 464 records `calendar.events` as sensitive; Google's pages defer the current list to the Cloud Console, so confirm both there. What it costs:

- An approved app that adds a scope "needs to be verified and approved for these scopes"; until then users get the unverified screen and the 100-user cap ([help](https://support.google.com/cloud/answer/13464018)). Sensitive verification needs a demo video and a justification per scope and "can take up to 10 days" ([guide](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)). The security assessment is "for restricted scopes only" ([help](https://support.google.com/cloud/answer/13464321)). Plan 258's lesson applies: the video must show each scope doing something, so the Google stage is **built first, then submitted**, behind Dev mode until approved.
- "Incremental authorization is not supported for installed apps" ([native apps](https://developers.google.com/identity/protocols/oauth2/native-app)): connecting a calendar is a full consent for mail + calendar. Users may untick a scope and "the application must check what scopes are granted" ([granular permissions](https://developers.google.com/identity/protocols/oauth2/resources/granular-permissions)). So calendar is **opt-in per account**, asked the first time Calendar is opened ("Show bob@gmail.com's calendar"), never forced on mail-only users.

**Outlook.** `Calendars.ReadWrite` (delegated) needs no admin consent and is available to personal accounts ([permissions](https://learn.microsoft.com/en-us/graph/permissions-reference)); Entra documents asking for new permissions at run time ([consent](https://learn.microsoft.com/en-us/entra/identity-platform/permissions-consent-overview)), though a tenant can disable user consent ([admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/user-admin-consent-overview)). No review. `getSchedule` and `findMeetingTimes` are "Not supported" for personal accounts, so they wait.

**IMAP: both, in this order.** (a) The **Terno calendar**: local, in the store, shared between the user's devices as a record kind on plan 320's substrate (one adapter in `sync/kinds/`, end-to-end encrypted like the rest; Pro, as that substrate is). Invitations use iTIP over email, which plan 464 already speaks. (b) **CalDAV** later, for IMAP users whose calendar already lives on a server (iCloud, Fastmail): a local calendar that ignores it would double-book them. RFC 4791, sync by RFC 6578 `sync-collection`, discovery by RFC 6764, scheduling left to the server (RFC 6638). Fastmail documents `https://caldav.fastmail.com/` with an app password ([Fastmail](https://www.fastmail.help/hc/en-us/articles/1500000278342)); Apple documents app-specific passwords for "mail, contacts, and calendars" ([Apple](https://support.apple.com/en-us/102654)) but names no server, so iCloud works through RFC discovery or a typed URL, never a hard-coded host.

**How sync works.**

- *Google:* a full `events.list` per calendar (masters and exceptions, paged in background slices), then `syncToken` rounds; a 410 wipes that calendar and syncs again; deletions always come back ([sync guide](https://developers.google.com/workspace/calendar/api/guides/sync)). The first screen doesn't wait: one ranged read paints the visible week.
- *Graph:* v1.0 has only `calendarView/delta`, bounded by dates; the no-range events delta is beta ([delta](https://learn.microsoft.com/en-us/graph/delta-query-events)). So Outlook syncs a rolling window (about −1 to +2 years, re-anchored monthly); outside it, a plain `calendarView` read on demand. Deletions are `@removed`.
- *Push vs. poll.* Google's push needs an HTTPS receiver with a valid certificate and carries no data ([push](https://developers.google.com/workspace/calendar/api/guides/push)); Graph needs "a publicly accessible, HTTPS-secured endpoint" ([webhooks](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks)). A desktop has neither, and relaying through Terno's cloud would tell our server when a user's calendar changes: no. So, with no event to listen to, sync is **need-driven**:
  1. **Mail is the event.** A message with a calendar part (already detected at parse) kicks that account's calendar sync. This covers invitations, updates and cancellations, the changes that matter within seconds.
  2. Opening Calendar, or the window gaining focus with Calendar showing, syncs the visible calendars; while it's on screen, they ride the existing 40 s mail tick (one cheap token read each).
  3. In the background, every Nth mail tick (about 15 minutes) for calendars with alarms. No timer of its own; nothing at all until a calendar is connected.
  
  Google's quota is per project: 10,000 requests a minute across all users, 600 per user ([quota](https://developers.google.com/workspace/calendar/api/guides/quota)), and it warns against "repeatedly polling every calendar". The cadence above idles under 1 request a minute per user.

**Recurrence and exceptions.** Google: `recurrence` holds RRULE/EXDATE/RDATE lines; an exception is its own event with `recurringEventId` and `originalStartTime`; a removed instance is `cancelled` ([guide](https://developers.google.com/workspace/calendar/api/guides/recurringevents)). Graph: `seriesMaster` / `occurrence` / `exception`, and `calendarView` returns only expanded instances ([calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview)); the master is fetched by `seriesMasterId` when the user edits the series. "This and following" is done the RFC 5545 way (end the series with UNTIL, create a new one), on Google and local; Graph documents no such operation, so Outlook offers "This event" and "All events" only.

**Time zones.** A timed event keeps its wall time and zone as written, plus UTC instants on each instance; all-day events are dates, never converted. Google requires `timeZone` on recurring events ("the time zone in which the recurrence is expanded", [insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)). Graph instances are read in UTC (the default without `Prefer: outlook.timezone`), which sidesteps Windows zone names on reads; which names Graph accepts on *writes* must be checked against `dateTimeTimeZone` before the Outlook stage.

**Conflicts and offline writes.** Every write is an op: applied locally at once, exact Undo, retried by the existing worker.

- *Safe retries.* Google accepts a client-chosen event `id` ([events](https://developers.google.com/workspace/calendar/api/v3/reference/events)); Graph has `transactionId` ([create](https://learn.microsoft.com/en-us/graph/api/user-post-events)); CalDAV a client-chosen URL with `If-None-Match: *`. An ambiguous create never duplicates.
- *Lost updates.* Google and CalDAV: `If-Match` with the etag, a 412 on conflict ([versions](https://developers.google.com/workspace/calendar/api/guides/version-resources)). Graph documents no precondition on events, so before sending, the op compares the event's `changeKey` after a delta round. A conflict never overwrites silently: "This event changed elsewhere", with the user's edit kept to re-apply.
- *Guests.* Google `sendUpdates=all`; Graph "sends invitations to all attendees" itself; local events send iTIP REQUEST/CANCEL by email.

## 3. Data model

```sql
cal_calendars  (id, account_id NULL /* Terno calendar */, provider_id, name, color, role,
                visible, position, sync_json /* token, delta link, window */)
cal_events     (id, calendar_id, provider_id, uid, recurrence_id /* '' = series or single */,
                start_local, start_zone, end_local, end_zone, all_day,
                rrule /* RRULE/EXDATE/RDATE lines; NULL */, status, my_answer, busy,
                title, location, etag, sequence, updated_at,
                detail_json /* attendees, notes, conference, alarms, unmodelled fields */)
cal_instances  (id, event_id, calendar_id, start_ms, end_ms, all_day,
                title, status, my_answer, busy)          -- what the grid paints
cal_instance_days (day /* UTC day number */, calendar_id, instance_id,
                PRIMARY KEY (day, calendar_id, instance_id)) WITHOUT ROWID
```

- **Stored vs. expanded.** `cal_events` is the truth (rule lines as text, exceptions as rows keyed by `recurrence_id`). `cal_instances` is derived: the expander writes one series' instances for a horizon (−1 to +2 years, extended in slices when the user scrolls past it); Graph's instances are stored as they arrive. A changed series rewrites only its own instances.
- **Range queries.** `cal_instance_days` has one row per UTC day an instance touches, so a week is a primary-key range scan of nine day keys (one spare each side for the display zone), then an exact filter. No overlap predicate, no join for painting, and the same shape in IndexedDB (a multiEntry `days` index). Zone changes need no rebuild.
- **Flexible values (plan 267).** No CHECK lists on `status`, `role`, `my_answer`; descriptive data lives in `detail_json`; only booleans are checked. The migration adds tables only (shape, ≤ 1 s).
- **Scale.** Gate at 50k source events and 200k instances in both stores: week and month reads in single-digit ms, a daily-forever series expanded within the slicer's 8 ms steps, sync ingest sliced. `invitation_events` (plan 464) stays; its answers gain a link to the event.
- **Alarms** fire from one armed timer for the next one due, as `backend/src/reminders.ts` does.

## 4. The calendar app's UI

- **Views:** Week (default), Month, Day. No Agenda on desktop: the sidebar's "Up next" covers it. The sidebar is a mini month (`calendar.tsx`) over the calendars list (account diamonds, a colored check per calendar).
- **Look:** Apple Calendar in Terno's hairlines. Hour lines are hairlines, no cell boxes; events are a tint with a 2 px edge in the calendar's color; today is a quiet accent on the date; the now line is the only strong mark. Colors are a closed set of palette tokens (the categories' set), provider colors mapped to the nearest, so every text pair stays in `CONTRAST_PAIRS`. Tentative and unanswered events are outlined, declined struck through. Designs change type, radius and hour height (density); no structural variant at first.
- **Create and edit, inline, never a modal.** Drag or press `c`: a draft block appears in the grid with the caret in its title; Enter saves. Details open in an inspector pane on the right, as the reader does, autosaving like a draft: title, time (`time-field.tsx`), repeat, calendar, guests (the recipient input), place, notes, alert. Drag to move and resize, with keyboard equivalents; every change has exact Undo.
- **Keyboard:** `t` today, `d` `w` `m` views, `←` `→` or `j` `k` previous and next, arrows to walk events, Enter opens, `c` new, `⌫` delete, `/` search; every command in the palette.
- **Invitations** show in the grid as outlined blocks with Accept · Maybe · Decline in the inspector.
- **Performance:** the time grid is virtualized by week column and month row with render counts asserted; scrolling a year never mounts more than the visible range plus one.
- Calendar becomes a rated screen (plan 158), and the grid, inspector and sidebar must be axe-clean in light and dark.

## 5. Integration with email (ranked)

1. **Invitations (first, with each provider).** Plan 464's `answerRoute` gets its two real transports: Graph `accept` / `tentativelyAccept` / `decline` ([accept](https://learn.microsoft.com/en-us/graph/api/event-accept)) and Google's patch of your own `responseStatus`, the event found by `iCalUID`. The one-line row returns for Gmail and Outlook accounts *with calendar connected*, and now says what the body can't: "Conflicts with Design review" or "You're free". On IMAP an accepted invitation lands on the Terno calendar and its update or cancellation follows.
2. **Event from an email (first).** "New Event from This Email" (menu, palette): title from the subject, guests from the participants, a link back to the conversation. No AI. With Pro, a dated What matters row (plan 204) gains "Add to calendar".
3. **What matters and the daily brief (second).** One quiet line, "Today: 3 events, next at 14:00", not rows: What matters stays what you owe.
4. **Availability when replying (second).** A composer command that inserts your free slots as text, computed locally. Other people's free/busy waits (work accounts only on Graph; another Google scope).
5. **Ask (later).** Read tools over instances, then tasks (plan 446) that draft an event for the user to confirm.
6. **People (later).** A person's page shows your next and last meeting.
7. **MCP (later).** `list_events` and `find_free_time` read-only first; writes only by the owner's decision.

## 6. Phone

The engine comes free: `CalendarService` is in the portable backend, and Google and Graph are REST. The phone gets a **Calendar tab** with an agenda list (default) and a day view, the event sheet, and plan 467's invitation line upgraded by the same shared logic. Alarms are local notifications scheduled when the app pauses, never a background poll. It ships after Google and Outlook land on desktop; the Terno calendar's device sync ships with it, since that is when a second device appears.

## 7. Phasing

| # | Stage | Size |
|---|---|---|
| 0 | The three refactors of §1, behaviour unchanged | S (1 week) |
| 1 | **Calendar surface + Terno calendar** | L (3–4 weeks) |
| 2 | Google: connect, calendars, read and write, invitations route; then verification | L (2–3 weeks + review) |
| 3 | Outlook: the same on Graph (built while Google reviews) | M (2 weeks) |
| 4 | Email pack: event from email, dated row to event, What matters line, availability | M |
| 5 | Phone tab + Terno calendar device sync | M–L |
| 6 | CalDAV; guests on Terno-calendar events (iTIP REQUEST/CANCEL) | L |
| 7 | Ask, People, MCP, second window, other people's free/busy | later |

**Stage 1 exactly:** `packages/calendar` (model, iCalendar write, expander tested on RFC 5545's own examples); `cal_*` tables in both stores with conformance and the perf gate; `CalendarService` with local ops and alarms; the surface with Week, Month, Day, inline create, inspector, drag, Undo; `.ics` import ("Add to Calendar" on an invitation's file tile) and export; on plain IMAP accounts, an accepted invitation becomes an event and updates and cancellations follow. No network, no scope, no review: it proves the model, recurrence, zones and the grid before any provider's quirks arrive.

## 8. Risks and questions for the owner

Risks: recurrence correctness (mitigated by RFC vectors and comparing with Google's `instances` in the real-mail tests); Google rejecting a scope the video can't show (ask for exactly two, demonstrate both); Graph's windowed delta (the rolling window); a dense grid reaching 9/10 in five designs; IndexedDB parity cost for a low-priority web build.

| Decision | Recommendation |
|---|---|
| Add Google's `calendar.events` + `calendar.calendarlist.readonly`, with a new verification and every account consenting again | **Yes**, opt-in per account, hidden behind Dev mode until approved |
| Add Microsoft `Calendars.ReadWrite` | **Yes**; check the Entra app's publisher verification first |
| Free or Pro | Calendar is **Free**; AI parts and cross-device sync of the Terno calendar are Pro, as AI and sync already are |
| IMAP: local, CalDAV, or both | **Both**: local in stage 1, CalDAV in stage 6, servers found by RFC discovery or typed, never hard-coded |
| The invitation row in Gmail and Outlook (removed in plan 464's review) | **Bring it back** only where the calendar is connected, with the conflict line |
| Push through Terno's cloud for instant changes | **No**: it would tell our server when calendars change |
| On by default? | **Yes**, a visible Mail · Calendar switch; nothing syncs until a calendar is opened or connected |
| Agents writing events | **Read-only** first |
| Phone: a tab or a place in the Mail menu | **A tab** |
| The stage 0 refactors | Needed; I'd stop for your go-ahead before stage 1 |
