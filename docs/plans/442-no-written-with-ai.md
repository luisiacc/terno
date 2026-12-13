# 442: no "Written with AI" notices

## Request

> lets remove these 'written with ai' notices that we have all over the app, remove them all, nobody cares

(The screenshot pointed at "Written with AI ▾" at the end of Ask's answer row.)

## What existed

Plans 161 and 162 gave every AI surface one provenance control, `AiProvenance`: "Written with AI ▾" at the end of its button row, with a popover holding the model, the date and "It can make mistakes." It was on Ask, the pinned Ask card, the summary card, Reply ready, follow-ups ("Found with AI"), the digest's header, the action preview's rule, the AI filter, and the first-run Pro examples. The AI filter's unsaved row said "Not saved · written with AI". On the phone, the reader's summary card said "Written with AI" in its header, and Ask's answer ended with "Written with AI · N sources".

## Change

- Every one of those labels goes, along with its popover. The rows keep their other controls where they were (Copy, Answer again, Use as draft, Dismiss…).
- The AI filter's unsaved row says "Not saved".
- The phone's Ask answer ends with "N sources" alone, or nothing when no email was linked.
- **Kept:** the ⌘J strip's sparkle in the composer. It's the way into "what you asked", with the pencil that rewrites from new words, the voice, and the Writing style link (plan 163), so it's a control and not a notice. It's now named for what it opens, "About this AI text" (its tooltip too), and its popover no longer leads with "Written with AI", "Edited after AI" or "Stopped part-way". Whether the draft is written, edited or stopped is a `data-status` on it (the e2e tests read that). `AiProvenance` now does only that: the sparkle, a `detail` line and its children.
- Rules written with AI are yours: the rule list (Rules, Settings → Rules, and the phone's Rules) and the rule's footer no longer say "Created with AI" or "AI". Only Terno's own rules say where they came from (Learned, Automatic), so a hand-written one no longer says "Manual" either.
- Dead code goes too: `lib/provenance.ts`; Reply ready's `replyVoice` and `cardVoice`; the first-run sample's Ask `model` and `at`; the UI-rating capture's provenance pass (its run record keeps `seen: {}`); and the catalog strings nothing reads any more (`ai.provenance.detail`, `.modelOnly`, `.found`, `.foundDetail`, `action.provenance`, `filters.ai.provenance`, `today.digest.writtenBy`, `replies.answersFrom`, `aiDraft.voice.withWhy`, `.generalWhy`, `mobile.ask.writtenFrom`, `ai.provenance.label`, `aiDraft.edited`, `filters.source.ai`, `.aiShort`, `.manual`).
- The phone's worker bundles are rebuilt, since they carry the catalog.

## Tests

- Unit: `ai-provenance.test.tsx` covers the sparkle (a button named "About this AI text", with no "Written with AI" on it or in its popover). `digest-page.test.tsx` and `reply-ready.test.tsx` check that the words aren't on the page.
- e2e: the popover checks are gone from `ask`, `summaries`, `followups`, `today`, `plain-actions`, `filters`, `replies-ready` and `design-axe`. Where a surface had them, it now checks that "Written with AI" isn't shown. The `@design` tests that only opened the popover keep their reach-the-wheel checks; the summary's popover-only test is deleted.

## Performance

Only removal: fewer elements and popovers on each AI surface, nothing new on a hot path.

## Out of scope

The plans that describe the old control (161, 162, 163, 181, 370, 380, 438) stay as the record of what was built then.

## Revisions after the Codex review

1. The composer's sparkle still showed "Written with AI" in its tooltip and its popover's heading. Now it's named "About this AI text", and the popover has no heading (`ai-provenance.test.tsx`).
2. Saved AI rules still said "Created with AI" (footer badge, Settings → Rules, phone Rules) and "AI" in the Rules list. All of them went (`filters.spec.ts`: the saved row doesn't say AI).
3. The full digest page left an empty flex row under its title when there was no coverage line. The coverage now sits in the header directly (`digest-page.test.tsx`: Automated mail's header is the title alone).
4. The tests were weak. The unsaved row checks that "with AI" is gone, the action preview checks the page has no "Written with AI", and the digest's tick check needs items and ticks to exist.
5. The digest and Reply ready checks were in both the unit tests and e2e. The e2e copies went.
6. This plan gained its Performance section and this one.
