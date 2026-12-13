# Plan 431: the phone's Ask button, Search in the Mail bar, People in the Mail menu

## Request

> i think we should move the "people" section to be inside the inbox menu, i want to put hte search above, to the left of the 'draft' icon on the top right, and where the search is, put the 'ask ai' button(which we need to come up with an icon for it

(owner, 2026-12-12, about the phone app.) Then, on the stock symbols drawn for Ask: "none of the, lets try making a custom icon(do it with gpt astra 6.3) based on our logo, make multipe proposals , also have neon come up with proposals". Without Pro: "Show Ask with the Pro offer".

## What exists

- **Tabs** (`app/(tabs)/_layout.tsx`): What matters, Mail, People, and iOS's own Search tab apart (`role="search"`, the round button at the bottom right on iOS 26).
- **Search** (`app/(tabs)/search/index.tsx`): the system search field in its bar, results as conversation rows, "Ask your mail" heading the list where Ask is offered, the ⋯ with Ask's past questions. Ask's page (`search/ask.tsx`) and its history (`search/ask-history.tsx`) live in Search's stack; readers and person pages too (`search/[id]`, `search/person`).
- **People** (`app/(tabs)/people/index.tsx`, plan 281/388/430): its own tab with its stack (`people/[id]`, `people/person`). A sender's card offers "Open in People" only where AI features are offered: without them the backend has no page for anyone (plan 422).
- **The Mail menu** (plan 419, opened by the Inbox title since plan 429): accounts and Spaces, then the mailboxes (Inbox, Sent, Drafts, Follow-ups, Starred, Archive, To sort, Spam, Trash), labels, categories, Folders.
- **The Mail bar**: Compose and your initials at its end (`HeaderActions`).
- A custom tab icon is possible: `NativeTabs.Trigger.Icon src` takes an image drawn as a template (tinted like the system's), and the round search slot shows any icon (tried on the simulator, 2026-12-12).

## Design

1. **Three places in the tab bar**: What matters and Mail in the bar, **Ask** in the round button apart (the `role="search"` slot, where Search was). People's tab and Search's tab go.
2. **Ask is a tab** (`app/(tabs)/ask/`): its root is Ask's page as now (the conversation on the phone, or the empty state with the field to type a question), its ⋯ with the past questions and New Question; its stack keeps readers (`ask/[id]`, a source opened) and person pages (`ask/person`). The tab's label is "Ask" (VoiceOver: "Ask your mail"). The search slot's own behaviour is off (`automaticallyActivatesSearch` false): tapping it opens Ask, never a search field.
3. **Without Ask** (no Pro and no key of your own, or Ask turned off): the button stays and Ask's page says what Ask does in a line, with the way to Pro (the phone's offer page, `settings/pro`, plan 421) where Pro is sold, or what to do instead (turn Ask on in Settings → AI) where it's only off. A local build follows Dev mode's switch as everywhere (plan 147).
4. **Search is a button in the Mail bar**, before Compose (SF `magnifyingglass`, Material `search`), named "Search". It pushes Search's page onto the Mail stack (`mail/search`) with the field focused, results as now; a conversation opens in Mail's stack, Back returns to the results, Back again to the Inbox. Search's "Ask your mail" row stays: it takes the words typed to the Ask tab as a question. Search's ⋯ (Ask's history) goes: the Ask tab has it.
5. **People in the Mail menu**: a "People" row in the mailboxes, after Follow-ups, where AI features are offered (the same gate as "Open in People"). It pushes People onto the Mail stack (`mail/people`); a person's page and a conversation from it stay in Mail's stack. "Open in People" from a card pushes the person's page in the tab it was opened in, as now.
6. **Routes**: `ListTab` becomes `"mail" | "matters" | "ask"`; `TAB_DIRS`, `READER_ROUTES`, `PERSON_ROUTES` follow; `ASK_ROUTE` is the Ask tab's root and `ASK_HISTORY_ROUTE` its history; `SEARCH_ROUTE` and `PEOPLE_ROUTE` are new Mail-stack routes. Nothing deep-links into `/search` or `/people` today.
7. **The Ask icon**: custom, from Terno's mark (the T over the envelope), a template glyph on a 28 pt grid with SF Regular's line weight, as PNG @1x/2x/3x for the tab and react-native-svg where the app draws it (Search's "Ask your mail" row). Proposals from Astra and Neon; the owner picks. It is a brand mark like the sign-in providers' (AGENTS.md's icon rule is for the desktop's Hugeicons set).

## Tests

- `lib/mailboxes.test.ts`: the People row in the mailboxes after Follow-ups where AI features are offered, none where not; it opens People.
- Routes: `readerHref`/`personHref` for the `ask` tab; no `search` or `people` tab left (a source check that nothing pushes `/search/` or `/people/`).
- The Mail bar: Search before Compose, named, pushing `mail/search` (HeaderActions' test or the source check in `mail-scope.test.ts`).
- The Ask page without Ask: the line and the Pro way where Pro is sold, the Settings way where Ask is only off; with Ask, the conversation as before (existing Ask tests move with the files).
- e2e-free: the phone has no e2e suite; checked on the simulator in light and dark, VoiceOver names read with agent-device's snapshot.

## Perf

One tab fewer mounted (People's stack and Search's were idle tabs; Ask's page is the same component). People and Search are now pushed screens, mounted when opened and gone on Back: no work until opened (AGENTS.md 5).

## Out of scope

- What matters' and Ask's own contents.
- The desktop.
- Search from What matters' bar (the owner put it beside Compose, on Mail).

## Revisions after the Neon critique

Ten points, all taken (two decided differently where noted).

1. **The slot's props.** The prop is `disableAutomaticSearchActivation` (expo-router 58), not `automaticallyActivatesSearch`. On iOS 27 that prop also takes the search tab out of its own placement, and expo-router offers `prominent` (UIKit's `prominentTabIdentifier`) for a tab apart. So Ask is `role="search"` + `disableAutomaticSearchActivation` on iOS 26.1–26.x, `prominent` without a role on iOS 27+, and a plain tab before 26.1 (`role="search"` there is `UITabBarSystemItemSearch`, which names the tab "Search"). The tab names itself "Ask" for VoiceOver (checked on the simulator). The Ask icon is given as `src` alone with template rendering, so Android shows it too (it prefers `md` over `src`).
2. **Ask as a tab root.** No `useHidesTabBar(true)` there (no Back to bring the bar back); Ask's field sits above the floating tab bar on iOS while the keyboard is closed and above the keyboard when open (Android's tab screens are already inset). No `autoFocus` on arrival: the keyboard comes up on New Question or a tap in the field. Snacks keep clear of the field.
3. **Ask's lifecycle.** The page checks Ask is offered before it starts Ask's session (Free starts nothing: AGENTS.md 5). A deleted conversation or Ask turned off shows the empty page or the offer in place, never `router.back()`. History opens a past question with Back to the Ask root, not a second push. Sources open in Ask's stack (`readerHref("ask", …)`). The root takes the tab roots' bar (large title, ⋯ with history and New Question, your initials).
4. **Every reason Ask isn't there.** One unit-tested helper over `aiOffer`, the Apple offer's view and the managed state picks the page's line: Pro for sale → the offer; Pro waiting on consent → My Account; paused, no store (Android), the store closed or confirming → a line with no dead button; Ask switched off → a "Turn on Ask" way to Settings → AI; a local build's Dev mode off → its switch. The offer opened from Ask closes back to Ask, not onto Settings' root.
5. **Search pushed on Mail.** iOS ignores the search bar's `autoFocus`; the field is focused once on arrival (a ref, never again on Back from a conversation, which keeps the results and scroll). The search bar's options are memoized; the pushed page has no ⋯ or initials; its rows open in Mail's stack (`tab="mail"`). Android's Back leaves an empty Search in one press (checked).
6. **Search → Ask.** The "Ask your mail" row shows only with words typed, and takes them to the Ask tab with `router.navigate` to the Ask root, so a reader left open in Ask's stack never hides the answer. An empty field never resets the conversation on the Ask tab.
7. **People pushed on Mail.** It takes the native Back (no large title in the bar's leading place), no initials, and Compose from the Mail scope's account as every Mail page (`mail-scope.test.ts`). `personHref` loses its `"people"` default so the compiler finds every caller; People's rows pass `"mail"`. AI features turned off while it's open goes back, like Follow-ups.
8. **Scope** (decided): Search and People stay in the Space's accounts as today, not the single account picked in the Mail menu. Search searches everywhere by the owner's rule, and People is a list of people across accounts. People's store stops on Back as now (nothing runs while it's closed); it stays mounted under a person's page.
9. **The bar's room.** The Inbox title's widest is reserved for three buttons (`Math.max(140, width - 208)`), checked at 375 pt with a long Space name. Search is a `search` flag on the memoized `HeaderActions`, which pushes the route itself (no inline callback). People's menu row gets its own glyph, not Social's `person.2`.
10. **Stale names.** Tests passing `tab: "search"` and `notify-ask`'s list check move to the new routes (`/mail/search`, `/mail/people`, `/ask`); the source check that nothing pushes `/search/` or `/people/` stays.

## As built

- **Point 4's anchor** was checked against expo-router 58: a push keeps a stack's `initialRouteName` under the page only with `withAnchor`, so the offer opened from Ask is the sheet's only page, and its close or a purchase goes back to Ask. `settings/pro` is unchanged.
- **Point 9's glyphs**: People keeps the two people its tab had (`person.2`); Gmail's Social label takes the speech bubbles (`bubble.left.and.bubble.right`, Material `forum`).
- **Paused Terno AI** still offers Ask (`askOffered` runs while paused), so the gate has no paused case: Ask's answer says it.
- **The Ask icon** is Terno's own, after two rounds of proposals from Opus, Astra and Neon (13 in round 2, all drawn from the logo). The owner picked Opus 3: a round speech bubble with the mark's bold T inside. One shape in `lib/ask-icon.ts` is the source for both uses. The tab bar takes it as template images at 28 pt @1x/2x/3x (`assets/icons/ask*.png`, drawn in Chromium by `pnpm --filter @terno/mobile ask-icon`), given as `src` alone so Android uses it too. Search's Ask row draws it as a vector (`AskIcon`). `build-ask-icon.test.ts` fails if the shape changes without a redraw. On the simulator it matches the Mail tray's size and takes the tab tint, light and dark.
- **On the simulator** (iOS 26.1, light and dark): the tab bar shows What matters and Mail with Ask in the round slot, VoiceOver "Ask your mail", tapping it opens Ask with no search field. Search opens from the Mail bar with the field focused; "Ask your mail" takes the words to the Ask tab, which answers there; a source opens in Ask's stack; ⋯ has New Question (which empties the page and focuses the field) and Previous AI questions. People opens from the Mail menu with Back. Two faults found and fixed: the field went under the keyboard (the tab root's bar is opaque, so the keyboard's overlap is measured from under it: `keyboardVerticalOffset`), and on an empty page nothing put the keyboard away (the empty page takes a tap, the answer a drag).

## Codex's code review

Astra (`gpt-6.3-astra`) found six; all fixed, each with a test that fails without the fix.

1. **Back guards ran from behind.** People, Follow-ups and Previous AI questions went back the moment AI was turned off, even from another tab or under a reader, popping whatever was in front. They now leave only once they're in front (`useLeaveWhen`, a focus effect: `leave-when.test.ts`).
2. **Search → Ask pushed a second root** over a reader or the past questions left open in Ask's stack. The Ask row now pops Ask's stack to its root (`router.dismissTo`; `routes.test.ts`).
3. **Snacks ignored the stack.** The snack never took its lift, so it sat on Ask's field. It now rises over the field like the held bar (`useStackLift("snack")`); a source check holds every layer but the field to its lift (`overlay-stack.test.ts`).
4. **Typed words followed you.** A half-typed follow-up stayed in the field when New Question or a past conversation was opened. The field is keyed by the session and conversation (`followUpKey`, `ask.test.ts`).
5. **Android's Back only folded Search's bar** before leaving. The search bar no longer takes Back (`disableBackButtonOverride`; `routes.test.ts`).
6. **Previous AI questions started Ask where it isn't offered**: its session and a history read ran before the gate sent it back. The page is now a gate over the list, and the list alone reads Ask (`test/ask-history.test.tsx`).

## After landing

- **Search is only search** (owner, 2026-12-12: "remove the 'ask your mail' inside the search ui"). The "Ask your mail" row over Search's results is gone; Ask is reached by its tab alone. `ui/ask-row.tsx` and the row's vector icon went with it, and so did review point 2's check (the row's hand-over to Ask). Design point 6 and review finding 2 above describe the row as it was.
- **New Question takes the keyboard again.** Found in a walkthrough with real models: review fix 4 remounted the question field for each conversation, so New Question's focus went to the field that was leaving and the keyboard never came up. The field now stays mounted and empties when the conversation changes, before a stopped question's words are refilled. `routes.test.ts` checks the field is never keyed.
