# Astra · Round 2

**Use a sentence for context and bullets for two or more independent items.** On the owner’s invitation, the entire visible summary should read

> Tristin wants to discuss your business, your marketing goals and whether Reddit is a good fit.

The subject already gives the full time. The visible message welcomes questions and gives an agenda. It shows no personal request for a response. [Compare the invitation, two requests and an appointment without a time in the subject](mockups-r2.html).

## Fable · Say it once

**Take the staged rollout, the 25-word target and the shipping example.** “Should arrive on Dec 17 or 18” preserves the uncertainty. It also shows the whole point of a receipt in one sentence. Use medium weight only for the reader’s work and put a short deadline after its task.

**Reject day-only matching.** A 3 PM meeting and a noon deadline to send the deck can both have the same `due`. Even for the right meeting, “Thursday 3:00 PM” loses the end and zone. In `reader.tsx:1340–1353`, the card gets `shownItems.map(readerText)`. In `reader-items.ts:122–142`, the formatted time belongs to `readerLine`, while `readerText` returns the task words. The invitation answer lives inside the message at `reader.tsx:560`. It never enters that array. Fable’s first-stage drawing promises a disappearing date the current inputs cannot establish.

**Keep the disclosure header.** The run-in title saves height but indents only the first line. The switch beside it reopens the narrow-width problem documented at `thread-summary.tsx:187–198`. Keep attribution even for the newest message in a thread. Fable’s kickoff example removes both named sources while keeping two identical Reply buttons.

**Moving dates into new fields loses them on other surfaces.** The backend rebuilds each item field by field at `packages/backend/src/summaries.ts:495–503`. Even after adding those fields there, Copy uses only the kind and text of each item (`thread-summary.tsx:119–122`), and the phone reads only the paragraph (`apps/mobile/src/ui/reader-ai.tsx:141–145`). A 16-character time budget also fails on “11:30 AM–12:30 PM CST”. A repair for style rewrites the whole answer and risks losing a good item (`summarize.ts:453–455`). Skip the new fields, repair and short-mail eligibility change.

## Neon · Unified Bullet Brief

**Take the shared left edge, the agenda and the distinction between calendar controls and a request.** The newsletter is the strongest case for bullets. Three independent topics scan well. On the invitation, the third bullet inventories the meeting links immediately below it. The agenda alone earns the space.

**The examples expose two factual regressions.** Elena asks for the PDF *before noon*. The drawing says *by noon*. Ana asks whether Dec 22 works. The drawing says signing *moved*. Both violate the accuracy rule at `packages/ai/src/summarize.ts:228`. Preserve the relationship and the uncertainty even if a line wraps.

**A second account of the same mail creates avoidable disagreement.** Elena’s example needs exactly one context point, a case missing between the proposed zero and two-or-more render branches. Three points plus six asks and two waits can produce eleven bullets. A four-line limit would hide real work. Writing `points` would also require changing the backend JSON write, Copy and the checks on the text people actually see. The first sentence feeds What matters and People (`packages/backend/src/today.ts:1067–1075`, `people.ts:156`). The phone cannot see points. Keeping the string type alone gives no guarantee that it carries the facts.

**Keep standalone dates and decisions.** A hearing with no response required still needs a time and a source. Plan 279 deliberately gave dates their own allowance and protected them from prose deduplication. More importantly, an ask moved into a point can remove the conversation from Needs you. `packages/store/src/today.ts:159–165` checks only for action or question items in a valid current summary. It never reads the meaning of a bullet. Also, the backend keeps only explicit `byReply: false` for actions. Testing for literal true would suppress ordinary Reply on stored cards.

## Where I changed my mind

I drew “Choose Yes, No or Maybe” as a task on this invitation. That was too strong. Calendar controls offer a choice. An actual request makes it a task. I also prefer Fable’s simpler 25-word target to my two separate lead budgets. And I would keep an essential appointment time in the sentence when the subject lacks it, so the phone gets it too. My original appointment drawing left it only in a row.

## The card I would ship

1. **Context.** Keep Whisper, Summary and its chevron, Copy and the in-panel Since switch. Write one standalone sentence, up to 25 words. A second is for a material condition, disagreement, separate change or warning, up to 40 words total. Lead with a scam warning when present. Keep a change with its cause. Preserve the current Since rules, including old and new values, a new ask and the empty case. Keep the same rows in both views, in `newFirst` order. Never split existing prose on punctuation.
2. **Rows.** Start with the existing five kinds. Keep independent requests, promises, appointments, decisions and waits. Group work done together for the same deadline. Show only the current step of a process. Put a delivery estimate or settled outcome in prose when that suffices. With no visible items, stop. One gets a plain line. Two or more get one semantic list with small hanging dots, 6 px between rows and wrapped text aligned with the lead. Keep requests medium and facts regular. Remove visible “Name asks”, “To do” and “Date”. Keep meaningful “Waiting on”, “Overdue” and “Decision”, accessible kinds and the full named source on every multi-message row. Use `messageSource` instead of its shortened form once the name leaves the prefix.
3. **Reply.** One quiet button below the list or single row if any **visible** item passes `offersReply`. All existing buttons already call the same argument-free `replyFromItem()`. It opens the conversation reply. A human email question still qualifies. A requested calendar response is an external action with `byReply: false`, with its own deadline if given. Template buttons alone add nothing. No invitation UI changes.
4. **Dates.** Use “Dec 17, 3–3:30 PM CST” or “17 dic, 3–3:30 p. m. CST”. Keep both ends, supplied zones, a supplied year when needed across years, and the original “on”, “by” or “before”. Never guess a zone or year. Use short absolute dates in stored words. The app can append an otherwise missing day from `due` using localized `dayDate`, also in Copy. For a plain deadline use “Send the bio · by Dec 18”. Keep any more specific condition in the words. Fix `dueWords` at `thread-summary.tsx:37–44` so “Pay $17” cannot hide Dec 17. Require the matching day and month together, and year agreement where stated.
5. **Duplicates.** Apply filters only to the reader view. Keep the existing action-only comparison against visible What matters text. Never extend `repeatsItem` to dates or questions. It checks whether the shorter line’s words occur in the item, so it can miss an added condition. When follow-ups are hidden, there is no match. Keep Copy’s selected paragraph and every original row, including hidden ones.
   - For a single message with one event, have the model copy the complete unchanged subject time span into its date row, e.g. “Dec 17, 2026 3pm - 3:30pm (CST)”. Hide only a **time-only date row** whose entire span appears in the displayed subject, whitespace normalized, with day agreeing with `due`, both times and the stated zone intact. No fuzzy time parsing. Keep the row for partial, ambiguous, changed or multiple events, extra information or a missing subject. A separate RSVP deadline always survives.
   - Without a complete subject, put the essential time in the sentence and retain the date item. In one-message mail, suppress that item only when its entire date phrase already appears intact in the lead with the same day. Keep multi-message rows and their sources stable across Since and Whole. If a Whole lead exactly repeats a visible row, omit the lead in the card. Never leave an empty panel.
6. **Limits.** Target 12 words per row, under 15 ordinarily, and 25 words for the first Since sentence. Keep the existing hard limits of 800 characters for Whole, 400 for Since and 200 per item, six asks, six dates or decisions and two waits. Keep factual checks. No extra clipping, hidden overflow or repair for style.

## Build order

**First, card only.** Ship the layout, source names, one Reply, localized due fallback including Copy, and conservative display filters. Pass the actual subject from the thread as optional card context. Keep the setup sample working without it. Test narrow English and Spanish, both themes, keyboard and accessible names, Copy, hidden follow-ups, same-day events, money matching a day number, and stable Since rows. Update the row-scoped Reply assertion at `apps/web/e2e/summaries.spec.ts:115`. Stored v11 prose can still be long, and its invented RSVP question can still offer Reply. Do not guess intent from translated wording.

**Then, prompt 12 after a blind comparison with 11.** Revise the full prompt, closing instruction and examples together for the agenda, explicit RSVP rule, compact dates and length targets. Keep items first, the existing wire shape and compact prompt. Protect valid actions and questions from the literal prose filter at `summarize.ts:442` so a repeated request never disappears from storage. Review every transition from some asks to none, distinguishing template-only removals from lost requests. Check false tasks, conditions, amounts, proposals, date ranges, warnings and process steps on the existing corpus plus invitation cases. Inspect the rendered card with its subject, Copy and the phone’s paragraph separately. No change to eligibility, stores, What matters or invitation handling. Old cards age out on normal regeneration. No provider calls or evals were run for this review.

## Round 1 scores

- **Fable · 8/10** — Best staged delivery and receipt, but matching by day can erase a distinct commitment.
- **Neon · 7/10** — Strong newsletter and agenda, but the extra representation risks losing requests and separating claims from their sources.
- **Astra · 8/10** — Best fit for the existing reply and source behavior, but the example invented an RSVP task and left a key time off the phone.

## TL;DR

One short sentence for context. Use bullets for two or more independent items.  
Show the agenda on this invitation. Calendar buttons alone create no task.  
Keep full time ranges and zones. A shared day never proves a duplicate.  
Offer one Reply for email requests and none for a calendar response.  
Ship the card first, then prompt 12 after checking facts and missed asks.
