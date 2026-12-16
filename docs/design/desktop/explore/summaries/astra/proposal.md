# Astra · What the subject left out

**Partly. Use bullets when there are separate things to act on or keep track of.** A reader can answer two questions one at a time. A reschedule and its reason belong in the same breath. Splitting every sentence into bullets makes the invitation taller while leaving the repetition intact.

[Compare both directions on seven messages](mockups.html). The invitation uses the supplied example with a placeholder address. The other messages are fictional. These are static studies.

## What looks strange

The subject already gives the meeting, day, year, range and zone. What matters repeats the event and start. The lead spells the day a third way, translates the range into a duration, then buries the one new detail, rescheduling, at the end. The fourth appearance makes you read **“Date · Discovery meeting with Tristin Spruill,”** before you reach the date. All that medium-weight text competes with the actual choice.

The eye lands on *Tristin asks* and *Date* at the left edge. The important words start in two different places. “RSVP yes, no, or maybe?” sounds like a calendar control recast as dialogue. Reply opens an ordinary email. It can’t record a calendar response.

This is partly by design. The full v11 prompt asks for a separate appointment even when the prose names it. The lease example teaches exactly that. Validation exempts dates from its literal repeat check. The desktop card only compares **actions** with the text of visible reader items. Changing the list marker fixes none of those causes.

## A · In context — recommended

> Tristin wants to discuss your marketing goals. You can reschedule.
>
> **Choose Yes, No or Maybe in the invitation.**

**Lead with what changed or why it matters.** Aim for one sentence of 18 words or fewer. Allow a second for a separate condition, consequence or choice, normally 32 words total. Keep names when attribution matters, amounts and uncertainty. No recap of the subject, no open asks in the lead. A scam warning always leads. In Since, give the change with both old and new values, normally within 25 words. Let the rows carry the new asks. Preserve the current material-change and empty-Since rules.

**Then show only independent items.** Keep every live request, open promise, useful standalone commitment and what someone owes the reader. Aim for 10 words per row, under 15 ordinarily. Use a direct question or a verb. Omit the visible “Name asks ·”, “To do ·” and “Date ·” prefixes where the wording is clear. Keep accessible kind and attribution, the full named source link on multi-message threads, and visible Waiting on, Overdue or Decision when they change the meaning. No source link on a single message.

- One item stands alone. At two or more, use a semantic list with small hanging markers in the existing inset. Align the words, wrapped lines, title and Reply. Keep context regular, requests medium, sources muted. Use about 6 px between items. No rules, chips or checkboxes.
- Give a person’s two independent requests two rows. One **Reply** follows the list if any visible row offers it. Every current button calls the same conversation reply. Keep that target, never imply a reply to an older source. A real email question like “Can you join?” still gets Reply.
- A receipt or delivery estimate usually needs one sentence with the amount and expected arrival. A signature requirement or collection deadline merits a row. A newsletter gets the useful news and zero promotional tasks. In a process, show the next independent step, retaining later conditions and costs in prose. Keep two separately due obligations separate.
- With no rows, stop after the lead. With only a request and no context, prefer a short standalone summary for other surfaces. In the reader, omit that lead only if it literally duplicates the visible subject or a surviving row. Always keep a meaningful result for a manual summary. No empty shell. Existing eligibility, error and closed states stand.

### Where the date goes

1. **One fact, one place on the card.** Keep the deadline with its ask. Reserve a separate date row for an independent appointment, payment or deadline. Keep the underlying checklist even when a date is also essential in Since. If the entire date row is already in the selected text, hide it in that view only. Keep its source link beside the text when there is one. Never confuse a reply deadline with the event day.
2. **Short by default.** “Dec 17, 3–3:30 PM CST” or “17 dic, 3–3:30 p. m. CST”. Add a short noun when two events need distinguishing. Retain a supplied year when needed across years, both zones if relevant, and “by”, “on” or “before” as written. No invented year, guessed zone, floating weekday or stored “tomorrow”. Aim for 32 characters for a single time span. Let exceptions wrap.
3. **A narrow, verifiable exception for the screenshot.** For one unchanged invitation with one event, ask for the exact complete time span from the subject as the date item, e.g. “Dec 17, 2026 3pm - 3:30pm (CST)”. Pass the visible subject to the card. Hide that row in the reader only if the entire item is a date span present verbatim there after spacing normalization, including the end and zone, and its calendar day agrees with `due`. Keep it in Copy. If the subject is hidden, incomplete, ambiguous or stale, or there are multiple messages, show the row. Use the short format whenever the literal subject exception does not apply. Never infer equivalence from the day number. A moved meeting must say what moved.
4. **What matters stays independent.** Keep the existing action comparison against visible `said` text. Do not extend its word matching to dates or questions. It lacks the range, zone and reliable event identity. “Thursday 3:00 PM” alone cannot replace an end time. The subject covers the full range here even if follow-ups are hidden. For a partial match, accept a short repeat.

### What A costs

Keep the five kinds, wire shape, items-first order, source IDs and separate limits. Revise the full prompt, closing instruction, lease example and a worked invitation together. A requested choice **made in the invitation** is an external `action` with `byReply: false`. Standard buttons alone create no task. If the mail asks for an email response, keep a question. Leave the invitation UI alone. Only plain IMAP has Terno’s answer line. Gmail and Outlook may have only the message’s links.

Keep validation’s factual checks and existing hard ceilings of 800/400/200 characters for summary/Since/item, six asks, six dates or decisions and two waiting. Treat the shorter targets as writing guidance. Never clip a condition for layout or retry for style. Protect action and question rows from literal prose deduplication so an accidental repeated ask cannot disappear from storage. Suppress a redundant lead in the view instead. Tighten `dueWords` to require a matching day **and month** before skipping a date. “Pay $17” can still be due Dec 17. Preserve overdue handling. No additional model call. Keep the compact prompt at its existing size. Test it separately, including cases where the long wording remains.

## B · One list

**Start with the work.** In Whole, put the ordered checklist first, then one bullet per remaining fact. In Since, put the changes first and retain the very same checklist in the same relative order. Warnings must lead either view, so keep the context first whenever a warning could be displaced. A single line needs no marker. No prose block, headings or extra actions. Keep A’s date, attribution, Reply, empty-state and duplication rules.

Ask for one to three self-contained factual sentences, one per line in `summary`, and up to two in `since`. Aim for 12 words per line. Keep punctuation, omit Markdown. Make the first fact useful on its own. Preserve each essential qualifier on its fact’s line. Use the same item limits as A. Validate whole strings as today, normalize blank lines and split only at explicit line breaks for display. Keep an unbroken response intact. Never split on periods in “p. m.” or prices.

This needs a reliable way to put warnings first. Add a full-prompt boolean for urgent warnings, map it through the task result, backend JSON and `AiSummary`, and default missing or invalid flags to context first. Never infer safety from English keywords. Legacy cards and compact responses can use A. B costs more compatibility work and a separate warning-order audit. It makes requests easy to find, but separates the reason from the change and gives a shipping charge as much weight as a decision.

## What must survive either direction

- **Other readers.** SQLite and IndexedDB use `summaryAsksNothing` to decide whether to suppress Needs you. Both action and question count. The first whole-summary sentence feeds What matters and People. The phone reads only `summary`. Keep a nonempty, intelligible string. Check the setup sample, too. Copy retains the selected text and all items, including visually hidden ones. Keep `newFirst`, source navigation and the in-place Since switch.
- **Rollout.** Bump prompt 11 to 12 for the selected design. A version bump prevents reuse on the next generation. Existing cards remain readable until replaced through normal new mail or a manual run. No mass regeneration, database migration or speculative network work. Old wording can remain long. Keep Whisper, the existing disclosure, Copy, segmented control and ghost buttons, catalog icons, keyboard focus and paired English and Spanish strings.
- **Before shipping.** Compare against v11 blind on the existing facts, steps and Since cases plus invitations with and without complete subjects, changed times, RSVP deadlines, cross-zone choices, two events on one day, ordinary questions and scams. Check missed asks, wrong amounts, conditions and dates before counting repeated facts, wrapped lines and visible height. Verify both stores, Copy, source targets, translated dates, narrow widths and light/dark contrast. No provider or eval was run for this study.

## TL;DR

Use bullets for two or more independent items. A single fact can stay a sentence.  
Give the invitation’s agenda and rescheduling option first.  
Keep its full time range in Copy and omit the exact subject repeat on screen.  
Use one ordinary Reply for email requests and none for a calendar response.  
**Choose A. It preserves context and makes the reader’s next step easy to find.**
