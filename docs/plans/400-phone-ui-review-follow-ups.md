# 400 · The phone: Show Setup Again, and the rest of Astra's UI review

## The request (owner, 2026-12-11, verbatim)

> do the things that are not done yet of astra ui review. also add the 'show setup again' item to settings

## What exists

Plan 399 did points 1–10 of Astra's UI/UX and haptics review (gpt-6.3-astra), the More sheet's motion (11, in part), Undo
Send's drain apart from its deadline (17, in part) and the composer's haptics (15, in part). Its out-of-scope list is this
plan's work. The onboarding (plan 386) is the root's protected Welcome slot, its steps under `/welcome`, noting this phone's
record (`onboarding.json`: `introSeen`, `mailShown`, `proHandedOff`) as they go; once past it, nothing brings it back. The
desktop has Help → Show Setup Again (plan 297) on a local build, a preview that saves nothing.

## Design

### 1 · Show Setup Again

Settings → App → **Show Setup Again** (the desktop's `menu.showSetup`, en and es), in every build: the onboarding's steps
over the app as a full-screen preview, from the intro's first page.

- One stack for both (`ui/onboarding-stack.tsx`): Welcome's (`/welcome`) and the preview's (`/setup`, a root
  `fullScreenModal`, instant under Reduce Motion). The steps are the same components.
- Which flow a step is in comes from `useOnboardingFlow()` (`ui/onboarding-flow.tsx`). Welcome's is the default, so its
  stack provides nothing. A flow has its routes and Pro's offer (`WELCOME_WAY`, `PREVIEW_WAY` in `lib/onboarding.ts`), what
  it notes, and the preview's Close.
- The preview notes nothing, so the real Welcome opens as it would have. It offers Terno Pro wherever the build sells it,
  whatever the plan reads now or a purchase handed off (as the desktop's preview shows Pro's offer whatever). A purchase
  or a sign-in made in it is a real one: a sign-in closes the preview. The sample mail isn't offered there, since it would
  change the mailbox you're in.
- Close (the system's xmark) is at the pages' top start, opposite Skip, and at the bar's end on the steps after them.

### 2 · Astra's review, the rest

Numbers are the review's.

- **11 · More sheet:** a drag down closes it, from its grabber and from the top of its list. Back from a submenu returns to
  the menu. A Move menu with many folders is a virtualized list.
- **12 · Pull to refresh:** the paged controller says when the refresh it was asked for has finished. The indicator stays
  until then. A second pull while one runs is the same refresh. A failure is said in words with Retry, also on an empty
  list. What matters gets the same pull, on its own refresh.
- **13 · The reader's anchor:** the message you opened stays where it is while the HTML above it grows. Each correction is
  an unanimated offset change, until you touch the scroll view. An HTML frame starts at a text line's height, never 1 pt.
- **14 · Expansion and the toolbar:** a message that opens keeps its header still and fades its body in over 80 ms
  (instant under Reduce Motion). While Archive or Delete runs, the toolbar's acts are disabled, and a failure keeps the
  conversation and says why.
- **15 · Composer errors:** a recipient problem unfolds and focuses the field (`wrong.field`), with its message beside it.
  A send failure is said by the Send bar, never at the top of a long draft.
- **16 · Composer keyboard:**
  - Subject's Next moves to the body.
  - Interactive keyboard dismissal on iOS.
  - The accessory bar moves by `translateY`.
  - The title isn't squeezed: on a narrow phone, Write and Attach go under More.
  - Write's sheet scrolls when its text is large.
- **17 · Snack and Undo Send:** one measured stack, so Undo Send sits above a snack of any height. Neither reserves the
  tab bar where it's hidden.
- **18 · Drafts:** the list keeps its rows (same client, same space) while it refreshes after the composer closes, with no
  spinner and no remount.
- **19 · The reel:** two haptics (light as the rows gather, medium on landing). The pager's page tracking changes state
  only at a page's edge.
- **20 · Disclosures and choices:** Show More's chevron turns (90 ms), and the rows it reveals glide in. A selection tick
  plays when a custom choice really changes (account color and the grouped choices). To sort's list edits glide.
- **21 · Loading and failure:**
  - Newsletters: a loading state, its failure with Retry, and Archive All held while it runs.
  - What matters: Retry on its error.
  - Ask History: the row being opened is busy.
- **22 · Ask:** a follow-up you send scrolls its question into view once, after layout (instantly under Reduce Motion),
  never following the stream.
- **23 · Confirmed outcomes:** success, once, on a confirmed reconnect, purchase or restore in Settings, as onboarding has
  it. Pending, deferred and cancelled outcomes stay silent, and the background watcher never plays it.

## Tests

- The flows' routes and Pro offers (`lib/onboarding.test.ts`).
- The pager in the preview notes nothing, walks `/setup`, offers Pro by the build and has Close (`ui/onboarding.test.tsx`).
- The Pro step in the preview (`ui/pro-step.test.tsx`).
- Each follow-up's pure part at its lowest level: the refresh's completion in `paged`, the anchor's correction, the
  overlay stack's offsets, the reel's beats, Drafts' retained snapshot, and the ask scroll target.

## Perf

No new work at rest. The anchor's correction runs only on a layout change, until the first touch. The virtualized Move
list keeps large folder sets cheap.

## Out of scope

- Shipping the preview as dev-only: the desktop's is a local build's; the phone's is in every build, since it changes
  nothing and the owner asked for it on TestFlight.

## Revisions after Astra's code review (gpt-6.3-astra, 12 findings, all taken)

1. Over the sample mail, Show Setup Again connects nothing. An account would have landed in the sample mailbox. Add your
   mail shows the way to your own mail in its place, and the IMAP step goes back to it.
2. Pull to refresh waits for the server check. `sync.now` takes `wait`: it answers once the passes it started have ended
   (at most 20 s), with how many failed, so the indicator no longer goes as the check starts (`checkForMail`).
3. A Drafts row kept while the list reads again opens the draft as stored now. A draft since sent or deleted opens
   nothing and says so; a list that couldn't be read opens nothing and says so (`draftToOpen`).
4. The preview's Close works once, and only while the preview is in front. A sign-in that ends late takes nothing else
   away (`closeOnce`).
5. A pull is its scope's: another search or space starts its own run, and shows neither the other's indicator nor its
   failure (`scopedJoin`). The callbacks are read as committed, never written during a render.
6. Over the sample mail, Terno Pro in the preview buys and restores nothing, and says why, as My Account does.
7. A tap on the status bar releases the reader's anchor.
8. The anchor never asks for a negative offset. Fabric clamps one to 0 under the automatic inset. A message already in
   view at rest stays where it is.
9. Pulled down from its list, the More sheet holds the list still until the panel is back at rest, so reversing takes the
   panel up first. The list's offset is read on the UI thread.
10. A snack going keeps its room in the stack until its way out has played, so Undo Send never settles over it.
11. Ask History's row being opened is busy to VoiceOver, and its label says it's loading.
12. A confirmed IMAP reconnect plays success, as the sign-ins do.
