# Plan 382: organising mail on the phone (plan 370, Stage 6, first half)

- **Status:** proposed.
- **Builds on:** plan 370 (Stage 6: "Parity: rules, categories, signatures, snippets, send later and undo send, Spaces, storage, every settings section that applies; Android's Material pass"), plans 377 (core screens, the settings shell, `@terno/client`), 379 (accounts), 380 (AI and Pro).
- **Branch:** `t3/phone-parity-organising`.
- **The desktop's plans:** categories 67, 83, 116, 237, 282, 319, 321; rules (filters) 89, 90, 116, 128, 161, 321; signatures 351; snippets 93; Spaces 326.

## The request

From the parent agent (owner's standing request, 2026-12-11: "continue your work until all plans related to the phone app are fully implemented"; "lets try to reuse whatever we can of core logic … at the end we need a maintainable codebase"):

> You are building the first half of Stage 6 ("Parity") of Terno's phone app, plan 370: rules, categories, signatures, snippets, and Spaces on the phone, each matching the desktop's behaviour. (Send later is covered by plan 371 elsewhere; settings sections, storage and Android's Material pass are another agent's — don't build those.) … Move shared logic out of apps/web into packages/client (framework-free, tested) where the phone needs it — the goal is a maintainable codebase that reuses core logic; the web keeps working by re-exporting.

## What exists

- **The engine has all of it.** The phone runs the desktop's backend (plan 376), so every RPC is there: `categories.*` and `categorize.stats`, `filters.list|save|delete|setEnabled|preview|apply|inactive`, `similar.undo`, `signatures.list|save|delete`, `snippets.list|save|delete`, `spaces.list|edit`, and the `accounts` parameter (plan 326) on `threads.list`, `threads.search`, `counts.get`, `today.list|history|digest`. Settings sync (plan 321/348) carries categories, rules and settings between devices already.
- **The phone's settings** (plan 377 §6): Settings is a sheet with its own stack (`app/settings`), a grouped-list kit (`ui/grouped.tsx`: `Section`, `Row` with next/open/check/switch), and `useChangeSettings` (a change shown at once, put back if refused). Mail has Accounts and General; App has About. The index says Signatures, Snippets and Rules come with Stage 6, and no dead rows.
- **The phone's lists act through `@terno/client/thread-actions`** (`actOnThreads`, `moveToCategory`, `moveToFolder`) and one menu (`ui/thread-menu.ts`): read, star, the place's acts, **Move to** (an exclusive move into a category or a folder). There's no way to add a conversation to a second category or take it out of one.
- **The phone's composer** (`ui/composer.tsx`, plain text) draws the draft's signature under the body (`resolveSignature`, `@terno/client/signature-choice`) but can't change it; there are no snippets.
- **The live bootstrap** (`@terno/client/boot`) holds accounts, categories, folders, counts, settings (with `useSpaces` and `spaces`), signatures and the plan, patched from their events. It doesn't hear `spaces` (the backend announces a spaces edit with its own event and revision).
- **The desktop's logic** (`apps/web/src`):
  - `lib/autosaved-list.ts` (321 lines): the list snippets and signatures share: loaded on need, saved after 500 ms of quiet one at a time per item, the latest content winning, a conflict (another window's save) held for Keep mine / Load theirs, delete with an Undo that puts the same item back. It's DOM-free but bound to zustand and the web's snack.
  - `state/space-scope.ts`: what a space reaches (`activeSpace`, `spaceAccounts`, `switchableSpaces`, `windowAccountList`, `peopleAllAccounts`), pure over `{settings, spaces, spaceId, accounts}`. `lib/spaces.ts` is the window's switching and Undo, bound to the app store.
  - `lib/rule-text.ts` (`conditionText`) and `lib/rule-words.ts` (`describeRule`: "Domain is “uber.com” → archive and mark as read."): pure over core and i18n (and `listDate`, already in `@terno/client/format`).
  - `components/filters-dialog.tsx` (1,024 lines): the rule builder. Its model parts are pure (`defaultCondition`, the field and operator lists, the exclusive actions, `draftOf`); the rest is the dialog, AI's "Describe it", the preview and the apply confirmation.
  - `lib/snippet-insert.ts`: `snippetValues` (pure) and the editor-bound insert; `lib/signatures.ts`: `chooseSignature` (pure) and the editor's state.
  - `lib/categorize.ts`: `addToCategory`, `removeFromCategory`, `setShowInInbox`, `deleteCategory`, bound to the list store and snack.

## Design

The rule for every feature: the phone does what the desktop does, through the same RPCs and the same shared logic, drawn as iOS draws settings (inset grouped lists, pushed pages, the system's confirmations), with the desktop's words. What the phone can't do well (rich text, pictures, AI's rule writing) it doesn't pretend to: it keeps what it can't edit intact and says where to edit it.

### 1. Shared logic moved to `@terno/client` (moved, never copied; the web re-exports)

1. **`autosaved-list`**: the engine of `lib/autosaved-list.ts`, framework-free. It takes three cells (`{ get(), set() }`) for the list, the save statuses and the unsaved content, and a host (`error(text)`, `undo(run): Undo`). The web passes zustand stores as its cells (so `useSnippets`, `useSaveStatus`, `useUnsaved` and their tests stay as they are) and `snack.error` / `registerUndo`; the phone passes plain cells with `subscribe` (`cell()` in the same module) and its snack. Tests move with it (the engine's: coalescing, one save in flight, conflict, Keep mine, Load theirs, delete with Undo, `saved()`).
2. **`space-scope`**: `state/space-scope.ts` whole; the web's file re-exports. New beside it: `spaceReadParams(state)` (`{ accounts }` in a space, `{}` outside) for the reads that take a space.
3. **`rule-text`** and **`rule-words`**: moved whole with their test; the web's files re-export.
4. **`rule-draft`** (new, from the dialog's pure parts): `emptyRule()`, `defaultCondition(field, accountId)`, the field and operator lists (keys, worded by the screen), `conditionKind`, `toggleAction(rule, type)` (Archive, Delete, Spam and Move to folder exclude each other, as the dialog's `EXCLUSIVE`), `setCategoryAction`, `ruleProblem(rule)` (`filterRuleSchema` plus the dialog's own checks: an empty value, a pattern's issue through core's `checkPattern`). The web's dialog imports them.
5. **`rules`** (new): `turnRulesOff(rpc, filters)` (the Turn all off of plan 90, with `similar.undo`'s token) and `applyRule(rpc, id)` with its words ("Applied to N conversations", a partial failure's count), shared by the desktop's `lib/filters.ts` and the phone.
6. **`snippet-fill`** (new): `snippetValues` moved from `snippet-insert.ts`; and `insertSnippet(fields, snippet, caret, account)` for a plain-text composer: the snippet's text filled (`fillText`) at the caret, its To, Cc, Bcc and subject only where the draft's are empty (never over a reply's "Re: …"), and what it changed, so one Undo restores exactly that (only while those fields still hold what it put). The web keeps its editor-bound insert, on `snippetValues` from here.
7. **`signature-choice`** grows `chooseSignature` (moved from `lib/signatures.ts`), `signatureChoices(list)` (None, then each by name), and `plainSignatureHtml(text)` / `editableAsText(signature)`: a signature the phone may edit is one whose HTML is what its text makes (`textToHtml` from `@terno/richtext/quote`, the desktop's own plain-text conversion) or empty. `@terno/client` gains `@terno/richtext` as a dependency, reaching only `./quote` (no ProseMirror).
8. **`categories`** (new): `reorderedBy(ids, id, by)` (a category one place up or down, as Settings' arrows), `inAllOf(rows, categoryId)`, and `addToCategory` / `removeFromCategory` in `thread-actions`' style (`rpc`, rows, the place, the list's holds, `say`): the row shows it at once, a category hidden from the Inbox takes the rows out of a plain Inbox, Undo through `categorize.undo` (add) or adding back (`reason: "undo"`).
9. **Live bootstrap hears `spaces`**: the latest snapshot by revision is laid over `settings.spaces` (a settings answer carrying an older list never brings it back); `take("spaces", snapshot)` lays in a `spaces.edit` answer.

### 2. Categories

- **Settings → Categories** (Sorting): first the two settings the desktop has: Smart sorting (Off, Suggest, File automatically: `autoCategorize`) and Ask AI (`aiCategorize`, with the desktop's hint; off and disabled where no AI can sort). Then the categories in their order, each a row with its dot, its name and the desktop's stats line (examples, precision, "N to review", "hidden from Inbox"), opening its page; then **New Category** (a name; `categories.create`; the snack says it was created).
- **A category's page:** Name (committed on Done or leaving, never empty), Color (the palette's dots, one chosen), Show in Inbox (the switch, with the desktop's Undo snack), Add automatically (the switch, only usable in File automatically mode), What goes here (plan 319's AI note, saved on leaving), Order (Move Up, Move Down, "2 of 5"), Delete Category (the system's destructive confirm; the desktop's words; back to the list).
- **Kept senders** (plan 282): when there are any, a section listing each with its category and Remove.
- **The thread menu gains Category ▸** (the owner's rule: dragging, or Move to, *moves*; a second category only through this menu): one check per category (added or not, every conversation in it), New Category… (named, created, the conversation added). Its note says what it does ("Adds or removes; Move to keeps only one"), the desktop's `threadMenu.categoryNote`. Through `@terno/client/categories` with Undo.

### 3. Rules

- **Settings → Rules** (Sorting): the desktop's tab, as a grouped list.
  - **Yours:** each rule's name, then the desktop's line (who made it · "N times" · its first condition and "+N more"), its switch (on, off); a tap opens it. **New Rule**.
  - **Not on this phone** (plan 321): synced rules that aren't active here, each with its reason.
  - **Categories that forward** (plan 116): each one's switch; the addresses are edited on the desktop (said in the note).
  - **Terno's rules** (plan 90): folded under their count; open, each as yours; **Turn All Off** with its Undo in its place.
- **A rule's page** (the builder, plan 89's model on the phone): Name; **When** Match all or any, each condition a row in the builder's words (`conditionText`), opening a small page: the field (From, Domain, Subject, Body, Mentions, Subject and first lines, Recipients, List, Has attachments, Account, Age), the operator as the desktop's (contains, is, starts with, ends with, matches a pattern, and their nots), the value (text, an account, days); Add Condition; Remove. **Then** the actions as checks (Archive, Delete, Spam, Mark as read, Star; the first three exclude each other and Move to folder), Add to category (a choice of categories), Move to folder (an account's folders; plan 128's "not there" said). A forward a rule already has is shown and kept, not added here (its addresses are edited on the desktop). **Matches** under it: `filters.preview`'s count and the newest few, asked 300 ms after the last change. **Save** (`filters.save`; an edited automatic rule becomes yours, as the desktop's), then **Apply to Existing Mail** (asks first with the count, runs `filters.apply` with progress and the desktop's words), **Delete Rule** (confirm). The page says the problem that keeps Save off (an empty value, a pattern's issue) in the builder's words.
- **Out:** AI's "Describe it" (plan 161) and adding a forward on the phone: below.

### 4. Signatures

- **Settings → Signatures** (Writing): each signature (name, first line), **New Signature**; then **Defaults** per account: New messages and Replies, each a choice (None or a signature) saved through `accounts.update` (`signatureNew`, `signatureReply`), as the desktop's.
- **A signature's page:** Name and the text, autosaved through the shared `autosaved-list` (status said under it: Saving…, Saved, Couldn't save with Retry, Changed elsewhere with Keep Mine / Load Theirs). The text is saved with `plainSignatureHtml(text)` as its HTML, so the desktop shows the same. **A signature with formatting or pictures** (`editableAsText` false) shows its text read-only with "It has formatting or pictures: edit it on your computer." Its name and defaults still change here; nothing rewrites its HTML. **Delete Signature** deletes at once; the list offers its Undo (the defaults it held come back where still empty: the desktop's restore).
- **In the composer:** the signature under the body is a button, "Signature: Work ⌄" (or "No signature"), offering None and each signature (`chooseSignature`, so a send's pictures leave with the old one). Shown only when there are signatures.

### 5. Snippets

- **Settings → Snippets** (Writing): each (name, first line, what else it fills: "Subject and To"), **New Snippet**, the desktop's footer with `{first_name}`.
- **A snippet's page:** Name, the text, then Subject, To, Cc, Bcc (folded under "Also fills…" until opened), autosaved through `autosaved-list` with the same statuses; a snippet saved on the desktop with formatting keeps it (its HTML is kept unless the text is changed here, when the HTML becomes the text's). **Delete Snippet** with Undo in the list.
- **In the composer:** a row of quiet buttons over the keyboard while the message has focus (the composer's accessory bar, design 05), with **Snippets** (and Signature when there are signatures): Snippets opens the list (by name, its first line), and the chosen one goes in at the caret through `insertSnippet` (variables from the first To recipient and the sending account), with a snack "Inserted Intro" and Undo. Nothing when there are none: the button isn't there.

### 6. Spaces

- **Settings → Spaces** (Mail): **Use Spaces** (`useSpaces`, the desktop's hint without its shortcut sentence: a phone line), then each space (name, "Personal, Work" or "No accounts yet"), **New Space**. A space's page: Name (committed on leaving, the backend's errors said), its accounts as checks (`spaces.edit` `account`), Order (up, down), Delete Space (with Undo, `restore`). Every edit goes through `spaces.edit`, its snapshot laid into the live bootstrap at once.
- **The switcher** (design 03's lens, left of Mailboxes' title): only while spaces are on and one has an account here. It reads "All accounts" or the space's name with a chevron, and opens a menu: All accounts, then each space (checked, the one you're in). **Remembered on this device** (`space.json` beside `mailbox.json`; a space gone or emptied falls back to All accounts).
- **What a space changes on the phone** (plan 326's rule: the phone looks as if only its accounts were connected): Mailboxes (its rows: the Inbox, accounts and folders of the space's accounts; counts from `counts.get` with `accounts`, kept current on `counts`), every mail list that names no account (`accounts`), Search (and Back keeps it), What matters (`today.list`, `today.digest`), People (`peopleAllAccounts`), Drafts (its accounts' drafts), a new message's From (the space's first account). What stays whole, as on the desktop: Settings, notifications, background work, Undo.
- **A space context** (`lib/space.tsx`) gives screens `{ space, accounts, switchTo }`, from the live bootstrap and the remembered id, through `@terno/client/space-scope`; reads use `spaceReadParams`.

### 7. Settings' index

Mail: Accounts, Spaces, General. Sorting: Categories, Rules. Writing: Signatures, Snippets. App: About (other sections are another agent's). Icons from the phone's set (new names: `spaces`, `categories`, `rules`, `signature`, `snippet`), SF Symbols and Material.

## Tests

- **`@terno/client` (vitest, Node):** the moved tests (`autosaved-list`'s from `snippets.test.ts`' engine cases, `space-scope`, `rule-words`), and new: `rule-draft` (defaults per field, exclusive actions, problems), `rules` (Turn all off's undo token, apply's words and partial failure), `snippet-fill` (a caret insert, fields only where empty, a reply's subject kept, Undo restores only what still holds the snippet's), `signature-choice` (choices, `editableAsText` on plain, empty, formatted and pictured HTML; `plainSignatureHtml` round trip), `categories` (reorder at the ends, add and remove with Undo and holds, a hidden-from-Inbox category leaving a plain Inbox), `boot` (a `spaces` snapshot laid over settings by revision; an older settings answer never brings old spaces back).
- **The phone (vitest):** `lib/space` (remembered id read and falling back; the read params per screen), `lib/settings` (the index's rows), the composer's snippet and signature choices (a pure `composer-extras.ts`).
- **The web:** its unit tests for what moved (`snippets.test.ts`, `account-signature.test.ts`, `rule-words.test.ts`, `spaces.test.ts`, the filters dialog test), typecheck.
- **The simulator** (the parent): every new page in light and dark; a category made, renamed, colored, hidden from the Inbox and deleted; Category ▸ adding a second category, Move to keeping one; a rule made from New Rule, previewed, saved, applied; a signature typed and chosen in the composer; a snippet inserted and undone; a space made, switched to, the lists following, and back to All accounts.

## Perf and resources

Nothing new runs until a page is opened: Rules lists `filters.list` when shown; the preview asks once per pause (300 ms); snippets list when the composer's button or Settings opens them (then kept, as the desktop's). Spaces add no work while off; in a space, `counts.get` is asked once per counts event, as the desktop's window does. Lists are short (categories, rules, signatures, snippets: tens) and drawn as plain grouped rows; Category ▸ is built when it opens.

## Out of scope

- AI's "Describe it" for rules (plan 161) and adding or editing a rule's forward or a category's forward addresses on the phone (shown and kept; edited on the desktop).
- Rich signatures and snippets: formatting, pictures, Gmail's signature import (plan 351 §2.7). The phone keeps them intact and says where to edit them.
- Spaces' marks (the desktop sidebar's squares) and moving an account to a space by dragging.
- Send later, other settings sections, storage and Android's Material pass (other agents).

## Revisions after Neon's review

Neon (Gemini 4 Neon) gave eleven points, seven marked blocking; all are taken.

1. **A plain signature is what the desktop's editor writes for plain lines**, links included: `plainSignatureHtml` writes one `<div>` a line (`<div><br></div>` for an empty one, `""` for none), no quote blocks, and links what the editor autolinks (`linksIn` from `@terno/richtext/links`: addresses, `www.`, `https://`). `editableAsText` reads the HTML's tags: plain `div`, `p`, `br`, `span` with nothing on them, and links whose address is what their text spells (`spelledHref`); any formatting, style, list, quote or picture keeps it read-only.
2. **Taking a conversation out of a category has no Undo**, as the desktop's (`categories.addThreads` has no "undo" reason: adding back would teach the model and could start a forward). Out of the category on screen, its row leaves that list. Adding has its Undo only when the backend gave a batch (`categorize.undo`).
3. **People in a space** asks for exactly the space's accounts: `spacePeopleFilter` in `@terno/client/space-scope` (`{ accounts }` in a space, else `allAccountsFilter`), never `allAccountsFilter` of the space's accounts (which widens to every account when they're all in the Inbox).
4. **The remembered space is per mailbox** (`<documents>/<mailbox>/space.json`): the sample mail never overwrites yours. **More reads follow the space:** the Inbox the Mail tab opens on (`firstInbox` of the space's accounts), the first-download line, New Message's account and the composer's From for a new message (a reply or a draft keeps its own account), Drafts (filtered to the space's accounts), and a mailbox of an account that left the space goes back to Mailboxes (the desktop's `followSpace`). The bootstrap's counts stay whole (Settings → Categories reads them); a space's counts live in the space context.
5. **Menus gain checks and a note:** `MenuEntry.checked` (drawn and said as checked in the action sheet and iOS's menu) and a submenu's `note` ("It can be in several at once", the desktop's `threadMenu.categoryNote`). `categoryEntry` sits beside `moveEntry`, in the row's menu and in the reader's More.
6. **The live bootstrap keeps the newest spaces snapshot by revision** and lays its list over `settings.spaces` on every publish (an answer, a settings event, a settings change confirmed, the bootstrap asked again), as it keeps Terno AI's heard settings; `takeSpaces(snapshot)` lays in a `spaces.edit` answer.
7. **The phone's snippet and signature lists are the open mailbox's:** made per client (a switch drops them, after `saved()` flushes what's waiting); what's waiting saves when the app leaves the foreground; the signatures cell follows the backend's `signatures` event; a deleted signature's Undo saves with `restore: true` and gives back only the defaults still empty (the desktop's restore, moved to `@terno/client/signature-list` for both).
8. **The snippet insert** takes the selection (`start`, `end`) the body last reported, fills the variables after the recipients it filled (done), puts back the HTML body too when its Undo puts back the text, and its button is held while the composer is (sending, adding files, AI writing).
9. **The rule page:** Save asks first for a rule that takes in everything (`broadRule`); Apply saves first (`filters.save`, then `filters.apply` on what was saved) and asks first when the count is large, unknown or the rule is broad; the preview answers only the newest ask; a paused forward says that saving turns it on again (the desktop's `filters.forward.paused`). Phone copy that names the Mac or keys gets phone keys (en and es): "Not active on this phone", the snippets' and signatures' footers.
10. **`turnRulesOff` asks only with rules that are on** (`filters.setEnabled` takes at least one), and the desktop's Rules tab uses it. **`applyRule`** takes a job id and reports `bulkProgress` to its caller, returning its outcome in words; the desktop keeps its progress snack, the phone says "Applying…" then the outcome.
11. **Categories' details:** Ask AI stays usable to turn it off when no AI can sort (`disabled` only when off), the stats line says Paused, and the widened note shows once and is cleared; names, notes and space names are committed with Done (the keyboard's) or on blur, a refusal said under the field and the text kept; Rules' rows open the rule and its switch is a control of its own (`Row` gains a trailing switch beside the row's press); New Category and New Space are pages with a field (no `Alert.prompt`, which Android lacks); each color is a radio named by its color, 44 pt.

## Built

On `t3/phone-parity-organising` (base `f768ddb63`), in atomic commits: the shared logic first (`@terno/client`: `autosaved-list`, `rule-words`, `space-scope`, `rule-draft`, `snippet-fill`, `signature-choice`, `signature-list`, `categories`, `rules`, `color-labels`, the bootstrap's `takeSpaces`), the web moved onto it (stubs re-export; the Rules tab and `applyFilter` use `turnRulesOff`, `turnRulesBack`, `applyRule`), then the phone: Settings → Categories, Category ▸, Settings → Rules, Settings → Signatures and Snippets, the composer's snippet bar and Signature ⌄, and Spaces.

**Tests.** `@terno/client`: `autosaved-list`, `boot` (spaces by revision), `categories`, `rule-draft`, `rule-words` (moved), `rules`, `signature-choice`, `signature-list`, `snippet-fill`, `space-scope` (`spaceReadParams`, `spacePeopleFilter`). The phone: `host/space-file` (the remembered space per mailbox), `lib/rule-edit`, `lib/writing` (one pair per client, saved on background, put away before another mailbox), `lib/put-away`. Typecheck (mobile, mobile scripts, web, client, i18n) and oxlint are clean. The unit run over `packages/client`, `apps/mobile`, `packages/i18n` and the web's touched tests: 746 passed, 5 failed, all pre-existing: i18n's hard-coded-strings scan names only `apps/cloud/src/copy.ts` and `apps/site/src/blog/*`, and `apps/web/src/lib/categorize.test.ts` fails the same 4 cases (plan 80 accept, plan 83 hidden from Inbox ×3) at the base commit.

**Deviations from the design.**
- The phone tests planned for `lib/space`, `lib/settings` and a `composer-extras.ts` became `space-scope`'s read params and `host/space-file` (the space), and `snippet-fill` and `signature-choice` in `@terno/client` (the composer's choices); the Settings index rows and the space context are left to the simulator.
- Settings' index gains Spaces (with more than one account), Sorting (Categories, Rules) and Writing (Signatures, Snippets).
- iOS's action sheet has no checks, so the composer's long lists mark the current choice with a ✓ before its name; Android's menu sheet draws `checked`.
- Ask AI's hint is a phone key without the provider's name (`mobile.categories.askAi.hint`).
- New Category from a conversation closes Settings (`dismissAll`, then back) before filing it, so its Undo shows over the list it came from.
- A snippet's Undo in the composer is a pill beside the keyboard bar, since the snack sits under the composer's sheet.
- Rules refresh when their page comes into focus: filters have no live event.

**Open.** No rich editing of signatures or snippets, no forward editing, no Space marks (all out of scope); the composer's From still lists every account in a space (a new message's account follows the space).

## Astra's review

Astra gave fifteen points, seven marked P1. All are fixed, each with a regression test that fails without the fix (the screens' logic moved into tested modules where it lived in a page).

1. **Renaming a signature or snippet rewrote its rich body.** The page now keeps the HTML it was opened with until the text itself is edited (`keptHtml` in `@terno/client/signature-choice`; the pages' fields in `lib/writing-edit`), so a new name never loses formatting or pictures.
2. **Ask left the space.** `ai.ask`, `ai.askOlder` and `ai.askHistory` take the space's `accounts`. Only those accounts are named to the planner, searched, recalled as earlier turns and looked in for older mail, and the history lists only conversations that drew on nothing outside them. The shared Ask session carries the scope, and the phone keeps one session per space (backend `ask.test.ts`, `ask-session.test.ts`, `lib/ask.test.ts`). The desktop asks as before, with no scope.
3. **Apply could act on more mail than was shown.** `applyAsShown` counts the saved rule again just before it runs. More mail than was shown (or no count at all) asks again with the new count, and a no applies nothing. The rule page now shows the newest six matching conversations under the count.
4. **A rule's switch could overwrite another device's edit.** The switch calls `filters.setEnabled` with the rule's id (`setRuleEnabled`), on the phone and the desktop alike.
5. **A snippet could add Cc or Bcc out of sight.** `insertSnippet` says when it filled Cc or Bcc (`filledCopies`), and the composer then unfolds its recipient fields.
6. **A failed first autosave stranded work and held a mailbox switch.** A new snippet or signature whose save failed is listed under its id, to open and fix or discard (Discard Changes beside Retry; `autosavedList.discard`). A switch it holds now asks: Fix It (its list) or Discard and Switch (`stuckWriting`, `discardStuckWriting`).
7. **New Message offered accounts outside the space.** `composer.open` takes the space's accounts. A new message is from one of them (an account asked for outside the space falls back to the space's first in the Inbox), and the From picker offers only them plus the draft's own (`fromChoices`), so a reopened draft or a reply keeps its account.
8. **A notification's tap didn't select a space.** The tap lands in the space that holds its account: the open one if it does, else the first that does, else All accounts (`noticeSpace`). A tap that names no account stays in the space that's open.
9. **An open reader survived a space switch.** A conversation outside the space isn't shown, marked read or acted on (`outsideSpace`, `readOnOpen`'s `outside`), and the reader goes back to the space's list.
10. **The rule builder hid category actions and could delete them.** Add to category lists every category the rule files into and toggles only the one chosen (`categoriesOf`, `toggleCategoryAction`).
11. **Mixed spaces lost Follow-ups and To sort entries.** Inside a space the question names every account it holds. The all-accounts Inbox's exclusion applies only outside a space.
12. **People and Search could show the last space's rows.** People's list drops the last scope's rows the moment its scope changes. Search keeps the last words' results only within the same accounts (`accountScope` in `lib/client-scope`).
13. **No folder silently removed Archive, Delete or Spam.** Clearing the folder removes only Move to folder. Choosing a folder still takes the place of the others.
14. **Turn All Off lost its Undo on a partial failure.** `turnRulesOff` never throws: a failure partway returns the error's `filterUndo` token, and the Undo stays offered until it has worked (phone and desktop).
15. **Generated rule names skipped localization and the 120-character limit.** A rule with no typed name is named by its first condition in the builder's words, in the user's language (`conditionText`), cut by `capFilterName`.

**Tests.** `pnpm exec vitest run --project unit apps/mobile packages/client`: 116 files, 705 tests passed. Also passed: the backend's `ask.test.ts`, `actions.test.ts` and `similar.test.ts`; the web's `filters-dialog`, `snippets`, `account-signature`, `rule-words` and `spaces` tests; and the desktop e2e "Settings → Filters" (`settings.spec.ts`). i18n's hard-coded-strings scan still fails, but only on files these fixes didn't touch: `apps/cloud/src/copy.ts`, `apps/site/src/blog/*` and `apps/site/src/parts/head.tsx`. Typecheck (mobile's three configs, client, web, backend, i18n) and oxlint are clean. `@terno/core`'s own `tsc` stops on `src/rpc/memory.test.ts` (no Node types), a file this series doesn't touch. The workers were built again after the locale changes.

**Open.** The desktop's rule dialog still files a rule into one category through its select (point 10 is the phone's builder). The desktop's Apply isn't bound to its preview's count either; `applyAsShown` is ready for it.
