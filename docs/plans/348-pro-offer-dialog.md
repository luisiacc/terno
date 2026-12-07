# Plan 348: the sidebar's Get Pro opens Pro's offer in a dialog

## The request

The owner (2026-12-07), after plan 297's setup step was reworked the same day: "now, we need a shorter similar version of this, but in a smaller dialog, for when they open the dialog of the "get pro" button that is shown on the sidebar at the bottom, currently it goes to settings but i think a custom dialog for it will be better".

## What exists

- **The sidebar's box** (`components/pro-offer-card.tsx`, plan 297 box B, plan 334's rotating messages): its Get Pro opens Settings → My Account when a yearly price or a second plan is sold (plan 307 Codex #10), else the checkout straight away (`getPro`).
- **The setup's Pro step** (plan 297, reworked 2026-12-07 after Gemini's review): `ProChoices` (six rows, each a mark, the feature's name and its benefit, a tint tab that slides behind the chosen one and joins the preview), `ProBuy` (plan, Monthly/Yearly, Get Pro, the refund, privacy and checkout lines, and the Free note), `ProPreview` (the chosen feature drawn by the app's components on sample mail, its notes in a row under it, a caption about connecting). The setup's preview moves with `setupMove(scope, "pro")`, the owner's 240 ms setup exception (plan 306).
- **Buying** is `checkout()` in `lib/pro-offer.ts` (one at a time, the plans' revision and the price shown); a purchase then completes on its own: the window's return asks about it (plan 298), Pro starts with Terno AI (plan 344) and its welcome shows.

## Design

A dialog, `ProOfferDialog` (`components/pro-offer-dialog.tsx`): the app's dialog `"proOffer"` (`DialogName`), so it is one of the app's dialogs, never over another, mounted beside them in `app.tsx`. The sidebar box's Get Pro always opens it (it shows Monthly/Yearly and the plans itself, so My Account is no longer needed for either). My Account keeps its own offer.

- **Smaller than the setup** (`w-[min(1040px,94vw)]`, `h-[min(580px,90vh)]`), the same two columns: 380 px left on the dialog's surface (340 broke the terms lines mid-phrase), the preview on the tint to its right.
- **Shorter:** the left column is the title and line (the setup's own words: "Terno is at its best with Pro", "Pro turns on Terno’s AI to keep your inbox calm."), the six rows **compact** (mark and name only; the preview's headline says the rest), and the buy block **without the Free note** (they're on Free already). No footer: the dialog's close × and Esc are the way out. The preview has **no notes**, and its caption says "Sample mail. With Pro, your inbox works this way." (the account is connected already).
- **The same pieces:** `ProChoices` gains `compact`; `ProBuy` loses the Free note, which becomes `ProFreeNote`, rendered by the setup under it; `ProPreview` gains `notes` and `caption`. The tab joins the preview as in the setup (and stays a plain fill under 761 px, where the preview hides).
- **Motion:** the same as the setup's offer (the tab's slide and the example's cross-fade, 240 ms on the drawer curve; none with motion off). This is the owner's setup exception reaching a second place, so it's said here for the owner to confirm.
- **Buying:** Get Pro calls `checkout()`; once the browser has the checkout, the dialog closes (plan 298 and 344 carry on as from My Account); a refusal says why beside the button, as in the setup.
- **When it shows:** opened by the box (which shows only while Pro is offered, never during the setup or in a demo), or by Dev Stuff. Pro starting while it's open (the tier turning to Pro) closes it.
- **Dev Stuff → Show Pro Offer** (the owner, the same day: "also put an item in the 'dev stuff' menu to trigger that mini dialog"): a local build's menu (plan 345) opens it whatever the offer, as Show Setup Again previews the setup; a build that sells nothing says why beside Get Pro. The command `dev.showProOffer` joins `DEV_COMMANDS`; en "Show Pro Offer", es "Mostrar oferta de Pro".

## Tests

- `pro-offer.spec.ts`: the box's Get Pro opens the dialog (not Settings); its title, six named rows, the preview following a choice, Yearly's button, Get Pro opening the checkout and closing the dialog; Esc closes and focus returns to Get Pro; axe in light and dark. My Account's own offer is still reached from Settings.
- `first-run.spec.ts`: the Free note is still under the setup's buy block.
- `visual.spec.ts`: the dialog, light and dark.
- `menu.test.ts`: Dev Stuff lists Show Pro Offer and sends `dev.showProOffer`; `keyboard.test.ts`: the command opens the dialog.

## Performance and resources

Nothing runs until it opens: the preview is built when the dialog mounts, its sample mail once per opening, as the setup's. No timers. As it opens, Terno's plans are read (`readPlans`, at most hourly, as the setup and My Account do), so the prices shown are current.

## Out of scope

The before/after switch on What matters' example (plan 297, still to plan); the upgrade prompt's "See Pro+" (it stays in My Account).

## Revisions after the Codex critique (2026-12-07)

1. **A purchase under way** (a checkout open, paid and starting, a sign-in asked again) belongs to My Account, which carries it on (reopen, switch plan, confirm, restore): the box's Get Pro goes there in those cases, the dialog only for a fresh offer. A purchase starting while it's open (here or in another window) closes it, as Pro starting does. Covers #1–3; paid already hides the box (the offer's rule).
2. **#4:** a late checkout answer closes only this dialog (`dialog === "proOffer"`), never Settings or one opened since.
3. **#8:** under 761 px, where the preview hides, the rows keep their benefit lines (`compact` only when wide).
4. **#9, motion:** the 240 ms is the setup's alone. `ProChoices` takes `motion` ("setup" | "base"): the dialog's tab slides at `--motion-base`, and its example swaps at once (no `setupMove`). Motion off, nothing moves (the global rule).
5. **#10:** the resource line above says the plans are read as it opens (throttled), as everywhere Pro is sold.
6. **#12:** `pro-offer.spec.ts` splits at the checkout: the dialog, the browser opened, the dialog closed, then the box's Get Pro reaching My Account's open checkout; the card's unit tests cover the routing; `menu.test.ts` lists and sends `dev.showProOffer` (checked against the allowed commands); `keyboard.test.ts` opens it.
- **Not changed:** #5, a guarded opener for Dev Stuff (it replaces the open dialog as Show Setup Again does; it's a local build's look); #6, focus when Get Pro has gone (Base UI returns focus to the opener; the box only goes on a purchase, which routes elsewhere); #7, a Pro+ tier's own benefits beside the six (its card shows its name and line, as in the setup); #11, `pro.buy.ai` at the button (the privacy line and the data link say what's sent, as in the setup).

## Built (2026-12-07)

As above, plus: the terms lines keep each phrase whole (`Phrases`): a design with larger type breaks a line between two phrases, the "·" ending the first. The privacy line is "Your mailbox is kept on your Mac · AI gets only what it needs" (shorter, so it fits the setup's column in its default design). The dialog's screenshots are in `visual.spec.ts` (light and dark).

## The Codex code review (2026-12-07)

1. **A browser that failed to open closed the dialog silently.** The backend publishes the claim before it opens the browser, and the dialog closed on that "pending". Its own checkout in flight (`asking`) no longer counts; a refusal says why beside Get Pro. Unit test with a checkout that publishes "pending", then fails.
2. **A late answer could close a later opening.** Each opening closes only itself (`live`, false once unmounted). Unit test: close, reopen, then the first answer lands.
3. **A sign-in asked again while it's open** left the offer actionable. `purchaseUnderway` (lib/pro-offer) is the box's routing and the dialog's closing, one rule. Unit test.
4. **Compact rows lost their descriptions** while the preview that says them is hidden from assistive tech. The benefit stays as each row's description, `sr-only` when compact; e2e checks the name and description.
5. **At 760.5 px the layout and `useWide` disagreed** (`max-[760px]` is width < 760). Both the dialog and the setup use `max-[761px]`, the twin of `min-width: 761px`.
6. **A phrase wider than the column would overflow,** and the phrase test passed with none. Each phrase is an inline block no wider than its line (a long one wraps inside itself); e2e checks the four phrases by text, each on one line and inside its line's box.
7. **Focus when the opener went** (the box dismissed in another window): on unmount, if focus fell to the page, it goes to the opener if it's still there, else Rules, as the box's own × does.
