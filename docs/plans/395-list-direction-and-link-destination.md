# Plan 395: the list's direction, no Unread in Sent, and where a link goes

- **Status:** built (awaiting landing).
- **Builds on:** 871d4bed1.

## The request

> fix them all

Three bugs from our own audit, in plain words:

1. After moving up the list (k or ↑), archiving or deleting the open conversation opens the one *below* it, so the user's next k goes back over ground they've covered. The step should keep going the way the user was moving.
2. The All | Unread switch shows in Sent (and the request names Drafts too), where unread means nothing.
3. Nothing shows where a link in a mail really goes. Hovering or keyboard-focusing a link should show its real destination quietly, like a status line, so a link whose words say one place and whose address goes to another can be seen before it's clicked.

## What exists

- **The step after a removal** is `stepPast` in `apps/web/src/lib/actions.ts`: the next row below that isn't being removed, else the nearest above, opened as the app's (`setAppOpened`, plan 158) so Undo can put the open row back as the app's. `leaveList` (thread actions) and `leaveRows` (Today's Done/Remove/Later on the Inbox list, Reminders' clear) call it. What matters has its own (`leaveFeed`, plan 213), and so does People.
- **The cursor's steps** are `move(delta, byKey)` in `apps/web/src/lib/keyboard.ts` (j/k, ↓/↑, and List's Newer/Older buttons with `byKey` false). It keeps `lastStepAt` (plan 360, a timestamp for rapid steps) and nothing about the direction.
- **Selection provenance** lives in `state/app.ts`: `openedSelf` says whether the app opened the row; every `setApp` write of `selectedId` makes it the user's (`noteSelectionWrite`). Undo captures the selection in `selectionBefore()` and puts it back with `restoreSelection` (`actions.ts`), only while nothing newer was chosen.
- **Coverage today:** `page.test.ts` ("an action that takes the open thread away returns to the list, the cursor on the next thread", "an action on the list page, or in Split, changes no page") and `e2e/triage.spec.ts` ("e archives, advances to the next thread, and Undo restores it"). Nothing covers the direction.
- **The quick filters** (plan 12, generalized in plan 15): `activeFilter` in `lib/unread-filter.ts` reads the mailbox's remembered filter, none in Review, Reminders, Follow-ups, Put away, What matters, People and a preview. `setListFilter`/`toggleUnreadFilter` in `lib/unread.ts` write it (⇧U, ⇧A, the palette, the controls). The header shows them as a segmented All | Unread plus a More filters menu (`FilterControl`, designs with `quickFilters: "menu"`) or as chips (`QuickChips`, `"chips"`). `useOfferedFilters` already leaves Starred out of the Starred view, but only in the controls: a remembered filter still applies.
- **Drafts:** Terno has no Drafts mailbox. Drafts are the strip over the list (`drafts-strip.tsx`); the server's Drafts folder is a role folder kept out of an account's folder list (`packages/mail/src/imap.ts`; a provider's own system labels likewise). So the switch only reaches the Sent view (every account's, one account's, a favorite of it).
- **Mail bodies:** HTML mail is a sandboxed frame without scripts (`components/mail-body.tsx`, `MailFrame`'s `finish()` wires the frame's document from the parent: clicks, the menu, keys). Plain text is `TextBody`, its URLs made `<a>`s. Both live under `MailReaderView` (`components/mail-reader-view.tsx`), the reader's wrapper that also hosts the full message view; held messages (plan 182) have their own.
- **Plan 284** (the link menu) left "a link's destination shown" out of scope. This plan takes it up, for hover and focus (not in the menu).

## Design

### 1. The step keeps the user's direction

- **A new tiny module, `state/travel.ts`:** which way the keys last moved the cursor, tied to the row they moved it onto. `noteTravel(id, dir)` records it; `travelOf(id)` answers `-1` (up) only while that row is still the one the step landed on, else `1` (down). Tying it to the row means any other selection (a click on another row, a search, a reload choosing another, Shift+j's range) is down again without every writer having to say so. `forgetTravel()` lets a click on the *same* row reset it too (`select.ts`'s press, the one place a click selects a row).
- **`move()`** records the direction of every step it makes (j/k, ↓/↑, and Newer/Older on List's page, which are the same steps by button). A step that goes nowhere (the first row and k again) records nothing.
- **`stepPast`**: the direction of the open row decides which neighbour comes first; the other side is the fallback, as today. The row it lands on keeps the direction (`noteTravel` after `setAppOpened`), so archiving up a run of conversations keeps going up.
- **Multi-select removals:** the step skips every removed row either way, as today.
- **Undo:** `SelectionBefore` keeps the direction (`travelOf(selectedId)` before the action); `restoreSelection` writes it back with the row, so after Undo the next Archive goes the same way. (Only when Undo puts the selection back at all: a newer choice in between keeps its own.)
- **Both layouts:** List's page closes first then the cursor steps (unchanged order); Split opens the stepped-to row. Same function, so both get it.
- **Not here:** What matters (`leaveFeed`) and People have their own stepping; they keep it (out of scope).

### 2. No Unread in Sent

- **One rule, in `lib/unread-filter.ts`:** `offersFilter(mailbox, filter)` says whether a filter means anything in a mailbox: Unread not in Sent, Starred not in Starred (moved here from `useOfferedFilters`). Everything else is as today.
- **`activeFilter`** reads a remembered filter the mailbox doesn't offer as none, so a remembered Unread in Sent stops filtering the moment the switch is gone (the stored value stays; it's harmless and goes if the user ever sets another filter there). Nothing is migrated.
- **`setListFilter`** refuses a filter the mailbox doesn't offer, so ⇧U in Sent does nothing (as in Review). ⇧A still clears any other filter.
- **Controls:**
  - `menu` designs: without Unread there's no segmented control; the More filters button stays alone (With attachments, Starred, From people, To reply to still mean something in Sent), named **Filters** since there's nothing to be "more" than (`list.filter.menu`, `list.filter.menuOn`).
  - `chips` designs: All plus the offered chips (Unread's chip simply isn't offered).
  - The palette: "Show only unread" isn't offered in Sent; the other filters still are.
- **Drafts:** nothing to hide (no Drafts mailbox, above). Said in the report and under Decisions.

### 3. Where a link goes

**What the user sees.** Hovering a link in a mail body (an HTML frame or a plain text one), or reaching it with Tab, shows one small line at the reader's bottom-left, like a status line: the link's **host** in the ink, then the rest of the address (path, query) muted and cut with an ellipsis. It sits on the popover surface (`bg-popover`, `text-foreground` for the host, `text-muted-foreground` for the rest; both pairs in `CONTRAST_PAIRS`), the tooltip's radius, caption size and menu shadow, one line, never wider than the reader's column. It's not a control and takes no pointer events.

- **What it says:**
  - `https://example.com/a/b?c` → **example.com** /a/b?c. The scheme is left out for https; an `http://` link shows it muted before the host, since it isn't encrypted.
  - The host is the parsed URL's hostname: a user part (`https://bank.test@evil.test/`) is never shown as the host, and an internationalized name shows in its ASCII form (`xn--…`), so a look-alike name can't pass for another.
  - `mailto:` shows the address (a click starts a draft to it, plan 311).
  - Other schemes show the whole address muted; in-page anchors (`about:srcdoc#…`) and unparseable addresses show nothing.
- **A mismatch hint:** when the link's visible words are themselves an address (they start with `http://`, `https://` or `www.`) on a different site than where it goes, the line ends with "not *bank.test*" in the destructive ink (`destructive-ink` on `popover` is a pair). Same site means equal after `www.`, or one a subdomain of the other (`bank.test` and `secure.bank.test`). Bare words like `bank.test` aren't read as an address (`file.pdf` would be one): a follow-up if wanted.
- **Where:** inside `MailReaderView`, over everything (absolute, so it never reflows the reader), at the bottom on the reader's column (`READING_COLUMN`, with the scroller's stable gutter mirrored as the toolbar does), the line's text on the column's content line (the box sits out by its own padding), above a snack or the pinned inset (`bottomInset`, as the reader's dock). One instance per view, so the full message view and a held message get theirs.
- **When it goes:** on mouse-out of the link, on blur, when the user scrolls (any scroll under the document while it shows), when the frame's document is replaced or the message unmounts. Moving straight from one link to the next swaps the words with no gap.
- **Keyboard:** a link focused with Tab shows it (`:focus-visible` in the frame's document, so a click's focus doesn't leave it hanging, plan 54).
- **Motion:** fades in and out with `duration-fast` (the `--motion` cap; none when motion is reduced or off). No movement.
- **Screen readers:** the line is `aria-hidden`; the destination is on the link itself as its description (`aria-description`, set when the frame's document is set up), "Goes to example.com", or "Goes to evil.test, not bank.test" on a mismatch. Only where the words don't already say the host (a link whose words are its own address gets none), so plain text links, which always say their address, get none.
- **Privacy:** nothing is fetched; it's the `href` the mail already has.

**Architecture.**
- `lib/link-peek.ts`: the pure part, `describeLink(href, words)` → `{ scheme?, host, rest, mismatch? }` or null, plus `createLinkPeek()`, a tiny external store per reader view (`show(link, source)`, `hide(source)`, `subscribe`, `get`), so a hover re-renders only the line, never the mail.
- `MailReaderView` creates one peek and puts it in its context; `components/link-peek.tsx` renders the line from it (`useSyncExternalStore`).
- `MailFrame` (`mail-body.tsx`) listens on the frame's document from the parent: `mouseover`/`mouseout` and `focusin`/`focusout` on `a[href]`, and sets the descriptions in `finish()`; its `detach` hides the line. `TextBody`'s links do the same with React handlers.

### 4. Copy (en / es)

| key | en | es |
|---|---|---|
| `list.filter.menu` | Filters | Filtros |
| `list.filter.menuOn` | Filters: {name} is on | Filtros: {name} activo |
| `reader.link.not` | not {host} | no {host} |
| `reader.link.goesTo` | Goes to {host} | Lleva a {host} |
| `reader.link.goesToNot` | Goes to {host}, not {shown} | Lleva a {host}, no a {shown} |

## Tests

- **Unit, `lib/page.test.ts`** (the step's home): k then Archive goes up, in List and Split; the direction carries through two Archives; at the top it falls back to below; a multi-selection's removal skips every removed row going up; a click resets to down; Undo puts the direction back with the row.
- **Unit, `lib/unread-filter.test.ts`:** `offersFilter`; `activeFilter` ignores a remembered Unread in Sent and keeps it in the Inbox.
- **Unit, `lib/link-peek.test.ts`:** host and rest, http shown, user part, IDN, mailto, other schemes, in-page anchors, the mismatch rule (www, subdomains, look-alike suffix), descriptions.
- **e2e, `triage.spec.ts`:** k then e opens the row above, Undo, and e again goes up (one scenario added to the existing test).
- **e2e, a Sent scenario** (`triage.spec.ts` beside ⇧U): a remembered Unread on Sent shows no switch and filters nothing; ⇧U does nothing there.
- **e2e, `link-peek.spec.ts`:** hover an HTML link shows host + path, mouse-out hides, a mismatched link says so and its description is set, Tab to a link shows it, a scroll hides it, a plain-text link shows it, the reader's layout doesn't move (the column's box is the same with and without it).
- **Screenshots:** light and dark, Atelier and one other design, looked at.

## Performance

- The step: two `find`s instead of one, over the loaded rows, as today.
- The filter: one more comparison in `activeFilter`.
- The link line: a hover writes one tiny store; only the line re-renders. Setting descriptions walks the frame's links once per document (`d.links`, a URL parse each: a few hundred at most in a newsletter, well under a millisecond), in the same `finish()` that already walks every tab stop. The scroll listener exists only while the line shows. No gate is touched; `test:ui-perf`'s reader open covers `finish()`.

## Out of scope

- What matters' and People's own steps after a removal.
- The destination in the link's right-click menu (plan 284's), and bare domains as words for the mismatch hint.
- Links in the composer's own text.

## Decisions for the owner

- **Newer/Older on List's page count as moving:** they step like j/k, so they set the direction too. A click on a row resets it.
- **Sent keeps its other filters** (With attachments, Starred, From people, To reply to); only Unread goes. The lone menu button is then called "Filters".
- **Drafts:** Terno shows no Drafts mailbox (drafts are the strip over the list), so there was no switch to hide there.
- **The mismatch hint** reads only words that start like an address (`http(s)://`, `www.`).

## Revisions after the Codex review

Codex read the plan against the code and made 12 points. What changed:

1. **An old direction came back with the same row** (leave the mailbox, come back, the list reopens the same conversation). The direction now lives in `state/app.ts` beside `openedSelf`, and any write that changes `selectedId` forgets it (`setApp`, `setAppOpened`, `setListAutoSelection`, through one `useApp` subscription). `move()`, `stepPast` and Undo write it back right after their own write. A write of the same row (Enter opening List's cursor) keeps it.
2. **Checks aren't cursor choices.** Only a plain click on a row forgets the direction (not ⌘- or ⇧-click, which check rows). *(Built differently from Codex's suggestion:)* ⇧J/⇧K move the cursor as they grow the range, so they record their direction like j/k: a range grown upward and archived steps on upward. A clamped ⇧K that doesn't move the cursor changes nothing.
3. *(Skipped, already true before this plan:)* Undo in an Unread-filtered list can bring back a read row the reload leaves out. That isn't about direction, and it doesn't change here.
4. **`stepPast` treated a conversation outside the loaded rows as row 0** and skipped the first row. A missing index now means "before the first row", so down finds the first remaining row and up falls back to it. The scan walks indexes instead of copying and reversing the window.
5. **The palette's Unread flag gated every filter.** The palette and the header now both build their filter list from one rule (`offeredFilters`), and Show all comes from `activeFilter`.
6. **The menu-only Sent header lost All and the empty state's focus target.** The lone Filters menu gets an **All** item at its top. The filtered-empty state's Show all moves focus to that menu's button when there's no All segment or chip.
7. *(Kept as it is:)* the desktop's View → Filter by Unread is always enabled. It already does nothing in Review and Reminders, where the renderer decides (plan 12). Sent follows the same rule.
8. **The line says what a click does.** It's built from `linkAt` (plan 284's parser, on the raw `href`): only a valid `mailto:` (its addresses) and `http(s)` links, the ones `openLink` opens. Fragment-only and empty links show nothing, and the host includes a non-default port. Other schemes show nothing, since a click on them does nothing.
9. **Ownership.** The peek keeps hover and focus apart (hover wins while there is one), each tied to the element that set it. A `mouseout` into a child of the same link is ignored (`relatedTarget`). A frame's `detach`, or a plain-text body's unmount, clears only the entries whose element is in its document or subtree.
10. **Tab scrolls the reader to the link it focuses, and a blanket scroll handler would hide its own line.** A scroll now clears only the hover entry. A focused link's line stays until blur: the link it names is still the one focused.
11. **Alignment:** the store lives in `MailReaderView`. The line is mounted by each surface that owns a column (the reader, inside its `@container` with its dock inset; the held message; the full message view with its own padding).
12. **Descriptions off the first paint:** they're set in an idle callback after `finish()` (no layout reads), and again on `focusin` for the link focused. A mail-written `aria-description` on a web link is always replaced or removed, so a mail can't describe its own link. The words compared are the link's accessible name (`aria-label`, else its text).

## What the Codex code review changed

One round (11 findings). Fixed, each with a regression test unless said:

1. **Tab to a link while the pointer rests on another showed the hovered one,** while Enter opens the focused one. The link the user went to last (pointer or Tab) now wins; the pointer moving to a link takes it back (`link-peek.test.ts`).
2. **A mail's own `aria-describedby` is heard before `aria-description`,** so it could hide the destination. It's removed from a link that gets its destination (`link-peek.test.ts`).
3. **A `//host/path` link opens with the page's scheme but showed nothing.** The line and the description now read the link as the click does: the resolved address, nothing for an empty or in-page link (`link-peek.test.ts`).
4. **A long claimed site could squeeze out the real host** in a narrow pane. The host gives way last: the rest and the claimed site are cut first (layout only; seen in the screenshots).
5. **A search looks everywhere (plan 64),** so from Sent or Starred every filter means something there. *(Built, then taken back in round 2, below:)* a search inherits its mailbox's filter, so this brought a hidden remembered Unread back in Sent's searches.
6. **A search for the open row, and back, kept the direction** when both lists opened the same row. Another list now forgets it, whatever it opens (`page.test.ts`).
7. **⇧K kept the direction, against revision 2's words.** Kept as built: the revision now says why (above).
8. **The line sat over a snack in the full message and held message views.** The line reads the snack's and the pinned draft's inset itself, in every view (layout only).
9. **A `mailto:` link said its address only on screen.** A screen reader now hears "New message to …" when the words aren't the address (`link-peek.test.ts`).
10. **An address followed by a caption** ("www.bank.test — sign in") wasn't read as naming a site. The first word is read (`link-peek.test.ts`).
11. **The first line snapped in:** it mounted already opaque. The box is always there (empty and transparent until the first link), so the first one fades in too (motion; looked at, no test).

### Round 2 (8 findings)

- **Fixed:** the pointer moving on the link it rests on, after a Tab elsewhere, says that link again (`pointerMoved`, `link-peek.test.ts`). Punctuation after an address in a link's words ("www.example.test, our help site") isn't read as part of it (`link-peek.test.ts`). The host no longer has a width cap: it gives way last. Cancelling an action preview forgets the direction moved in it (the preview is another list).
- **Taken back:** round 1's "a search offers every filter". A search inherits the mailbox's filter (plan 12), so a hidden Unread remembered in Sent came back in Sent's searches and hid read results that the palette had just previewed. A search from Sent or Starred now follows its mailbox's rule (`unread-filter.test.ts`). Typing `is:unread` still works there.
- **Not changed (rare, or the click's own behaviour):**
  - an address link whose words contain the address inside a longer one, and a name given by `aria-labelledby`;
  - a `//host` link in the packaged desktop app, which resolves against the app's own scheme, so a click does nothing there either (a follow-up for the click and the line together);
  - a `mailto:` to several addresses, which plan 284's parser doesn't read as one draft, so the line says nothing there.
