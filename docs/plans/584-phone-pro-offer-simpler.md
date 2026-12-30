# Plan 584: the phone's Pro offer, one thing to read and one thing to press

- **Builds on:** plans 421 (the offer led by the problem, one page, always dark), 461 (yearly on the iPhone), 477 §5 (Pro's check), 400 (Show Setup Again).

## The request

> this mobile screen is very overwhelming i almost dont know what to do, it meeds to have way less information and be more optimized for conversion, simple, clean and elegant. study succesful pay screens and learn from those

With a screenshot of setup's step in Spanish: "319 sin leer.", the sample card, three pains, and **no Get Pro**, only "Continuar sin Pro" and four more links in the same blue.

## What's wrong

- **About 75 words before the first button:** a two-line title, a lede, three sample rows (two of them cut short), "Sample mail", three pains of two lines each. All about the same weight.
- **Nothing says what to press.** Every action is the same blue text. The person in the screenshot already has Pro (Show Setup Again), so Get Pro is rightly not sold, but the step didn't say so and had no main button.
- **On the SE** (375 × 667) setup's page scrolls by a line or two (plan 461, open).
- The bar's glass circles are light on the always-dark page.

## What pay screens that work do

Vendors' data, so directions, not proof (sources in the hand-off):

- They fit one screen and say what you get, for how much, and how to walk away.
- Redesigns that cut words and options raised revenue in RevenueCat's case studies (+17 % ARPU; +64 % revenue when three plans became two; single before/after tests).
- Two plans, the yearly one chosen, its saving marked, is the common layout of the top apps. Apple refuses one whose per-month price leads the price charged.
- Three to five benefits at most, a few words each.
- One filled button; the way out plain but quiet; Restore, Terms and Privacy as fine print.

## Design

One page, same two places (setup's step, Settings → My Account), still always dark, never scrolling at the default text size:

1. **The count as the picture.** The number alone, very large ("319"), then "unread." and in secondary ink "Terno Pro finds the few that need you." The sample's: "43", "unread on a Monday.", "3 need you. Terno Pro finds them." One heading to VoiceOver.
2. **Three benefits, a check and a few words each:** "Remembers every promise", "Sums up long conversations", "Answers questions about your mail". They give way from the last on a short screen (`benefitsThatFit`, plan 421's measure). The lede, the sample card and the pains go.
3. **Two plans side by side**, a radio group: Yearly ("Save 34%", $94.99, a year) and Monthly ($11.99, a month). **Yearly is first and chosen**: this changes plan 461's "monthly first" on the phone only. The price charged is the largest thing on each card. Without a yearly product: no cards, "Get Pro · $11.99 a month" as before.
4. **One filled button, "Get Pro"**, the price chosen right above it. Under it, small: "Renews automatically at $94.99 a year. Cancel anytime." and `pro.buy.ai` unchanged (buying turns AI on: what's sent must be said, plan 344).
5. **The way out**, "Continue without Pro", in reading ink, not blue. Then Restore Purchases · Terms · Privacy in secondary ink.
6. "Already have Pro? Add your mail first." goes: Continue without Pro leads to the same step. What it taught is said when it matters: Restore that finds nothing, in setup, says "…Bought Pro on your Mac or PC? Add your mail, then sign in under Settings → My Account."

**There is always one filled button.** In setup: Get Pro where it's sold; "Continue" with "You already have Pro." where Pro is on; "Continue without Pro" filled where there's nothing to buy (closed, not found, the sample mail). While StoreKit's price is read, the spinner, and the quiet way out.

The bar follows the page's dark (`headerUserInterfaceStyle`).

`appleYearlySums` becomes `appleYearlySaving` (a whole percent, or null): the page no longer says money sums.

## Tests

- `apple-purchase.test.ts`: the saving in percent; null for no yearly, no numbers, two currencies, no saving.
- `pro-offer.test.ts(x)`: the title's three parts; benefits that fit; the heading's words.
- `pro-step.test.tsx`: yearly first and chosen, Get Pro buys yearly, Monthly buys monthly; the button for already Pro, for nothing to buy; Restore's line in setup.

## Performance

Less to draw and measure; no sample cast built on this page. Nothing at rest.

## Out of scope

A free trial, offers after closing, the desktop's offer (plan 348).

## Revisions after the Codex review

Of the plan's critique (12 points), taken: Pro is said to be on only when the plan says so; a purchase being confirmed reads "Continue", never "without Pro"; "Terno Pro" is named in the title, since the bar has none; the button is two words but VoiceOver hears the price and period; each plan's name, price, period and saving are one radio label; the sample's count is worded as any Monday's, not the person's; Restore's longer line is setup's alone; my-account's tests follow. Not taken: keeping "Already have Pro?" (Continue leads to the same step, through Notifications when they're unanswered, and Restore says the rest); a filled button in Settings where nothing can be bought (Back is the way out there, and the line says why).

Of the code review (5 findings), all fixed: Restore finding nothing no longer hides "You already have Pro" nor asks a member to sign in; the plans stack at a large text size, so the price never shrinks under its saving; Notifications' "Not Now" keeps its accent (`quiet` is the offer's own); a stale comment; StoreKit's `locale` field, unused now, is gone from the module too.

## Looked at

Today's JavaScript in a Release simulator app, with StoreKit's two products, the plan and the unread count given as fixtures in the test bundle only (never in the source). iPhone 17 (402 × 874) and SE (375 × 667), English and Spanish: own count, the sample, monthly alone with a five-digit count, Pro already on. No scroll on either at the default text size, which closes plan 461's open point about the SE; there one or two benefits fit. A line height under the count's font size cut the digits' tops, so the room is taken back with a margin instead.

Not looked at: a real StoreKit purchase (nothing in how it's made changed), and Android.

## Follow-up (the owner, the same day)

> on the annual, can we show how much is it for month? also we say terno pro, but i want to make it clear terno pro is for ai features so they know they are paying for the ai experience. also can we make it look a bit more magical?

- **A month of the yearly price** on its card: "$94.99 a year", "$7.92 a month" under it, small: the price charged stays the largest (App Store 3.1.2). In the storefront's own money, so `appleYearlySums` and StoreKit's `locale` are back (the code review's fifth finding undone: it has a use again).
- **What the money is for:** "Terno AI finds the few that need you." and, over the plans, "**Terno Pro is the AI.** The email app stays free."
- **The light:** Terno AI's own mark (Quadrant), small and pale beside the count, and one faint light behind it on a page left almost black: Fun mode's still field (`Ground`, `Lights`) with this page's one light (`PRO_LIGHTS`), whether Fun mode is on or not. As the page opens the light comes up and the mark turns into place, once, in 300 ms (none with Reduce Motion), then nothing moves. Asked for solid grounds or more contrast, the page is the plain one. A first version (three lights in violet and blue, a large blue mark, the chosen plan glowing) was too much: "it looks too flashy now, i need magical, not flashy".
- **Codex's code review** (2 findings, both fixed): a long yearly price shrank beside its period while its month kept its size, so the period now wraps under the price; the plans scroll over the light at a large text size, so the contrast test covers the cards everywhere on it.
