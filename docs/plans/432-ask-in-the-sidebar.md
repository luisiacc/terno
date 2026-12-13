# Plan 432: Ask in the sidebar's footer, in Rules' place

## The request

> what do yo uthink of putting here a soft button with the ask ai, and the keybnding for it, so people can discover it easily, and for free plans it shows what it does and a button to upgrade to the pro plan(goes directly to the checkout  page), i can be called 'Ask your Inbox')

(owner, 2026-12-12, pointing at the list header beside "Inbox"). After the discussion: "i think then better we put here" (the sidebar's footer row, Rules), "instead of 'rules'", "remove the rules icon completely". The name stays **Ask your mail**, as everywhere else in the app (the owner didn't take up the rename; Ask also reads Archive and other mailboxes, not only the Inbox).

## What exists

- **The footer** (`sidebar.tsx`, after the pill stack): a ghost button, Rules (`open-filters`, the `Route` icon, `flex-1`, its icon on the rows' icon line), and the Settings gear (`open-settings`).
- **Rules** (`FiltersDialog`, `dialog: "filters"`) is also opened from Settings → Rules, a sender's menu ("Create rule from this sender…"), Put away, Similar, and ⌘K's "Create rule with AI" (only where AI runs). ⌘K's "Settings → Rules" opens the Settings tab.
- **Ask** (plan 141): `toggleAsk` (`lib/palette-open.ts`) on ⇧⌘K (`ask.open`, `keybindings/resolve.ts`); where Ask can't open it shows one snack (`askUnavailable`: no AI, or Ask off) with Open Settings. ⌘K's root and search's last row also reach it.
- **Pro's offer** (plans 297, 334, 348): the sidebar box (`ProOfferCard`), last in the pill stack right above the footer, whose rotating messages include "Ask your mail." (`pro.box.ask.*`); its Get Pro opens `ProOfferDialog` (six features, Ask among them, the chosen one drawn on sample mail, `ProBuy` with Monthly/Yearly and Get Pro → `checkout()`), or My Account while a purchase is under way. `offerEligible` is the one rule for whether Pro is offered.

## Design

1. **The footer's row is Ask.** `Sparkles` (Ask's own mark in its header) at the rows' icon line, "Ask your mail", and its key at the end (`Shortcut`, from the keybindings so a rebinding shows: ⇧⌘K by default), then the Settings gear. Same ghost button, same inset as Rules had: nothing else in the footer moves. Shown where AI may run at all (`aiAllowed`): a local build with Dev mode's AI off has no Ask to reach, as ⇧⌘K does nothing there. Named "Ask your mail" for screen readers; the key is `aria-hidden` text plus `aria-keyshortcuts`.
2. **Rules leaves the sidebar.** No icon, no row. It stays one search away: ⌘K gains a plain **Rules** command (always, AI or not) that opens the Rules dialog, alias "filters" as "Create rule with AI" has; Settings → Rules and the sender menu stay.
3. **One way in: the row runs `toggleAsk`, as ⇧⌘K does**, so the two never answer differently:
   - Ask offered (`askOffered`): the palette on Ask, as today.
   - Ask can't run (no AI: `!askReady`) **and Pro is offered** (`offerEligible`): **Pro's offer dialog on Ask** — Ask's row chosen, its example (a question, the answer with citations, the sources) drawn beside it, the title and line Ask's own ("Ask your mail with Pro" / "Ask anything about your email and get the answer, with the messages it came from."), the same buy block: Get Pro opens the checkout directly (Monthly/Yearly kept, plan 307). A purchase under way goes to My Account, as the box does.
   - Otherwise (Ask turned off, a build that sells nothing, AI there but Ask off): the snack as today.
4. **`openProOffer(feature?)`** (`lib/pro-offer.ts`): the one way to open the dialog, with the feature it opens on (a module store read once when the dialog mounts; the box and Dev Stuff pass nothing → What matters, as now). The dialog's title and line follow the opening feature only when it was given ("ask"); choosing another row afterwards changes only the preview.
5. **The box doesn't repeat it.** The Pro box drops its "ask" message (`PRO_BOX_MESSAGES`): Ask now has its own row right under the box. A stored rotation naming "ask" reads as unknown and starts over (`parseRotation` already does).
6. **Focus that fell to Rules** (the box's ×, the upgrade prompt's ×, the offer dialog closing with its opener gone) goes to the Ask row (`open-ask`), the next thing down; where the row isn't shown, to the Settings gear.

### Copy (en / es)

- `sidebar.ask`: "Ask your mail" / "Pregunta a tu correo" (the app's existing es name, `ask.placeholder`).
- `pro.dialog.ask.title`: "Ask your mail with Pro" / "Pregunta a tu correo con Pro".
- `pro.dialog.ask.description`: "Ask anything about your email and get the answer, with the messages it came from." / "Pregunta lo que quieras sobre tu correo y recibe la respuesta, con los mensajes de donde sale."
- `palette.rules`: "Rules" / "Reglas" (the sidebar's old `sidebar.filters` goes).
- `pro.box.ask.*` go.

## Tests

- **Unit** (`palette-open.test.ts` or `keyboard.test.ts`, where `toggleAsk` is covered): Ask offered → palette on Ask; no AI and offered → `proOffer` with feature "ask"; purchase under way → Settings → My Account; Ask off → the snack; nothing over another dialog.
- **Unit** (`pro-box-rotation.test.ts`): "ask" is no longer a message; a stored "ask" starts over.
- **E2E** (`pro-offer.spec.ts`, merged into its scenario): the box sits right above the Ask row; the row on Free with no AI opens the dialog with Ask chosen, Ask's title, the Ask example, Get Pro opening the checkout (intercepted) and closing; ⇧⌘K does the same; Esc returns focus to the row. axe in light and dark.
- **E2E** (an existing AI scenario, e.g. `ask.spec.ts`): the row with AI opens Ask; its key reads ⇧⌘K.
- **E2E**: the ~14 places that clicked `open-filters` open Rules through a shared helper (⌘K → Rules), so ⌘K's Rules command is covered by them; `graphite.spec.ts`' icon-line check moves to the Ask row's icon.
- **Visual**: the footer and the dialog on Ask, light and dark, in Atelier, Graphite and Lumen; looked at.

## Perf

Nothing on a hot path: one button whose visibility reads settings already in the store; the dialog mounts only when opened (as now).

## Out of scope

- A macOS menu item for Rules (none exists today).
- Renaming Ask (owner kept "Ask your mail").
- The list header and the search field (considered; the footer is the owner's pick).

## Revisions after the Codex review

Codex (read-only, against `728894310`) raised 12 points; all are accepted and override the sections above.

1. **A purchase under way is checked first.** `offerEligible` is false once a checkout is paid, so "Pro offered" can't be what sends a purchase to My Account. Where Ask isn't offered and AI can't run: a purchase under way (`purchaseUnderway`) → Settings → My Account; else, Pro offered → the offer on Ask; else the snack.
2. **No AI is said first, as the snack does.** With no AI, the offer shows whether or not Ask's own switch is on (Pro is the first step either way); with AI but Ask off, the snack. One function, `askWayIn(s)`, returns `"ask" | "account" | "offer" | "snack"`, unit-tested on every combination.
3. **The setup and a demo never get the offer.** As the box: while the setup is open, or in a dev demo, the no-AI case falls to the snack.
4. **The opening is dialog state.** `AppState.proOfferOn: "ask" | null`, set with `dialog: "proOffer"` by one function, `openProOffer(on?)`, which the box and Dev Stuff call too (`null`). `app.tsx` keys the dialog by it, so Dev Stuff over Ask's offer starts the general one. The chosen row is the dialog's own state, initialised from it.
5. **Focus.** The row passes itself as the opener; ⇧⌘K keeps the dialog's snapshot of the focused element, used only when it's connected and not `body`. One helper, `focusFooter()` (`lib/sidebar-footer.ts`), puts focus on the Ask row, else the Settings gear: the box's ×, the upgrade prompt's × and the dialog's lost opener all use it.
6. **Narrow** (< 761 px, no picture): the rows keep their benefit lines (as today), and Ask's title and line say what it does; no extra layout.
7. **The footer keeps its shape.** The Ask button keeps `flex-1` (the gear stays right); the label truncates (`min-w-0`) and the key never shrinks. Looked at in Spanish at the 200 px sidebar with the Windows/Linux chord.
8. **The key is the default binding's,** platform-aware, as the palette shows it (`shortcutsFor("ask.open", undefined, isMac)`), visible and in `aria-keyshortcuts`. The shortcuts sheet lists Ask wherever the row shows (`aiAllowed`), since the key now always answers there.
9. **⌘K's Rules** uses `settings.tab.filters` as its label, with its own aliases `palette.alias.rules` (en "rule, rules, filter, filters"; es "regla, reglas, filtro, filtros", comma-separated for `words()`). Test: "rules" with AI on and off → Enter opens Rules (the plain command ranks first).
10. **Rules from ⌘K returns focus** to what was focused before the palette when it closes; e2e covers it.
11. **Every caller of `open-filters` moves**, not only the e2e clicks: `scripts/ui-rating/capture.mjs`, `apps/desktop/scripts/demo-ai-prepare.mjs`, `apps/site/shots/ai-shots.ts`; visual baselines with the footer are refreshed.
12. **The Pro e2e sets `provider: "none"`** for the offer's assertions, checks the row and ⇧⌘K before buying, buys from one of them, then checks both go to My Account while the purchase is pending.

## The offer's look: the owner's pick

The owner (2026-12-12): "go ahead with 'ask your mail', and proceed to implement this, also i want to see multiple proposals of the screen upselling the pro plan with the ask ai (get gpt 6.3 astra to do some proposals too)". Six proposals, three from GPT 6.3 Astra (Ask's palette, a popover over the row, three questions to try) and three from Claude (Ask's palette typing itself, thirty search results beside one answer, a popover from the row with nothing dimmed). The owner: "i want claude 3". This overrides design §3's second case and §4:

- **A popover grown from the row** (`AskOfferPopover`, `components/ask-offer-popover.tsx`), 400 px, above it, start-aligned; nothing behind it dims or goes inert. Open state in `lib/ask-offer.ts` (`useAskOffer`, `toggleAskOffer`), as the reader's bell keeps its popover's.
- **Inside:** Ask's title and line (`pro.askOffer.title`, `pro.askOffer.description`) with BoardUI's close ×; one worked answer on the setup's sample mail, drawn by `AskSample` (the setup's Ask example, without its Copy and provenance row), on the tint, inert and hidden from assistive tech; "Sample mail. With Pro, Ask answers from yours." (`pro.askOffer.sample`); the setup's buy block (`ProBuy`: Monthly/Yearly, Get Pro → `checkout()`, the refund, privacy and checkout lines).
- **Closing:** Esc, ×, a click elsewhere, the row's second press, ⇧⌘K again; Get Pro once the browser has the checkout; Pro or a purchase starting meanwhile. Focus goes back to the row. A press on the row isn't an outside press (it would close and reopen it).
- **The row's `aria-expanded`** is set while it's open.
- **No dialog on Ask.** The sidebar is always in the window (its width is clamped, never hidden), so `proOfferOn` and the dialog's Ask title went; where the row couldn't be found, ⇧⌘K opens the general offer dialog. `openProOffer(opener?)` stays the one way to open that dialog.

Tests: `pro-offer.spec.ts` has its own test for the row: Ask with an AI; with none, the popover from the row and from ⇧⌘K, its title, line and inert sample, above the row and inside the window, axe light and dark, Esc back on the row, the second press, a click elsewhere, Get Pro (yearly) opening the checkout and closing it, then the row going to My Account.

## What the code review changed

Codex reviewed `22d783662..38c4d7740` and raised 10 findings. Each fix has a regression test that fails without it, except where noted.

1. **Mailbox keys fired inside the offer.** Delete in the popover trashed the open conversation: a popover with focus inside wasn't modal for the global keys. The open offer now counts as a dialog in `keyboard.ts` (⇧⌘K, `inDialog`, still closes it). e2e: a row opened, ⇧⌘K, Delete and #: the conversation stays and no snack.
2. **The palette handed focus back behind Rules.** With motion on, ⌘K from a focused control (the gear) → Rules: the palette's exit ended after Rules took focus, and its `finalFocus` handed the keys back to the gear. `paletteReturn` now returns nothing when the command opened another dialog (any ⌘K command that opens one). `openRules` in the fixtures checks focus is in Rules after the palette has gone, and motion.spec focuses the gear before it (fails without the fix, 2 of 2; passes 3 of 3).
3. **The row's press after ⇧⌘K.** Not reproduced (focus moving to the row doesn't close it before the click). It's now covered in e2e: ⇧⌘K, then the row → closed.
4. **Size.** The popover is capped by the space Base UI gives it (`max-h-(--available-height) max-w-(--available-width)`) and scrolls. e2e: in a 420 px tall window it stays inside (576 px tall without the cap).
5. **The setup and a demo come before a purchase under way** in `askWayIn`: My Account never opens behind the setup or in a demo. Unit test.
6. **⇧⌘K with the offer open closes it** first, whatever the way in has become (a refused checkout, then pending used to open My Account under it). Unit test on `toggleAsk`.
7. **The keycap on the open row in dark.** Muted text on the field wash over the full muted fill measured 4.67:1 in the browser (Codex: 4.40), at the AA line. In dark the open row now takes its hover's fill (`muted/50`): 5.63:1. axe covers the row while it's open in both modes, but it passed before too, so there's no failing test.
8. **Baselines that still show Rules.** `inbox-light`, `reader-html` and `search` in "light, what leaves nothing behind": that test already failed on main before this series, and its sidebar also lost a nav row in another series. It's left to whoever brings that test back. The Pro box baselines (`sidebar-pro-offer`) pass.
9. **It faded out empty.** The content was gated on `open`, so the exit animation ran on an empty box. Now the portal's own lifetime mounts it. e2e: a MutationObserver sees no closed-and-empty popup.
10. **The keycap assertion is platform-aware:** `⇧⌘K` / `Ctrl+Shift+K`, and `aria-keyshortcuts` `Meta+Shift+K` / `Control+Shift+K`.

Already failing on main, not touched: `ask.spec.ts:581`, `design-axe.spec.ts:464`, `inbox-scan.spec.ts:337` in Graphite (the search help row can't be clicked, also on HEAD without these changes), and the visual tests listed above. `pro-offer.spec.ts`'s plan 334 rotation test failed once in three runs on a machine at load 20.

## The owner after: the offer where AI is off, in a demo too

The owner (2026-12-12), seeing no row in `./run.sh demo` (Dev mode's AI off): "when ai is off it should show the upsell in the demo so i can see it". This overrides design §3's first case and Codex critique #3's demo half:

- **AI off means no AI here, whatever the reason:** none chosen, or a local build with Dev mode's AI off. Both lead to Pro's offer on Ask (or My Account with a purchase under way). An AI that can run with Ask's switch off still gets the snack.
- **A demo gets the offer too.** It's a dev run's stand-in (plan 347), as its My Account sells it; `proOfferEligible` already allows a demo only with one. The setup still never gets it.
- **The row shows** where AI may run, or where it's off and Ask leads somewhere (`askReachable`). With AI off and nothing sold, the footer keeps only the gear, as before. The shortcuts sheet lists ⇧⌘K by the same rule.
- Unit tests in `ask-way-in.test.ts`: a demo with and without a stand-in, Dev mode's AI off with and without a provider and with nothing sold, and `askReachable`'s cases.

What Codex's review of that change found (both fixed, each with a test that fails without the fix):

1. **A demo's checkout from the offer couldn't be paid.** The stand-in opens no browser, and Dev Stuff → Simulate a Pro Purchase waited for My Account's Get Pro, which a pending checkout hides. A checkout already open is now the one paid (`dev-purchase.ts`; `dev-purchase.test.ts`).
2. **The row gone while the offer was open left it "open".** Pro no longer sold, or AI turned on: the flag stayed set, and the mailbox's keys stayed blocked, since `keyboard.ts` counts the offer as modal. The popover now closes the flag as it unmounts (`ask-offer-popover.test.tsx`).
