# Plan 380: AI and Pro on the phone (plan 370, Stage 4)

## The request

From plan 370 (owner, 2026-12-10): "we need to build all our current features there … have into account the work done to not repeat AI calls on multiple devices linked to the same pro account … the pro features need to be there as well." Owner, 2026-12-11: "continue your work until all plans related to the phone app are fully implemented."

This plan is Stage 4 without the purchase. Buying Pro through Apple and Google is plan 372.

## What exists

- **The engine already does the AI.** The phone runs `BackendCore` in-process (plan 376), and it holds all the AI jobs: summaries, reply answers, What matters, follow-ups, categorizing, Ask, writing. They run when a provider can: under Pro, Terno AI through the relay. The demo mailbox has the offline demo model (`demoAi`).
- **Pro is off on the phone.** The phone engine is never given `cloudUrl`, `entitlementKeys` or `deviceName` (`apps/mobile/src/host/engine.ts`). So Pro, Devices and Terno AI are all switched off: there's no server to sign in to.
- **Shared AI work is already on.** Plan 320's call keys and the account's Durable Object come with the engine as soon as the phone joins the account's devices. The phone builds the same bytes as the desktop, which is plan 376's vectors, so a job one device answered isn't asked again. This is the owner's "work done once": it needs the phone signed in and joined, nothing more.
- **The screens:** the phone shows the What matters feed (plan 375), People, the reader, the composer and Search. Nothing else of AI is on screen.
- **The desktop's logic:**
  - The gates live in `apps/web/src/lib/ai.ts:143–175` (`summariesOffered`, `repliesOffered`, `askOffered`, `draftingOffered`, `followupsOffered` …). They're pure over `{ devAi, settings, accounts }`.
  - Every other web file reaches the `client` singleton and zustand stores, so it's reused as RPC shapes and rules, not as files.
  - The desktop's Write (`ai-draft.ts`) is bound to ProseMirror. The phone writes plain text, so it uses only `ai.compose`'s plain-text answer.
- **Designs** (`docs/design/mobile/screens/`):
  - 04, the reader: a summary card with "Write a reply that says…" and its pills;
  - 06 and 07, Search and Ask;
  - 12, Welcome: "Already have Terno Pro? Sign in";
  - 13, My Account and Devices;
  - 14, the Write sheet;
  - 16, To sort.

## Design

### 1. Pro's server on the phone (`host/connect.ts`)

- **The cloud.** `app.json`'s `extra.cloud` carries production's address and public keys in the desktop's baked shape, `{ cloudUrl: "https://cloud.terno.app", entitlementKeys: [...] }`, read through the desktop's own `bakedCloud` (an HTTPS origin and at least one well-formed key, else none). The keys are a copy of `apps/cloud/production-public-key.json`, and a test fails when the two differ. They're public keys; nothing secret ships.
- **Only your mailbox reaches the server.** The sample mail gets no cloud, as the desktop's demo gets none (`chooseCloud`). A staging build is a later need: it would carry its own `extra.cloud`.
- **`deviceName`** is the model's name (`expo-device`'s `modelName`: "iPhone 16 Pro"). iOS gives the user-assigned name only with a special entitlement.
- **`AbortSignal.timeout`.** The cloud client uses it (`cloud/client.ts:95`). React Native 0.88 has it, with `AbortSignal.any`, so nothing is polyfilled.
- **The engine's options** gain `cloud?: CloudSetup` and `deviceName`, passed straight to `BackendCore`.

### 2. One gate for every host (`@terno/client/ai-offer`)

`aiAllowed` and the per-feature `…Offered` rules move from `apps/web/src/lib/ai.ts` to `packages/client/src/ai-offer.ts`, with their tests; the web re-exports them. The phone reads `settings`, `accounts` and `devAi` from boot. A screen shows an AI part only when its rule says so: the same rule as the desktop, and the backend's mirror (`settings.ts:613`) still enforces it.

### 3. Signing in to Pro, My Account, Devices (designs 12 and 13)

- **Signing in needs an account first.** The backend sends Pro's code only once the phone has an owner (`errors.cloud.needsOwner`), as on the desktop. So Welcome doesn't offer it; once a mail account is connected, Pro is found by itself from that account where the server knows its address (plan 320's ID token, once the phone's client is an accepted audience: For the owner), and otherwise My Account's "Sign in to Terno Pro" sends the code.
- **The code sheet** follows the desktop's `ProConfirm`:
  - Your email, then `plan.sendCode`.
  - A 6-digit field (`plan.verifyCode`). It also takes another device's 8-digit code (`plan.deviceCode`), and iOS's one-time-code autofill offers the code from Mail.
  - `plan.watchCode`'s `proCode` event fills it when the code arrives in a mailbox this phone holds.
- **Settings' me card** shows "Terno Pro" with the plan when signed in, else "Sign in to Terno Pro". It opens My Account (design 13):
  - **Pro:** the plan, the address and the renewal date.
  - **Devices:** `devices.list`, this one marked. A row opens the device: its name, when it was last seen, and Remove (`devices.remove`).
  - **Joining.** "Join with a code" takes the 8-digit code another device shows (`devices.enterCode`); "Show a code here" is `devices.showCodeHere`. Notices (`devices.current`) are said as the desktop's.
  - **On every device:** Share AI work and Sync settings, categories and rules (`devices.setSwitch`), with the design's one line under them.
  - **Manage subscription.** A purchase made through Apple opens iOS's own subscription page. A purchase made on terno.app names it in words with no link (App Store rule 3.1.1): "Manage it on terno.app from your computer."
  - **Sign out of Terno Pro** (`plan.signOut`), after the system's confirm.
- **Terno AI.** Under Pro it's on by itself (plan 344). Settings → AI says it's on, paused, or that it needs your consent (`managed`). The last is a switch with the desktop's one sentence (`plan.consentAi`).

### 4. In the reader: the summary and reply answers (design 04)

- **The summary card** (Whisper, plan 210's look, with "Written with AI" at its head):
  - It shows `ai.summaries.get`, and asks `ai.summarize` when there's none or it's stale. It follows the `aiSummary` event.
  - Its text fades in by words, within the motion cap, and not at all with Reduce Motion.
  - Waiting for a body says nothing; a failure says one line with Try Again.
- **Reply answers** (plan 339):
  - On open, `ai.prepareReply` runs for the last message to you, with `autoRecipients` (already shared).
  - "Write a reply that says…" leads its pills, in one wrapping row; `aiReply` brings the writing and the ready row.
  - A pill opens the reply composer and writes the answer in its body: `ai.compose` with the pill's `decision`, through the same session as §5.
  - "Use" takes a prepared reply as it is (`ai.replyAct` `use`).
  - Leaving the conversation sends `ai.replyLeave`.
- **Gates:** `summariesOffered` and `repliesOffered`.

### 5. Write with AI in the composer (design 14)

- **The sheet.** A sparkle button in the composer's bar, beside Attach, opens the Write sheet (a detent sheet over the composer). It has a field for what to say, the tones Brief, Warm and Formal (the desktop's `instruction` styles), and Write.
- **What Write sends.** `ai.compose` with `kind` (`reply` or `new`), the thread, the recipients and the subject, the draft as it stands (`draft`), the signature's text, the tone and the `instruction`. `aiCompose` streams the text into the body as it comes. The person can't type into it then; Stop cancels (`ai.cancel`).
- **The answer:**
  - `subject` fills an empty subject;
  - the words written before are kept for one Undo ("Restore what you wrote");
  - `ai.composeEnd` runs when the composer closes.
- **The gate** is `draftingOffered`. The phone has no gaps or fills (`readDraft`); those are rich-text features of the desktop's editor.

### 6. Ask (designs 06 and 07)

- **Search's "Ask your mail" row** asks the field's words, or opens Ask empty.
- **The answer page:**
  - the question as its title;
  - the answer streamed (`aiAsk`), in a Whisper card with its numbered source marks and "Written with AI from N emails";
  - **Sources** as ordinary mail rows (`ai.askSources`), opening the reader;
  - "Ask a follow-up" at the foot (`conversationId`).
- **Past conversations.** Search's ⋯ has Ask history (`ai.askHistory`, `ai.askConversation`), with Delete and its Undo (`ai.askDelete`, `ai.askRestore`).
- **Older mail.** "Look in older mail" appears when the answer says so (`ai.askOlder`).
- **Gate:** `askOffered`.

### 7. Follow-ups, To sort, the AI settings

- **Follow-ups:**
  - In the reader, a thread's open follow-ups (`followups.get`) show under the summary card, as rows with Done and Later (`followups.act`, Undo by snack).
  - In Mailboxes, a Follow-ups row lists `followups.threads`.
  - Gate: `followupsOffered`.
- **To sort** (design 16). A Mailboxes row shows its count (`counts.categorySuggestions`) and opens the list of `categorize.suggestions`:
  - each row is the whole subject, then the category as a menu you can change, then ✕ and ✓ (`categorize.feedback`, `categorize.reject`);
  - "Add all" sits at the top, with the teaching line under the list.
- **Settings → AI:**
  - Terno AI's state (§3);
  - switches for Summaries, Reply answers and Ask (`settings.update`);
  - this month's use (`ai.usage`), in words.
- **The account page** gains Use AI and Show in What matters (`accounts.update { ai }`, `setAccountFeed`), as plan 211's per-account switches.

## Steps

1. **The cloud and the gate** (§1, §2). The cloud on the phone, the gate moved, Settings → AI showing the state.
2. **Pro sign-in, My Account, Devices** (§3).
3. **The reader's summary and reply answers** (§4).
4. **Write with AI** (§5).
5. **Ask** (§6).
6. **Follow-ups, To sort, the AI and account switches** (§7).

Each step goes through the same process:

- Neon looks at its organization first.
- Commits are atomic and carry tests.
- Astra reviews it.
- Every finding is fixed with a test and recorded here.

## Tests

- **Unit** (the phone's under Node, as plans 375–379):
  - the gate's rules, moved with their tests;
  - `cloudFor(which, extra)`: none for the sample mail; the app.json keys equal production's file;
  - the code sheet's states (sent, wrong, expired, the device code);
  - My Account's rows from `PlanState` and `DevicesState`;
  - the summary card's states from `ai.summaries.get` and the events;
  - the reply pills from `aiReply` phases;
  - Write's session: streamed text, Stop, Undo, `composeEnd` on close;
  - Ask's turns from `aiAsk` events;
  - To sort's acts.
- **The engine:**
  - a phone engine built with a stand-in cloud (`cloud/stand-in.ts`, in Node) signs in by code, and its summaries run through the stand-in's relay;
  - the sample mail's engine has no cloud.
- **On the simulator:** every new screen in light and dark, against the sample mail's demo model. A real Pro sign-in is the owner's to do; agents never sign in as the owner.

## Perf and resources

- **No AI work starts from a screen that isn't open.** The summary is asked when the reader opens, and reply answers likewise; the backend's background readers are the engine's own, paced as on the desktop.
- **Streams paint by words,** batched to the frame.
- **The cloud client sleeps when idle.** It's the desktop's code: no polling but the entitlement's renewal.

## Out of scope

- Buying Pro (plan 372), and the Pro offer screen (design 18), which belongs to it.
- Gaps and fills in Write (rich text).
- Ask's plan 143 commands ("archive all from…"): Ask answers questions only on the phone in this version.
- The category note ("Tell AI what goes here…").
- AI provider choice and keys on the phone: Terno AI under Pro is the phone's only provider. Free phones have no AI, except the sample mail's demo model.

## For the owner

- **The phone's Google client** must be added to the Pro server's accepted audiences (`GOOGLE_AUDIENCES` in `apps/cloud/scripts/deploy.mjs`), so Pro is found from a connected Gmail account on the phone, as on the desktop (plan 320). Microsoft's is the same app as the desktop's. This needs a production deploy, which is the owner's call.

## Revisions after Neon's review

Neon read the plan against the code and made twelve points. What changed:

1. **Pro sign-in before an account.** The backend refuses a code without an owner, as Neon found. §3 now says so: no Welcome sign-in; Pro is found from the connected account, or My Account sends the code.
2. **Live settings.** `liveBootstrap` now follows the `aiSettings` event (Pro starting, consent, a pause), and a settings change still on its way merges its nested groups (`summaries`, `replies`, `ask`, `followups`, `dated`) over what's confirmed rather than replacing them. `draftingOffered` takes the account, as the other gates do.
3. **RPC names.** Devices opens with `devices.state` (`devices.list` is Start over's); Remove takes `lostOrStolen` and may need the step-up code. Write has no `tone`: tones are the desktop's `instruction` presets, with `timezone` and `needsSubject`, and `writing.commitGeneration` records a kept draft. A thread's follow-ups come from `followups.list` and its event; `followups.threads` takes `onTop: false`. `ai.usage` is always 0 under Terno AI, so Settings → AI doesn't show it. `setAccountFeed` is `accounts.update`.
4. **In front.** The phone tells the engine when it's in front (`sync.focus` on every AppState change), so another device's join prompt and quick checks work as on the desktop.
5. **Step 1's wiring.** Taken as Neon said (the baked shape, `expo-device`), except `AbortSignal.timeout`: React Native 0.88 has it and `AbortSignal.any`, so nothing is polyfilled.
6. **Reuse.** Pure web modules move to `@terno/client` rather than being rewritten: Pro and Devices calls (`pro`), the devices' display helpers, Ask's citations, the follow-ups' wording, To sort's folding and totals, and the summary's rules. The stateful parts (the code sheet, the summary and reply session, Write's session, Ask's conversation) are framework-free controllers over `RpcLike`, tested in Node.
7. **To sort** follows the final design 16: "Not ‹category›" and "Add", rows folded by sender. Add is `categories.addThreads` with `source: "suggestion"` (it trains and gives a batch to undo); the count is the sum of `counts.categorySuggestions`.
8. **Ask** says plainly that it answers questions only when the backend reads a command (`status: "command"`), passes the time zone, cancels on a timeout, and follows `aiAskGone`.
9. **The composer.** Write's sheet is drawn inside the composer's own modal (no second modal on iOS); while Write runs, Send, Close, From, Attach and a mailbox switch wait, as for attachments; the bar makes room for a third button. Reply answers follow the desktop's lifecycle (`replies.ts`): not in Spam or Trash, not when a draft exists, `replyAct use` for Use and a pill, `replyStop` when Reply is opened by hand meanwhile.
10. **App Store.** Manage subscription names no website: "Managed where you subscribed" until plan 372 knows where a purchase came from. The phone's engine never opens a checkout or Creem's portal in the browser. Pro on the phone ships to TestFlight; the App Store waits on plan 372's in-app purchase (guideline 3.1.3(b)).
11. **Order and checks.** Write's session is built before the reply pills use it. My Account is checked on the simulator against a local stand-in server (a dev build's own `extra.cloud` pointing at loopback), never the owner's account.
12. **iOS details.** The code field is a one-time-code field on the number pad that takes 8 digits whole, and its watch ends when the sheet goes. A device asking to join, one added, or one Terno couldn't confirm is said outside Settings too, as the desktop's main window does. Sign in is never offered in the sample mail.

### Astra's review of steps 1 and 2

1. **A code page ran another act.** Every act waiting for a step-up code shared one slot. Each wait now has its own id, which its code page carries: only that page runs it, a page left without the code cancels it, and a refusal that comes after My Account was left opens nothing.
2. **The join code was only in My Account.** A watcher on every screen (`DevicesWatch`) brings My Account forward when another device asks to join. It says a device added, one Terno couldn't confirm, and this phone's join needing the person, once each, with Open Devices.
3. **"That's not me" hid the way out.** It now leaves "The new device wasn't added…" with Sign out all other devices. A pairing that failed its try offers the same.
4. **The first join's settings.** "This iPhone now uses the settings from your other devices", what a limit left out, and Use This iPhone's Settings Instead, while they're kept.
5. **Signed in without Pro read as signed out.** Free with a Terno account says which, with Sign out.
6. **A join's step-up asked twice.** The code's check resumes the join itself, so nothing is asked again after it.
7. **A resend refused** now tries a code the mailbox brought meanwhile, for the code still standing.
8. **Terno AI paused read as on.** The line follows `managed`: on, waiting for the yes, or paused until a date.
9. **A pasted "4829 1305" lost a digit.** The fields have no character limit; the digits are cut, not the text.
10. **A new code controller showed the last one's state.** Each controller's snapshot is held under its own key.
11. **The code page read the devices again.** The devices live in one store per mailbox, fed once at the root; only My Account asks the server for the list.
12. **A map the backend replaces whole** (`designFonts`) is replaced while a change is on its way; only the partial groups merge.


### Built: steps 3 and 4

With Neon's review folded in (Write headless first, no `tone` field, the composer's locks, no second modal, the reply lifecycle, nothing kept across mailboxes).

- **Shared rules** (`@terno/client`, the web re-exporting them): `ai-write` holds `ai.compose`'s request from a draft's fields (`composeRequest`: kind, the conversation and the message answered, valid recipients, `needsSubject`, the words written as `draft`, the files by name without the signature's pictures, `timezone`), the tones' words (the desktop's Shorter and Warmer, and a new Formal, put after what to say in `instruction`) and the reply window (`waitsForReply`). `summaries` holds `summarizable` and plan 279's unread start (`nextShownUnread`). `draftingOffered` takes the draft's account.
- **Controllers**, framework-free and tested:
  - `lib/ai-summary.ts`: `SummaryCard`;
  - `lib/ai-replies.ts`: `ReplyCard` and `prepares`;
  - `lib/reply-land.ts`: Use and a pill;
  - `lib/ai-write.ts`: `WriteSession`, one per composer, on `ComposerOpen.write`.
- **The composer's locks.** While Write streams, `composer.writing()` holds close, delete, replacement, swipe and `putAwayForSwitch` (`mobile.mailbox.writingFirst`). `ai.composeEnd` runs however the composer closes: kept, deleted, put away or sent. A draft brought back because it couldn't be stored keeps its session.
- **No state across mailboxes.** The cards live with the reader's focus and the Write session with its composer, so a mailbox switch (which puts the composer away) leaves nothing behind.
- **UI:**
  - `ui/reader-ai.tsx`: the card under the subject;
  - `ui/write-sheet.tsx`: an overlay inside the composer's own sheet, lifted by `useAnimatedKeyboard`;
  - `ui/fade-words.tsx`: the word fade, two 50 ms steps, none with Reduce Motion;
  - palette `aiCard` and `aiPill`: light is kit.css's tint at 65 %, dark the accent's 5 %.

Decisions:

- **The summary is written by itself on opening** when there's none or it's out of date (this plan's §4; the desktop waits for Summarize). It's written again when the messages change while open. A summary still being written when the reader goes is left to finish, so the backend keeps it.
- **The card shows the summary's paragraph only**, as design 04. The items and the "since" view are the desktop's.
- **The card's text lines up with the conversation's.** It sits 8 pt from the screen's edge with 12 pt inside, so its words start on the page's 20 pt line (AGENTS' alignment rule). Design 04 had it 16 in.
- **Tones are optional.** None selected is the user's own voice. Tapping the chosen tone again clears it.
- **Write over words already in the body uses them as the material.** The answer replaces them. One Undo, "Restore what you wrote", brings back the user's own words even after a second Write, and stays until it's used or the composer closes.
- **Stop keeps nothing.** The draft stays as it was.
- **Every field is read-only while it writes**, not only the body. The desktop's "written for someone else" choice isn't needed then.
- **A pill or Use always opens a fresh reply.** Nothing is prepared where a draft exists. A row that moved on says `mobile.replies.stale`, and the empty reply it opened goes again.
- **The Write button and Attach share one capsule in the bar.** The centred title keeps 97 pt on a 393 pt phone. Design 05's keyboard accessory bar is left for later.

For the simulator (the parent): the card and the sheet in light and dark on the sample mail, the keyboard lift inside the page sheet, the title beside the pair on a small phone, and Android's Back with the sheet open (it closes the composer, not the sheet).

### Built: steps 5 and 6

Built with Neon's review of the plan folded in (it overrides the plan where they differ).

- **Moved to `@terno/client`, the web re-exporting them, with their tests:** `ask-citations` (an answer's citations, lists and bold), `followups` (`followupLine`, `followupWhen`, `withoutPerson`, `owedLate`, `countsLate`, `mayHaveArrived`) and `review` (`foldReview`, `groupKey`, `reviewTotals`, `mostWaiting`, `nextToSort`).
- **Ask (§6)** is a controller with no framework, over any host's connection (`@terno/client/ask-session`), unit-tested:
  - turns come from `aiAsk`, and `timezone` goes with `ai.ask` and `ai.askOlder`;
  - a timeout sends `ai.cancel`, and `aiAskGone` empties the page and makes history ask again;
  - a plan 143 command (`status: "command"`) runs nothing. It says the phone answers questions only.
- **Ask on the phone:**
  - **One conversation per mailbox.** It's made when Ask first opens (`lib/ask.ts`) and let go by `putAwayForSwitch`.
  - **Search's row** asks the field's words, or opens Ask empty. Ask history is in Search's ⋯.
  - **The page is a FlashList of items** (`askItems`). Each source is numbered once, as the answer cites it. "Not found" says "on this phone".
  - **Streaming** paints once a frame. New words fade in over three steps within 100 ms, and with Reduce Motion they don't fade.
  - **Citation marks are left out while the answer streams.** They come with the finished turn.
  - **History's Delete** is a swipe or a VoiceOver action, with the snack's Undo (`ai.askRestore`).
- **Follow-ups (§7):**
  - **In the reader:** a conversation's open follow-ups come from `followups.list` and its event, filtered by thread. They show on Whisper cards (the new palette token `aiCard`, `ui/ai-card.tsx`) with Done and Later, and Later offers any moment ahead.
  - **Mailboxes** shows Follow-ups with the late count (`countsLate`). Its list is `followups.threads { onTop: false }`, leaving out accounts kept out of all accounts' Inbox.
  - **Gates:** both follow `followupsOffered`, and nothing shows for mail in Trash or Spam.
  - **The reader change** is one separate insertion under the subject, `ThreadFollowups`, where the summary card will sit.
- **To sort (§7, design 16)** shows the rows folded by `foldReview`.
  - **Add:** `categories.addThreads { source: "suggestion" }`, with `categorize.undo` as the snack's Undo.
  - **Changing the category first** makes Add the user's own filing (`source: "picker"`) and also sends no to the suggested category, so it doesn't come back. That no has no Undo, as on the desktop.
  - **Not:** `categorize.feedback` for one conversation, `categorize.reject` for a folded group.
  - **Add All** files each row, with one Undo. Rows that failed come back.
  - **The Mailboxes row** shows `reviewTotals(…).total` and is hidden at 0.
- **Settings → AI:**
  - **The state line** reads `settings.ai.managed`: on, paused until a date, or waiting for consent in My Account. Without Pro it says AI comes with Pro, and the sample mail says it uses the demo model.
  - **Four switches:** Summaries, Reply answers, Ask and Follow-ups. Follow-ups is added because both its places need it on. A Free mailbox doesn't show them (`aiFeaturesOffered`).
  - **No `ai.usage`.** Under Terno AI it's always 0.
  - **The account page** gains Use AI and Show in "What matters" (`accounts.update { ai | feed }`).

### Astra's review of steps 3 and 4

1. **Restore erased what was typed after Write.** The Undo now puts back the subject only while it's still the one Write filled. Over words typed since, it keeps them, and the snack "Back to before the AI draft" brings them back with its Undo (`bringBack`), as the desktop's edited Undo does (plan 161).
2. **Use could land a reply after its people changed.** The composer opens at once and could be written in while the row was being taken. Before the words go in, `landReply` checks the account, To, Cc, Bcc and body are as they opened. Changed, nothing lands, the row is given back, and `mobile.replies.changed` says why.
3. **Recipient suggestions could be tapped while it wrote.** They're hidden while a field can't be changed, a pick then does nothing, and the composer's edits are refused while Write runs.
4. **Android's Back closed the whole composer from the Write sheet.** The Modal's `onRequestClose` hears Back, never a `BackHandler`: it now closes an open sheet first. The sheet's own listener is gone.
5. **A prepared reply stayed beside a saved draft.** Nothing is prepared until the conversation's drafts are read (`drafted: null`). A draft saved there, other than the one open in the composer, takes the card away.
6. **Reply opened before the first written word left it running.** `composing` is recorded at once, so nothing is asked after. An ask on its way gets `ai.replyStop`, and its late answer, its events and a body it waited for are nobody's.
7. **Try Again used the last account's signature and skipped the gate.** Each submission, Try Again too, takes `WriteNow`: `draftingOffered` and the signature for the draft as it is then. The sheet closes, and Try Again isn't offered, where Write isn't.
8. **A body that came during a request could leave the card blank.** The summary keeps the messages it was asked from and, if they changed by the end, asks again (still downloading) or reads what's stored (ready). The reply card looks once more at the conversation as last shown when told it's still downloading.
9. **Stop lost what was typed in the sheet.** What to say stays through a Stop or a failure, and goes once Write has written (`WriteAsk.written`).
10. **A new message with words in it couldn't be rewritten with a tone alone.** Write is offered when the body has words, too.
11. **A cut-off answer looked finished.** `stop: "length"` keeps the words and says "This was cut off." above Restore (`cutOff`).
12. **The composer stayed readable under the Write sheet.** Its controls are hidden from VoiceOver and TalkBack while the sheet is open, and closing the sheet puts the screen reader back on the Write button.
13. **Reduce Motion turned on while the app ran left the fade going.** `useReduceMotion` follows `reduceMotionChanged` (Reanimated's hook is read once, at launch), and a fade under way settles at once.

### Astra's review of steps 5 and 6

1. **To sort could file or refuse the wrong mail.** Look-alike mail suggested for different categories folded into one row, and a conversation suggested for two categories was one key. Rows now fold only within the category suggested, and each is keyed by its conversation and that category: what's hidden while it's answered, what's chosen, the menu and the list keys.
2. **Ask showed figures it couldn't back as sourced.** Each value in `checks.unsupported` is said under its answer ("Check: … isn't in these messages"), and a claim with no citation is followed by "no source", as on the desktop (`unlinkedClaims` and `markedSentences` in `@terno/client/ask-citations`, the web re-exporting the first).
3. **Opening a past question could drop a follow-up.** `open` now leaves the page as it is and refuses any question until the conversation is read (`opening`), then replaces it. History waits for it before opening Ask; a question that's gone or can't be read stays in history and says so.
4. **Use AI could show Off while On.** The account page's switches show a change only while their latest write is on its way, each change its own write, then what's confirmed. Plan 383's `lib/account-edits.ts` does this for every field on the page, so it took the place of this fix's own store when the two met. An earlier write settling never moves a later change, and only the latest's failure is said.
5. **A citation could open the wrong place.** A source or citation asks where its message is now as it's tapped (`sourceNow`, `tapSource`). A message now in Spam or Trash says so first and opens on the next tap, the desktop's "press again". It opens the reader at that message (`readerHref`'s `message`), in the thread it's in now.
6. **"Not ‹category›" named the category chosen.** It names the suggestion, in its words and its VoiceOver name. Add names where it files.
7. **Filing into another category could leave the suggestion waiting.** When the no to the suggestion fails after the filing, the snack says so with the filing's Undo. The row stays, and its Add tries only that no again. Add All says how many rows that happened to.
8. **Try Again after Search older mail ran a new search.** A failure keeps what failed (`error.older`, the conversation and its turn), and `retry` searches older mail for that turn again.
9. **A fresh Free mailbox showed Follow-ups.** Its setting is on by default, so the Mailboxes row and the reader's follow-ups now also need `aiFeaturesOffered`, the gate Settings → AI uses.
10. **The Follow-ups number counted accounts its list leaves out.** Mailboxes asks `followups.threads` with the list's own question (`followupsQuestion`) and counts only the late conversations among them (`lateCount`).
11. **Ask history ignored the Ask gate.** The page checks `askOffered` itself. Turned off, it goes back and reads or does nothing more.
12. **Stop before the first word lost the question.** The notice says it was stopped (`notice.stopped`), and the field gets the question back (`refill`) unless something else was typed.
13. **History stayed stale after a new question or a follow-up.** It reads again each time it's shown, and when a turn is saved (`saved`).
14. **Later offered only its presets.** Its menu ends with "Pick a date…", the system's date and time picker: in the card on iOS (compact, with Move and Cancel), its two dialogs on Android. It starts tomorrow at 9, takes only a moment ahead, and acts on the follow-up's id and revision as it was when picking began. It needs `@react-native-community/datetimepicker` (9.2.1, Expo 58's), so the dev client is built again.
15. **Streaming text could fade twice and run past 100 ms.** The Ask answer streams through `FadeWords`, the reader's and the composer's word fade (two 50 ms steps, none with Reduce Motion). Ask's own fade hook is gone.

For the simulator (the parent): the picker in the follow-up card in light and dark, Android's two dialogs, a citation scrolling the reader to its message under the bar, and the "no source" mark and the check lines on the sample mail.
