# Plan 333: finding what you can't see

- **Status:** landed on main. Written as 331; renumbered 333 when it landed, since plan 331 (palette match marks) and 332 (feedback) landed first.
- **Request (verbatim):** "what features do we have, specially with ai, that people might not be able to discover on their own without us guiding them and giving tips on how to use them, in a way that doesn't get in their way. i'm thinkin cmd+k they might not know exists, either the 'ask ai' with cmd+shift+K. and also, how do we let them know of these features in a simple way, not in the middle of their way or interrupting them. lets see what we can do here and investigate apps that have done these succesfully and users likedit"
- **Then:** "ok lets do those, i want to see pictures of all the places we changed and added them when you're done" (the four-part proposal below: quiet places, hints after the slow way, tips at the moment, rules for tips).

## 1. What exists

- **Only by key:** the palette (⌘K) and Ask (⌘⇧K) have no button anywhere. Ask, its history, "Create rule with AI" and the palette's AI rows for typed text are reachable only through them. Snippets: ⌘; or the palette. With Ask not ready, ⌘⇧K does nothing at all (`palette-open.ts` `toggleAsk`).
- **The empty reader** (`reader.tsx` `Welcome`) already lists six keys: Navigate j k, Archive e, Search /, Commands ⌘K, Compose c, Shortcuts ?. Ask isn't among them.
- **Search help** (plan 158, `search-help.tsx`): seven operators, under the empty field and in a search that found nothing. `to:`, `category:`/`label:` and `-word` work (`packages/core/src/search/parse.ts`) but aren't shown.
- **The shortcuts dialog** (`shortcuts-dialog.tsx`, `shortcut-sections.ts`): y / n on a suggestion are `UNLISTED`; ⌘⇧Enter (send later) isn't a registry command (`send-button.tsx`) and isn't listed.
- **The desktop Help menu** (`apps/desktop/src/menu.ts`): Export Diagnostics, Show Logs (and Check for Updates / About off macOS). No shortcuts, no palette.
- **Keycaps in tooltips:** `IconButton` (`packages/ui`) and the sidebar's `NavItem` show their key in the tooltip, on hover only.
- **Tips** (plan 113): `lib/tips.ts` (`TIPS`, `offerTip`, `usePendingTip`, once per install in `localStorage`, one waiting at a time), `components/tip.tsx` (a popover beside its anchor that never takes focus and waits for a clear stage), `tip-picture.tsx`. Two tips: `category-inbox`, `followups-first`. No rule about how often, no way to turn them off or see them again, no way to retire one when the feature is used another way.
- **AI is off on a fresh install** (plan 233), and plan 147's rule is that an AI feature shows only where it can run: "a free install with nothing set up sees none, and Settings → AI is the way in." This plan keeps that rule: nothing here advertises AI on a screen where it can't run.

## 2. What the research says (summary)

Teach at the moment, in place, in one line, and stop once the feature is used (NN/g on onboarding and accelerators; Apple's HIG "Offering help" and TipKit: one or two sentences, inline before popover, invalidate on use, eligibility by events, about one tip a day; Superhuman and JetBrains' Key Promoter X: the key shown *after* the mouse did it; VS Code's empty-editor watermark). Hated: Clippy, Tip of the Day ("99 of 100 click Don't show again"), tours (NN/g: no gain in success, tasks rated harder), Gemini in Gmail pushed on people with no off switch.

## 3. Design

### Stage 1: quiet places that are always there

**1.1 The empty reader names Ask.** While `askOffered`, `Welcome` adds "Ask your mail ⌘⇧K". Six keys become eight with "Snippets ⌘;" (it opens the palette's snippets page from anywhere: a new message from one), so the two columns stay even. With Ask not offered the six stay as they are (plan 147). Strings: `reader.welcome.ask`, `reader.welcome.snippets`.

**1.2 Search offers Ask.** While `askOffered`, `SearchHelp` ends with one more row, after a hairline, in the same listbox (arrows reach it):
- under the empty field: "Ask a question about your mail" with ⌘⇧K on the right; it opens Ask (empty);
- in a search that found nothing: "Ask your mail: “{query}”" with ⌘⇧K; it opens Ask with the query as the question (`askFrom.question`, as the palette's own Ask row does).
It's a row, not a banner: same height, same muted text as the operators. One new helper in `palette-open.ts`, `openAsk(question?)`, shared with the palette's row.

**1.3 ⌘⇧K always answers.** Today it does nothing when Ask can't run. Pressed with AI allowed (`aiAllowed`) but Ask not ready, a snack says why: "Ask needs an AI to answer. Choose one in Settings → AI." with **Open Settings** (Settings → AI); with Ask turned off in Settings: "Ask is turned off." with the same action. A reply to a key the person pressed, not an offer on screen, so plan 147 holds. On a local build with Dev mode's AI off it stays silent (it's a developer's switch).

**1.4 The desktop Help menu.** After Send Feedback… (plan 332, which landed first and keeps the top) and before the diagnostics: **Command Palette** (⌘K shown: an accelerator, with the renderer's key and the menu's echo deduplicated as Back/Forward are: `TOGGLES` in `keyboard.ts`, in either order; see the packaged smoke below), **Keyboard Shortcuts** (opens the dialog; no accelerator: `?` belongs to the renderer and is a character key Settings can turn off), a separator, **Show Tips Again**. macOS's Help search then finds them by name. Three menu commands join `MENU_COMMANDS` (the preload's allowlist): `palette.open`, `help.shortcuts`, `tips.reset`.

**1.5 The shortcuts dialog lists what it missed.** y / n ("Accept or reject a suggestion") move from `UNLISTED` into Actions as one row showing both keys. ⌘⇧Enter ("Send later") is listed in Compose from a small `COMPOSE_KEYS` list (keys, not commands, like `FORMATTING`), so the send button's own handling stays where it is.

**1.6 Search help shows three more operators:** `to:ana` (who it was sent to), `category:receipts` (in a category; label: too), `-word` (without this word). Ten rows in all. `es`: `para:ana`, `categoria:recibos`, `-palabra`. `picked()` gets their kinds: `to:` and `category:` type like `from:`; `-word` types `-` before a plain query word (`pago` → `-pago`), else `-`.

### Stage 2: the key, after the mouse (the Superhuman pattern)

**2.1 Shortcut nudges.** An icon button or nav row with a key (`IconButton`'s `shortcut`, `NavItem`'s) carries `data-shortcut` on its element. One capture listener on the document (`lib/shortcut-nudge.ts`, installed with the keyboard) counts pointer clicks on them (`event.detail > 0`: a keyboard activation isn't the slow way), per key, in `localStorage` (`terno:shortcut-nudges`, a small JSON map). On the **third** click of the same key, if tips are on, no nudge showed in the last 24 hours, and that key was never pressed for its command, a small hint opens under the button: "Next time, press [E]" (the button's own name is in its tooltip; the hint says only the key). It never takes focus, closes after 4 seconds, on any key or on a click elsewhere, and that key is done for good. Pressing a command's key anywhere (`keyboard.ts`, after its handler runs) marks that command's keys done, so someone who already uses `e` never sees it. Skipped: `escape` (the digest's close) and disabled buttons.

The hint is the tooltip's surface (`bg-popover`, `shadow-menu`, `text-xs`, `<Shortcut>`), placed by the same positioner under the button, one at a time, rendered by one host (`ShortcutNudgeHost` in the app shell) only while a nudge is up.

### Stage 3: tips at the moment

**3.1 Rules for every tip** (`lib/tips.ts`):
- **An off switch:** Settings → General → Keyboard gets **Tips** — "Short hints about things you haven't tried yet. At most one a day." A switch, on by default: `AppSettings.tips` (a new boolean; settings are JSON, no migration). Off: `offerTip` does nothing and nudges don't count.
- **One a day:** `terno:tips-last` holds when the last tip or nudge opened; another opens only 24 hours later. A tip refused by the cap is not marked shown: its moment comes again.
- **Interest first:** `tipMoment(id, target, after)` counts the moment (`terno:tips-moments`, a JSON map) and offers the tip from the `after`-th time on. `offerTip` stays for tips whose moment is the first time (the two existing ones keep their behavior).
- **Retire on use:** `retireTip(id)` marks a tip shown without showing it, called where the feature is used another way.
- **See them again:** `resetTips()` clears every tip key, the moments, the nudges and the day's mark. Reached from Help → Show Tips Again and the palette's "Show tips again" (Settings group), each answered with a snack "Tips will show again."

**3.2 Drag onto a category** (`category-drag`). Moment: a **Move to…** (`moveToCategory` with source `picker`: the picker, the palette, the menu). From the third, the tip points at the category it went to in the sidebar: picture of a list row lifted onto the sidebar row (a "Drag" gesture chip); title "Drag mail onto {category}"; body "Next time, drag conversations from the list onto **{category}** to move them there." Retired the first time a drag moves mail (`source: "dnd"`).

**3.3 Tell AI what goes in a category** (`category-ai-note`). Only while the note is offered (`categoryNoteOffered`). Moment: the person takes mail out of a category: a removal (`removeFromCategory`, reason `user`) or a move that took it out of one (`Filed.left`). From the second, the tip points at that category's sidebar row: picture of the row, a right-click and the menu with **Tell AI what goes here…** under the pointer; title "Help the AI with {category}"; body "Right-click **{category}** and choose **Tell AI what goes here…** A line about what belongs there helps it file new mail." Retired when any category's note is saved.

**3.4 Snippets, inside the draft's footer** (`snippets`). The first inline tip: a quiet line at the start of the footer's row in a draft whose body is still empty, after the person has sent five messages (`sendDraft` resolving true counts the moment), with no snippets and never having opened the snippets page: "Type the same thing often? Save it as a snippet and press ⌘; to insert it." It has a × (Base UI close button) and goes once the draft's body has text. Shown once. Retired by ⌘; or the palette's snippets page. The snippets list is read only when the tip is otherwise due (the RPC happens once). An `InlineTip` component (`components/inline-tip.tsx`) holds the shared parts: the line, its ×, the once-per-install mark, the live region; it obeys 3.1.

### Not in this plan

- No tour, no tip of the day, no dots or badges, nothing over a draft while writing.
- No AI rows or buttons where AI can't run (plan 147); turning AI on stays Settings → AI and the Pro setup step (plan 297).
- No ⌘K keycap in the search field: the field keeps its `/`; the empty reader and the Help menu name ⌘K.
- No Ask item in the Help menu (it would show where Ask can't run).

## 4. Tests

- **Unit:** `tips.test.ts` (the switch, one a day, moments, retire, reset, a capped tip comes back); `shortcut-nudge.test.ts` (third pointer click, keyboard activation ignored, once per key, a pressed key retires it, the daily mark, tips off); `menu.test.ts` (Help's items in order, ⌘K's accelerator, the three commands in `MENU_COMMANDS`); `keyboard.test.ts` (menu `palette.open` echo dropped after the key; `tips.reset`, `help.shortcuts` handled); `shortcut-sections.test.ts` (nothing unlisted by accident; y/n and ⌘⇧Enter listed); `search-help.test.ts` (`picked` for the three new rows).
- **e2e** (`apps/web/e2e/discovery.spec.ts`, one `scenario()` page where they can share it): the empty reader's Ask and Snippets rows with AI and without; the search panel's Ask row opens Ask, and a search that found nothing opens it with the query; ⌘⇧K without AI shows the snack and Open Settings lands on AI; the shortcuts dialog's new rows; the nudge after three clicks on Star (and not after `s`); tips (`test.use({ tips: true })`): the drag tip on the third Move to…, not after a drag; the AI-note tip on the second removal; the snippets line after five sends; the Settings switch off shows none; the palette's Show tips again brings one back; a second tip the same day waits.
- **Screenshots** of every place, light and dark, looked at.

## 5. Perf and resources

- One capture click listener doing a `closest("[data-shortcut]")` per click; no work on keys beyond a set lookup and a rare `localStorage` write.
- No timers at rest: the nudge's 4 s timer exists only while it's up.
- The snippets list is read only when the snippets tip is due, once.
- Nothing on a list, search or reader hot path; no new render subscriptions in rows.

## Revisions after the Codex review

### Plan critique (12 points)

1. *Ask from search would ask at once:* `askFrom.question` calls `askQuestion` on mount, which sends the words to the provider. Search's row now only **fills in** Ask's field: a new `askFrom.draft`, which the question page takes on mount into a fresh question (`newQuestion()` and its field set, nothing sent; Enter asks). While an answer is running it's ignored and Ask opens as ⌘⇧K does. The palette's own row keeps asking directly. e2e: opening and dismissing it sends no `ai.ask`.
2. *Search and Ask cover different mail:* the Ask row shows only when the search looks everywhere (no focused account, no space), and never in a filtered empty list (`UnreadEmptyState`). Its words say "your mail", which is what Ask reads.
3. *⌘⇧K's snack:* only with nothing modal open (the same guard as opening Ask), with settings loaded, never for a repeated key (`ask.open` joins the commands whose repeats are dropped), and as one snack with a fixed id, so pressing again replaces it. Dev mode's AI off stays silent; the Ask switch and a missing provider each have their own words.
4. *One owner for ⌘K on the desktop:* as Edit → Find (plan 317): the menu's accelerator owns ⌘K there and the renderer leaves the key to it (`MENU_OWNED`, under the preload's `menuOwnsFind` flag, renamed nowhere: a new `menuOwnsPalette` flag beside it); the web keeps the renderer's binding. `desktop.d.ts` lists the three new commands; `tips.reset` and `help.shortcuts` are plain menu commands with handlers. The packaged smoke checks Help's items and ⌘K.
5. *A tooltip's key isn't a command:* the nudge resolves the key to its command through the bindings (`DEFAULT_BINDINGS`) and skips a key with none, a character key while character keys are off (Settings), and a click whose button is gone a frame later (Archive replacing the conversation); the day's slot is spent only when the hint is actually on screen. A command run from its key retires it.
6. *One admission point:* `lib/tips.ts` gains `admit()`, the single check at **display** time for all three kinds (popover tip, inline tip, nudge): tips on, nothing shown in the last 24 hours (one key shared by every window), and it writes the mark. Reset, a retire and the switch turned off clear what's pending or showing. The e2e default (no `tips`) turns the Tips setting off as well as seeding the tip keys, so no other spec meets a nudge.
7. *The new category tips won't move the sidebar:* they open only when their row is already in view (a `Tip` prop, `reveal={false}`; the first-category tip keeps scrolling to its row) and are dropped, not kept waiting, when the row isn't there (a focused account's sidebar, a folded section). Declined: Escape stays the tip's own while it's up (plan 113's review decided it; the tip is never focused and Escape closes it first, then works as before).
8. *Counted from what the server did:* a move counts only when the server reports a change (`addedIds` or a category left), a removal only when it reports `removed > 0`. A gesture counts once. A move that qualifies for both tips offers the AI note's (the newest offer wins, so it's offered last).
9. *The AI-note tip only where the note does something:* `categoryNoteOffered` and AI categorizing turned on (`settings.aiCategorize`), the same test the note's dialog uses to say it's off. The tip names the item with the menu's own string. Retired by a successful save of a non-empty note.
10. *Sends counted once each:* the moment is counted inside the one send operation (not per caller of the shared promise), once per draft key, when it resolves as sent or scheduled. Undo of a send doesn't uncount it (it was still written).
11. *Snippets checked quietly:* a quiet `hasSnippets()` (no error snack; a failure means "don't know", so no tip), checked again for the same empty draft when it answers. The line stays for that draft until its × or the draft closes, so typing never moves the footer.
12. *Negation and the listbox:* the minus row never puts a minus before the words typed (that would turn the search around, and losing the words loses work): it types ` -` after them, ready for the word to leave out, or `-` alone. The roving tab stop counts the rows actually rendered (the Ask row included) and clamps when one goes.

### Code review (15 findings)

1. *Help → Keyboard Shortcuts over Settings closed it (and an edit in it).* It opens only over nothing, as `?` does (`keyboard.test.ts`).
2. *The AI-note tip could show after AI categorizing was turned off while it waited.* It ends when the AI stops reading notes (`ended`).
3. *Search's Ask row with every account's AI off.* It shows only while some account lets the AI read it.
4. *Enter on the Ask row lost the keys' way back* (the row is gone once Ask opens). The search field is where they return (e2e).
5. *A moment's tip could open over a field being written in* (and take its Escape). It's dropped when the keys are in a field or a draft.
6. *Tips turned off in one window go unheard in another.* Declined here: no setting reaches other open windows today (there's no settings event); that's its own change, for every setting.
7. *Another window's hint history.* The key hints read their counts again on a `storage` event, never writing a stale copy over them (unit).
8. *The snippets line could carry over to another draft in the same composer.* It's keyed by the draft.
9. *The snippets check could pass on a draft typed in but not saved yet.* It reads the editor's live text.
10. *A snippets line that's up ignored ⌘;, a reset and Tips off.* An inline tip goes on its retire, on Show Tips Again and on Tips off, for good (e2e).
11. *A move counted from rows on screen that another window changed.* A move counts what it left only when the server moved something (unit).
12. *Words longer than an Ask question.* They aren't offered to Ask (e2e).
13. *The minus row types ` -` after a word.* Declined: kept on purpose (revision 12).
14. *The snippets line was silent to a screen reader.* A polite live region reads it once as it opens (e2e).
15. *The test that opening Ask asks nothing counted saved conversations.* It now watches the page's requests: no `ai.ask` (e2e).

No regression test for 2, 5, 8 and 9: each needs a race between two things the user does (a setting changed while a tip waits, a draft switched in place, a keystroke before an answer), which no fixture stages reliably; their code is the guard (`ended`, `writing()`, the key, the live read).

### Polish after looking at the screenshots

- The drag tip's picture: the lifted conversation covered the Drag chip; it sits under the row now.
- The AI-note tip's body ended "here…." (the item's ellipsis and a period): reworded around the item.
- ⌘⇧K's snack wrapped "→ AI." onto a second line: shorter ("Ask needs an AI. Choose one in Settings → AI.").

### Tests run

- Unit: `tips`, `shortcut-nudge`, `category-tips`, `keyboard`, `search-help`, `shortcut-sections`, `menu` (desktop), the i18n and source scans, `architecture`, settings; pass. `apps/web/src/lib/categorize.test.ts` has 4 failures that main has too (checked on a clean worktree at a4b5dc6be).
- e2e (`e2e` project): `discovery`, `search`, `ask`, `category-inbox-tip`, `followups`, `snippets`, `settings`, `settings-toggles`, `i18n`, `visual`, `controls`, `brand`, `composer-send`, `selection`, `dnd`; pass. `palette.spec`'s two failures happen on main too. `designs`, `design-axe` and `visual` in every style: pass, but `design-axe`'s "Today, the digest, an AI rule and Writing style", which times out on main too.

### The packaged smoke (`apps/desktop/e2e/help.smoke.ts`)

Revision 4 had the menu own ⌘K on the desktop (as Edit → Find does, plan 317), the renderer leaving the key to it. The packaged app showed that the key then never opened the palette (a key the renderer leaves alone didn't reach the menu's accelerator in the test's window, and plan 317 never had this smoke either). ⌘K is too central to rest on that path: the renderer takes the key again, the menu still shows ⌘K, and the second of the two within `ECHO_MS` is dropped whichever comes first (`lastKey` and now `lastMenu`; `keyboard.test.ts`). The smoke, in the background: Help's three items in order with ⌘K on the first; ⌘K opens and closes the palette from the list and from a draft's text; each item reaches the window. `unread.smoke.ts` (the other menu toggle) passes too. Not done: a picture of the native menu (it would take the screen's focus).
