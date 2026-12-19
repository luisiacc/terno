# Plan 501: setup says what Terno is, and lets you try it

## The request (owner, 2026-12-18, verbatim)

> Let's study again our current onboarding for the desktop app. I think we can do something better. I also think maybe we should include the setting to activate the sound feedback when you click around because it's pretty cool. Maybe with an example where they can touch around and feel the sound when they click. We can say, "Hey make sure you have your headphones on to hear it," or something like that. […] how it can be improved for the user to have a very streamlined flow there, as well as a very streamlined understanding of our app and how it's better for them to use it.

> this step is fine as first, but as a person who doesn't know the app, its just unclear to me what it is, i have no idea what it is and what it does

> this is terrible, wording,they'll hink its an actual todo “What matters” is a to-do list made from your email

> get subagents with astra,fable,neon to simulate 10 users trying it out, and get their feedback, then do the fixes based on their feedback

> no trial, i have no money for that, 'ask your mail' is just to showcase it and promote the pro plan, should be there to know tehy can do it. 3. yes 4. yes

(3: the “What matters” invitation reworded, done in d6db7f15b. 4: build this in the app.) The design was settled in a
clickable prototype, tried by ten simulated first-time users and, fixed, by three of them again.

## What exists

`first-run.tsx`: layout → look → pro → account → confirm, a 380 px column and the app's picture (`FirstRunPreview`, plan 500:
the app's own pieces, `inert` and hidden from assistive tech). The first question is "How do you like to read?", before
anything says what Terno is. “What matters” first appears as a row of the Pro step.

## Design

Steps: **welcome → matters → look → pro → account → confirm**. `matters` and `pro` only where this build sells Pro, as `pro`
now. A stored `layout` reads as `welcome`. Dots, Back and reload work as they do, each screen its own step.

1. **welcome**: what Terno is (an email app that finds the emails that need you), that it works with the email you have, an
   ordinary morning (43 unread), that the app is free and no AI reads mail until it's turned on. The picture is the Inbox
   without Pro, and it works: press any email and it opens.
2. **matters**: the same 43 emails through “What matters”. Press a line and its email opens; pick an answer and the written
   reply shows, with what you picked and nothing more. It says before any press that it's practice and nothing is sent.
3. **look** ("Make it yours"): layout, the six styles, light or dark, and **click sounds** with the headphones line; with them
   on, pressing things in the picture taps. Palettes and preview lines leave setup: they are in Settings, as everything here.
4. **pro**: its words only. "The email app is free. Pro adds Terno’s AI."; what Free is; "What the AI reads, and who runs it"
   opens the same popover, which now starts with what's read before Pro (nothing), names the per-account switch, and holds
   the own-key line (the testers took it for something they were missing). No trial. Price and terms unchanged.
5. **account**: beside the form, "What happens next" instead of a picture of the app: you sign in with your provider, mail goes
   straight between it and this Mac, nothing is moved or deleted, newest first; removing an account deletes its copy. After
   Get Pro it says the checkout is open and nothing is charged until it's paid.

A Pro buyer has just tried “What matters” and paid for it: setup's end saves it as the first screen, so the invitation
(plan 207) doesn't ask what they've answered. Without Pro nothing changes: asked when AI is first on.

**Wording rules** (the owner, and the testers): never a to-do list, tasks or a checklist; never "calm"; the AI is never called
free and Free never belittled; "“What matters”" quoted in a sentence, bare as a title. “Ask your mail” stays in the sidebar
without Pro (the owner): it shows what Pro can do.

### One morning, shared

`sampleMailbox` becomes the morning: 43 unread, three that need you (Maya's dinner, Lumio's bill, Daniel's launch date) and 40
automated. The 36 automated senders and subjects are the phone reel's (plan 463), moved from `mobile.onboarding.reel.*` to
`firstRun.reel.*` with a snippet each; the three are `proSampleCast`'s own threads, so a What matters row and its Inbox row
are one conversation. `proSampleCast.feed` is those three, and Pro's first example (setup, the offer dialog) says 43 and
three instead of 41 and six. The phone keeps its own rows by name.

### The live picture

- `lib/setup-tour.ts`: a small pure reducer: `{ view: inbox | matters, open, read, reply, after }`, and the hint each
  state shows. (The automated line goes to the Inbox they're in, and says so: the app's page of them reads the stores.) No store, no backend.
- `FirstRunPreview` takes an optional `tour`. Without it (the look step) it is the picture plan 500 checks against the app.
  With it, the Inbox and “What matters” rows, the emails, the lines and the answers work; every other control sits in an
  `inert` part, where a press reaches the picture and shows the hint.
- The app's pieces get their handlers as props, defaulting to what they do now: `ThreadRowView.onPress`, `Item.onOpen`,
  `ReplyReadyView.act`. The list is a `listbox` driven by the arrows, as the app's.
- `PreviewSurface` takes `live`: no `inert`, no `aria-hidden`.
- The written reply is `ReplyReadyView` (Reply ready as the app draws it), not a composer: the app's composer is TipTap on the
  drafts store, and a drawn one would be the kind of picture plan 500 removed. So there's no Send to be afraid of either.
- Sounds in the look step: the picture is `inert`, so a press lands on its frame. `soundAt(root, x, y)` finds the control
  drawn there and `soundFor` classifies it, exactly as in the app; right-click plays the menu's. Pointer only, and only while
  the setting is on. Nothing else listens.

### What goes

The `lines` setup move (its choice left setup) with its CSS, `pickedMode`, the palettes in setup, the sample's two people who
need nothing (kept in Pro's cast), and strings nothing uses.

## Tests

- unit: the tour reducer; the morning (43, unique ids, three shared with the feed, dates, both languages); `soundAt`; old
  stored steps; the words (no to-do wording, en and es).
- e2e `first-run.spec.ts`: the walk with each press, keyboard and axe in light and dark; a dead press's hint; where Pro isn't
  sold; sounds on and off; a Pro buyer lands on “What matters”; plan 500's guard on the morning; short window, Spanish, narrow
  window. Tests of palettes and preview lines in setup go with them (Settings has its own).
- The phone: its onboarding tests, its worker bundle regenerated.

## Performance

43 rows, virtualized as the app's list (only those in view drawn). The reducer re-renders the picture
only. No timers, no network. `sampleMailbox` is built once per setup.

## Out of scope

The provider terms of TypeSafe AI (nothing in the repo states them: the owner's to say), hiding Ask, a trial, the phone's
onboarding design, restyling the Pro step.

## Revisions after the Codex review (of this plan)

1. The app's pieces write to stores on focus, press and right-click too. In a picture every one of them is replaced, not only
   the click: `picture` props switch the stores' handlers off. A test holds stores and RPC untouched.
2. The first screen: saved (only if it was never answered) on both ways a purchase ends setup, and “What matters” opens when Pro
   has started, as the invitation's yes does.
3. `proSampleCast.feed` stays as it is (the phone's offer reads Priya and Sara from it). The morning's three are beside it, on
   `sampleMailbox().matters`; Pro's first example on the desktop draws those.
4. Narrow windows: below 762 px a 1280 px picture would be a quarter of its size, too small to read or press. The words stand
   alone there and the “try it” lines go. "What happens next" goes under the account's form.
5. The Inbox scrolls and is virtualized, keyboard selection kept in view, render count asserted.
6. The tour has its own open and read state: 43 unread until you press one. It is always drawn in Split, the layout that shows
   an email beside its line; the look step shows the layout picked.
7. 8. Forty automated emails with a text each, in both languages; the phone keeps its three rows, their order and unread
   flags, its flight's facts and its own reel.
9. `soundAt` listens on a wrapper that isn't inert and compares the controls' drawn boxes; tested with real clicks.
10. Click sounds are saved as Settings saves them, and a preview of setup puts them back.
11. The promise is about Terno's AI: "Terno’s AI reads nothing until you turn Pro on"; own keys are said apart.
12. `visual`, `brand`, `identity` and `pro-offer` specs are updated with the steps.

## As built

- The look step's picture stays still, so its rows are drawn plainly (the ones that fit); only the tried one is virtualized.
- Split to List's move had never run the first time: Chromium drops a scoped transition whose named reader leaves ("Prepaint
  layout check failed"; the old e2e made another move first, which hid it). The reader is named only when it comes back; leaving,
  the list widens over it. The e2e's first move is now that one.
- Under 800 px of window the layout choices are names alone (their descriptions still read out), so click sounds are in view.
- The baselines that changed: setup's, the Add account form (its "older mail" line and the third button's words), the Pro dialog.

## What the code review changed (Codex, 12 findings, all fixed)

1. Keys and menu commands that pass over dialogs (⌘J, ⌘P, the menu's Archive) reached the mail behind setup: nothing does
   while it shows but Settings and the palette (`behindSetup`).
2. 4. 5. Where Terno opens is decided when Pro has started, not by a checkout opened: setup marks the checkout it opened
   (`noteCheckout`), and Pro's welcome, closed, lands on “What matters” only for that one (`landAfterPurchase`), however late it
   was paid. An unpaid checkout decides nothing; Pro bought in Settings moves nobody.
3. 9. "Your mail doesn't pass through us" was untrue of Pro's AI, and the sign-in line untrue of iCloud and IMAP. Now: mail
   downloads and sends directly; what Pro's AI needs goes through Terno's relay, which stores none of it; other emails'
   passwords are typed here and kept encrypted.
6. Paid already, the account step says the payment arrived, not to pay.
7. A preview of setup has click sounds of its own, never saved.
8. Click sounds and the first screen reach every open window (`TOLD`).
10. The web build's setup names Gmail alone and keeps its mailbox "in this browser"; no “what happens next” written for the Mac.
11. The tried list gives each row its place of 43, and names no row that isn't drawn.
12. `first-run-matters.test.tsx` watches the feed's stores while its lines are focused, right-clicked and pressed.

Writing 4's test found an older bug: Pro starting turned AI on a moment before the plan arrived, and the “What matters” invitation
opened in between, in front of Pro's welcome. The invitation waits for the plan now.

The re-check found four more: a checkout opened in Settings over the setup isn't setup's; setup's isn't forgotten when another is
opened after it; an invitation still up in another window closes when this one has answered; in Spanish the relay keeps none of
"that text" (it keeps usage, for billing).

## The first step's button (the owner, 2026-12-19)

"Show me what needs me" could annoy people into skipping setup: it's "Continue", as on the other steps, in both languages.

## Palettes and preview lines come back (the owner, 2026-12-19)

> we are not showing the palettes here, we need to, hide the christmass ones, also the lines of preview need to show in this step as well

This reverses design point 3's "palettes and preview lines leave setup". Both are in "Make it yours", and the step is still whole in a
900 px window, in both languages (a shorter one scrolls):

- **Layout** is two cards side by side: the picture shows what each does, its sentence is only read out.
- **Preview** (None, 1 line, 2 lines) sits under it, always, so nothing below jumps. In List and under Compact, where it changes
  nothing, it's off and says why. Its move (plan 306's `lines`) is back; the picture draws as many rows at any number of lines, as a
  row leaving or coming would have Chromium drop the move.
- **Colors**: the palettes of the mode in view (the one chosen, or the system's), seven swatches to a row, the chosen one named
  above them. One mode at a time, where setup had both lists under System: the other mode's are a press on Light or Dark away, and
  kept on going back to System. So nothing scrolls inside the step, and plan 498's "whose list comes first" is gone.
- **No Christmas palettes**, in any month (plan 465); one already chosen in Settings still shows, last.

Codex's review (2026-12-19) found five things, fixed: rows had lost the mark that lets an avatar glide with its row (taken out with the
lines' move); a custom palette showed by name with no swatch; Tab went to the swatch chosen before a mode or style change; the Compact
hint took two lines, so Split to List moved what's below (shortened, en and es, in Settings too); the two pictures predated the last
copy. Left: in a narrow window List's rows do show the preview under the subject, so its hint isn't exact there.

## TypeSafe AI's data terms (read 2026-12-18)

Their [customer agreement](https://typesafe.ai/legal/mca) includes their [data processing addendum](https://typesafe.ai/legal/data-processing)
by reference (both last updated 2026-12-17). Its section 2.7: no training on customer personal data without the customer's consent.
So the relay's line names them beside Anthropic and OpenAI. What they keep has no stated period unless
[zero data retention](https://typesafe.ai/legal/zdr) is on for the account, which is asked for. The owner
turned it on for Terno's account (said 2026-12-19). It covers what Pro sends through the relay, not a person's own TypeSafe AI key,
so no copy says they keep nothing without saying which. The site's no-training lines name them too.
