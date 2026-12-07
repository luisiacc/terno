# Plan 348: your settings and choices on every device

- **Status:** proposed, draft 1. Nothing is built. **Pro only.** Built on plan 320's substrate (the object, pairing, keys and the records layer of plan 320 §5), first of its clients: before plan 321 and before plan 320's call cache. Supersedes plan 50's settings sync.

## The request

> what about syncing filters, categories and that kind of stuff like personalizations or things i have rules for archiving, dismissed followups and others

(the owner, 2026-12-06), then, after Fable 5.2 and Gemini 4 Neon both found most personalisation unplanned:

> yes do that revision, then spawn another round of review from fable and gemini neon and keep looking, and repeat this cycle until the plan is iron tight and not over engineered

Categories, filters and archive rules are plan 321. Done, Dismiss and Later on AI-found items (follow-ups, dated items) are plan 320 §6, because they need both devices to have found the same item. Everything else the person chooses is here.

## What exists

- **General settings** are one validated object (`packages/backend/src/settings.ts:187-255`, `DEFAULT_SETTINGS`); export carries an allowlist of them (`GENERAL_KEYS`, `packages/backend/src/import.ts:12-44`) and import validates each field on its own and keeps secrets and this machine's switches out.
- **Account settings** (`packages/core/src/types.ts:35-62`): `displayName`, `color`, `senderName`, `signature`, `syncWindowDays`, `separateTabs`, `followups`, `ai` ("Use AI with this account"), `feed` ("Show in What matters"), `unified`.
- **Per-sender choices,** each keyed by a sender's address key: What matters mutes (`dated_mutes (target, key)`, `dated_mute_pairs (sender_key, kind)`, `packages/db/src/migrations.ts:1664, 1692`) and when each sender was unmuted (`whatMatters:unmutedAt`, the newest 500, `packages/backend/src/dated-mutes.ts:20`); always shown (`shown_senders`, `:1746`); counts as a person or not (`person_rules`, `:1906`); not a newsletter (`today:notNewsletters`, `packages/backend/src/today.ts:96`); dismissed filter offers (`dismissed_suggestions (key)`, `:340`).
- **What matters in your words** (`WhatMattersWords`, `packages/backend/src/preferences.ts:169-242`): the text and the rules an AI call compiled from it on Save.
- **Needs you's Done and Later** (`waiting_acts`, `migrations.ts:1709`): per message, `done` or `later` until a time; not an AI-found item.
- **Pins and reminders** (`pins (thread_id)`, `:1474`; `reminders (thread_id, due_at, kind)`, `:1108`): per thread.
- **Snippets** (`packages/backend/src/snippets.ts`): each with a UUID; **Spaces** and **favourite folders** in the general settings; **writing preferences** (`writing:prefs`, `packages/backend/src/writing.ts:62`).
- These feed the AI's prompts too: the display name, signature, language, mutes, always-shown senders, person rules and the words all change what a dated read or a follow-up read sends (plan 320 "What exists"), so two devices that differ here never share an answer.

## Decisions

1. **One record per value** (plan 320 §5.1), newest clock wins: a setting, an account's field, a sender's choice, a snippet, a pin.
2. **Settings about the person sync; settings about the machine don't.** Anything that reaches the internet by its own setting stays each device's own choice, so a sync never turns on a network use on a device where the person didn't.
3. **On first joining, a device takes the account's values** for anything the account already has, and contributes what it has that the account doesn't.
4. **The AI isn't asked again for what another device already compiled:** the words travel with their compiled rules.

## Design

### 1. What syncs

| Record | Stable key | Value |
|---|---|---|
| `set` | the setting's name | one general setting: appearance (theme, design, light and dark themes, palettes, fonts, custom themes, density, layout, preview lines, motion, how designed mail looks), language, first screen, the Inbox's counts, send sound, tips, single-key shortcuts, Undo send and its seconds, the follow-up nudge, each AI feature's switch (summaries, Ask, Reply ready, What matters, dated, follow-ups), categorization's two (Ask AI for help, Auto-file), Spaces and their switch, favourite folders (accounts by address, folders by key) |
| `acct` | account token, field | `displayName`, `color`, `senderName`, `signature`, `separateTabs`, `followups`, `ai`, `feed`, `unified` |
| `mute` | target and sender or kind key | muted, with its name; or unmuted, with when (so mail from before an unmute stays unread everywhere, as `unmutedAt` does on one device) |
| `mutePair` | sender, kind | muted or unmuted |
| `shown` | sender key | always shown or not |
| `person` | sender key | counts as a person, not a person, or no rule |
| `notNewsletter` | sender key | on or off |
| `offerDismissed` | the offer's key | dismissed |
| `words` | — | the text, its compiled rules and its revision |
| `writingPrefs` | — | writing preferences |
| `snippet` | its UUID | the snippet, or deleted |
| `needsYou` | account token, message key | done, later until a time, or cleared |
| `pin` | thread (plan 321 §1) | pinned or not |
| `reminder` | thread | due at a time and its kind, or cleared |

- **Message and thread records** (`needsYou`, `pin`, `reminder`) carry the account's `holds` token in clear and use plan 321 §1's thread ids and anchors; a device that doesn't hold the account never pulls them.
- **Each `acct` field is per account,** keyed by the account's address and provider kind; a device that doesn't hold the account keeps them for prompts (plan 320 §4.6: the own-address set) and applies them when it adds the account.
- **An unmute is a value, not a deletion,** so a device that missed the mute and the unmute still ends unmuted with the right time.
- **The words' rules travel compiled.** A device applies them as they are; it compiles again only if its own rule version differs, and then pushes the result.

### 2. What stays on each device

- **The machine:** window size and place, the dock badge, contact photos (macOS permission), agents (plan 183's configuration is per machine), Dev mode, notifications.
- **Storage:** how many days of mail it downloads (general and per account).
- **Network uses with their own setting** (AGENTS.md's privacy rule): remote images, website icons, error reports, updates. A device never starts loading remote content or reporting errors because another device does.
- **Learned, not chosen:** voice profiles (until plan 320's Reply ready revisit), the categorizer's model, facts, read floors, notified marks.

### 3. Applying, and the first join

- **Through the same commands the UI uses** (settings update with its validation, account update, mute, show, person rule, snippet save, pin, reminder), in plan 320 §5.3's remote mode. A value that fails today's validation is ignored and logged by kind only; a setting name this version doesn't know is kept and passed on untouched, so an older device never erases a newer device's setting.
- **The first join:** the device pulls everything, then for each value: **the account's wins** if it has one, the device's is pushed if it doesn't. Per-sender choices and snippets are unions; a conflict on one sender takes the newest by when it was set (each local row's `created_at` seeds its clock). Once, after the first pull, the device says: "This Mac now uses the settings from your other devices."
- **A theme or language changing under the person** happens only when they change it on another device; the window applies it at once, like a change made here.

### 4. When it runs

As plan 321: under Pro, paired, with "Sync settings, categories and filters" on. Pro lapsing: each device keeps what it has. Pulls as plan 320 §4.5 (start, wake, front, and with mail sync when the last pull is over 5 minutes old).

### 5. Bounds

Per account: ≤ 300 setting records; ≤ 20,000 sender records; ≤ 1,000 snippets; ≤ 20,000 pins and reminders; `needsYou` 120 days after its last write; the words ≤ 16 KB (a record's cap).

### 6. Copy (en and es together)

The Devices group's switch "Sync settings, categories and filters", and under it "Your settings, choices, categories and filters stay the same on all your devices. Window size, downloads and network settings stay per device." The first-join note of §3.

### 7. Tests

- **Each record kind, both stores:** set on one device, arrives and applies through the UI's command on the other; newest wins on a conflict; a deletion (a snippet) and a clear (a reminder, a person rule) arrive as values.
- **Per device:** a device-only setting changed on one device doesn't change the other; remote images "always" on one device leaves the other's "ask".
- **Unknown and invalid:** a setting this version doesn't know is kept and passed on; an invalid value is ignored and nothing else in the batch is lost.
- **First join:** the account's values win; the device's extras are pushed; mutes merge as a union; the note shows once.
- **Mutes:** muted on one device, unmuted on another later; mail from before the unmute stays unread on both.
- **Words:** compiled on one device, applied on the other with no AI call (counted); a rule-version difference recompiles once.
- **Accounts:** an `acct` field for an account this device doesn't hold is kept, used for the own-address set, applied when the account is added.
- **Needs you, pins, reminders:** on IMAP threads formed differently (plan 321 §1's folding).
- **E2E (`apps/web/e2e`, desktop design):** a theme and a mute changed on one profile show on the other; axe-clean in light and dark.

### 8. Order of work

After plan 320's substrate: the record kinds and their remote-mode commands; the first join; copy; the two-profile staging run. Then plan 321.

## Out of scope

Syncing voice profiles; anything about the machine (§2); a phone's own layout settings (when a phone app exists, its look may want its own records).
