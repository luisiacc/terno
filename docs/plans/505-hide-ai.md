# Plan 505: one switch that hides AI and Terno Pro's offers

## The request

The owner, 2026-12-20, asked whether there should be one switch that hides every AI entry and every Pro offer:

> yes add the switch, but they have to do it on settings, is off by default of course

So: a setting, off by default (nothing changes for anyone), found only in Settings. Nothing else in the app offers it, hints at it or has a key for it.

## What it means

With it on, Terno is a plain email client: nothing in it mentions AI or sells Pro, and no mail reaches a model. With it off again, everything is as it was: every other setting, key, category, follow-up and What matters row is kept, not cleared.

It isn't the per-feature switches (Ask, Summaries, Follow-ups, Reply answers) turned off together: those stay as the user left them, and a free install with all of them off still sees Ask's row, Pro's card and Settings → What matters.

## What exists

- **One gate for the UI** (plans 147, 380): `packages/client/src/ai-offer.ts`. Every selector (`summariesOffered`, `draftingOffered`, `askOffered`, `followupsOffered`, `repliesOffered`, `aiFeaturesOffered`, `categoryNoteOffered`, `fileAskOffered`, `todayOffered`) starts at `aiAllowed`, on both clients.
- **One rule for what can run**: `routeFor` (`packages/core/src/ai-routing.ts`); `aiCanRun`, `aiReady` and `aiFeaturesAvailable` read it. A few places ask it alone (the palette, "Create with AI" in Rules, Settings' sections and search).
- **One door to a model**: `AiService.forTask`, with the backend's `aiAllowed` (`settings.ts`) as the workers' own check. Terno AI (`managedTask`) passes before that check.
- **One rule for Pro's offer**: `proOfferEligible` (core), read by `offerEligible` (desktop) and `appleOfferView` (phone); the backend checks it for a checkout.
- **The way a switch like this reaches the workers**: Dev mode's switch (`devAiChanged` and the block beside it in `SettingsCommands.reacted`): what's in flight is aborted, each worker hears of it, and catches up when it's on again.

It fits: two gates and one door take it. No refactor is needed.

## Design

### The setting

`hideAi: boolean`, false by default, in the general settings (`DEFAULT_SETTINGS`), exported and imported, and synced between the account's devices like the other AI switches: someone who doesn't want AI doesn't want it on the phone either. At a device's first join, "hidden" on either side wins (plan 348's rule: privacy only tightens).

### The gates

1. `readSettings` says it to the AI's own rule: `ai.hidden` (derived, like `ai.managed`, never stored), and `routeFor` answers null for it. So `aiCanRun`, `aiReady` and `aiFeaturesAvailable` are false in the backend and both clients, whatever is set up, Terno AI included.
2. `aiAllowed`, the client's and the backend's, is false. This one is needed too: Follow-ups, Reply answers and dated rows stay readable without a provider, so they don't ask `routeFor`.
3. `AiService.forTask` refuses first, before Terno AI's branch and for `filter` too: whatever asks, no mail leaves. Testing a key and listing models are left: only rows that aren't there ask for them, on a click.
4. `offerEligible` (desktop) and the phone's offer views are false. The core rule and the backend's checkout stay as they are: a purchase already open can still be finished from My Account.

`SettingsCommands.reacted` treats a change of `hideAi` as Dev mode's: the same block. Every window hears it (`TOLD`).

### Desktop

What the gates already take away: Ask's row and ⇧⌘K, What matters, Follow-ups, People, summaries, Reply ready, the composer's AI and ⌘J, "Tell AI what goes here…", "Create with AI", the palette's rows, Settings → What matters, an account's AI rows, the sidebar's Pro card, Pro's offer in My Account and its dialog. The first screen is the Inbox (`leadScreen`).

What needs its own line:
- **Ask's way in** (`askWayIn`): never My Account for a purchase under way, so the row is gone and the key does nothing.
- **The subscriber's upgrade card** in the sidebar, and the upgrade in My Account.
- **Settings → AI** stays: it's the way back. It shows only the switch, and for a subscriber the line that Pro is still billed, with the way to My Account.
- **My Account**: the plan's row, Manage, Sign in, Restore and Sign out stay (someone may be paying). The free plan's line drops its sentence on AI; Pro's says AI is hidden in place of "Terno AI is on", and the card asking for Terno AI's yes isn't there. "Share AI work between devices" goes.
- **Settings → Categories**: "Ask AI for help" goes. Smart categorization is Terno's own on-device engine, not a model: it stays.
- **Settings → Accounts**: an account's AI group goes.
- **Settings → Agents** stays as it is. Those are the user's own apps reading mail, not Terno's AI, and access is on by default: hiding the section would hide a security control while the access goes on.
- **Settings' search** finds nothing that isn't there; it finds the switch by "no AI", "disable AI", "ads", "upsell".
- **The setup**: Pro's and What matters' steps are left out if the setting is already on.
- Settings → Storage's "Clear AI…" stays: it deletes, and someone hiding AI may want it.

### Phone

- The What matters and Ask tabs go. One tab is no choice, so the bar goes with them, and Mail is the app.
- Settings → AI: as the desktop's, the switch alone. My Account keeps the plan, its management and signing in; the Free row opens nothing, and the sample mail's Pro row goes. Settings → Categories loses "Ask AI for help".
- The setup's Pro step is skipped.
- A notification or link to What matters opened late goes to Mail.
- The sample mail has its own settings, as for everything else.

### The row

First in Settings → AI, in a group of its own, so it doesn't move when it's turned on:

> **Hide AI and Pro offers**
> Takes AI and offers for Terno Pro out of the app, and AI reads none of your mail. What you've set up is kept.

For a subscriber, while on: "Your Terno Pro subscription continues. Manage it in My Account."

## Tests

- core: `routeFor` is null when hidden, on keys, a local server and Terno AI.
- client: every selector is false when hidden, on a full Pro install; the same install not hidden is unchanged.
- backend: on by patch, `forTask` refuses every job under Terno AI and on a key, and a task in flight is aborted; off again, the same settings and keys are there and it runs; every window hears it; export and import carry it; a join keeps "hidden" from either side.
- web unit: `askWayIn` with a purchase under way; Settings' search; AI tab for free and Pro; My Account.
- phone unit: the tabs, the Ask gate, My Account, Settings → AI, `offersPro`.
- e2e, one scenario: on the demo with AI, turn it on in Settings; no "AI", "Ask" or "Pro" is left in the sidebar, reader, composer, palette and Settings but the AI section; the keys do nothing; turn it off and all is back.
- Screenshots of Settings → AI (off, on), the sidebar and My Account, light and dark, and the phone's Mail without its bar.

## Performance

One boolean read where settings are already read. No timer, query or migration.

## Out of scope

- The website, the App Store page and release notes.
- What agents see through MCP (the user's own agent, with its own switch): What matters reads as off there, as on a free install.
- Deleting what AI already made (Storage has it).

## Revisions after the Codex review

Codex (12 points) found the shared gates right but not enough. What changed:

1. **Features read as off, not only unavailable.** `readSettings` overlays more than `ai.hidden`: while hidden, each AI switch reads as off (summaries, follow-ups, dated, reply answers, Ask, "Ask AI for help", What matters' row, notice and digest). The stored values aren't touched, as Dev mode's keys never touch the saved ones (`withDevAi`), and exports and sync read the stored ones. So every worker takes the path it already has for its own switch: Follow-ups stops its timers and notices and keeps its rows, nothing new is marked, and queues are dropped. Mail that comes to an account the AI already reads isn't caught up on when it's shown again. An account it has never read (one added while AI was hidden) gets the first check any new account gets.
2. **The door closes at once.** `forTask` takes the cancel signal before it reads the setting and looks again after, so a request begun as the switch is turned on ends with the rest.
3. **Import.** A backup made with AI hidden hides it; one made without it (every backup says `false`) never shows it again. The import tells the workers and the windows.
4. **First join.** The rule was for switches that are objects; it takes this one too. "Use this Mac's settings instead" still puts back what this Mac had, this one included: the person asked for exactly that.
5. **A note for the AI is never sent by accident.** Send asks first because the AI is there; hiding it would drop the question for a draft already holding a note. Drafts open when the switch is turned on keep the question (without Generate), and AI work open on a draft is put away with the draft's text as it is.
6. **Ask open in the palette** (only another device can hide AI then) closes.
7. **Pro's dialog and its welcome** aren't shown while hidden. The welcome waits, not acknowledged.
8. **Phone: Restore Purchases** lived on the offer's page only. While hidden it's a row in My Account.
9. **Phone: Show Setup Again** isn't in Settings while hidden: those pages are What matters, Ask and Pro. (The desktop's is a developer's preview: left.)
10. **What's said of a filing.** A category the AI chose earlier stays; its reason in the AI's words isn't shown.
11. **Smaller**: the shortcuts sheet leaves out People when it can't open; the palette leaves out Settings → AI; the phone's Swipes drops its lines on "What matters"; Devices' note drops AI; the one-time notice on "Ask AI for help" isn't used up while its row isn't there.

Kept as they are, on purpose: Settings → AI and its icon (the way back), Storage's "AI data", and "No AI, no network" under Smart categorization, which is what this person wants to read.

## What the code review changed

Codex (10 findings on the code). Nine are fixed, each with a test; one is a decision.

1. **A note for the AI could still be mailed, desktop.** Another device's hide arrives as two events, the AI's settings and then all of them; the drafts were looked at on the second, when drafting already read as gone. `aiHidden` is now true from either half, so the first event does the work.
2. **The same on the phone**, for a note typed and never written from. The composer's `AiWrite` remembers that the AI was there (`offered`), and `isNote` reads the body itself from then on.
3. **An account added while hidden has its older mail read when AI is shown again.** Kept: that's what every new account gets once AI is on, the person has just asked for AI, and skipping it would leave that account's What matters empty with no way to fill it. Item 1 above says it exactly now.
4. **An open writing-style edit was lost** when another device hid AI. The page stays until it's left; its Back asks about unsaved changes as always.
5. **The phone's Pro pages opened by a link.** Settings' closes, the setup's step gives way to Add your mail, and Show Setup Again opens Settings. A purchase that's running is never interrupted.
6. **A notice already on its way.** Follow-ups' and What matters' notices look again just before they're said, and don't use up their one time.
7. **Leaving Review for a list that isn't offered any more** (What matters, People, Follow-ups) goes to the Inbox. The rule is Back's own (`featureOffered`, `lib/place.ts`).
8. **Dialogs open at that moment.** A category's note closes, or stays without "Connect AI" when something is typed; a rule's preview loses Try again and Check more, and keeps Skip. A category's menu doesn't offer its saved note while hidden.
9. **Phone: Restore Purchases with sales closed.** Its row is there wherever the App Store is.
10. **The join test** now has the account say "shown" outright, against a device that joins hidden.

Checked on a simulator, a Release build on the sample mail, light and dark: hidden with What matters open, the app is on Mail with no bar and stays so after a relaunch; the links to Pro and the setup land in My Account and Settings; shown again, the tabs and each feature's switch are back as they were. Not checked there: Restore Purchases, which the sample mail doesn't have (unit tests only).
