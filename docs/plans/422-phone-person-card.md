# Plan 422: the phone's person card

> Numbered 417 on the phone branch (its commits say so); renumbered 422 when the branch was rebased onto main, which has its own 417.

## The request

> when pressing right now the row of an email or avatar, we are redirecting to the people site, we should not do this, it should show a menu in it with what's pending with them and some recent convos and their details , similar to how we do it on right click on desktop

## What exists

- In the reader, a message's header (avatar, name, date) folds and unfolds the message on a tap. A long press (and VoiceOver's "Open {name}'s page" action) pushes the sender's People page in the tab's stack (`personHref`, `screens/reader.tsx`, `Message`). Your own messages have no long press.
- On the desktop, the person chip's menu (plan 180, plan 281's card: `person-menu.tsx`, `people/person-card.tsx`) shows who they are (face, name, address), what's open between you (two at most, each opening its conversation, "N more in People"), the last conversation between you (subject, day, who wrote last, the stored summary's first sentence), then the actions: New message, Reply to them only, Conversations with them, Open in People, Copy address, More.
- The phone has one menu sheet at the root (`menuSheet`, `ui/action-sheet.tsx`, plan 397/399/400): entries from the bottom, submenus in place, a drag down, Cancel, Reduce Motion. On iOS a row's long press uses the system's menu over a preview (`ContextRow`). A system preview is drawn at a size given before its data is read, and nothing inside it can be pressed, so it can't hold rows that open their own conversations.
- `people.person` takes `conversations` (how many) and `except` (the open conversation, for `lastBetween`). The person page (`screens/person.tsx`) already reads it with People's scope (`usePeopleScope`).

## Design

1. **The long press opens a person card in the menu sheet; nothing is pushed.** The sheet gets an optional `head`, drawn above its entries as the list's header, so the card and the actions scroll as one under the grabber when a small phone can't fit them. A sheet with a head may be taller (78 % of the window, the entries' list alone keeps 60 %).
2. **The card** (`ui/person-card.tsx`, `PersonCard`):
   - Who: their face (44 pt), name, address (selectable, as the page's).
   - **Open between you**: the items not put off under Later, two at most, in People's words (kind · what, its when; late in the danger ink), each opening its conversation; more than two adds "N more in People", which opens their page.
   - **Conversations**: up to three, newest first, never the one open; each is its subject, its day, and who wrote last; the newest has the stored summary's first sentence under it when there is one (never a new AI request). Each opens its conversation.
   - While it reads, the who line alone with a quiet spinner line; a failure says People's "Couldn't load" line. No items and no conversations: the who line alone.
   - Read only while the sheet is open (`useRpc` in the card, which mounts with the sheet), in People's scope, refreshed on the same events as the page.
3. **The actions** (the sheet's entries, under the card): *New message to {name}* (from the account the message came to), *Open in People* (their full page, pushed in the tab's stack as before). Copy address needs a native module the app doesn't have; the address in the card is selectable instead. Reply to them only and Conversations with them wait for the phone's composer and Search to take them (out of scope).
4. **Pressing something in the card** closes the sheet, then opens it, as an entry does: a context from the sheet (`useMenuSheetClose`) hands the card the sheet's own close.
5. **The menu is owned** by the message (`useOwnedMenu`): it closes if the conversation goes or the message becomes another.
6. **VoiceOver:** the header's action becomes "More about {name}" and opens the same sheet; the card's rows are buttons named by what they say.
7. The sheet is the same on Android.

## Revisions after the Codex review

Codex's critique (12 points) against the code:

1. *The request names a press on the avatar, not only a long press.* Taken: the face is its own button (named "More about {name}") that opens the card; a tap on the rest of the header still folds the message; the long press and VoiceOver's action open the same card.
2. *The sheet's host sits outside the boot and the space, so the card would query every account.* Not so here: the opener (the message, inside both) gives the card People's scope and the open conversation as props; the card reads nothing from those providers.
3. *Opening the composer (a native page sheet) while the menu's modal is still leaving would present two modals at once.* Taken: an entry marked `after` (New message, Open in People) and every press in the head run once the sheet has gone: on iOS when the system says its modal is dismissed (`onDismiss`), on Android once it's no longer drawn. Other entries (Done, Later) still act at once.
4. *The head stays drawn while the sheet leaves.* Kept: it's 220 ms, the modal's children unmount when it's gone, and a refresh meanwhile changes nothing seen.
5. *Close the menu on blur; a sender can change under a message id.* Not taken: the sheet is modal (nothing else can be pressed while it's up), and a message's sender never changes.
6. *`people.person` can answer null.* Taken in the card: null is the who line alone, distinct from reading (a spinner) and a failure (People's line).
7. *Your own messages from an alias.* Taken: a message sent from here (`isSent`) has no card, as one from an account's address however it's spelled.
8. *A conversation's sender is its newest received message's, not a reply you sent.* Taken: the card never says who wrote last; a conversation shows its subject, its day, and the stored summary (the newest) or its newest words.
9. *`except` doesn't drop the open conversation from the list.* Already so: the card filters it before taking three, and reads one more than it shows.
10. *Open rows from every place; an item may be the conversation open.* Taken: the card opens conversations from All Mail (the page's place), and one that is the conversation open closes the card onto it, never a second reader.
11. *78 % for the list puts the grabber, Cancel and the home indicator over the budget.* Taken: with a head, the whole panel stays at most 85 % of the window and under the status bar; the list shrinks inside it.
12. *The composer may fall back to another account.* Not taken: the account the message came to is in the conversation open; the composer's own fallback is the composer's rule everywhere.

## Tests

- `menu-store`: `open` keeps a head; `useOwnedMenu` passes it.
- `action-sheet`: a head is drawn above the entries at the top level, not inside a submenu; `useMenuSheetClose` closes the sheet and runs what was asked.
- `person-card`: who, two open items and "N more", Later items left out, conversations without the open one and at most three, the summary under the newest only, loading and failure lines, nothing asked while unmounted; a press closes and opens the conversation.
- `reader`: a long press opens the sheet with the card and the two entries and pushes nothing; your own message has none; VoiceOver's action opens the same.

## Perf and resources

Nothing is read until the long press; one `people.person` with four conversations while the sheet is open, released when it closes.

## Out of scope

Copy address (a native clipboard module), Reply to them only, Conversations with them, Done/Later in the card (the page has them), People's list rows (a tap there still opens the page: it's People's own navigation).

## Astra's code review

Eight findings; what each became:

1. *Open in People led to a dead end where People isn't offered* (no AI: the backend has no page for anyone). Fixed: the entry shows only where AI features are offered (`aiFeaturesOffered`, the backend's own gate); otherwise the card is who they are alone and reads nothing. Test: `message-header.test.tsx`, "without People".
2. *A pending action is lost if another menu replaces a closing one before it's dismissed.* Not taken: the sheet is modal, and opening another menu takes a long press or a swipe's More, longer than the sheet takes to go (220 ms, then the system's dismissal).
3. *Own-address detection disagreed with People (+tags, aliases).* Fixed: the conversation's identities, as Reply's (`identitiesIn`: your accounts by `personKey`, and every address a sent message here came from), plus a message sent from here. Test: "none for your own".
4. *An address-only sender had no selectable address.* Fixed: the heading is selectable when it is the address. Test: "an address alone".
5. *A failed refresh left stale items without a word.* Fixed: the failure line shows over what's kept, as the page does. Test: "a refresh that fails".
6. *The dismissed menu kept the message (its bodies) until the next one.* Fixed: the host lets the last menu go once it's gone, and the opener keeps only the address, name, account and conversation id. (No unit test: what's retained isn't observable from the tree.)
7. *The reader's tests never drove the reader.* Fixed: the header is its own component (`ui/message-header.tsx`), tested with the real opener and menu store: face, long press, VoiceOver's action, the fold, your own, a preview, and the sheet closing with the message.
8. *The Android test couldn't catch an early run.* Fixed: the sheet's way out is held; nothing runs while it's still drawn, then exactly once.
