# Council round 2: critique, then converge

Round 1 is done. Read BRIEF.md (same rules: read-only outside your own folder, no commits, no AI providers or evals), then all three proposals and mock-ups:
- fable/proposal.md + fable/mockups.html (rec: A · Say it once: one ≤25-word sentence, label-free "what · when" rows, dates formatted by the app, rows hidden when the subject/What matters row already shows them; lands card-only first, prompt 12 second)
- neon/proposal.md + neon/mockups.html (rec: Direction 1 · Unified Bullet Brief: no paragraph on screen, 2–4 prefix-free bullets of points + asks; compact dates; retire date/decision kinds)
- astra/proposal.md + astra/mockups.html (rec: A · In context: bullets only for ≥2 independent items, single fact stays a sentence; agenda first for invitations; one Reply for email requests, none for calendar responses)

Write `<your-name>/round2.md`:
1. For each of the other two: what's strongest (steal it), what's wrong or risky, checked against the code (`thread-summary.tsx`, `summarize.ts`, `packages/store/src/today.ts`, phone reader if relevant). Be specific; no politeness padding.
2. Where you changed your mind, say so.
3. A **converged recommendation** you'd sign: the exact rules for prose vs bullets, rows/labels, date format, Reply buttons, de-duplication against subject and What matters row, length caps, and the build order (what ships card-only vs needs a prompt version bump + eval). Keep scope tight: summary card only.
4. Optionally update your `mockups.html` (or add `mockups-r2.html`) with the converged version on the invitation + one other mail.
5. Score each of the three round-1 proposals out of 10 (including your own), one line of reason each.
End with a 5-line TL;DR.
