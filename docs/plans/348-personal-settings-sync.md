# Plan 348: your settings and choices on every device

- **Status:** proposed, draft 4 (after Fable 5.2's and Gemini 4 Neon's second- to fourth-pass reviews; the last section lists what changed). Nothing is built. **Pro only.** Built on plan 320's substrate (the object, pairing, keys and the records layer of plan 320 §5), first of its clients: before plan 321 and before plan 320's call cache. Supersedes plan 50's settings sync.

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
2. **Settings about the person sync; settings about the machine don't.** Anything that reaches the internet by its own setting stays each device's own choice, so a sync never turns on a network use on a device where the person didn't. **The AI switches are the exception, and only tighten at the first join:** they're the person's choice about their mail (under Pro, AI is on by default, plan 211), so a change syncs both ways once a device has joined; at the first join, an explicit "off" on either side wins and is pushed (import's rule that privacy only tightens), and the person can turn it back on.
3. **On first joining, a device takes the account's values** for anything the account already has, and contributes what it has that the account doesn't.
4. **The AI isn't asked again for what another device already compiled:** the words travel with their compiled rules.

## Design

### 1. What syncs

| Record | Stable key | Value | Notes |
|---|---|---|---|
| `theme` | the custom theme's id | one custom theme, or deleted | per theme (Gemini: the 16 KB list as one value didn't fit a record and lost concurrent edits) |
| `set` | the setting's name | one general setting: appearance (theme, design, light and dark themes, palettes, fonts, density, layout, preview lines, motion, how designed mail looks), language, first screen, the Inbox's counts, send sound, tips, single-key shortcuts, Undo send and its seconds, the follow-up nudge, each AI feature's switch **with the moment it went on** (summaries, follow-ups and dated carry `enabledAt`), Ask, Reply ready and What matters, categorization's two (Ask AI for help, Auto-file), Spaces and their switch (each space's accounts by address) | |
| `acct` | account address, field | `displayName`, `color`, `senderName`, `signatureNew`, `signatureReply` (plan 351's defaults, below), `separateTabs`, `followups`, `ai`, `feed`, `unified`, and the account's writing preferences (instructions, Reply ready) | |
| `senderVis` | sender key | muted (with its name), always shown, or neither, and when it was last unmuted (so mail from before an unmute stays unread everywhere, as `unmutedAt` does on one device) | one record, because showing a sender unmutes them and muting unshows them (`packages/db/src/shown-senders.ts:30-31`, `packages/db/src/dated.ts:186`): two records could each undo the other in the wrong order (Gemini) |
| `mute` | kind key | muted or not (a whole kind of item) | |
| `mutePair` | sender, kind | muted or unmuted | |
| `person` | sender key | counts as a person, not a person, or no rule | |
| `notNewsletter` | sender key | on or off | |
| `offerDismissed` | the offer's key | dismissed | |
| `words` | — | the text, its compiled rules and its revision | |
| `favFolders` | account address and provider kind | that account's favourite folders and views (`{ folder, view }`, `packages/backend/src/settings.ts:410`), by folder key | per account (Gemini: folder keys are the provider's, `Label_42` on Gmail, `Archive/2026` on IMAP, and one list let a Mac without an account wipe its favourites on edit, `packages/backend/src/settings.ts:420`) |
| `writingPrefs` | — | the writing preferences that aren't per account (those are `acct` fields: the stored object keys them by local account id, `packages/core/src/writing/contract.ts:33-37`) | |
| `snippet` | its UUID | the snippet, or deleted | |
| `signature` | its id | one of plan 351's signatures, or deleted | after plan 351, below |
| `sigImage` | picture hash, part | a part of a signature's picture | after plan 351, below; ungated |
| `needsYou` | account token, message key | done, later until a time, removed (plan 216), or cleared | |
| `pin` | thread (plan 320 §5.2a) | pinned or not | |
| `reminder` | thread | due at a time and its kind, or cleared | |

- **Message and thread records** (`needsYou`, `pin`, `reminder`) carry the account's `holds` token in clear and use the substrate's thread and message identity (plan 320 §5.2a); a device that doesn't hold the account never pulls them.
- **A switch's `enabledAt` travels with it** and is applied as it is (Fable: the settings command stamps `enabledAt` with its own `now` when a patch turns summaries, follow-ups or dated reads on, `packages/backend/src/settings.ts:713, 720, 726`; a device pulling the switch days later would never read the mail in between, and the devices would disagree). The remote mode writes the value whole.
- **Spaces name accounts portably** (they hold local account ids, `packages/core/src/spaces.ts:56`): by address. A device keeps a local shadow of the addresses it doesn't hold, so editing a space here never drops an account another device has in it (`editSpaces` strips ids it doesn't know, `packages/backend/src/handlers.ts:1685`); a space naming an account this device doesn't hold shows the ones it has.
- **Removing a mail account from one device changes nothing elsewhere:** its clean-ups (favourite folders, Spaces) run locally only, as plan 321 §6 says, and Spaces keep the address in their local shadow.
- **Remote mutes skip the "you've written to them" check** (`DatedMutes.mute` refuses a sender you've written to, `packages/backend/src/dated-mutes.ts:98`): that check guards a person's own click; a mute made on another device is already the person's choice, and a device with more sent mail would otherwise refuse it forever (Gemini).
- **Within a pulled page, clears and deletions apply before additions,** so a full local list (200 mutes, 100 pins) never refuses a swap that came in one page.
- **Applying in order:** within a pull, custom themes apply before the theme choices that name them; a choice naming a theme that hasn't arrived is kept and falls back on read, as a deleted theme in use does today (the settings command would refuse it, `packages/backend/src/settings.ts:754-758`).
- **Each `acct` field is per account,** keyed by the account's address alone (so one mailbox through Gmail here and IMAP there shares its signature); a device that doesn't hold the account keeps them for prompts (plan 320 §4.6: the own-address set) and applies them when it adds the account.
- **An unmute is a value, not a deletion,** so a device that missed the mute and the unmute still ends unmuted with the right time.
- **The words' rules travel compiled.** A device applies them as they are. **Only a device with a newer compiler version** (`PREFERENCES_COMPILER_VERSION`, `packages/backend/src/preferences.ts:232`) compiles again and pushes; one with an older version applies them if it can read them, or compiles for itself and never pushes (Fable: "recompile if the version differs" made two Macs on different versions recompile each other's rules, one model call each, on every pull).

### 2. What stays on each device

- **The machine:** window size and place, the dock badge, contact photos (macOS permission), agents (plan 183's configuration is per machine), Dev mode, notifications.
- **Storage:** how many days of mail it downloads (general and per account). Export carries the general one (`packages/backend/src/import.ts:27`) and sync doesn't, on purpose: a new Mac imported from an export is set up like the old one, while a phone syncing alongside may keep less.
- **Network uses with their own setting** (AGENTS.md's privacy rule): remote images, website icons, error reports, updates. A device never starts loading remote content or reporting errors because another device does.
- **Learned, not chosen:** voice profiles (until plan 320's Reply ready revisit), the categorizer's model, facts, read floors, notified marks.

### 3. Applying, and the first join

- **Through the same commands the UI uses** (settings update with its validation, account update, mute, show, person rule, snippet save, pin, reminder), in plan 320 §5.3's remote mode. A value that fails today's validation is ignored and logged by kind only; a setting name this version doesn't know is kept and passed on untouched, so an older device never erases a newer device's setting.
- **The first join** follows plan 320 §5.4: the device waits for the account to be seeded, pulls everything, then for each value **the account's wins** if it has one, and the device's value is pushed if it doesn't, only where it differs from the default (plan 320 §5.4: the stored settings row isn't partial, so "explicit" means "not the default"). Per-sender choices and snippets are unions; a conflict on one sender takes the newest by when it was set (each local row's `created_at` seeds its clock). Once, after the first pull, the device says: "This Mac now uses the settings from your other devices." with **Use this Mac's settings instead** (30 days), which restores its snapshot and pushes it.
- **A theme or language changing under the person** happens only when they change it on another device; the window applies it at once, like a change made here.

### 4. When it runs

As plan 321: under Pro, paired, with "Sync settings, categories and filters" on. Pro lapsing: each device keeps what it has. Pulls as plan 320 §4.5 (start, wake, the window to the front, and when mail arrives).

### 5. Bounds

The app's own limits, so a synced set always fits locally (Gemini): ≤ 200 mutes and ≤ 200 sender-and-kind mutes (`DATED_MUTES_MAX`, `DATED_MUTE_PAIRS_MAX`), ≤ 500 always-shown senders and ≤ 500 person rules (`SHOWN_SENDERS_MAX`, `PERSON_RULES_MAX`), ≤ 200 snippets in ≤ 1 MB (`SNIPPETS_MAX`, `SNIPPETS_BYTES_MAX`), ≤ 100 pins (`PINS_MAX`), ≤ 50 favourite folders across all accounts (`FAVORITES_MAX`, `packages/backend/src/settings.ts:422`), ≤ 1,000 reminders (`REMINDERS_MAX`), each record ≤ 128 KB (plan 320 §3.3; a snippet reaches 54 KB in characters, more in bytes). Per account: ≤ 300 setting records; `needsYou` 120 days after its last write; an unpinned pin or cleared reminder 120 days. **When a first-join union would pass a limit** (a count or the snippets' bytes), the newest choices are kept, and the note says how many older ones weren't ("200 mutes is the most Terno keeps; the 12 oldest from this Mac weren't added.").

### 6. Copy (en and es together)

The Devices group's switch "Sync settings, categories and filters", and under it "Your settings, choices, categories and filters stay the same on all your devices. Window size, downloads and network settings stay per device." The first-join note of §3.

### 7. Tests

- **Each record kind, both stores:** set on one device, arrives and applies through the UI's command on the other; newest wins on a conflict; a deletion (a snippet) and a clear (a reminder, a person rule) arrive as values.
- **Per device:** a device-only setting changed on one device doesn't change the other; remote images "always" on one device leaves the other's "ask".
- **Unknown and invalid:** a setting this version doesn't know is kept and passed on; an invalid value is ignored and nothing else in the batch is lost.
- **First join:** it waits for `seeded`; the account's values win; the device's explicit extras are pushed and its defaults never are; mutes merge as a union; the note shows once; "Use this Mac's settings instead" restores and pushes the snapshot.
- **Switch floors:** summaries turned on at 10:00 on one device and pulled the next day on another: both read mail from 10:00 on.
- **Spaces:** a space naming an account one device lacks shows the rest there and the whole space where the account is.
- **Mutes:** muted on one device, unmuted on another later; mail from before the unmute stays unread on both; shown on one and muted on the other, in either arrival order, ends as the newest choice on both.
- **Themes:** a custom theme and the choice naming it arriving in either order; a theme deleted on one device.
- **Limits:** a first-join union past a limit keeps the newest and says how many weren't added.
- **Words:** compiled on one device, applied on the other with no AI call (counted); a rule-version difference recompiles once.
- **Accounts:** an `acct` field for an account this device doesn't hold is kept, used for the own-address set, applied when the account is added.
- **Needs you, pins, reminders:** on IMAP threads formed differently (plan 320 §5.2a's folding).
- **E2E (`apps/web/e2e`, desktop design):** a theme and a mute changed on one profile show on the other; axe-clean in light and dark.

### 8. Order of work

After plan 320's substrate: the account-wide record kinds and their remote-mode commands; the first join; copy; the two-profile staging run. **Pins, reminders and Needs you** (thread and message records) ship with plan 321, which brings the thread and message identity they need (plan 320 §5.2a).

## Out of scope

Syncing voice profiles; anything about the machine (§2); a phone's own layout settings (when a phone app exists, its look may want its own records).

## Revisions after the second-opinion round (draft 1 → draft 2)

Fable 5.2's second pass:

1. **The first join could overwrite the customised Mac** (whichever Mac started the pairing seeded the account) and could run while the first upload was still paging: it waits for `seeded`, pushes only explicit values, and keeps a snapshot with "Use this Mac's settings instead" (§3; plan 320 §5.4).
2. **Switches carry their `enabledAt`**, applied whole; **Spaces name accounts portably**; the sync window's export-but-not-sync difference is on purpose (§1, §2).
3. **Pins and reminders need thread identity before plan 321:** it moved into the substrate (plan 320 §5.2a).

Gemini 4 Neon's second pass:

4. **Show and mute undo each other in the app,** so two records could converge wrong: one `senderVis` record per sender.
5. **Writing preferences and Spaces hold local account ids:** writing preferences per account move into `acct`; Spaces by address (draft 2).
6. **Needs you's third state** (`removed`, plan 216) travels.
7. **Custom themes** are one record each and apply before the choices that name them.
8. **Limits match the app's** (200 mutes and snippets, 500 shown and person rules), and a first-join union past one keeps the newest and says so.
9. **Account settings key by address alone,** so one mailbox connected two ways shares them.

Fable 5.2's third pass:

10. **Words recompiled in a loop across compiler versions:** only a newer version recompiles and pushes.
11. **The AI switches** are named as the exception to "network uses stay per device", and only tighten at the first join.
12. **Pins, reminders and Needs you ship with plan 321,** so the first release needs no thread identity.

Gemini 4 Neon's third pass:

13. **Remote mutes were refused** on a device with more sent mail: the remote mode skips that click-time check.
14. **The real limits** (100 pins, 1,000 reminders, 200 sender-and-kind mutes, 1 MB of snippets), and clears before additions within a page.
15. **Favourite folders per account** (folder keys are the provider's), and Spaces by address with a local shadow of accounts this device doesn't hold.

Gemini 4 Neon's fourth pass:

16. **"Explicit" values** are those that differ from the defaults (the stored settings row isn't partial).
17. **Favourite folders** carry their views and share the app's 50 across accounts.
18. **Removing an account** on one device pushes none of its clean-ups.

## Revisions after the code review (Gemini 4 Neon and Codex Astra)

Reviewed at 7718dba96; each fix has a regression test that fails without it (engine and Devices tests, two real backends in `personal.test.ts` and `choices.test.ts`, the real Worker in `apps/cloud/test/share-settings.test.ts`).

- **A1 / G4** (fixed): writing permissions only tighten at a first join, field by field: `writingPrefs` has its own join (drafting and "learn from sent mail"), and an account's `writing` field keeps this Mac's off on `useSentMail` and `prepareReplies` (its general off too, over the account's explicit on). The tightened value is applied in place of the account's, so the voice learner never hears an "on", and pushed.
- **A2** (fixed): a new epoch or a first pairing with syncing off sends this Mac's name alone (`RecordsEngine.sendOnly`): nothing else of the outbox goes up under the new epoch.
- **A3 / G5** (fixed): What matters' morning notice (`today.notify`) is a notification, so it's each Mac's own: the `today` record leaves it out and a pulled one merges onto this Mac's. **Decided:** the digest is an AI job under the same AI switches, off by default like Reply ready, so it syncs both ways once joined, and at a first join the account's value wins over a default off (there's no explicit off to tell, §2). A digest turned on elsewhere runs here only under this Mac's own AI and What matters switches.
- **A4 / G3** (fixed): a restore first clears what the account added that this Mac didn't have (an adapter's `cleared`: a theme, a snippet, a choice, the words, an account's writing preferences), here and for the account, then puts every snapshot value back whole (`replace`, no stale fields), in the family's order. A value it can't put back isn't pushed, and the snapshot stays until every value is back.
- **A5** (fixed): one rule for every capped collection (`sync/kinds/bounded.ts`): from the account's winning records (and what this Mac has that no record names yet), keep the newest by the value's own time (or its clock), ties by key, within the app's limit. Each collection's `settle` runs after a pull touches it, at the end of a first join and after a restore. Members that aren't kept stay in the mirror, are taken off here without a push, and come back when room is made. A record this build can't read is passed over, so this Mac's own copy stays.
- **A6 / G2** (fixed): a theme past the 20 or the 16 KB is refused as an invalid record, never a storage failure, and waits in the mirror for the settle. Themes have their own join: the account's are kept, this Mac's go up while they fit beside them, and the note counts the rest (`devices.notAdded.theme`, en and es).
- **A7 / G8** (fixed): the engine-wide `applying` gate is gone. A remote apply asks for no change (remote mode), so the person's save of the very record being applied is recorded, kept over it, and pushed.
- **A8** (fixed): a change made while no engine runs (the opener's seed under way) is noted by Devices with its time (`unrecorded`, newest per record, at most 2,000) and sent when the engine runs, before its first pull, stamped at the time it was made.
- **A9** (fixed): a first join stopped midway (syncing turned off) applies and keeps nothing more. Its mark and snapshot stay, so it resumes when syncing runs again.
- **A10 / G9** (fixed): while a family waits for a new epoch's mark, a record of this epoch that's behind an older epoch's row is kept aside (`stash:`). A fresh join puts these in the rows' place (`SyncMirrorWrite.replace`, both stores). A mirror seed drops them, because the newer clock stays and what the server lacks goes up again. Rejoining drops the families' pushes queued in the last epoch, and the reconcile waits until every family knows how it joins.
- **A11** (fixed): the same notes cover a Pro lapse, and any stop while syncing is on here: noted while no engine runs, sent when Pro is back, at their own times, so a newer change made elsewhere still wins. With syncing turned off here nothing is noted, because turning it on again starts a first join.
- **A12** (fixed): a mail account added after pairing takes the account's fields where they exist and gives its own where the account set none (its name, its color), so two Macs connecting one address end with one name.
- **A13** (fixed): every adapter turns a value that doesn't read, or a command's refusal (`SettingsError`, `BAD_REQUEST`), into `InvalidRecord` (`refusedAsInvalid`). The words are checked at the adapter, so a malformed `words` record no longer stalls the pull.
- **A14** (fixed): a folder renamed or deleted here records its favourites through the recorder (`followFavoriteFolders` takes the `SyncedWrite`). The sync pass's following of another app's changes, and a removed account's clean-up, stay local.
- **A15** (fixed): Start over's confirm opens only over a list read just now (`devices.list`). A refusal says why under the group, or asks for the code and reads again (a non-member's "not one" answer asks for the code).
- **G1** (fixed): `writeSyncChange` queues no push for a record whose mirror write lost, inside the same transaction in both stores (`wonPushes`). `commit()`'s post-hoc ack is gone, so a newer unsent edit is never taken out of the outbox.
- **G6** (fixed): favourites settle across all accounts: newest list first (by its record's clock), each list's last-added first, the 50 the same on every device whatever accounts it holds. A pulled list is written for several accounts at once.
- **G7** (fixed): the choices' first join keeps each list by the one rule, this Mac's newer winners included, so it never passes the limit, and the account's list members settle after the join.
- **G10** (fixed): a remote not-newsletter keeps the time it was set (never ahead of now). The list's oldest go first, ties to the later address, as the settle does.
- **G11** (fixed): a join's mark names it, and its values in the snapshot carry the mark. `FirstJoinContext.own` gives a resumed join this Mac's values as they were, so the merge and its counts come out the same.
- **G12** (fixed): `accountAdded` answers the account as it is after, and the handlers answer and start that.
- **G13** (fixed): the window asks for the code again when the step-up has run out (`stepUpUntil` is already on the server's clock as the window reads it).
- **G14** (fixed): `set` and `theme` hold a slice's values and write them in one settings write when the engine flushes (`KindAdapter.flush`: after each slice, a first join, a restore and an added account). The windows hear one `settings` event once a pull's writes settle (30 ms).
- **X1** (fixed): the engine's perf gate times a 1,000-record pull with `watchLoop`.

Rejected: none. One limit is kept on purpose: a change made in the moment between Devices' check and an engine starting (the app's first moments) isn't noted. The seed and the first join already cover what this Mac has then.

Known flake, not from this series: `choices.test.ts`'s check that no server record matches `/ana|shop|Bob|Weekly|promo/i` can match random base64 ids (seen once: `…PwKANA…`).

## After plan 351 (signatures)

Plan 351 replaced the account's plain-text `signature` with one list of rich signatures for every account (settings key `signatures`), their pictures content-addressed apart (`signature-images`, ≤ 256 KB each, 4 MB in all) and each account's defaults (`signatureNew`, `signatureReply`). They sync as snippets do, through the same code:

- **The list:** `settings-list.ts` (plan 351's shared list) takes the recorder on its writes and applies another device's items through `writeSynced`; `sync/kinds/lists.ts` is snippets' former kind made generic (one record per item, tombstones, the bounded newest-first rule, the union at a first join). `signature` records are the second user, within 50 signatures and 1 MB.
- **Defaults** are `acct` fields by address, replacing the old `signature` field (no users yet, so no shim). A default naming a signature that hasn't arrived is kept and resolves to none until it does (`accounts.update`'s check is the person's own, skipped in remote mode). The first signature becoming every account's default, a deletion clearing the defaults that named it, and an import's defaults are the person's changes and are recorded; another device's signatures, applied here, never touch the defaults (theirs come as their own records). The one-time move of an old plain-text signature (plan 351 §2.3) is this Mac's own and records nothing.
- **Pictures travel, in parts.** A signature's logo missing on the other Mac would show broken and stop its Send (`signatures.attach` refuses a missing picture), so leaving them local wasn't an option. A picture's base64 passes a record's 128 KB, so each goes as up to four `sigImage` records keyed `<hash>.<i>` (64 KB of bytes each). They're written with the save of a signature that names a picture the account doesn't hold yet (never again on each autosave), and put together on the other Mac only when every part has come and the bytes match the hash and a picture's type (a forged or partial set is never kept). Being immutable, they're **ungated**: no first-join decision (the union, uploaded once in background slices), and outside the settings family's seed push (4 MB of pictures would crowd its 8 MB). A picture goes off the account only when the person's own picture store drops it (full, and nothing names it); a deletion pulled here takes nothing off this Mac's store, which keeps its own rule.
- **Known edge:** a picture dropped on one Mac while another, not yet pulled, saves a signature naming it stays off the account; that Mac still has it and sends with it, and a third device shows that signature without the picture.
- **Tests:** two real backends (`personal.test.ts`: a signature with a 150 KB picture arrives whole in three parts, a second save sends no picture, a deletion clears the defaults on both and leaves the picture, a forged picture is never kept; the account-settings test on the defaults) and `sync/kinds/signatures.test.ts` (the largest picture's four parts; a dropped picture's tombstones).
