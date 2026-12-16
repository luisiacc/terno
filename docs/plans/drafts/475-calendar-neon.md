# Proposal: Integrated Calendar Architecture for Terno

## 1. Shape of the Module

Build Calendar as a first-class vertical slice sharing Terno's engine, database, and design system—not a bolted-on mail list and not a second Electron process or SQLite file.

### Packages and Process Boundary

- **Portable `packages/calendar` (`@terno/calendar`):** Zero Node builtins (checked by `packages/mail/src/portable-imports.test.ts`), shared by desktop, web worker, and phone Hermes. Owns domain types, RFC 5545 `RRULE`/`EXDATE`/`RDATE` parsing and bounded expansion, VEVENT/iTIP serialization (`REQUEST`/`CANCEL`/`REPLY`, extending `packages/core/src/ics.ts` and `itip.ts`), a bundled CLDR Windows→IANA timezone map (~4 KB), and `CalendarProvider` adapters (**Local/iMIP**, **Google**, **Outlook**, later **CalDAV**).
- **Same process & database:** `CalendarService` (`packages/backend/src/calendar/`) runs inside `BackendCore`, backed by `store.calendar` on `MailStore` in `packages/db` (SQLite) and `packages/idb` (IndexedDB). One process and database give single-transaction atomicity across mail and calendar (invitation RSVP + event upsert + op queue), automatic `ON DELETE CASCADE` on account removal, one `SliceSizer` budget, and zero extra idle RAM. `CalendarService` exposes `calendar.*` RPCs and `calendarChanged` events, touching mail only via injected ports (`sendCalendarMail`, `getOAuthSession`, `onCalendarPartIngested`).
- **Shared client controllers (`packages/client/src/calendar/`):** Following plan 467, framework-free `Cell` engines, range caching, overlap geometry, and optimistic undo live in `packages/client` so `apps/web` and `apps/mobile` stay identical.

### "Almost Its Own App Inside Terno"

Calendar must not join `AppState`'s boolean list flags (`today`, `people`, `reminders`) inside the 3-pane mail grid.

- **Top-level mode & companion window:** Add `mode: "mail" | "calendar"` to `apps/web/src/state/app.ts` with a quiet switcher beside `SpaceSquares` (`⌘1` Mail, `⌘2` Calendar, `g c`). In Calendar mode, the shell renders `CalendarSidebar` (mini-month + calendars), `CalendarCanvas` (Week/Day/Month/Agenda), and an optional right-side `EventInspector`. Desktop adds **Window → Open Calendar in New Window** (`⌘⇧2`), reusing `createWindow()` (`apps/desktop/src/app.ts:837`) in `mode: "calendar"` over the same MessagePort.
- **Shared chrome, history & no lazy loading:** Spaces (`⌃0–⌃9`, scoping calendars to Space accounts), `⌘K`, `⌘⇧K` Ask, Settings, and `SnackDock` stay shared. Plan 473's `Place` union (`apps/web/src/lib/place.ts`) gains `{ kind: "calendar", view, anchor }` for `⌘[`/`⌘]` and three-finger swipes. Per `AGENTS.md`, `CalendarWorkspace` is a plain static import in `apps/web/src/app.tsx`, mounted only while `mode === "calendar"` (zero calendar DOM or RPCs in Mail).

### Required Stage 0 Refactors (Before Building)

1. **Share per-account `OAuthSession` (`packages/mail`, `packages/backend/src/core.ts`):** `createGmailRefreshProvider` (`gmail-session.ts`) and `createGraphProvider` (`microsoft-session.ts`) own private `OAuthSession`s; because Microsoft rotates refresh tokens via CAS (`oauth-session.ts:44–56`), a second calendar session would race and break auth. Lift `OAuthSession` to `BackendCore` per account, shared by Mail and Calendar, and parameterize `exchangeMicrosoftRefresh` (`microsoft-session.ts:32`) on per-account granted scopes (currently hardcoded to `MICROSOFT_SCOPES`, which would strip `Calendars.ReadWrite`).
2. **Optional scope tracking & network policy:** Store `calendarAccess: "none" | "granted"` on account config so Mail survives if Calendar is unchecked under granular consent. Add `"google-calendar"` to `COOLDOWN_SERVICES` (`packages/store/src/provider-cooldown.ts:7`) and `"calendar"` to `NetPurpose` (`packages/backend/src/net-policy.ts:10`, always allowed to user calendar hosts, preserving plan 97 and `architecture.test.ts`).
3. **Mode-scoped keybindings:** Add `mode: "mail" | "calendar"` to `KeyContext` (`packages/core/src/keybindings/resolve.ts:95`) so mail shortcuts (`e`, `j`, `k`, `#`) never fire in Calendar.

---

## 2. Providers

### Google Calendar (REST API v3)

- **Scopes:** `https://www.googleapis.com/auth/calendar.events` + `https://www.googleapis.com/auth/calendar.calendarlist.readonly`—narrower than `calendar` (which allows deleting calendars and editing ACLs). `calendarList.list` rejects `calendar.events` alone ([Auth](https://developers.google.com/workspace/calendar/api/auth), [calendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list)).
- **Verification & re-consent:** Both are **Sensitive**, not Restricted—requiring **Sensitive Scope Verification** (~10 business days, justifications, demo video, `terno.app/privacy/` update), **not** an extra CASA scope beyond `gmail.modify` ([Sensitive Scope Verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)). Because Google does **not** support incremental auth (`include_granted_scopes`) for installed desktop apps ([Native App OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)), new Gmail sign-ins request mail + calendar together (`gmail.modify` mandatory, calendar optional under granular consent). Existing Gmail accounts stay untouched and offer opt-in **"Connect Google Calendar"** (`login_hint`), replacing the refresh token via `replaceSecret` CAS.
- **Sync, recurrence & writes:** `calendarList.list` with `syncToken` and per-calendar `events.list` (`singleEvents=false` + `syncToken`, [Sync Guide](https://developers.google.com/workspace/calendar/api/guides/sync)), pulling compact masters (`recurrence` RFC 5545 arrays) plus exceptions/cancellations (`recurringEventId`, `originalStartTime`, `status: "cancelled"`, [Recurring Events](https://developers.google.com/workspace/calendar/api/guides/recurringevents)); `410 Gone` wipes and full-resyncs that calendar. Native IANA `timeZone` and exclusive all-day `date`. Writes queue in `calendar_ops` with `If-Match: <etag>` on `PATCH`/`DELETE` ([Version Resources](https://developers.google.com/workspace/calendar/api/guides/version-resources)); `412` re-fetches and reconciles. RSVP uses `events.patch` + `sendUpdates`, resending the full `attendees` array guarded by `If-Match` since `patch` overwrites arrays ([events.patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch)).

### Outlook Calendar (Microsoft Graph v1.0)

- **Scope:** Delegated `Calendars.ReadWrite`. Microsoft's permissions reference marks Admin consent required = **No** for personal (`consumers`) and work/school (`organizations`) accounts, though strict tenants may still require IT approval as with `Mail.ReadWrite` ([Permissions Reference](https://learn.microsoft.com/en-us/graph/permissions-reference)). Existing Outlook accounts opt in via "Connect Outlook Calendar" (`login_hint`), updating per-account scopes for `exchangeMicrosoftRefresh`.
- **Sync, recurrence & writes:** `GET /me/calendars` and per-calendar `GET /me/calendars/{id}/calendarView/delta?startDateTime=...&endDateTime=...` with `Prefer: IdType="ImmutableId"` ([Immutable IDs](https://learn.microsoft.com/en-us/graph/outlook-immutable-id)) and `Prefer: outlook.timezone="UTC"` ([calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0)). In Graph v1.0, unbounded `events/delta` is beta-only; `calendarView/delta` locks `startDateTime`/`endDateTime` into `@odata.deltaLink` and forbids `$select`/`$filter`/`$orderby`/`$search` ([event: delta](https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0), [Delta Query Events](https://learn.microsoft.com/en-us/graph/delta-query-events)). Sync a rolling `[-90d, +365d]` window per visible calendar (re-initialized monthly or on `410`/`syncStateNotFound`); browsing outside reads `calendarView` on demand. `calendarView/delta` returns `singleInstance`, `occurrence`, and `exception` items (`seriesMasterId`, `originalStart`); series edits fetch `GET /me/events/{seriesMasterId}` on demand. Map Windows timezones (`originalStartTimeZone`) via the bundled CLDR table. `PATCH`/`DELETE` sends `If-Match` with `@odata.etag` (`changeKey`, [event: update](https://learn.microsoft.com/en-us/graph/api/event-update?view=graph-rest-1.0)); `412` re-fetches. Invitations answer via `POST /me/events/{id}/accept | tentativelyAccept | decline` ([event: accept](https://learn.microsoft.com/en-us/graph/api/event-accept?view=graph-rest-1.0)), matched by `iCalUId`.

### Push vs. Poll and "Idle Means Idle"

Both Google `events/watch` ([Push Notifications](https://developers.google.com/workspace/calendar/api/guides/push)) and Graph `/subscriptions` ([Change Notifications](https://learn.microsoft.com/en-us/graph/change-notifications-overview)) require a public HTTPS webhook; relaying through `apps/cloud` violates Terno's privacy rule (AGENTS.md; plan 370).

**Zero idle timer:** Run incremental sync only on: (1) existing wake-ups (`start`, OS wake, `windowFocus`, reconnect; 2-min freshness floor); (2) **mail-as-push**—ingesting a `text/calendar` part for a Google/Outlook account immediately kicks one incremental sync; (3) a 3-min tick **only while `mode === "calendar"` and focused** (stopped on blur or switch to Mail).

### IMAP Accounts: Terno's Own E2EE Calendar First, CalDAV Second

**Recommendation:** Give every IMAP account **Terno's own local calendar, E2EE-synced via `AccountShare` (`packages/backend/src/sync/`)** in Stage 1, and add **optional CalDAV** in Stage 4.

- **Terno's own calendar (Stage 1):** Many IMAP servers lack CalDAV or require extra URLs/app passwords. A built-in calendar works for 100% of IMAP accounts with zero setup and speaks full iCalendar/iTIP/iMIP over SMTP ([RFC 5545](https://www.rfc-editor.org/rfc/rfc5545), [RFC 5546](https://www.rfc-editor.org/rfc/rfc5546), [RFC 6047](https://www.rfc-editor.org/rfc/rfc6047)): accepting an IMAP invite writes the event; inviting/updating/cancelling emails `REQUEST`/`CANCEL`; incoming `METHOD:REPLY` updates guest statuses automatically. Across devices, two E2EE record kinds (`cal`, `calEvent`, keyed by UUID `sync_id`, newest HLC wins) plug into `packages/backend/src/sync/engine.ts` with zero plaintext on Terno servers.
- **Optional CalDAV (Stage 4):** Users wanting two-way sync with iCloud, Fastmail, or Nextcloud can attach `CalDavProvider` ([RFC 4791](https://www.rfc-editor.org/rfc/rfc4791), [RFC 6578](https://www.rfc-editor.org/rfc/rfc6578) `sync-collection` + `ctag` fallback, [RFC 6764](https://www.rfc-editor.org/rfc/rfc6764) `.well-known/caldav`, [RFC 6638](https://www.rfc-editor.org/rfc/rfc6638) scheduling) without blocking v1 on server XML quirks.

---

## 3. Data Model and 50k Performance

One shape-only migration (**SQLite v102**, **IndexedDB v51**, ≤ 50 ms at 50k threads, no row rewrites). Per **plan 267**, descriptive columns have **no `CHECK (x IN …)` lists** (store-validated; unknown values read safely); only booleans and op states keep `CHECK`s. Extensible attributes live in JSON.

- **`calendars`**: `id`, `sync_id` (UUID unique), `account_id` (FK cascade), `provider`, `provider_cal_id` (`UNIQUE(account_id, provider_cal_id)`), `name`, `color`, `time_zone`, `access_role`, `is_primary`, `visible`, `sync_token`, `sync_window_start`, `sync_window_end`, `etag`, `meta_json`.
- **`calendar_events`** (truth: single events, recurring masters, exception overrides): `id`, `sync_id` (UUID unique), `calendar_id`, `account_id` (FK cascade), `provider_event_id`, `ical_uid`, `recurrence_id` (`''` on single/master), `master_event_id` (nullable self-FK cascade), `etag`, `sequence`, `status`, `is_all_day`, `start_ms`, `end_ms` (exclusive), `start_tz`, `end_tz`, `rrule`, `recurrence_until_ms` (`NULL` = unbounded), `title`, `location`, `organizer_email`, `self_response`, `source_thread_id` (FK `threads(id) ON DELETE SET NULL`), `detail_json` (`description`, `attendees[]`, `exdates[]`, `rdates[]`, `alerts[]`, `conferenceUrl`), `updated_at`, `deleted`. Indexes: `(account_id, ical_uid, recurrence_id)`, partial `(calendar_id) WHERE rrule IS NOT NULL AND deleted = 0`, partial `(source_thread_id) WHERE source_thread_id IS NOT NULL`.
- **`calendar_instances`** (`WITHOUT ROWID`, rebuildable range index): `PK (event_id, occurrence_key)`, `calendar_id`, `account_id`, `start_ms`, `end_ms`, `is_all_day`, `is_long` (`1` if all-day or > 24 h). Partial indexes: `cal_inst_short(calendar_id, start_ms, end_ms) WHERE is_long = 0`; `cal_inst_long(calendar_id, end_ms, start_ms) WHERE is_long = 1`.
- **`calendar_ops`**: `id`, `account_id`, `calendar_id`, `event_id`, `kind`, `state` (`CHECK (state IN ('queued','running','failed','unknown'))`), `if_match`, `payload_json`, `attempts`, `next_at`, `error_json`.

### Hybrid Recurrence & 50k Performance

- **Masters + bounded horizon:** `calendar_instances` materializes a rolling **[-1 yr, +2 yr]** horizon (expanded in 8 ms `SliceSizer` slices for Google/Local/CalDAV; populated directly from `calendarView/delta` for Outlook). Dates beyond the horizon expand matching `rrule IS NOT NULL` masters on the fly in memory.
- **O(log N + K) scans in SQLite & IndexedDB:** Naive `start_ms < rangeEnd AND end_ms > rangeStart` degrades when one multi-year event drags the scan back to epoch. Splitting `is_long = 0` (≤ 24 h) bounds timed queries strictly to `start_ms BETWEEN rangeStart - 86_400_000 AND rangeEnd`, while `is_long = 1` scans only the tiny multi-day/all-day set. IndexedDB mirrors this via `[calendar_id, is_long, start_ms]` and `[calendar_id, is_long, end_ms]`.
- **Perf gates (`calendar.perf.test.ts`):** At 50k events (500 recurring series, 2k exceptions) in both stores: week/month query ≤ 5 ms p95; free/busy ≤ 3 ms; slice ≤ 8 ms; Agenda virtualized (`renderProbe("CalendarRow")`).

---

## 4. The Calendar App's UI

Minimal, Apple-Calendar-inspired, built exclusively from Terno's BoardUI catalog (`packages/ui/BOARDUI.md`) and tokens across all five designs (`lumen`, `atelier`, `macos`, `luma`, `graphite`), light and dark, `en` + `es`.

- **Views & chrome:** **Week** (default, 7-day/5-day toggle), **Day**, **Month**, and **Agenda** (virtualized). Quiet top bar: `< Today >`, period title, `ToggleGroup variant="segmented"` view switcher. Hairlines (`--border`), no boxed chrome, hairline current-time line in `primary`.
- **Sidebar & colors:** Mini-month (`calendar.tsx` / `react-day-picker`) above account-grouped calendars with color checkboxes (`checkbox.tsx`, `color-swatches.tsx`). Events use Terno's tinted aesthetic (soft wash + 2 px solid accent edge, AA-checked against `CONTRAST_PAIRS`), never saturated blocks.
- **Create, edit & invitations:** Click/drag a slot or press `c` for an anchored quick-create `Popover` (`calendar.tsx`, React Aria `time-field.tsx` from plans 121/122, plan 469 relative-day helpers, `RecipientInput` attendees; `Enter` saves). Clicking an event opens a quiet right-side inspector pane (`Esc` closes) for edits, join links, RSVPs, recurrence, notes, and source-thread jump; recurring scope ("This"/"Following"/"All") uses `AlertDialog`. Drag-to-move and edge-resize snap to 15 min with `z`/`⌘Z` Undo (`SnackDock`). Unanswered invites draw a dashed accent border and Accept / Maybe / Decline (`ToggleGroup variant="segmented"`, plan 464).
- **Keyboard (`mode === "calendar"`, respecting WCAG `characterKeys`):** `d`/`w`/`m`/`a` views, `t` Today, `j`/`→` & `k`/`←` step range, `c` create, `Enter` inspect, `Backspace`/`#` delete, `/` search, `Esc` close. Tab-gated `focus-visible:` rings (plan 54), `Announcer`, `design-axe.spec.ts`, and `pnpm ui:rate` / `ui:gate` (≥ 9/10).

---

## 5. Integration with Email (Ranked)

1. **Upgrade plan 464's invitation answers — FIRST (Stages 1–3):**
   - *IMAP (Stage 1):* Answering in Mail atomically writes the event to that account's Terno calendar and sends the iTIP `REPLY`; incoming `METHOD:REPLY` updates attendee status on organized events.
   - *Google & Outlook (Stages 2–3):* Once calendar scope is granted, `answerRoute` unlocks inline Accept / Maybe / Decline in desktop and phone readers via Google `events.patch` / Graph `accept`/`tentativelyAccept`/`decline` (`iCalUID` match), plus a local conflict hint ("Free" / "Overlaps with Standup") from `calendar_instances` (< 1 ms).
2. **Create event from email — FIRST (Stage 1):** Reader action and `⌘K` prefill quick-create with subject, participants, `source_thread_id`, and any extracted dated-item time; inspector jumps back to the thread.
3. **Inline availability when replying — SECOND (Stage 2):** Quiet composer "Availability" popover reads local `calendar_instances` to show free blocks and insert proposed times as plain text.
4. **What matters & Daily Brief — SECOND (Stage 3):** Compact "Today's schedule" strip atop What matters (never inflating `TODAY_COUNTED`), fed into the morning brief, deduplicating plan 204's `event` dated items against real events. Reminders (plan 87) and Send Later (plan 94) stay separate (optional toggle, off by default).
5. **Ask / AI (`TaskService`, plan 446) — THIRD (Stage 4):** Read-only local tools (`listEvents`, `findFreeSlots`, `searchEvents`) answer *"Am I free Thursday?"* or *"Draft a reply to Sam with two open slots"*; event creation opens a confirmation card.
6. **People (plan 281) — THIRD (Stage 4):** Quiet "Next meeting" line on each Person page matched by attendee email in `calendar_events` (local query).
7. **MCP agents (`packages/mcp`) — THIRD (Stage 4):** Read tools (`list_calendars`, `list_events`, `find_free_time`, `search_events`) immediately; writes gated behind off-by-default `allowAgentCalendarWrite` (mirroring `allowAgentSend`), refusing unapproved external invites.

---

## 6. Phone (`apps/mobile`)

Because `@terno/calendar`, `terno-sqlite`, `@terno/backend/portable`, and `packages/client/src/calendar` are portable, the phone inherits the calendar engine, E2EE IMAP sync, and Google/Outlook sync unchanged.

- **Stages 2–3 (automatic):** Enabling Google/Outlook calendar scopes unlocks inline RSVP and conflict hints in `InvitationLine` (plan 467).
- **Stage 5 (Phone Calendar tab):** Add a **Calendar** tab (`sf="calendar"`, `md="calendar_month"`) to `apps/mobile/src/app/(tabs)/_layout.tsx` (**What matters · Mail · Calendar** + floating **Ask**). Views: **Agenda + collapsible week strip** (default, FlashList), **Day**, **Month** sheet; native pull-down detent editor (plan 370). Local reminders via `UNUserNotificationCenter` / Android alarms; `syncOnce` runs delta only when enabled and > 15 min stale. Skip EventKit mirroring initially.

---

## 7. Phasing

| Stage | Scope | Size | Shippable Value |
|---|---|---|---|
| **0. Foundation** | Shared `OAuthSession`, Graph scope param, `NetPurpose: "calendar"`, `mode` shell + `Place` + `KeyContext`, `packages/calendar` | ~1–1.5 wk | Clean seams; zero regressions. |
| **1. Core + IMAP** | SQLite v102 / IDB v51 + 50k perf gates; RRULE + `calendar_instances`; `LocalCalendarProvider` + iMIP; E2EE sync (`cal`, `calEvent`); desktop/web UI (5 designs, `ui:rate` ≥ 9); create-from-email & IMAP invites | ~3–4 wk | **First release:** complete private IMAP calendar, zero OAuth wait; provides real UI for Google's demo video. |
| **2. Google** | Sensitive Scope Verification (`calendar.events` + `calendar.calendarlist.readonly`), `GoogleCalendarProvider`, opt-in re-consent, Gmail RSVP (desktop + phone), composer availability | ~2 wk (+ ~10d review) | Two-way Google Calendar + Gmail RSVP. |
| **3. Outlook + Today** | Entra `Calendars.ReadWrite`, `GraphCalendarProvider`, Outlook RSVP (desktop + phone), What matters schedule strip & dedup | ~2 wk | Two-way Outlook Calendar + unified day view. |
| **4. Ecosystem + CalDAV** | Ask tools, People "Next meeting", MCP tools (`allowAgentCalendarWrite`), optional `CalDavProvider` (RFC 4791/6578/6764/6638) | ~2–3 wk | AI/agent scheduling + external CalDAV sync. |
| **5. Phone Calendar** | Native Calendar tab in `apps/mobile` (Agenda + week strip, Day, detent sheet, local reminders) | ~2 wk | Desktop ↔ phone parity. |

---

## 8. Risks and Open Questions for the Owner

1. **Google scopes & verification:** `calendar.events` + `calendar.calendarlist.readonly` require Sensitive Scope Verification (~10 business days, demo video proving every scope—avoiding plan 258's rejection) and updating `terno.app/privacy/`. *Recommend:* Approve those two scopes (never full `calendar`), submit after Stage 1 yields the demo UI, tolerate granular uncheck, and keep existing Gmail accounts opt-in.
2. **Microsoft Entra (`Calendars.ReadWrite`):** Strict enterprise tenants may prompt for IT consent. *Recommend:* Add `Calendars.ReadWrite` as opt-in for existing Outlook accounts so IT calendar blocks never break Mail.
3. **Free vs. Pro:** Plan 85 keeps Free a complete client and Pro for hosted AI and device sync. *Recommend:* Keep Calendar itself (Google, Outlook, local IMAP, CalDAV, inline RSVP, availability) **Free**; keep **E2EE multi-device sync of local IMAP calendars** and **AI calendar features** (Ask scheduling, What matters AI dedup/briefing) in **Pro**—consistent with plans 320/321/348 and stronger for Google verification.
4. **IMAP strategy:** *Recommend:* Terno's own E2EE calendar + iMIP in Stage 1 (100% of IMAP servers), optional CalDAV in Stage 4 for iCloud/Fastmail/Nextcloud.
5. **Web parity (`VITE_TARGET=web`):** Outlook web OAuth is deferred (plan 259 Stage 4); Google web uses 1-hour GIS tokens. *Recommend:* Ship Local + Google Calendar on web; keep Outlook desktop + phone until Stage 4 of plan 259 lands.
6. **Windowing:** *Recommend:* In-window mode switch (`⌘1`/`⌘2`) by default, with **Open Calendar in New Window** (`⌘⇧2`) from Stage 1.
