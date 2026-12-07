# Plan 349: ready for billing that goes wrong

Status: built (branch t3/pro-paid-page). Runbook: [docs/billing-runbook.md](../billing-runbook.md).

## Request

> try to foresee future scnearios that require manual handling of billing because something went wrong, and see if there is a way to fix it currently, if not lets build it, we need to be ready.
>
> also ask gemini neon for opinions on this

## What exists

- **Creem's dashboard** refunds, cancels and finds customers by the payer's address. A refund or chargeback reaches the Worker by webhook or by the next read of the subscription (`last_transaction`), and sets `subscriptions.revoked`, which nothing ever clears (plan 298).
- **The admin** (plan 301), on an account: Give Pro until a date, End Pro now and Undo, Move a grant to another email, Sign out everywhere, Lift the AI limit, Read again from Creem. On a purchase: Give it to an email (paid, within its 30 days). The overview lists paid purchases nobody redeemed. Every action needs a reason and writes the log.
- **Plan 344** makes accounts no address has proven (`<id>@unproven.invalid`, `claimed_email`); a 6-digit code to the claimed address adopts the oldest one.
- Revoked subscriptions are never read again automatically (`needsResync`), so their stored status stays as it was when the money went back.

## Scenarios, and whether they can be fixed today

| # | What happened | What the customer sees | Fix today |
|---|---|---|---|
| 1 | Paid, but the webhook was lost and the app never asked again (deleted, never reopened) | Charged, no Pro | Partly: the app's status or the return page reconcile; the admin can't ask Creem about a pending purchase. **Gap.** |
| 2 | Paid, never started, its 30 days ran out (no mail account connected, the app put away) | Charged every month, no Pro | **No.** Give it refuses after 30 days; a grant doesn't renew and leaves the payment's portal on nobody. |
| 3 | Pro started on a Mac with a wrong or missing claimed address (another mailbox connected first, a typo, none) | Another Mac can't restore: the code goes to an address that adopts nothing | **No.** The address can't be set. |
| 4 | The customer wants another address, or theirs changed | Restore and receipts on the old one | **No.** |
| 5 | The address already has its own account (signed in with a code before buying elsewhere) | The code signs in to the account without Pro; the paid one stays unproven | **No.** Move is for grants only (plan 301 revision 6); grant + End leaves renewals and the portal behind. |
| 6 | A goodwill refund of one payment (or a lost-then-won dispute) while the subscription keeps going | Pro ends for good; Creem keeps charging every renewal | **No.** `revoked` sticks through every renewal. |
| 7 | Refunded in Creem, not cancelled | Charged again next month, no Pro | Detectable only by reading every account. **Gap** (it should be listed). |
| 8 | Bought twice (two Macs, two checkouts, a retry) | Charged twice | Refund and cancel one in Creem; nothing points the owner at it. **Gap** (listed). |
| 9 | A refund or dispute webhook lost | Pro kept after the money went back | Partly: the subscription's next read catches a refund of the last payment; an older payment's dispute needs the webhook. Read again on the account. Nothing shows the webhooks stopped. **Gap** (show the last one). |
| 10 | Cancel on the customer's behalf, refund, change card, receipts | — | Yes: Creem's dashboard; the customer's own portal from My Account. |
| 11 | Renewal failed (card) | Pro holds 7 days past the period | Yes: Creem's dunning; nothing manual. |
| 12 | Creem down | Checkout or status says it couldn't reach the server | Yes: retries; webhooks are redelivered. |
| 13 | Hit the $50 AI guard | AI paused | Yes: Lift the AI limit. |
| 14 | A lost Mac, a stolen install | Someone else's Mac on their Pro | Yes: Sign out everywhere. |
| 15 | Someone claimed another person's address (plan 344's accepted cost) and that person proved it | The account is shared | Partly: Sign out everywhere; with 3 and 5, the purchase can go back to its payer. |
| 16 | The customer asks to be forgotten | — | **No.** Their address stays in `accounts` and `email_challenges`. |
| 17 | The admin ended Pro by mistake | Pro off | Yes: Undo. |

## Design

All on the admin, in its idiom: a disclosure per action, a reason, one batch with its log row, every write gated in the batch on what was read. English only (the owner's tool). No address goes into a log row's detail.

### New and changed actions

1. **Set the address** (account).
   - Unproven: sets `claimed_email`, so a code to that address proves it and adopts the account, as plan 344 restores. Refused when the address already has an account (a code would sign in there instead: Move Pro there, 2). Fixes 3.
   - Proven: sets `email` and, in the same batch, signs every session out and deletes the AI credentials: whoever had it signs in again with a code to the new address. Refused when another account has it. Fixes 4.
   - `.invalid` addresses are refused here, by Move, by Give, and by the code flow (send and verify).
2. **Move Pro to another email** (subscription: a grant as before, now a Creem one too, or one nobody holds). A Creem subscription moves with every other subscription of its Creem customer on the same account (the portal is the customer's: plan 298's `portal_shared`), and their redeemed or paid purchases go with them (`claims.account_id`, paid → redeemed). Refused when that customer has a subscription on a third account, or when the destination already holds a billing subscription of another customer. The source, when it's an unproven account left with nothing, loses its `claimed_email`, so a code can't adopt an empty account. Sessions stay (Sign out is its own action). The destination's AI guard starts fresh for the period: the guard is a runaway guard, not an allowance, and the log says it moved. Fixes 5, 15, and a subscription nobody holds (2).
3. **Restore Pro after a refund or dispute** (subscription, revoked). Reads the subscription from Creem now and restores only when Creem says it gives Pro (active, scheduled to cancel or past due, with a period) and its last payment is paid and newer than the one that was last when Pro ended (`revoked_tx`): a payment went through after the money was taken back. A later refund or dispute still ends it (a read of a refunded last payment, a dispute webhook). The batch is gated on the row still being revoked as read and not ended here. Goodwill within a period (refund this month, keep Pro) stays a dated grant; its renewal then shows under "Charged, no Pro", where Restore applies. Fixes 6.
4. **Check with Creem** (purchase). Pending: reconciled now (`claimPayment`), so a completed checkout becomes paid. Paid or redeemed: its subscription read again. The notice says what it found. Fixes 1.
5. **Give it to an email**, after its 30 days too (admin only: the window guards the purchase's secret). Its subscription is read from Creem first and must give Pro; the redemption is gated on that in the batch. Fixes 2.

### "Needs a look" on the overview

Read-only, each row linking to its page, with the next step in a line. Statuses are "as last read from Creem", and each row shows when that was.

- **Charged, no Pro**: a Creem subscription Creem was still billing (active, past due) when last read, revoked or ended here, on an account (or nobody) with no Pro from another row. "Read again from Creem; then cancel it in Creem, or Restore Pro."
- **Paid for, nobody has it**: a Creem subscription still giving Pro that no account holds, with no purchase still within its 30 days. "Find the payer in Creem; Move Pro to their address."
- **Billed twice**: an account, or a Creem customer, with two or more distinct Creem subscriptions still billing; unproven accounts that claimed the same address, each with one (a lead, not proof).
- **Can't be restored**: an unproven account with Pro whose claimed address is missing, already a proven account's, or claimed by an older unproven account (a code would adopt that one). "Set the address."
- The paid-not-redeemed list splits: within the 30 days (the app will start it) and past them (Give it).
- **Last Creem event processed** beside the stats ("none yet"). Failed deliveries are in Creem's dashboard.

The tables are small and only the admin reads them; each query is checked with `EXPLAIN QUERY PLAN`, and an index is added where one scans a table the app grows.

### Schema

`0008_revoked_payment.sql` (shape only): `subscriptions.revoked_tx`, Creem's last payment when a refund or dispute ended Pro (Codex code review #1).

### Where the code goes

`admin/actions.ts` (the actions), `admin/read.ts` (`needsLook`), `admin/pages.ts` (forms and the section), `claims.ts` (`redeemStatements` takes the admin's no-expiry), `codes.ts` (no code to `.invalid`). A runbook, `docs/billing-runbook.md`: each scenario → where to look → which button, and what Creem's dashboard does instead.

## Tests (`apps/cloud/test/admin.test.ts`, the real Worker with Creem faked)

- Set the address: unproven → a code to it adopts the account with Pro; proven → the old session is refused, a code to the new address signs in to the same account; refused for a taken or `.invalid` address.
- Move Pro: a Creem subscription moves with its purchase and its customer's other subscription; the new account is Pro and its portal opens; the old isn't, and an emptied unproven account can't be adopted; refused for a customer split across accounts and for a destination paying through another customer; an unowned subscription moves.
- Restore: refused while Creem's last payment is refunded; after a renewal paid, Pro is back and stays through a read; a new refund ends it again; refused for a cancelled one.
- Check with Creem: a pending purchase completed at Creem turns paid; a paid one's subscription is read again.
- Give after 30 days: works while the subscription gives Pro; refused once Creem says it doesn't.
- Needs a look: each list shows its case and not the healthy neighbour; the last event's time.
- The mock data covers each new case and every page renders.

## Perf

Admin-only. The overview gains five indexed reads; nothing on the app's paths changes except one more column read in `writeSubscription`.

## Out of scope

- Refunding or cancelling from the admin (Creem's dashboard does it, and the Worker's key shouldn't move money).
- Merging two accounts' histories, usage or sessions.
- Alerts (mail or Sentry) for the "Needs a look" lists: the owner opens the admin.
- **Forgetting an account** (a privacy request): it needs a terminal-state check with Creem, guards on every path that could give the account access again, and an exact list of what's erased (Codex critique #7, #8). Its own plan; until then the runbook says how to handle a request by hand.

## Gemini 4 Neon's opinions (asked by the owner)

Gemini reviewed the same code independently, without this plan. It ranked the same top gaps: a paid subscription that can't move (wrong or changed address, stranded unproven accounts), a duplicate purchase, paid with no Pro (lost webhook, a purchase past 30 days, a subscription nobody holds), and the refund that ends Pro for good. Taken from it:

1. **A code adopts the purchase still giving Pro first** (`codes.ts` `ADOPTION_ORDER`), then the oldest. Before, an older cancelled purchase's account was adopted and the live one stranded.
2. **Manage subscription ignores a duplicate that has ended** (cancelled, expired) on another account. Before, `portal_shared` locked it out for ever. Move ignores it the same way.
3. **The admin shows the tier** beside a subscription's billing.

Noted, not built here: the app says "renews" during a failed renewal rather than asking for a new card; Creem's `paused` ends Pro at once; a lifted AI guard waits for the app's restart; a Creem event for a product not yet in the catalog is marked processed (Check with Creem repairs the purchase); sign-in code limits can't be cleared from the admin (they clear within the hour); a portal link from the admin; forgetting an account (Out of scope).

## Revisions after the Codex review

1. **The refund waiver is gone.** Creem's last transaction can be a newer renewal than the one refunded, so a waiver keyed by its id could hide a later chargeback. Restore now asks for evidence instead: Creem says the subscription gives Pro and its last payment is paid. No new column.
2. **Restore is gated** on the row still being revoked as read and not ended here; goodwill within a period stays a dated grant.
3. **Setting an address is a change of who signs in.** A proven account's change signs everyone out in the same batch. An unproven account's only sets the claimed address, and the code proves it. `.invalid` is refused in the code flow too.
4. **The portal is the Creem customer's.** Move takes the customer's subscriptions on that account together, and refuses a customer split across accounts or a destination paying through another customer.
5. **Move's writes are all gated** on the subscription still being the source's; an emptied unproven account loses its claimed address.
6. **The AI guard after a move** starts fresh on the destination for the period: accepted (a runaway guard; admin only; logged).
7. **Forgetting an account** is its own plan (Out of scope).
8. (Forget's erasures: with 7.)
9. **Late redemption is the admin's only**, after reading the subscription from Creem.
10. **A subscription nobody holds** (an event with no claim, a purchase voided then renewed) is listed and movable; Move works on it.
11. **The lists say what the stored state proves**: last read times, distinct subscriptions, null keys excluded, an account still Pro from another row left out, the unredeemed list split at 30 days, shadowed and collided claims under "Can't be restored".
12. **Indexes are checked, not promised**, and the webhook line is "Last Creem event processed".

## What the Codex code review changed

Of 12 findings, these were fixed, each with a test that fails without it unless noted:

- **#1 Restore after a dispute of an older payment.** Creem's last payment can still read paid. The payment that was last when Pro ended is now kept (`revoked_tx`, migration 0008), and Restore needs a later one. A row revoked before this keeps NULL and isn't restored (a grant instead).
- **#5 Restore over newer state.** It needs Pro now by Creem's answer (not expired), refuses a row also ended here (Undo first), and its write is gated on the revocation and payment as read and on nothing newer stored than Creem's answer. No test: the race can't be ordered deterministically.
- **#4 Move, all or nothing.** The subscription write is gated on the whole group as read, so a sibling redeemed meanwhile leaves everything as it was. No test (a race).
- **#6 The portal** opens for a customer still billing before one whose subscriptions have ended. No test.
- **#7 Set the address** refuses by the order a code adopts in (Pro first, then the oldest).
- **#8 A subscription nobody holds and no purchase names** has its Move in the "Needs a look" row.
- **#9 "Charged, no Pro"** lists a refunded subscription Creem still charges even when the account has Pro from another; "Billed twice" counts by Creem's status, refunded or not.
- **#10** The test checks the AI credentials are deleted on an address change.
- **#11 Check with Creem** refuses a purchase that never reached Creem, and logs nothing.
- **#12 "Paid for, nobody has it"** goes by Creem's status as last read, so a renewal nobody asked about still shows.

Not taken (two admins acting at once; there is one): **#3** an address change racing a move or give; **#10**'s second half, two address changes at once. **#2** two accounts holding only ended subscriptions of one Creem customer can both open its portal (historical invoices): one Creem customer is one payer, and a move takes all of the customer's rows on its account, ended ones too.
