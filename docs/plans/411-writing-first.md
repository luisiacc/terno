# 411 · Writing first

## Request (verbatim)

> ok i like 2, it should use the cuerent active palette colors, i wqnt to see how it looks when for new drafts when i can selext the sender, on followup drafts where i cannot, what it looks with the cc opened, want to see all possible states
>
> the formatting bar lacks margin on top, it should also have same margin horizontal as the buttons bar where the send button is.
>
> for the attachments lets keep the style we had before.
>
> the quick changes to rewrite shorter warmer  , that bar, should have the same width as the ask for a change bar and same horizontal padding and margin, same with any otherbox that shows there like the ‘replace your changes with ai draft’.
>
> for the cc and to addresses, dont do avatars, do pills like before
>
> when the cc is focused, the border looks swuared because it doesnt have radius, remove the focused border, if other fields in the composer have it , remove them as well any focused border or bg from the composer
>
> ok lets land this design into main

## Existing behavior and design

Plans 158, 164 and 186 share address rows and AI sessions across inline, pinned and new messages. Move formatting from the footer to just above the editor. Move AI from the fields to below the message, before Send. Put attribution above the change field, keep Undo and regenerate nearby and give quick changes and confirmations the same inset surface. Keep palette tokens, recipient pills, attachment chips, quoting, sender availability, keyboard navigation and sticky Send. Use the caret for field focus. Retain accessible Tab cues on buttons.

## Verification and scope

Check layout, AI editing, focus, recipient and sender flows in Playwright, inspect light and dark screenshots, run relevant unit suites, lint, typecheck and UI ratings. No polling, new provider requests, storage or send policy changes. Reuse the existing subscriptions and responsive controls. The preview’s sample data and simulated actions stay out of production.

## Revisions after the Codex review

Use the approved Writing first preview (Format + file, Quick changes, Confirm replacement). Keep the fixed sender presentation for drafts created through Write a follow-up during the active follow-up session. Ordinary replies keep their account switcher. A single AI row follows attachments, signature and quote in scrolling content, outside the replaceable Send controls. Reveal explicitly requested AI focus, including long messages, without moving passive restores. Keep the formatting bar available at the top, with 12px above it and the Send inset. Test the new vertical order, insets, narrow rewriting, long-message caret and focus styles in composer and AI specs. Check real light and dark captures.

## What the code review changed

- Set the follow-up flag at draft creation so the focus handoff sees the original receipt. Like the nudge association, the fixed sender lasts for the session.
- Move keyboard focus into the editor when the AI action disappears. Keep Stop and progress in the sticky footer for long messages.
- Let the input method handle Escape during composition. Read toolbar clearance from the adjacent element so caret scrolling never scans the message.
- Added regression coverage for each case. Also stabilized the footer after generation, cleared overlapping tooltips and recognized the sender's keyboard underline as focus paint.

## Checks

Inspected light and dark demo captures. Typecheck and lint passed, along with 505 focused unit tests (one skipped), the four composer accessibility variants and all five selected composer performance checks. The wider browser run passed 131 tests with three skips and four Today digest timeouts. The separate architecture scan matches “Direct cached fetch (Terno)” in existing blog copy. The stub AI capture now opens a demo thread with an actionable request for its summary. It captured the composer but could not reach Nudge. A separate 150-second demo probe found the confirmed send still queued.
