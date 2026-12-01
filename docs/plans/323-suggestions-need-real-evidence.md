# Plan 323: a suggestion needs evidence the category has actually seen

## Request (verbatim)

> lets check the current algorithm for autorecommending categories: [screenshot: Review on "Factura iuspro", 119 to
> sort; among Stripe and Vercel receipts sits Carlo Sala's "cómo ganarle a tu competencia (se siente injusto)", with
> "Add to Factura iu…"] in here that one titles 'como ganarle a tu competencia' doesn't really fit with things in
> 'facturas iuspro', lets review that algorithm so its more accurate

## What exists

- The local engine (plan 02, `packages/core/src/categorize/model.ts`) is a one-vs-rest Naive Bayes over hashed
  features in three groups: identity (sender, list, domain), content (subject and body words) and intents. Content is
  the sum of per-word log-likelihood ratios (llr), each clipped to ±3, divided by √k and clipped to ±4. A suggestion
  needs p ≥ 0.8 and three positives (`policy.ts`).
- A word's llr is `ln(a·inv + 0.1) − ln P − ln(b + 0.1) + ln N`: the category's weighted count against the background's
  (α = 0.1 per uncategorized thread), with the same 0.1 pseudo-count on both sides.
- Suggestions are rows in `cls_decisions` (`kind = 'suggest'`, `outcome IS NULL`). They are written when mail arrives
  (`classifyNewThreads`) or in the backfill pass after a rebuild (`suggestBackfill` over `backfillCandidates`), and
  answered by y / n in Review. `backfillCandidates` skips every thread with a decision, so **a pending suggestion is
  never looked at again**: not after a rebuild, not after the user's answers change what the model knows.
- Sender veto (plan 02 §87): two or more *removals* of a sender's threads from the category in 90 days, and removals ≥
  positives. The classify path counts only `source = 'removal'` (`recentRemovals`, both stores); `vetoesFor` (answered
  threads) counts every negative, rejections included.

## What the owner's mailbox shows

Measured on a read-only copy of the owner's database (it stayed on the machine), with the engine's own code:

1. **Carlo Sala, p = 0.956.** The mail shares two things with "Factura iuspro": the number buckets `#n` and `#a`.
   Its other 99 words were never in one of the category's 33 examples, and they add **+35** to the content sum
   (C = 3.6 of a 4 cap). The sender, never filed there (8 threads, all in the background), adds I = +1.2. The stored
   reason reads "Mentions adecuado, atardeceres, hiciera".

   Why: with the same 0.1 pseudo-count on both sides, a word the category has never seen gets a probability of
   0.1 / 36 there, and a word in two background threads gets (0.2 + 0.1) / 681 in the background: six times smaller.
   **Every rare word the category has never seen counts for it**, up to +2.3 each. A long newsletter has many of them;
   a small category is hurt most. The same holds for an identity key or an intent with no positives.

   Re-scored with the fix below, the 135 decisions in this category drop 33. Among them are Carlo Sala (→ 0.002),
   "me voy a mudar a la playa", the BN market newsletter, an LLC promo, a municipal sales pitch, a DUNS mail and six
   Amazon shipping notices. Also among them are a few receipts from vendors never filed there (ngrok, OpenRouter,
   Decodo), now 0.70–0.77, below 0.8. The category holds PostHog, Anthropic and Apple invoices; the owner rejected
   Vercel's and Greptile's receipts there.
2. **Vercel, 57 pending after 6 rejections.** All 63 were suggested at 08:28, and the owner rejected six at 16:14. The
   other 57 stayed: nothing looks at a pending suggestion again, and rejections don't count toward the sender veto
   in the classify path, so new Vercel receipts keep coming too.

## Design

### 1. A feature the category has never seen counts only against it (`model.ts`)

In `statsAt`, an llr with no positive count in the category is `min(0, llr)`. The arithmetic first pass of `score`
(tokens the category has no group for) uses `min(0, K − L)` likewise, and its correction pass removes the same clamped
value. This covers identity (I), content (C), intents (Nint) and `featureStats`. So `explain` no longer names words
the category never saw: it keeps `llr > 1`, which an unseen word can no longer reach.

The words still count in k (√k), so a long mail with three category words and a hundred foreign ones gets less content
evidence than a short receipt with the same three. That is the point.

This isn't a new heuristic. A Bernoulli Naive Bayes with smoothing proportional to each class's size wouldn't make
this mistake; the clamp gets the same direction without retuning every other threshold.

### 2. Rejections count toward the sender veto

`recentRemovals` (both stores) counts `source IN ('removal', 'reject')`, as `vetoesFor` already does. A sender the
user said "not this category" to twice, and never filed there more often, stops being suggested for it. The
threshold, window and "≥ positives" rule are unchanged. The partial index `cls_examples_removals` (`label < 0`)
already covers rejections. Amazon (invoices among shipping notices): once the user files its invoices,
positives ≥ rejections lifts the veto, as for removals.

### 3. Pending suggestions are checked again

- **On a rejection or removal** that leaves the sender vetoed for the category, the same store transaction withdraws
  that sender's other pending suggestions in that category, and returns their thread ids. The handler notifies them
  changed (the Review list and the sidebar count follow, as for any withdrawn suggestion).
- **On every rebuild**, after the backfill pass, `recheckSuggestions` re-decides the threads with a pending
  suggestion (most recent first, at most 5,000, in slices of 50 like backfill), through the same `decideThreads`
  (vetoes included). A suggestion it no longer supports is withdrawn. One it still supports keeps its row and `at`,
  so Review's order doesn't move, with `p` and the reasons refreshed. It never adds suggestions to these threads,
  and never files.
- **This update re-checks once:** the snapshot gets a scoring version (`SCORING_V` in the header). A snapshot of an
  older one isn't adopted, so the first start after the update rebuilds in the background (sliced, as today) and the
  re-check clears the stale suggestions already waiting. It's not a migration: no schema change.

## Tests

- `model.test.ts`: a small category, a big background, and a long mail made of words that appear only in the
  background scores below `suggestP`, with C ≤ 0. Without the clamp it scores above (the regression). A known word
  keeps its positive llr. `featureStats` of an unseen word is ≤ 0. A sender never filed in the category has I ≤ 0.
- `explain` test: a mail whose only matching words are unseen gets no "mentions" reason.
- `policy`/store conformance (`packages/store/src/conformance`, both engines): two rejections of a sender's
  suggestions veto it in the classify path, and positives ≥ rejections lift it. Rejecting the second withdraws that
  sender's other pending suggestions in the category and returns their ids; other senders' stay.
- Re-check (conformance): a pending suggestion the model no longer supports is withdrawn; one still supported keeps
  `at`; nothing is added; answered decisions aren't touched.
- Snapshot: a snapshot with an older `SCORING_V` isn't adopted (`categorizer` test).
- `categorize.eval.test.ts` passes. Its numbers before and after: auto unchanged in all four scenarios (precision
  1.000); suggestion precision unchanged in three, few-shot 0.987 → 1.000 with 69 of 77 suggestions kept. The model's
  perf gate (`categorize.perf.test.ts`) still holds (one `Math.min` per term).

## Performance

Scoring adds a comparison per feature. Rejecting runs one indexed query per sender veto check and a delete over
`cls_decisions_pending` for the category. The re-check reads at most 5,000 pending suggestions on a rebuild (weekly,
or after backfill), sliced like the backfill pass. No migration.

## Out of scope

- Retuning α, the thresholds or the √k normalization.
- The AI categorizer (plan 134): it never saw these; its suggestions go through the same rows and are re-checked
  only for vetoes. *(Checked in the review below.)*
- A "Never suggest {sender} here" control: two rejections now do that.

## Revisions after the Codex review

Codex read the plan and the uncommitted clamp against the code (11 points). What changed:

1. **AI suggestions aren't the engine's to withdraw.** They're written when the engine declines, as the same
   `kind = 'suggest'` rows, always with `reason.aiLocal` or `reason.aiCloud` first. The re-check recognizes them by
   that and only applies vetoes to them (hard, sender); it never re-scores them or touches their `p`, reasons or `at`.
2. **The re-check is its own store command, pair by pair**, not `decideThreads`: `recheckSuggestions({ pairs, now,
   mode, model })` re-reads each `(thread, category)` row inside the transaction and skips it unless it's still a
   pending suggestion. It takes the pair's vetoes from `vetoesFor` (hard included), scores that one category and
   runs `decide`. Not suggested → the row is deleted. Suggested → `p` and `explain_json` are updated in place, `at`
   kept. Never inserts, never files, never touches another category's row. Archived threads are re-checked like any
   other: Review lists them, and archiving isn't an answer. With the mode `off` nothing runs.
3. **One trigger, every source of negatives.** Rejections, removals, "remove sender" and moves all reach the model as
   `train` deltas with `label: -1`. `Categorizer.apply` collects their categories and schedules a re-check of those
   categories' pending suggestions (coalesced: one run at a time, and one more if more arrive during it; no timer).
   So the rule lives in one place, the store's answer paths stay as they are, and Undo needs nothing new: an undone
   removal untrains, and the next re-check or arriving mail suggests again from the model. Re-asking for a withdrawn
   suggestion isn't attempted.
4. **Withdrawn rows reach the UI through `changed`.** The re-check returns every thread whose row it deleted or
   updated, and the categorizer notifies them (`notifyChanged`), which refreshes Review and the sidebar counts as for
   any other change. The rejected row leaves at once, as today. The other rows of that sender leave a moment later,
   in the background. Answering a row that was withdrawn in between still records the user's answer: it's their
   judgement, and Yes or No on it is valid training.
5. **No cap that can starve.** The pending pairs are read in pages by a cursor on `(category_id, at, thread_id)` over
   `cls_decisions_pending`, sliced 50 at a time, until the end: every pending row is reached. Per category after
   feedback; all categories after a rebuild.
6. **The veto's rule, stated exactly:** `senderVetoed` is `negatives ≥ 2 && negatives ≥ positives`, so two
   rejections and two filings still veto and a third filing lifts it. One rule counts the negatives everywhere: the
   classify path (`recentRemovals`) and `vetoesFor` both count every negative example (`label < 0`: removals and
   rejections) in the 90 days. Tests cover one removal plus one rejection, the equality case, and the window's edge.
7. **No suggestion from the prior alone.** With the clamp, a mail sharing nothing with a big category can still score
   p = sigmoid(prior) when the background is small. `decide` gets a gate: no suggestion (and no auto) when I, C and
   Nint are all ≤ 0 (`no-evidence`). A test holds it.
8. **Model tests check the two scoring passes against an oracle:** a mail with a background-only token, a token with
   only negatives, and a token with positives whose unclamped baseline would be positive. C and √k are checked
   against a direct computation, on a cold and a warm cache, for a category subset, and after train / untrain. A
   token below support doesn't enter k. `explain` leaves out the unseen word.
9. **`SCORING_V`, separate from `FEATURES_V`.** The snapshot header carries it; `deserialize` refuses one without
   it or with another value, so the first start after the update rebuilds. The cached llrs in a loaded snapshot are
   recomputed anyway (entries load with `v: -1`). Tested with a snapshot whose header lacks the field, and a round
   trip with identical scores.
10. **Performance.** `recentRemovals` reads the partial index `label < 0` as before (rejections were already in it;
    the `source` filter goes). In IndexedDB it reads the `removal` and `reject` sources. Re-check slices are measured
    in the categorize perf gate at 50k threads.

Not taken: making a Yes/No on an already-withdrawn row a no-op (point 3). The user's answer is still an answer, and
a duplicate rejection only refreshes its date.

## What the code review changed

Codex reviewed the three commits (9 findings; no defect in the clamp arithmetic, the gate or the veto counts). Each fix
has a test that fails without it.

1. **An update's re-check cut short no longer sticks.** The rebuild's snapshot was saved while its re-check was still
   running, so a quit or an error midway left stale suggestions until the next weekly rebuild. The categorizer now
   saves no snapshot until a full pass over the rebuilt model has ended (`checkedAll`), so the next start rebuilds
   and checks again. Turning categorization off ends the pass as done (nothing to show).
2. **The model that decides is the current one.** The re-check compares the model after reading each page, so a
   rebuild swapped in during the read never lets the old model withdraw a row; the round starts over.
3. **Pages seek the index.** The walk goes one category at a time (`suggestionKeys` takes a category) with
   `category_id = ? AND (at, thread_id) > (?, ?)`: `SEARCH … USING INDEX cls_decisions_pending (category_id=? AND
   (at,thread_id)>(?,?))`, no rescan of earlier rows.
4. **No safety-valve scan per page.** The re-check never files, so `policyContext` skips the matured auto decisions.
5. **The mode is read per page**, so turning categorization off stops a pass at the next slice.
6. **The reader hears about refreshed reasons.** `recheckSuggestions` returns `refreshed` (reasons changed) beside
   `withdrawn`, and both are notified.
7. **Tests:** the scoring oracle now has a category word that's also in the background (the correction pass's
   baseline) and a word below support; the conformance test vetoes an AI suggestion, leaves another byte-for-byte
   alone, re-checks a page read before one of its rows was answered, and runs a day later than the rows were written.

Not changed here: backfill can overwrite an AI suggestion that lands between its candidate read and its slice
(finding 3). It predates this plan and the re-check doesn't make it likelier; it's worth its own fix.

## The second review round

Codex checked the fixes (5 findings). Taken, each with a test that fails without it:

- **No snapshot while a re-check is wanted or running**, not only during a rebuild's pass: quitting right after a "no"
  (before its re-check ran) leaves the training set ahead of the saved model, so the next start rebuilds and checks
  everything.
- **Turning categorizing on again checks everything** (`settings.update` with a mode other than off), so a pass cut
  short by turning it off resumes.
- **The model is compared after the page's mode read too**, right before the write.
- **A score the reader shows in whole percent counts as refreshed**, not only changed reasons.

Not taken: IndexedDB materializes a category's decisions for each page (the web build, low priority; SQLite seeks).
The review rounds stop here.

## Results

- **The owner's mailbox** (a read-only copy, rebuilt and re-checked with this code): "Factura iuspro" goes from 118
  waiting suggestions to 30. Carlo Sala, every Vercel receipt (6 rejections), the newsletters, promotions and Amazon
  shipping notices are withdrawn; what stays is receipts and invoices (Stripe-billed SaaS, Durable, Resend, Replicate,
  ngrok).
- **The offline eval** (`categorize.eval.test.ts`): auto unchanged in all four scenarios (precision 1.000); suggestion
  precision unchanged in three, few-shot 0.987 → 1.000 (69 of 77 correct suggestions kept).
- **Perf gate** (`categorize.perf.test.ts`): run with the machine at load ≈ 7 (other sessions). Medians match `main`
  (classify ≈ 31 µs, featurize + classify ≈ 100 µs); the p95s swung run to run on both (110–204 µs), and
  "bulk filing" fails on `main` too under that load. Not yet confirmed on a quiet machine.
