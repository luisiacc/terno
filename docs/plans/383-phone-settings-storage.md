# Plan 383: Settings, storage and recipient chips on the phone (plan 370, Stage 6)

- **Status:** proposed.
- **Builds on:** `t3/phone-settings-storage` at `5e442da93` (plan 380 landed). Plans 370 (the phone), 377 (core screens, Settings' shell), 379 (accounts), 380 (AI and Pro); on the desktop plans 34 (chips), 69 (storage), 79 (sync window), 86/275 (separate tabs), 132 (clear AI data), 211 (per-account AI), 238 (all-accounts Inbox), 247 (What matters' settings), 294 (Settings' layout).

## The request

From the parent agent (plan 370, Stage 6, "Parity"):

> every desktop Settings section that applies to a phone, storage, and recipient chips in the composer. Other agents are building, in parallel: rules/categories/signatures/snippets/Spaces (plan 382), notifications/background/badge (plan 381), send later across devices (371), Pro purchase (372), Android's build and Material pass (384) — don't build those; leave their Settings rows out. … read the desktop's settings (apps/web/src/components/settings) to list every section and decide which apply on a phone (e.g. General's reading/marking-read/undo-send time/default account, Accounts' per-account options, Mail content/remote images, Language, Privacy and error reports with consent (plan 78), Storage: what's kept locally, its size, clear caches, how much history syncs, AI settings already exist on the phone). Composer: recipient chips with autocomplete from contacts (the desktop's recipient logic, moved to packages/client if needed), editing/removing chips, invalid addresses flagged, VoiceOver.

The owner's standing request (plan 370): "we need to build all our current features there … the goal here is to be very intuitive and easy to use".

## What exists

- **The phone's Settings** (plan 377 §6) is a sheet with its own stack: the me card (My Account, plan 380), then Mail (Accounts, General, AI) and App (About Terno). A section comes when what it opens is built: no dead rows. Its parts are `ui/grouped.tsx` (`Section`, `Row` with `next`/`open`/`check`/`switch` accessories), `ui/field-row.tsx` (a text field as a row), and `useChangeSettings` (`@terno/client/boot`'s `changeSettings`: shown at once, put back with a snack when it can't be saved).
- **General** has Undo send and its window, remote pictures, and HTML mail in dark. **An account's page** (plan 379 §6, plan 380 §7) has its line, Use AI and Show in “What matters”, Sign In Again and Remove.
- **The engine is the desktop's** (plan 376), so every RPC the desktop's Settings uses is there: `settings.update`, `accounts.update`, `storage.report`/`storage.remove` with `bulkProgress`, `ai.summaries.clear`, `writing.profiles.clear`, `compose.suggestRecipients`, `dated.status`, `dated.mutes`, `today.*`.
- **The desktop's sections** (`apps/web/src/components/settings/tabs.ts`), and what each holds:
  | Section | Holds | On the phone |
  |---|---|---|
  | My Account | Pro, devices | built (plan 380); buying is 372 |
  | General | Language, default mail app, open at login, who is a person, notifications, Undo send and its window, send sound, keyboard, tips | §2 below |
  | Accounts | per account: name, sender name, color, signatures, sync window, all-accounts Inbox, separate tabs/Other, Use AI, What matters, follow-ups, writing style, connection, IMAP repairs, remove; for all: sync window, counts | §3 |
  | Appearance | mode, style, palettes, font, motion, density, layout, preview lines, remote pictures, HTML mail, site icons, contact photos | remote pictures and HTML mail are built (General); the rest is the phone's one style (plan 370 decision 5) |
  | What matters | show, open first, finished, dates and requests, your words, senders shown/muted, digest, not newsletters, notification and its time, accounts | §5 |
  | Categories, Filters, Snippets, Signatures, Spaces | | plan 382 |
  | AI | | built (plan 380) |
  | Agents | MCP | not on a phone (plan 370) |
  | Storage | usage, by mailbox, free up space, AI data, backup (export/import) | §4 |
  | About | version, links, diagnostics (error reports, logs), updates, feedback | version and links built; §6 |
  | Dev | Dev mode | a local build's; the phone has its own dev screens |
- **Recipients in the phone's composer** are one text field per row (plan 377 §4): the addresses as typed, with suggestions for the one at the caret (`compose.suggestRecipients`) that replace it. Send checks them (`recipientProblem`). There are no chips: a wrong address is only said when Send refuses it.
- **The desktop's chips** (plan 34): `apps/web/src/lib/recipient-field.ts` is the pure model (chips derived from the field's text, `insert`, `commit`, `remove`, `edit`, `serialize`, the labels and the no-reply hint), unit-tested in `recipients.test.ts`; `components/recipient-input.tsx` is its DOM field (keys, selection, undo, the suggestion list). The field's text stays the draft's model, so drafts and autosave are unchanged.
- **The sync window's choices** (`windowChoices`, `windowLabel`) are in `apps/web/src/lib/settings-values.ts`, used by Add Account and the first-sync pill.

## Design

Settings' home becomes: the me card; **Mail**: Accounts, General, What matters (where it's offered), AI, **Storage**; **App**: About Terno. Rows for plans 381 and 382 (Notifications, Categories, Rules, Signatures, Snippets, Spaces) are theirs to add.

### 1. What moves to `packages/client`

- `recipient-field.ts` (the chip model) moves whole, with its tests (the chip and restore cases of `apps/web/src/lib/recipients.test.ts`); the web keeps a one-line re-export, so nothing else there changes. It gains `unclosed(text)` (an open quote or `<` at the end: a `,` typed there is part of the name), which the web's keydown also uses instead of its inline copy.
- `windowChoices` and `windowLabel` move to `sync-window.ts`, with their tests; `parseSyncWindow` stays in the web (it's for typed numbers, which the phone has none of).
- `storage-view.ts` (new, pure): the bucket colours, the removable total for the chosen views and age (`selectedAmount`), and the amount's words. The web's Storage tab uses them too, so both say the same.

### 2. General

- **Language** (first row): the language in use, by its own name. The phone follows iOS's language for Terno, which iOS keeps per app (Settings → Terno → Language) and shows in its own controls too; the row opens that page (`Linking.openSettings()`), with the note "Terno uses your iPhone's language. To use another one for Terno alone, change it in Settings." The phone never writes `settings.language`: it syncs (plan 348), and a desktop's choice would otherwise leave the phone's system controls in another language than its words (plan 370's first run).
- Sending (Undo send, its window), Reading (remote pictures), HTML mail: as built.
- **Not on the phone:** default mail app (iOS needs Apple's mail-client entitlement, which has to be asked for: For the owner), open at login, keyboard, tips (the phone has no tips yet), send sound (the phone plays none), who is a person (plan 382's rules page holds the per-sender rules; the desktop shows them here, the phone with the other rules). Notifications: plan 381. There's no "marking read" or "default account" setting on any host: reading marks read on open (plan 377), and a new message's From is the account in view (`compose-open.ts`).

### 3. Accounts

An account's page gains the desktop's parts, in its order, as grouped sections:

- **Identity:** Name (a field row; empty is refused with the desktop's words, `settings.nameEmpty`), Sender name, Color (a page of the eight colors, each a check row with its diamond). Text saves on Return or when the field is left, and a failure says why under it and keeps what was typed. Signatures per account: plan 382.
- **Mailbox:** Download mail from: a page of `windowChoices` plus "Same as all accounts (6 months)" at the top (`syncWindowDays: null`), with the desktop's hint. Show in all-accounts Inbox (where `allInboxOffered`); Separate Promotions and Social (Gmail) or Separate Other (Outlook).
- **AI** (where offered, as built) gains Track follow-ups in this account, while the account's AI is on.
- **Connection** and Remove: as built.

Each switch shows its new place at once and is put back with a snack if it couldn't be saved (the page's existing `setSwitch`, generalized to every `accounts.update` field). The sample mailbox shows the same rows (the demo's accounts take `accounts.update`).

Not on the phone: IMAP's sent-copy and recipient repairs (no IMAP yet, plan 370 Stage 7); capture recovery (a desktop repair with a file export); writing style (plan 380 left it to the desktop; its data is cleared from Storage); "Show unread counts on accounts" (the desktop sidebar's; the phone's Mailboxes always counts each Inbox, as iOS's Mail does).

### 4. Storage (design: the desktop's tab on the grouped list)

- **Usage:** a header (not a row): the size Terno takes on this iPhone, large, with "used by Terno on this iPhone" and the reusable space under it; a bar of the views' shares in their colors (an image to VoiceOver, named by its words: `storage.bar`). Read when the page opens and after each removal; nothing polls.
- **Mail by mailbox:** a row per view: its colored dot, its name, its conversations, about its size. Footer: the desktop's.
- **Download mail from** (how much history the phone keeps up to date): the general `syncWindowDays` as a row opening the same choices page as an account's (§3), with "Accounts that have their own keep it". This is device-only (plan 348's `DEVICE_ONLY`), so the phone's choice never changes the Mac's.
- **Free up space:** "Older than" (a row with the age; it opens the system's menu of `STORAGE_AGES`), then Archive, Sent, Spam and Trash as check rows each saying what it would remove ("12 conversations · about 4 MB", or "Nothing this old"), then a destructive row "Remove…" naming the amount, disabled until there's something. It asks with the system's alert (the desktop's title and body), then shows "Removing… 42%" from `bulkProgress`. The job lives in a module store (`storage-job.ts`), so leaving the page and coming back keeps its progress, and its result is a snack wherever the person is.
- **AI data:** "Clear AI data" (summaries and writing style: `ai.summaries.clear` and `writing.profiles.clear`), after the system's confirm, with the desktop's words. The reader asks for a summary again when one is opened.
- The words that say "this Mac" take the device: "this iPhone" (iOS) or "this phone" (Android); the two Mac-only sentences (`storage.compactPending`, `storage.doneLater`) get phone versions.
- **Not on the phone:** Backup (export/import of the settings file: the phone's settings sync through Pro, plan 348; a file flow on iOS is the Files app's, later if asked). "Clear caches": the phone keeps no cache of its own worth a row: the opened attachment is one file, emptied at every launch and before each open; picked files are the system's to clear; the instant search's snapshot is rebuilt from the mailbox and goes with Free up space.

### 5. What matters (where it can exist: `todayAvailable`, the desktop's rule for its section)

- **The view:** Show finished items (`today.finished`). "Show in the sidebar" and "Open first" are the desktop's; the phone's tab is always there.
- **What it looks for:** Dates and requests (`dated.enabled`, with `dated.status`'s stopped line when it's blocked); Your words (the desktop's box, `whatMatters.words`, saved on leaving the field).
- **Senders:** Always shown (`today.shownSenders`, `today.stopShowingSender`) and Hidden (`dated.mutes`, `dated.unmute`), each a list with Remove and the snack's Undo, the desktop's calls.
- **Newsletters:** the digest switch (`today.digest`, with its hint), and the senders said not to be newsletters, each with Let back in and Undo (`today.notNewsletters`, `today.newsletterAgain`, `today.notNewslettersUndo`). The morning notification and its time are plan 381's.
- **Accounts:** each account's Show in “What matters” is on its own page (§3), as built.

### 6. About and error reports (plan 78)

The phone has no reporter yet: nothing captures its errors, its build carries no DSN, and nothing is kept to send. A row choosing Ask, Always or Never would choose nothing, so this plan doesn't add one (Settings' rule: no dead rows). Error reports on the phone need their own plan: capture (the JS global handler and the engine's `captureError`), a bounded local store, the DSN baked into release builds (as the desktop's `BUILD_DSN`), and the same allowlisted report (`@terno/core/diag`'s `buildReport`). Owed, and said in the report.

### 7. Recipient chips in the composer

- **The field:** "To:" then the chips, wrapping, then the input on the same line while there's room. A chip is a 28 pt pill on the quiet fill with the name (or the address when there's none) in the body ink. An entry that isn't an address is in the danger ink on a faint wash of it, with a leading ⚠ glyph; a no-reply address shows a muted "may not accept replies" only in its VoiceOver name and the menu. Unfocused with more than three, the field shows "Ana, Bob and 3 more" (`compose.recipients.summary`) on one line; a tap opens it.
- **Committing:** `,` or `;` (outside an open quote or `<`), Return, a space after a complete address, leaving the field, a pasted list (`pastedAddresses`), and picking a suggestion. A duplicate (in this field or the draft's other two) isn't added, and VoiceOver hears "{name} is already here".
- **Editing and removing:** a tap selects a chip (the accent fill, its text on the accent); a tap on the selected chip opens it for editing (it turns back into text in its place: `edit`). Backspace in an empty input selects the last chip; a second Backspace removes it. A selected chip also goes with Backspace. Typing deselects.
- **VoiceOver:** each chip is a button named "Björn Peña, bjorn.pena@acme.studio" plus "Not a valid email address" or the no-reply line, with the custom actions Remove and Edit (the rotor's actions, so nobody has to find a backspace). Adds and removals are announced (`compose.recipients.added`/`removed`). The input keeps the field's name.
- **Suggestions:** as now (`compose.suggestRecipients`, the latest question's answer only), excluding every address already in the draft; a pick becomes a chip.
- **The model:** the component keeps a `FieldState` and writes `serialize(state)` to the draft on every change, so the draft session, autosave, the AI's Write and its Undo, and Send's check are unchanged. A text that changes from outside (the AI, a conversion) is read again into chips.
- **Pure logic for the phone's text input** (`apps/mobile/src/lib/recipient-entry.ts`, tested): what a new input text does to the state (`typed`: commit on a separator, a space after an address, a newline or a pasted list; otherwise it's typing), and Backspace on an empty input (`backspace`: select, then remove). The phone gets text changes, not keys, so these are its own; the chip model under them is the desktop's.
- **Perf:** chips are memoized and keyed; typing re-renders only the input and the suggestion list. Deriving and serializing are linear (the model's existing 2,000-recipient test).

## Tests

- `packages/client`: `recipient-field.test.ts` (moved, plus `unclosed`), `sync-window.test.ts` (moved), `storage-view.test.ts` (new: the selected total per age and views, the words, an empty report).
- `apps/mobile`: `recipient-entry.test.ts` (separators, unclosed quotes and brackets, the space rule, paste, newline, duplicates across fields, Backspace's select-then-remove, an edited chip's place); `settings.test.ts` gains the account page's sections and which rows show (Gmail/Outlook/one account/AI off), the language's name, the window page's choices with "same as all accounts"; `storage-job.test.ts` (progress from `bulkProgress` of its own job only, the result's words, a failure); the What matters page's rows by offer.
- Web: the moved modules' tests run from `packages/client`; the web's typecheck and its remaining `recipients.test.ts` and `settings-values.test.ts`.
- On the simulator (the parent checks): each page in light and dark, at the largest text size, with VoiceOver.

## Perf

Nothing runs until a page opens. Storage reads `storage.report` once per open (the backend's own budgeted report) and after a removal; the removal is the backend's sliced job. No timers, no polling. The chips' render cost is per change, never per keystroke for the chips themselves.

## Out of scope

Plans 371, 372, 381, 382, 384's parts; error reports (§6, owed); default mail app (needs Apple's entitlement: For the owner); backup files; appearance choices (one style); site icons and contact photos (the phone's engine has neither source); IMAP repairs.

## For the owner

1. Ask Apple for the mail-client entitlement, so Terno can be the default mail app on iPhones (plan 313's phone half).
2. Error reports from the phone: its own plan (§6).

## Revisions after Neon's review

Gemini 4 Neon (read-only, against the code) gave twelve points. Taken unless said:

1. **Separate Promotions and Social / Other is left out.** The phone's Mailboxes has no Promotions, Social or Other places (`mailboxes.ts`, `routes.ts`), so the switch would hide mail with nowhere to read it. It comes with those places (owed).
2. **"In your words" is left out of this plan.** It isn't a text box saved on leaving: it compiles through the AI on Save, with a revision check, a draft autosaved apart, Clear with Undo and a look back (`whatMatters.words.*`, `apps/web/src/components/what-matters/words.tsx`). It needs a shared controller in `packages/client` and its own page.
3–4. **What matters' settings (§5) move to their own plan.** Show finished items has to be one with the feed's Earlier pill (the desktop's `feed.tsx` writes `today.finished` from the pill; the phone's pill is local state), hiding a whole kind lives only in Settings, the lists need `datedStatus`/`todayChanged`/`todayDigest` so an Undo puts a row back, the mute words are in `apps/web/src/lib/dated-mutes.ts` (to move), and the digest's and dates' hints speak of a time field and a provider the phone doesn't show. That is a page with its own logic, not rows here; owed as the next phone Settings plan.
5. **Language:** the phone now tells its engine the language it shows (`app.locale`, as the desktop's renderer does), so summaries and AI answers on a Spanish phone come back in Spanish. The note names the device ("iPhone" or "phone"). A `settings.language` synced from a Mac set to another language still wins in the engine's own words (`readerLanguage`); the phone's Language row says what the phone shows. Owed: decide whether a phone's own language should outrank a synced one.
6. **An account's edits:** the page's optimistic switches go through one small store (`account-edits.ts`, tested): each field's newest edit wins, a confirmed one gives way to the account as the backend reports it (so a sync or an Undo shows), and an older edit's failure never undoes a newer one. Name and Sender name are labelled field rows (the label at the start, the value after it, as iOS's Settings), saved on Return or on leaving; a failure is a snack, which outlives the page.
7. **Storage:** the sample-mail switch waits while a removal runs (`putAwayForSwitch`); Clear AI data also forgets Ask's conversation (`clearAsk`) and says when the shared answers go later (`storage.clearAi.donePending`). The phone's SQLite reclaims space as it goes (`auto_vacuum = INCREMENTAL`, no compact on open), so "goes back the next time Terno opens" never happens there: no phone copies of those two sentences.
8. **`Row` gains `disabled`:** a disabled act is a disabled button to VoiceOver, its label dimmed (Remove… with nothing chosen, Sign In Again while busy).
9. **`unclosed` walks the text as `tokenAt` does** (escapes, quotes, brackets inside quotes). The phone's commits already pass the other fields (`commitText` → `insert(…, others)`); `commit` itself is the desktop's and unchanged.
10. **A selected chip has a × to remove it**, so nobody depends on the keyboard's Backspace (unreliable on an empty field with some Android keyboards). Selecting keeps the keyboard. There's no chip menu; the no-reply line is in the chip's VoiceOver name.
11. **Chips grow with Dynamic Type** (a minimum height, not a fixed one) and keep a 44 pt touch target; a field holding an entry that isn't an address never folds; Send's refusal unfolds Cc and Bcc. Suggestions exclude at most 600 addresses (the contract's cap), are filtered against all three fields, and are asked once more after 400 ms when the index isn't ready yet.
12. **`windowChoices(general, current)`** lists an account's own window when it's none of the usual ones; the phone's hints don't speak of a sidebar or an empty field.

## Built

Commits on `t3/phone-settings-storage`: `f99fae89c` (the moves), `947f59bf1` (chips), `d25334ea4` (Neon's chip points), `3b0886996` (Settings' parts), `21c7a1c6e` (the pages).

- **`@terno/client`** gained `recipient-field` (the desktop's chip model, with `unclosed`), `sync-window` (`windowChoices(general, current)`, `windowLabel`), `storage-view` (the views' colors, the chosen amount, its words) and `color-labels`. The web re-exports each; its Storage tab and recipient field read them.
- **Chips** (`apps/mobile/src/ui/recipient-field.tsx`, its logic in `lib/recipient-entry.ts`): as §7 and Neon's 9–11 say. The composer no longer tracks which field has focus.
- **Settings:** Mail now lists Storage after AI.
  - **General** starts with Language (the language's own name; it opens Terno's page in the system's Settings).
  - **An account:** Name and Sender name as labelled fields saved when done (an empty name is refused); Color (its own page); Mailbox with Download mail from (its own page: "Same as all accounts" with the general window under it, then the windows, an account's own odd one kept) and Show in all-accounts Inbox; AI with Track follow-ups while its AI is on. Every change goes through `accountEdits`.
  - **Storage:** the usage header and bar, Mail by mailbox, Download mail from (all accounts, this device's), Free up space (Older Than on its own page; Inbox, Archive, Spam and Trash as checks: Sent is never removable, `REMOVABLE_BUCKETS`; Remove… confirmed by the system's alert, with its progress), and Clear AI data, confirmed.
- **The engine** is told the phone's language when a mailbox opens (`app.locale`).
- **Not built here, owed:** What matters' settings and "In your words" (Neon 2–4: their own plan); Separate Promotions and Social / Other (with those places in Mailboxes); error reports on the phone (§6); whether a phone's language should outrank a Mac's synced one in the engine's own words (Neon 5).

**Tests run** (Node 24.21.0): unit, `packages/client` `recipient-field`, `sync-window`, `storage-view`; `apps/mobile` `recipient-entry`, `account-edits`, `storage-job`, `settings`, `put-away`, `routes`, `app-config`; web `recipients`, `settings-values`; i18n `i18n` (the scan test's only failures are `apps/cloud/src/copy.ts` and `apps/site/src/blog/posts-batch-4.ts`, from before this branch). Typecheck: mobile (app and scripts), client (code and tests), web, i18n. Lint: oxlint on every touched path. Web e2e: `storage.spec.ts` and `recipients.spec.ts`, 5 passed. `pnpm --filter @terno/mobile workers` rebuilt after the locale changes.

**On the simulator (not driven here):** each new page in light and dark and at the largest text size; chips in the composer (typing with `,` and space, Backspace twice, tap and tap again, the × on a selected chip, a paste of a list, a wrong address in the danger ink, the folded summary), with VoiceOver's Remove and Edit actions; Storage's bar and a removal's progress; Language opening the system's Settings.

## Astra's review

1. **Picking a suggestion could drop another recipient** (P1). The field now tracks the input's selection: a paste is what replaced the selection (`insertedText`), not the net change in length, so a list pasted over longer text becomes chips; a picked suggestion replaces only the entry at the caret (`pickPerson`), committing what's before it and leaving what's after it typed, as the desktop's does.
2. **Editing an invalid chip made two addresses sendable** (P1). A chip opened for editing remembers its own entry (`FieldState.opened`): while the input holds its text unchanged, the draft keeps the quoted entry (`written`, used by `serialize` and every commit), so `"a@example.com, b@example.com"` stays one entry that isn't an address until the person changes it.
3. **A duplicate in To could expose a Bcc recipient** (P1). Every commit goes through one rule (`commitText`, against the draft's other fields): opening a chip commits what's typed by it (`tapChip` and the shared `edit` take `others`), and Send first commits what's still typed in every field with `commitFields` (To, Cc, then Bcc, each against the chips the others hold), so an address stays in the field where it was first committed and the rest is said as already there.
4. **Send accepted an address the chip marked invalid** (P1). A chip is its address as the draft writes it: `chip()` reads `canonicalAddress` (core's, the one `formatAddress` writes), so the chip, its VoiceOver name, the draft and Send's check see the same address; "already there" compares canonical addresses too.
5. **Clear AI data deleted more than it said** (P1). The confirmation now says it deletes the summaries, writing style and Ask conversations on the device and the AI answers shared with the other devices (once it's back online, if offline), in en and es (`mobile.storage.clearAiBody`; the desktop has no confirmation to reuse).
6. **Free up space could remove more than confirmed** (P2). `storageJob.confirmRemove` measures the chosen views and age when it asks, removes with the views and age as confirmed, and measures again once confirmed: if more conversations would go than it said, it asks again with the new amount.
7. **Leaving an untouched name field could undo a synced edit** (P2). `SavedField`'s states moved to `lib/saved-field`: only a field the person typed in saves, and typing back to the value saves nothing.
8. **An earlier save could hide or erase newer typing** (P2). Each save is numbered and only the latest one's answer counts; typing since keeps its text shown; a refused save keeps what was typed, unsaved, so leaving the field tries again.
9. **A late AI clear could cancel a new Ask question** (P2). Clear AI data (`clearAiData`) no longer resets Ask's conversation when it answers; the session's own `aiAskGone` handler lets go of what the backend deleted, when it's deleted.
10. **Android's Language row pointed at a setting the build didn't declare** (P2). A small config plugin (`apps/mobile/plugins/android-locales.js`, expo-localization isn't a dependency) writes `res/xml/locales_config.xml` and `android:localeConfig` from app.json's `en` and `es` (checked by `expo config --type introspect`); General offers Terno's own language page only where the system has one (`perAppLanguage`: iOS, Android 13 and later), and elsewhere the row only says Terno follows the phone's language (`mobile.language.noteSystem`).

**Tests run** (Node 24.21.0): unit `apps/mobile`, `packages/client`, web `recipients*`, core `address`, i18n `i18n`: 94 files, 712 passed. Typecheck: mobile (app and scripts), web, client (code and tests), i18n; core's only errors are `src/rpc/memory.test.ts`'s missing Node types, from before. Lint: oxlint on every touched path. Web e2e `recipients.spec.ts` (port 5391): 3 passed. `pnpm --filter @terno/mobile workers` and `reader` rebuilt.
