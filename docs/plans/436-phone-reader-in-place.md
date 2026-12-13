# Plan 436: the phone reader "In Place"

## The request (verbatim)

> we have this view for a thread, i think we can make this better, the title i think its way too big, i want to see 3 proposals from you ,3 from astra 6.3 about changes here, i want to see and get the feel that this is a premium email app

Six proposals were drawn into one template (light and dark, the same made-up order email). The owner's pick:

> i like astra in-place one, lets make sure there is still good ux tehre, like pressing the email lets me copy the email, long pressing the avatar or name shows that contact card

The mock-up: Astra's "In Place" (`/private/tmp/claude-501/…/reader-props/fragments/a3-in-place.html`, light and dark in `out/a3-in-place.png`). Its idea: the inbox row opens in place, with the sender and subject at the same 15 pt (plan 427's row), and Back moves beside the toolbar so the top of the screen belongs to the conversation.

## What exists

- `screens/reader.tsx`: `Reader` sets an empty native header (iOS's glass Back at the top left), `Conversation` draws the subject in `type.title` (28 pt bold, wrapping to four lines on an order number), then `ReaderAi` (the summary card: "Summary", "Written with AI" when ready), `ThreadFollowups`, every `Message` (a `MessageHeader` and the body), and drafts. `Toolbar` gives `ReaderToolbar` Archive and Delete (the place's first two acts), Reply and More.
- `ui/message-header.tsx`: a 36 pt face, the name in `headline`, the day, then the address (open) or the snippet (folded). A tap on the row folds the message; a long press on the row, the face pressed, or VoiceOver's action opens the sender's card (`usePersonMenu`, plan 422). None for your own addresses.
- `ui/reader-toolbar.tsx`: iOS uses `Stack.Toolbar` with a flexible spacer between every button, so each is its own glass circle; Android draws a bar of the same buttons.
- `ui/thread-row.tsx` and `ui/row-text.ts` (plan 427): the row's sender line is a 20 pt face, the name, the count and the date, then the subject at the same 15 pt, told apart by tone.
- The phone has no clipboard yet: no `expo-clipboard`, nothing copies.

## Design

### 1. The top of the page is the row

The page opens on what the list row showed, in the row's own type:

- **One message** (most mail): that message's header leads. Line one: the 20 pt face, the name at `subhead` (15 pt) weight 500 in `byline` ink, a small chevron, and the date (`messageDate`) at `footnote` on the right. Line two: the address at `footnote` in `snippet` ink. Then the subject at `subhead` size and `headline`'s weight (15 pt semibold) in `ink`, then the summary card, then the body. The message has no second header below; it is always open (there's nothing to fold it into).
- **Several messages**: the row's sender line leads (face, `from`, count, date: the same pieces `threadRowText` gives the list), then the subject and the summary card. Each message follows with its own header in the same small style (face 20, name, chevron, date; the address while open, the snippet while folded), a hairline between them as today. A tap on a message's header row folds or opens it, as today.

The subject is `selectable`, so a long press copies it whole.

### 2. Long references fold

A run of 16 or more letters and digits without spaces that has at least 6 digits (an order or ticket number) shows as its first 7 characters, an ellipsis and its last 4: "(#PO-211…0331)", in `byline` ink at regular weight. A tap on the subject shows every such run whole; another tap folds them again. VoiceOver always reads the subject whole and offers the tap as an action ("Show full subject" / "Fold long numbers"). A pure function, `foldedSubject(subject)` in `apps/mobile/src/lib/subject-fold.ts`, returns the parts (text, folded run) and whether any run folded; with none, the subject is a plain line and the tap does nothing.

### 3. Who sent it: the card; their address: copied

- **The name and the face** open the sender's card (`usePersonMenu`, plan 422) on a tap and on a long press, one target 44 pt tall (the chevron says it opens something). VoiceOver: a button named "Northwind, open contact card" (the existing `mobile.reader.person` string).
- **The address** copies on a tap and on a long press: `Clipboard.setStringAsync` (`expo-clipboard`), a light haptic, and a snack "Address copied". VoiceOver: a button "Copy address, orders@…".
- **Your own messages** (`mine`, the conversation's identities): no card, no chevron; the name is plain text. The address still copies.
- **In a preview** (a long press on a list row): nothing in the header acts; the preview has no card or snack (as today: `personTab` null).
- In the several-messages case, the rest of a header row (the date, the snippet) folds and opens the message as today; the name, face and address keep their own acts.

### 4. Back moves down

The native header goes (`headerShown: false` for the reader), so the page starts under the status bar. Back becomes the toolbar's first item:

- **iOS**: `Stack.Toolbar` holds Back, a flexible spacer, then Archive, Delete, Reply and More side by side, so iOS 26 draws two glass shapes: a circle for Back and one capsule for the four acts. Back runs `router.back()` with the same guard the acts use (`navigation.isFocused()`). The edge swipe back stays (it is the native stack's gesture, not the header's).
- **Android**: the bar gets Back first, then the same buttons; the system Back keeps working.
- The status bar: content scrolls under it; a strip the height of the top inset in `bg` keeps the clock readable over the mail (no blur: the page's own colour).
- `readerAnchor`'s inset (the header height today) becomes the top safe-area inset.

### 5. Unchanged

The summary card (`ReaderAi`, its "Summary" label and provenance), follow-ups, the mail frame and dark conversion, quoted history, files, drafts, read-on-open, the toolbar's acts and their holds.

## Copy (en and es)

As built (the draft's `addressCopied` and `foldSubject` went: the copy is said in place by the shared words, and a subject unfolds one way only):

- `mobile.reader.copyAddress`: "Copy address, {address}" / "Copiar dirección, {address}"
- `mobile.reader.unfoldSubject`: "Show full subject" / "Mostrar el asunto completo"
- `mobile.copied`: "Copied" / "Copiado"
- `mobile.copyFailed`: "Couldn’t copy" / "No se pudo copiar"
- `people.copyAddress`: "Copy address" / "Copiar dirección" (the card's entry)
- Back reuses `menu.back`.

## Tests

- `lib/subject-fold.test.ts`: folds an order number, leaves words, dates, short numbers and URLs-without-digit-runs alone; several runs; a run at the start or the end; the parts join back to the subject when unfolded.
- `ui/message-header.test.tsx` (updated): the name and the face open the card on a tap and on a long press; the address copies (the clipboard mock gets the address, a snack says so); none of it for your own (the address still copies); nothing in a preview; a tap on the rest of a header folds, in the stream style.
- `ui/reader-toolbar` (new test or in `header-actions.test.tsx`'s pattern): iOS gets Back, a flexible spacer and the acts with no spacers between them; Android's bar has Back first; Back goes back once and not after the screen has lost focus.
- The reader's top: one message shows its header above the subject and no second header; several show the row line, then each message's header.
- Visual: the simulator in light and dark, a one-message promotion (the owner's case) and a long conversation, at the default and a large text size, and VoiceOver's labels read.

## Performance and resources

No new work: the fold is a regex over one subject in a `useMemo`; the clipboard module loads with the app (a plain import) and does nothing until a tap. No timers.

## Out of scope

- Following Settings → General → List's sender place (below) in the reader: the reader keeps the sender on top for now.
- The desktop reader.
- Copying other addresses (To, Cc): the reader shows only the sender's today.

## Native dependency

`expo-clipboard` (Expo's own module, SDK 58) is added to `apps/mobile`; the next simulator and TestFlight builds run `pod install`. Nothing else native changes.

## Revisions after the Codex review

Codex raised twelve points; each changed the build:

1. **Older iOS has no bottom toolbar.** Expo installs `Stack.Toolbar`'s items only on iOS 18 and later (the app supports 16.4). Back moves down only where they show: below iOS 18 the reader keeps the native header and its Back (`backBelow()` in `reader-toolbar.tsx`, from `Platform.Version`).
2. **Back is apart from the acts.** It shows while the conversation loads (the toolbar mounts with Back alone), never disables while an act runs, keeps the `canGoBack()` check with `/mail` as the fallback, and goes back once. The missing and other-space screens keep the native header.
3. **Two glass shapes** come from the spacer and background sharing together: Back `separateBackground`, a flexible spacer, then the four acts sharing one background (More, a menu, too). Checked on the iOS 26 simulator at the narrowest width.
4. **One scroll geometry.** The scroll view stays full screen; on iOS its automatic content inset keeps the top safe area, on Android the content takes `insets.top` as padding. The strip over the status bar is drawn absolutely in `bg` above the scroll view. `readerAnchor`'s inset is `insets.top` on both (the frame runs under the status bar in both cases). Checked: first paint, a tap on the status bar, and an Ask source jump after the summary grows.
5. **Ask's jump to a message.** With one message, `onPlaced` measures the promoted header's top (so a jump lands on the sender, not past the subject). The body keeps its key and place in the tree when a reply turns the page into a stream.
6. **A preview is inert.** An explicit `inert` (the preview) gives the header and subject no buttons, roles, chevrons or folding.
7. **Sibling controls, not nested ones.** The header is a fold target (a full-size `Pressable` behind, named with the sender, date and its expanded state) with the person and the address as sibling buttons over it; the date and snippet don't take touches (`pointerEvents="none"`), so a touch there reaches the fold. Tests hold that a tap or long press on the person or the address never folds.
8. **A sender with no name.** The address shows once, on line one, and opens the card; the card gets a **Copy address** entry, so copying is always reachable (for everyone, not only the nameless). For your own nameless message, line one copies (there's no card). The chevron shows only when `usePersonMenu` returns a handler.
9. **Large text.** The header uses the row's rule: at a font scale of 1.5 and over (`STACK_SCALE`), the date moves under the name. The name takes the room before the date and truncates; the several-messages line says the count as the list does ("3 messages" to VoiceOver).
10. **The folded subject and copying.** Folded, the subject isn't selectable (a selection would copy the ellipsis): a tap unfolds it. Unfolded (or with nothing to fold) it's selectable and copies whole. It stays a header for VoiceOver, with "Show full subject" as an action.
11. **Blank subjects and what folds.** A blank or whitespace subject reads "No subject" (as the row does) and never folds. A run is a stretch without spaces, with brackets and quotes trimmed from its ends; it folds when it is 16 characters or longer, has 6 or more digits, and isn't a link (no `://`, no `/`, no `@`). `(#PO-211-16227922289270331)` shows as `(#PO-211…0331)`. Tested on that exact subject and on a link that holds such a run.
12. **No snack for a copy.** "Address copied" would replace a snack holding an act's Undo. The copy is said in place instead: the address line reads "Copied" for 1.5 s, VoiceOver announces it, and the copy is awaited (a failure reads "Couldn't copy" the same way). No snack, so no Undo is lost.

## Revisions after Neon's critique

Neon (`gemini-4-neon`) read the plan against the code. Adopted:

- **A folded header folds on a tap**, and only a long press (or VoiceOver's "More about …" action) opens the card; open, the name and the face take a tap too.
- **A plain tap on the name isn't felt** as a long press is (`usePersonMenu`'s handler takes `felt`; a tap passes `false`).
- **No row line above the subject** when there are several messages: the subject leads, each message keeps its own header.
- **Android's Back is pinned to the leading edge** of the bar, the acts spread over the rest.
- **A soft fade** under the status bar (`TopFade`: `bg` down to the inset, then 16 pt to clear), not a hard strip.
- **VoiceOver's escape goes back** where the header is gone (`onAccessibilityEscape`).

Declined, keeping the owner's pick as drawn: a larger subject (16–17 pt) and dropping the fold.

## Revisions after Astra's code review

Astra (`gpt-6.3-astra`) found thirteen points; each is fixed with a test that fails without it:

1. **Back could pop two screens**: an act's leaving (archive, delete) bypassed Back's once-guard. One exit (`lib/reader-exit.ts`, `readerExit`) serves both, once, only while in front, to Mail with nothing under it; only Back by hand is felt (plan 437). `reader-exit.test.ts`.
2. **A failed load lost Back**: the loading page hides the header, and the missing and other-space pages didn't show it again. They set `headerShown: true`.
3. **The clipboard kept mail private**: `setStringAsync` gets `PRIVATE_COPY` (`ios.localOnly`: never Universal Clipboard; `android.isSensitive`: no clipboard preview).
4. **VoiceOver's double tap on a folded header** landed at the frame's middle, on the name or the address. The fold takes `onAccessibilityTap`, says the snippet too when folded, and the words under it are hidden from VoiceOver and TalkBack when it folds.
5. **The escape could be flattened away**: the screen's view is `collapsable={false}`.
6. **The subject's accessibility** moved to one wrapper (`accessible`, a header, read whole, its unfolding an action); the text inside is hidden from VoiceOver.
7. **A reply arriving closed an open card**: the lead header unmounted and took its menu with it. In the reader the card belongs to the conversation (`PersonMenuOwner`, given by `Conversation` with `useOwnedMenu(thread.id)`).
8. **Back by hand is felt and heard** (plan 437's `backByHand()`), as the native Back is.
9. **The name's and the address's reaches overlapped** by 2 pt. Each reaches half the 4 pt gap between them (`LINE_GAP`).
10. **A subject shown whole stayed whole** when the conversation's subject changed. Whole is remembered for that subject only.
11. **Folding could cut an emoji in half**: runs are counted and cut by code point.
12. **A failed copy from the card was silent**: the card has gone by then, so it's a snack (`copyText`'s `failed`), said once. A success stays quiet there (felt), as iOS's own Copy is.
13. **Back's test was weak**: the exit's logic is tested where it lives (1).

An act's leaving with nothing under the reader (a deep link) now goes to Mail rather than staying on a conversation that's gone.
