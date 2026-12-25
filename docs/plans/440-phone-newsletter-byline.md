# Plan 440: the phone reader's newsletters, "Byline"

## The request (verbatim)

> after you've done that, i want to make it so we have a different ui , for emails that are newsletters, so we hae a different wy to tell the sender with their name, that becomes smaller, and the title becomes bigger and with some serif font, show me proposals of that when you are done here.

Four proposals were drawn (Masthead, Byline, Cover, Title page; `scratchpad/reader-props/fragments/n1…n4`). The owner:

> lets do 'byline' but the titles should be a bit smaller

Byline as drawn: the title first in New York (the system serif) at 28 pt, then the sender as a byline under it (an 18 pt face, the name, a chevron, "· 6 min read", the date at the right), then the summary card and the mail.

## What exists

- Plan 436 (In Place): a one-message conversation leads with the sender's header (`MessageHeader`, `toggle` null) over the subject (`ui/reader-subject.tsx`, 15 pt, long references folded). The name and face open the person card (plan 422) on a tap or a long press; the address copies.
- Plan 419/439: a thread's `newsletter` fact (`threads.newsletter`, `newsletter_from`, both stores), worked out from its newest inbound message (`packages/core/src/people.ts`, `newsletterOf`). The store answers `threads.newsletterSenders(threadIds)` (one indexed lookup per id). The phone's Newsletters pill lists by it.
- `threads.get` returns `ThreadDetail` without the fact.
- React Native on iOS maps `fontFamily: "ui-serif"` to the system serif (New York, `UIFontDescriptorSystemDesignSerif`, `RCTFontUtils.mm`); Android has `"serif"` (Noto Serif).

## Design

### 1. The fact reaches the reader

`ThreadDetail.newsletter?: boolean` (optional: absent from an older backend reads as not a newsletter). The backend's `threads.get` sets it from `store.threads.newsletterSenders([threadId])` (true when the thread's fact holds). No store or schema change; one indexed read per open. *(Updated by plan 561: `store.threads.get` now returns `newsletterFrom` directly from the thread row it already reads, eliminating the extra `newsletterSenders` call and SQL queries.)*

### 2. When the reader uses Byline

A conversation of one message (plan 436's `lead`) whose thread is a newsletter. Several messages (a reply to a newsletter, a forwarded thread) keep In Place: Byline is a way to read an issue, not a conversation. The preview (inert) shows Byline too, without buttons.

### 3. The page

- **Title**: the subject in the serif, **24 pt** on a 30 pt line (the owner: "a bit smaller" than the drawn 28), weight 500 (New York's medium), `ink`, letter spacing -0.3 on iOS. It is the `Subject` component in a `serif` look: the same folding of long references, the same unfold on a tap, selectable when whole, one heading to VoiceOver. Margins: 6 above (under the status bar fade), 12 below.
- **Byline**: one line under the title: an 18 pt tinted face, the sender's name (13 pt, weight 600, `ink`), a chevron (11 pt, `byline`), then in `byline` ink "· N min read" and the date at the right. The face, name and chevron are one button: a tap or a long press opens the person card (as plan 436's name does, felt only on a long press); the card has Copy address. The reading time and date don't take touches. At the accessibility sizes (font scale ≥ 1.5) the date goes under the name, as plan 436's header does. Margin below: 16.
- **Reading time**: words of the body at 230 a minute, rounded up, at least 1; from the text part when there is one, otherwise the HTML's text (tags, styles and scripts dropped). Not shown while the body isn't there (`bodyState` "none") or when it has under 60 words (a receipt, not an article). Worked out once per message (`useMemo`), a pure function in `lib/read-time.ts`.
- Then the summary card, follow-ups and the mail, unchanged.

Nothing else changes: the bottom bar, Back, the top fade, Ask's anchor (on one message, the byline block's top, where the sender is), the acts.

## Copy (en and es)

- `mobile.reader.readTime`: { one: "# min read", other: "# min read" } / { one: "# min de lectura", other: "# min de lectura" }
- The name button keeps `mobile.reader.person` ("More about {name}"); the reading time and date read as text.

## Tests

- `lib/read-time.test.ts`: text part counted; HTML counted without tags, styles or scripts; under 60 words gives null; no body gives null; rounding up, at least 1.
- `ui/reader-byline.test.tsx`: the name opens the card (tap unfelt, long press felt); reading time and date shown; no buttons when inert; no card for your own; stacked date at large text.
- `ui/reader-subject.test.tsx`: the serif look keeps folding and the heading.
- backend: `threads.get` says `newsletter: true` for a thread with the fact and false otherwise (one test beside the plan 419 newsletter tests).
- Visual: the simulator, light and dark, a newsletter (one message) and a non-newsletter promotion beside it, default and large text.

## Performance and resources

One indexed read added to `threads.get`. The reading time is a regex pass over one body per open, memoized. No timers, no network.

## Out of scope

- The desktop reader.
- A newsletter conversation of several messages.
- Choosing the look in Settings.

## Revisions after the Codex review

Codex raised twelve points:

1. **The fact isn't the person's say.** The stored fact knows nothing of Not a newsletter or What matters' shown senders. `readsAsNewsletter` (backend `inbox-parts.ts`) honours both, as Newsletters does, and keeps an issue one when it's starred or archived. Tested through `threads.get`, with Not a newsletter and its Undo.
2. **Gmail's Social tab changes with an archive.** Rather than read a tab that an archive clears, the reader's rule leaves tabs out: what a message is, not where it is (Social, archived, starred). Newsletters' list keeps its own Social rule (plan 439). Tested before and after an archive.
3. **The extra read.** It runs only for a conversation of one message (of several, `newsletter` is false and nothing is read): one indexed read of the thread's fact and its one message, and the two bounded sender lists. No perf gate: a long conversation pays nothing.
4. **A partial body.** The reading time needs the whole body (`bodyState` "full"); it follows the body as it arrives (memoized on the body and its state).
5. **Counting words.** An inline tag joins what it splits, a block one parts; an apostrophe's entity stays in its word; Chinese, Japanese and Korean count by character, two to a word. Codex suggested the mail package's visible-text extractor: it isn't in the phone's screen bundle, and a count needs no exact text.
6. **A huge body on the render path.** The count reads at most `SCAN` (200,000) characters and scales past them.
7. **Copying without a card.** Where the byline has no card (your own address, one sent from here), the name copies the address and reads "Copied", as plan 436's header does.
8. **Large text and the target.** The byline's line is 44 pt and the sender's button fills its height (no reach out of the line's bounds); at the accessibility sizes the reading time and the date take a second line, so the name keeps the first. The reading time is said without its dot.
9. **Ask's jump** lands on the byline (the sender), measured from the scroll content.
10. **One subject in one place.** The top of the page is its own component (`ui/reader-top.tsx`, `ReaderTop`), the subject in the same place in every look, so a subject shown whole stays whole when a reply turns the page into a conversation.
11. **The workers.** `pnpm --filter @terno/mobile workers` after the catalog change; `build-workers.test.ts` holds it.
12. **Where it's tested.** The backend test runs on SQLite; the store's `newsletterSenders` has its conformance tests in both engines (plan 419). The reader's rule is `articleOf` (one message, `newsletter` true, absent is not one), tested on its own; the byline and the serif title have component tests.

## Revisions after Astra's code review

Astra (`gpt-6.3-astra`) found nine points; each is fixed with a test that fails without it:

1. **The HTML count could take quadratic time** on unclosed `<style>` tags (a lazy pattern searching the rest of the body at each). It's one pass now (`visibleText`) that always moves on, by `indexOf` from where it is.
2. **The reading time and the date could leave the name no room** on a narrow phone (Spanish, a date with a year). Their widths and the line's are measured; when they'd leave the sender under 140 pt they take the second line, as at the accessibility sizes. Measured as words alone (the dot apart), so the choice never goes back and forth.
3. **The second line overlapped a grown name.** It sits only in the room the 44 pt line leaves under the name's words at that text size (none at the largest), and lets touches through to the name.
4. **A style cut at the bound counted as words** (479 minutes for "Hi"). A style, script or comment the cut leaves open is dropped.
5. **Character references were spaces**: `informaci&oacute;n` was two words, `&#26085;` none. Numbered references are the character, accented letters their letter.
6. **The dot was said** before the stacked date. The dot is its own text, hidden from VoiceOver and TalkBack, on either line.
7. **A long text part of spaces** was trimmed whole before the bound. Only the bounded sample is looked at.
8. **Nothing tested the reader's choice.** `ReaderTop` has its own test: a newsletter's title then one byline, another's header then subject, several the subject alone, a subject shown whole kept across a reply, Ask's jump on the sender.
9. **What matters' shown senders** weren't tested: a sender always shown isn't read as a newsletter until they're stopped.

## As built

- Backend: `readsAsNewsletter` (`packages/backend/src/inbox-parts.ts`), `ThreadDetail.newsletter` set by `threads.get` for a conversation of one message.
- Phone: `lib/read-time.ts` (`readMinutes`, `visibleText`), `ui/reader-byline.tsx` (`Byline`, `articleOf`), `ui/reader-top.tsx` (`ReaderTop`), the serif look in `ui/reader-subject.tsx` (24/30, `ui-serif` on iOS, `serif` on Android, weight 500).
- Copy: `mobile.reader.readTime` (en "# min read", es "# min de lectura").
