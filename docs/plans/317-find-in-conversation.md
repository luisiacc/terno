# Plan 317: find in the conversation (⌘F)

- **Status:** in progress.
- **Builds on:** plan 158 (a search's words marked in the reader, counted, stepped with ⌘G).
- **Request (verbatim):** "if i press cmd+f (ctrl+f on windows or linux) inside a email details, i expect a search box to pop up to search things inside the email details, lets build this and make it intuitive and easy to use, as well as clear." (With a screenshot of a designed newsletter, AcuMicro's Cyber Monday mail, open in the reader.)

## 1. What exists

- **Nothing answers ⌘F in the reader.** On the desktop the key does nothing; on the web the browser's own find opens, searches the whole app (list, sidebar) and can't see into a mail's frame. Settings handles ⌘F itself (plan 203).
- **Plan 158's marks** (`lib/reader-marks.ts`): a list search's body needles are marked where the mail is drawn: DOM `<mark data-reader-match>` inside an HTML mail's frame (`markDocument`, run by `HtmlBody` on load and when the needles change), React `<mark>`s in a plain-text body (`markTextParts` → `Marked`). Both bounded (400k characters read, 300 marks per body). `readerMarks(column)` lists them in reading order, skipping hidden ones and those past a frame's 20,000 px clip; `revealMark` scrolls the reader (never the frame) to one.
- **`ReaderMatches`** (`components/reader.tsx`): a slim line under the reader's toolbar, on the reading column, while a search's words show in the conversation: "2 of 7 in this conversation", Previous/Next, ⌘G/⇧⌘G through its own `document` keydown listener (not the keymap, and never from inside a mail's frame, whose keys don't reach `document`).
- **Matching** (`core/search/match.ts`): `matchParts(text, needles)` finds whole folded words (a prefix for the word being typed), as the search engines read a query.
- **Keys**: `resolveKey` (`core/keybindings`) + `installKeyboard` (`lib/keyboard.ts`); `DECIDES` handlers leave a key they don't take to the browser. A mail's frame forwards only print and navigation keys (`forwardPrintKey`, `forwardNavKey`). The desktop menu sends commands to the renderer; a key the renderer handled also arrives as the menu's echo (plan 24), which `TOGGLES` drops for Back/Forward only.

## 2. Design

### What the user sees

⌘F (Ctrl+F off Mac) with a conversation in the reader opens a **find bar** on the slim line under the toolbar, where plan 158's match line sits (the toolbar never changes shape), on the reading column:

```
[🔍 Find in conversation            ⓧ]   3 of 12   ⌃ ⌄                Done
```

- The field (BoardUI's Search Field, already ported) takes focus. Typing marks every match in the open messages at once, with the same tint plan 158 uses; the current one has the ring, and the reader scrolls to it (a third of the way down; nothing moves if it's already in view).
- **Where it starts:** the first match at or below the top of what's on screen, so ⌘F in the middle of a long mail doesn't jump back to its top; while typing, the current match stays the current match while it still matches, otherwise the next one after it.
- **Count:** "3 of 12"; with nothing found, "No matches" (muted, no red: a find that finds nothing isn't an error); with an empty field, nothing.
- **Steps:** Enter / ⇧Enter in the field, the ⌃ ⌄ buttons, and ⌘G / ⇧⌘G from anywhere in the window, a mail's frame included. They wrap.
- **Close:** Esc in the field or **Done**. The marks go, focus returns where it was before ⌘F (else the reader), and the reader stays where the last match put it (position is never lost).
- **Again:** ⌘F while the bar is open puts focus back in the field with its text selected. Reopened in the same conversation, the field holds the last phrase, selected (typing replaces it). Text selected in the mail when ⌘F is pressed (one line, ≤ 100 characters) starts the field instead, as Safari does.
- **Another conversation** closes the bar (it belongs to the conversation it was opened in); its phrase is forgotten.
- **A list search's marks** step aside while the bar is open (one set of marks at a time, one line), and come back when it closes, without scrolling.

### How it matches

Find matches **what the user typed, anywhere in a word** (Ctrl+F everywhere does: "puncture" finds "Acupuncture", "$425" finds "$425"), folded the way search folds (case, accents: "cafe" finds "Café"), whitespace runs in the phrase matching any whitespace in the mail (line breaks, non-breaking spaces). New in core: `phraseParts(text, phrase)` → `MatchPart[] | null`, beside `matchParts`.

**Across inline elements:** a phrase spanning styling ("code <u>BLACKFRIDAY</u>", "<span>$</span><span>425</span>") is found. `markDocument` reads a frame's text as one string per block (a block element or `<br>` ends a line, as `textOfHtml` already treats them), matches on it, and wraps each piece of a match in its own `<mark>`; the pieces of one match share a group, count once and take the ring together. Search's word matching runs through the same walk, so a search word split by styling is now marked too.

### Shape of the change

- **`BodyMatch`** (`lib/reader-marks.ts`): what the reader marks in a body, `{ key: string; parts(text): MatchPart[] | null }`, one object per query (compared by identity). `searchBodyMatch` wraps plan 158's needles (cached per query, as `useSearchMarks` is); `findBodyMatch` wraps a phrase. `markDocument`, `markTextParts`, `htmlHolds`, `textHolds`, `firstHolding`, `HtmlBody`'s and `TextBody`'s `marks` take a `BodyMatch` instead of needles; the row and subject marks keep needles (`Marked`, untouched).
- **`useBodyMatch()`**: the find bar's match while it's open in this conversation (null with an empty field), else the search's. Every reader call site of `useSearchMarks()?.body` moves to it (the reader's three; the subject keeps the search's).
- **Find state** (`lib/reader-find.ts`, a small zustand store): `{ threadId, open, phrase, focusSeq }`, and the commands: `openFind()` (says whether it applied), `closeFind()`, `stepMatches(by)`. A conversation that can be searched registers itself (`findHost`), as `conversationKeys` does for N/P: only a conversation that's shown (Split, or List's conversation page), loaded, and not covered by the full-message view or a dialog.
- **`ReaderMatches`** becomes the one line for both: the search's form (count + steps, as now) and the find form (field + count + steps + Done). Its stepping moves into a module ref (`matchSteps`) the keymap calls; its `document` listener goes.
- **Folded messages:** as plan 158 does for a search, the first folded message holding the phrase opens, but only when none of the open messages holds it (typing "e" never unfolds the conversation).

### Keys and menus

- Keymap: `reader.find` (`mod+f`), `reader.findNext` (`mod+g`), `reader.findPrevious` (`mod+shift+g`), all allowed while typing (a chord types nothing), none under a dialog. They're `DECIDES` commands: with nothing to find in (no conversation shown), ⌘F is left to the browser on the web, and ⌘G does nothing.
- **A mail's frame** forwards the three chords (`forwardFindKey`, beside `forwardPrintKey`), so ⌘F works after clicking into a mail, and the browser's own find never opens over it.
- **Desktop menu:** Edit → Find ▸ Find… ⌘F, Find Next ⌘G, Find Previous ⇧⌘G (where every Mac app keeps them), sent to the renderer. The menu's echo of a key the renderer just handled is dropped for every command (it was only Back/Forward), so ⌘G steps once; key repeat stays for ⌘G.
- **Discoverability:** the shortcuts dialog lists the three; the palette offers "Find in Conversation" (⌘F) in its conversation group.

### Copy (en / es)

| key | en | es |
| --- | --- | --- |
| `reader.find.field` | Find in conversation | Buscar en la conversación |
| `reader.find.none` | No matches | Sin coincidencias |
| `reader.find.count` | {at} of {count} | {at} de {count} |
| `reader.find.done` | Done | Listo |
| `menu.find` / `menu.findEllipsis` / `menu.findNext` / `menu.findPrevious` | Find / Find… / Find Next / Find Previous | Buscar / Buscar… / Buscar siguiente / Buscar anterior |
| `shortcuts.find` / `shortcuts.findNext` / `shortcuts.findPrevious` | Find in conversation / Next match / Previous match | Buscar en la conversación / Siguiente coincidencia / Coincidencia anterior |
| `palette.find` | Find in Conversation | Buscar en la conversación |

The field's group is named "Find in conversation"; the count is a polite status region; Previous/Next keep `reader.match.previous/next`.

## 3. Tests

- **Unit, core:** `phraseParts`: anywhere in a word, case and accents, whitespace runs, punctuation, a phrase longer than the text, an empty phrase, offsets in NFC text with folded expansions.
- **Unit, `reader-marks.test.ts`:** `markDocument` across inline elements (one match, two marks, one group), not across blocks or `<br>`, the bounds, unmarking restores the text exactly; `readerMarks` counts a group once; search needles still mark as before.
- **Unit, keys:** `resolve.test.ts` for the three bindings (while typing, not under a dialog); `keyboard` echo: a menu command right after the same key is dropped, ⌘G repeat still steps.
- **Unit, desktop:** `menu.test.ts`: Edit → Find holds the three items with their accelerators, in both languages.
- **e2e (`reader-find.spec.ts`, one `scenario()` page):** ⌘F opens the bar with focus in the field; typing counts and marks in an HTML mail and a plain-text one; Enter/⇧Enter/⌘G step and wrap and scroll the reader; a match split by styling is found; "No matches"; ⌘F from inside a mail's frame; Esc closes, focus returns, the marks go, the reader doesn't move; reopening keeps the phrase selected; opening another conversation closes it; a list search's marks come back without scrolling; a folded message holding the phrase opens. axe on the open bar (light and dark: `design-axe.spec.ts`).
- **Screenshots** in light and dark, in macOS and Lumen; the field, count and Done on the column's line.

## 4. Performance

- Marking is bounded as plan 158's is (400k characters, 300 marks per body), now per keystroke while the bar is open. The walk reads each text node once and builds the block strings without layout (tag names, never computed style). A perf gate (`reader-marks.perf.test.ts`): marking a 400k-character designed mail stays under 30 ms.
- Nothing runs until ⌘F; closing removes every mark and listener. No timers.

## 5. Out of scope

- The full-message view (plan 272's long mail, in sections): ⌘F there does nothing for now; its sections render one at a time, so a find would have to page through them.
- The conversation's headers (sender, subject, chips): find searches what the messages say.
- Matches past a frame's 20,000 px clip (plan 158: "Show full message" is the way there).
- Case-sensitive or whole-word options.
