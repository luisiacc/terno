# 486. Give personal opportunities the benefit of the doubt

## Request

> yes we do need to do that, this is a business opportunity and there could be invitations to events that shouuld go in the what matters, in general, i think is better to have some kind of opportunity thatcould benefit myself, and give me the benefit of the doubt since i can just remove it from what matters when i see it

## Today

Plans 210 and 484. The v18 dated reader can call a first contact a pitch. An investor asking for a call is already an exception. Even a model's valid ask can then fail the local selfOffer check when a sender offers more details alongside an invitation. A complete reading with nothing asked suppresses the waiting row even if a separate summary saw an action. A new correspondent usually has no waiting row to fall back on.

## Design

- Teach the existing shared dated prompt (v19) to favor a specific opportunity for the reader or their business, even from a stranger and without a question mark. Include sponsorship, a collaboration and an invitation to attend or take part. Keep a decision as an ask, an explicit reply deadline as respond, and the existing event/RSVP rules. Never infer acceptance or a reply deadline from an event date.
- Keep generic product pitches, recruiting blasts, newsletters, scams and optional public listings out. Preserve the person, recipient, evidence, mute and safety checks. In the local offer check distinguish an offer of details alongside a personal invitation or decision from an offer alone. Never create items by pattern matching.
- Reuse the normal feed and Remove/Undo. No new controls, storage, migrations, automatic re-reading of old conversations or changes to summary and follow-up logic. No real mail in tests or evaluations.

## Tests and performance

Fictional English and Spanish regressions for offers, decisions and invitation boundaries. Update prompt snapshot, budget checks, shared vectors and mobile artifacts. Exercise the relevant unit suites, typecheck and lint. Live fictional eval only with approval. No extra model calls per message, queries, timers or feed work. Keep local matching bounded to the existing reader input.

## Revisions after the Codex review

1. Align the pitch and listing exclusions with personal invitations, including the difference between a speaking role and a public webinar ad.
2. A decision to take part is an ask. An explicit respond-by day is a respond. Keep the calendar invitation event and the party with dated RSVP (event and respond), with no invented commitment for a proposal.
3. Tie the offer exception to the quoted invitation or expression of interest, including a partial quote inside it. Test an unrelated offer in that paragraph.
4. Check both event-day and reply-by examples. Keep deadline and proposed-event checks in place.
5. Withdrawing only an offer of details must not close the decision to participate.
6. Verify first contact through the worker and today.list. Mail screened out before the model (including the existing Social and Promotions gate) stays out.
7. Check both languages against the repair budget and test the old outreach negatives with the new fictional cases.
8. Regenerate the shared requests before mobile vectors and verify worker bundles. The owner approved up to $10 on fictional mail only, using one ledger.

## What the Codex code review changed

The review found four issues. All four tests failed on the first implementation and passed after the fixes.

1. A partial quote could contain only the offer of details. Keep the actual sentence that includes the invitation, or the preceding invitation and the conditional offer together, within the shared 400-character quote bound. Withdrawing just the details now leaves the decision open.
2. “If you're interested” alone could keep a product brochure. Require an invitation or a participation cue with the expression of interest. Keep product demos out.
3. Taking back a genuine offer of a visit still settles it. A conditional offer alone doesn't imply a separate participation decision.
4. Include an invitation to the reader's company or team in English and Spanish.

Another regression caught while checking the fixes: a quote that spans the invitation and the offer could lose who the invitation was addressed to. Check for another recipient in each sentence of that evidence.

The first shortened prompt broke the second-look tests, which recognize the opening words, and the rating stub relies on them too. Restored the prefix. The compact prompt still fits the 9,500-token English repair test. Added the Spanish equivalent at 9,700 tokens. The rules are shared across the desktop, web and phone. Existing items and verdicts stand until a message is read again.

## Verification

- Offline: 352 tests across ten files, including the worker through the feed, the second look, shared requests on both stores, the mobile worker bundle and mobile vectors. Typecheck and lint passed. All 13 What matters browser tests selected for the feed and Remove/Undo passed. No changes to controls or layout.
- GPT Luna on fictional mail only. The first nine examples (265–273) caught both causes on v18: one of five opportunities shown, one missing at inference and three refused by local checks. No negatives shown.
- On v19 the focused Spanish run caught all five opportunities and left all eight negatives out (including four existing sales and recruiting cases). Two earlier provider errors on the Spanish negatives cleared on rerun.
- The first complete English pass (273 messages, prior to the final extra recipient check) caught all five opportunities and left all eight negatives out. Across the corpus, 192 of 195 expected items, two wrong items shown (over the limit of one), one misquote, two missing times and one wording miss. The model dated a request for an address by the party date (163), substituted a Thanksgiving event for a second ask (243) and missed its Spanish equivalent (244).
- Repeated all seven flagged cases (010, 113, 158, 163, 206, 243, 244) three times each on both v18 and v19. Both found 27/27 with no wrong items or invented quotes. Times were 5/6 on v18 and 6/6 on v19. Both failed the wording threshold on 206 in all three trials: the shortened payment reminder omits the consequence of not updating a card. This series leaves payment copy unchanged.
- On the final code, repeated all 273 English cases under the same locked spend ledger. The 13 focused cases passed again. In total, 192/195, one wrong item shown (163, a party date taken as a reply deadline), no invented quotes, 43/43 times, one place mismatch, no incorrect settlements or moves. The wording gate failed with four misses across a call's local time and zone, a card expiry and the payment reminder. The other two missing items were a payment failure without a date and a registration. With the payment reminder already compared, repeating the other six flagged cases three times gave v18 21/21 and three wording misses, v19 20/21 and six wording misses. One undated payment failed to survive local checks on v19. Neither version showed any wrong items in these repeats. Results vary across readings. Spend including the interrupted run's reservation was $0.161.
- Browser rerun after the fixes: 12/13 passed. The earlier passing history test (what-matters-feed.spec.ts:91) timed out finding a seeded payroll item during Done and Undo, then passed twice alone. Flagged as flaky.
