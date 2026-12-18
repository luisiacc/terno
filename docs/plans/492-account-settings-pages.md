# 492 · A page for each account in Settings

## Request

> Each account now just has a lot of data and a lot of configurations. Whenever they click on an account in that setting, we make that entire UI there on the right only show that account and you're going to scroll to other accounts.
>
> Next to the account's title it shows that that account is being used. If you click there needs to be a back button or something. Actually no arrow: just make the accounts clickable and they can click there to go to all of the accounts.
>
> We say at the top which account is being built right now on that title or the account line. I think then we can separate the things that are inside the account, inside a cards group, so they're not all of them in the same card. That way with titles we can have a better organization and a better understanding.

## Today

Accounts expands several editors inside the list. Identity also contains sending providers and signatures. The sidebar opens a row by ID, Find expands a matching row (489), and Settings remembers expanded rows and scroll (246).

## Design

Make the selected account ID the page within Accounts. The overview keeps the account buttons, connection warnings, Add account and shared settings. Selecting one replaces the right pane with only its keyed editor. The fixed header keeps Accounts as a text button beside the selected account's identity. No arrow. Both this button and the Accounts tab return to the overview. Split the editor into titled Settings groups for identity, sending, signatures, mailbox, optional AI and connection management. Use existing controls and English and Spanish copy.

Open sidebar links and scoped search results directly at that account. Global results leave the editor. Keep search highlighting and keyboard focus on the target. Enter at the top, restore the list's place and focus on return, and reopen the last account and its scroll on a normal Settings reopen. Drop a removed account safely. Preserve Escape, inline editing, sign-in and removal.

## Tests and performance

Test navigation and scroll memory in isolation, then exercise the overview, keyboard, long identities, scoped Find, direct entry, account switching, removal and Send As in Playwright. Check light and dark images, accessibility, style coverage and UI ratings. Run targeted unit, type and lint checks. Mount one editor at most. Reuse the existing pane tracking and subscriptions. No new idle work or persistence.

## Out of scope

Mail delivery, authentication, storage, routing outside Settings and other settings editors.

## Revisions after the Codex review

- Treat settingsAccount as the live page. Initial focus reads the header, never consumes the ID. Activate the selected tab by click or keyboard to leave the page. Focusing the tab alone keeps it open.
- Record the overview's scroll separately from the editor. A direct link starts fresh. A normal reopen restores the selected ID only if still available. On return restore focus to the originating row, a surviving neighbour or Add account. Keep sign-in a sibling action.
- Set the search route atomically, cancel a pending seek on account changes and preserve category disclosures. Key the editor by ID. Check switching, saving on blur and validation errors as well as search focus.
- Name the pane with an h2 for the account and use SettingsGroup h3 headings. Keep email visible for duplicate names. Check narrow layouts, Close clearance, both languages, removal, and the related test and rating fixtures.

## Implementation and code review

The fixed header uses a text link, divider, color mark, name and address. The address gets room even beside a long name. One editor is mounted, with Identity, Mailbox, Signatures, Send mail as, AI and Connection groups as applicable. Shared settings stay in the overview. Scoped Find results enter the editor directly. Duplicate display names include the address in search results.

Both read-only reviews were run against the worktree. Reproduced and addressed the following issues.

- Restore the preceding overview offset after a mailbox disappears while Settings is closed. After removal in the editor, focus the next row, previous row or Add account. Use the same button for sign-in focus as for ordinary navigation.
- Keep failed, unfinished and pending field edits local to the Accounts tab and keyed by account. Never retain credentials. Serialize a reversal behind the earlier edit. A value changed back to the stored value follows incoming updates. The number field can restore unparsed text with its error.
- Find waits for recovery controls, gives way to a user interacting with the pane, and uses the header as a fallback for unavailable rows. Highlight the Send mail as action row. Keep the refresh error linked to its button and test recovery through completion.
- Replace the disclosure screenshots with the account buttons in both modes across the six browser styles. The palette contrast check caught a low-contrast primary link. The final link uses the secondary text treatment and a visible underline.

## UI rating

The Accounts set uses the existing fictional sending-provider seed with six views in each mode. The rating evidence is in /tmp/terno-scratch/accounts492.

- Round 1 at 8c0ad07367, all five rated styles. Codex overall scores were 7.5 for Atelier and Lumen, 7 for Graphite, macOS and Relief. Claude returned no reports due to its weekly usage limit. The gate failed with 75 scores below 9 and five missing reports.
- Revisions kept the address visible, moved Mailbox ahead of signatures and providers, distinguished a shared sync window from a custom one, clarified switch descriptions and made the labels clickable.
- Round 2 at 2033ecc98f was a narrower macOS check with Codex. Overall 7.5, UI 8, UX 7.5. The gate failed. Reviewers still found long sender sections cumbersome and inheritance and account navigation could be clearer. After that round, revisiting an account through the overview restores its scroll position within the current Accounts visit. Direct links still start at the top.

## Verification

- Lint and workspace type checking passed. Rebuilt the mobile worker bundle for the catalog changes.
- 176 targeted unit tests passed in 14 files. The separate repository translation scan still flags 208 existing entries in apps/site/src/copy/en.ts and es.ts. No changed Settings file appears in its violations.
- 90 Playwright checks passed. The main group ran 77 with the optional learned-address screenshots enabled, plus three for Spaces and AI preferences and ten for account navigation and sign-in across the five additional browser styles. These include contrast, axe, keyboard and minimum-size checks.
- Inspected light and dark captures of the list, editor, long identities and connection area, plus a Spanish editor. No changes to the mail transport or database. The UI rating requirement remains unmet as recorded above.
