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
