# Brief: the reader's Summary card (council round 1)

## The owner's words (verbatim)

> we need to improve these summaries, they are kind of wierd looking, and this date is way too long.
> also should we do list items so the summary is more concise?
> get astra,neon and fable to discuss about these summaries, i think they can be better than this

Screenshot: `docs/design/desktop/explore/summaries/owner-screenshot.jpg` (look at it). A Google Calendar invitation in the desktop reader (Atelier style, light). Top to bottom:
- subject (already says "Invitation: … @ Thu Dec 17, 2026 3pm - 3:30pm (CST)")
- a What matters row: "○ Thursday 3:00 PM · Invited: Luisiacc LLC | Reddit Discovery Meeting"
- the Summary card: prose "Tristin invited you to a 30-minute discovery meeting on Thursday 17 December at 3pm CST; the invitation includes an option to reschedule."
  then rows: "Tristin asks · RSVP yes, no, or maybe? ↩ Reply" and "Date · Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST" (the owner's arrow points at this one: "way too long")
- then the message itself.
The same date appears four times on one screen.

## What exists (read before proposing)

- Card UI: `apps/web/src/components/thread-summary.tsx` (row labels, layout, Reply buttons).
- Prompt + schema + validation: `packages/ai/src/summarize.ts` (prompt version 11; item kinds action / question / waiting / date / decision; `ITEM_MAX_CHARS`, `SUMMARY_MAX_ITEMS`, `validate`, worked examples).
- History of why it is this way: `docs/plans/132-ai-summaries.md`, `148-summary-card.md`, `153-summaries-get-the-facts-right.md`, `241-summary-asks-not-steps.md`, `279-summary-since-you-read.md`. Skim 148 and 241 at least.
- Coupling to keep in mind: What matters uses summary items (`summaryAsksNothing` in `packages/store/src/today.ts`); invitations have their own one-line answer on plain IMAP (plan 464/467). Check what else reads the items before proposing to change their shape.
- House rules: `AGENTS.md` (UX first, Apple Mail-like minimal UI, hairlines not boxes, i18n en+es, BoardUI controls, icons only from `@terno/ui/icons`, AI mark is `AiMark`, never a sparkle). Owner decisions: AI text sits on a Whisper card surface; no "Written with AI" labels; airy over dense; no new AI shortcuts.

## Your job

You are one of three council members (Fable, Neon, Astra). Each works alone in round 1; in round 2 you'll read and critique the others.

1. Diagnose: what makes this card look weird and read long, concretely (copy, structure, repetition with the subject and the What matters row, labels like "Tristin asks ·", row lengths, typography). Not only this invitation: think about the common kinds of mail (a back-and-forth with a person, a receipt/shipping notice, a newsletter, a long thread, a process with steps).
2. Answer the owner's question directly: should the summary become list items (bullets) instead of a prose sentence? Yes/no/partly, with reasons.
3. Propose **up to 2 distinct directions** (different ideas, not tweaks of one layout). For each: the rules (what the prose says, what rows exist, length caps, when the card shows nothing or less, how dates are written, duplication rules vs subject/What matters), what changes in the prompt/schema/validate and in the card, and what it costs (what matters coupling, migration of stored summaries via prompt version, eval).
4. Draw them: one self-contained HTML file with mock-ups of your directions applied to at least 4 realistic mails (this invitation, a person asking two things, a shipping/receipt notice, a long multi-person thread), in the Atelier look (warm off-white page, near-black ink, SF/system font, Whisper card = faint tint, no edge). Show current vs proposed for the invitation.

## Rules

- **Read-only on the codebase.** Write only inside `docs/design/desktop/explore/summaries/<your-name>/` (lowercase: fable, neon, astra): `proposal.md` and `mockups.html`. Don't commit. Don't run the app, evals or anything that calls an AI provider.
- Keep scope tight: this is about the summary card's content and look, not What matters, not the invitation answer UI.
- Be concrete and opinionated. End `proposal.md` with a 5-line TL;DR and your single recommendation.
