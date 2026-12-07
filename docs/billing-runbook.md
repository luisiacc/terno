# Billing runbook

What to do when a Pro purchase goes wrong. The admin is `pnpm admin:production` (`admin:staging` for test money). Creem's dashboard is where money moves: refunds, cancellations, receipts, the payer's email. The admin never moves money. Plan 301 built the admin; plan 349 added the repairs.

Start on the admin's overview: **Needs a look** lists what the stored state shows going wrong. Find a customer by pasting their address or any Creem id (customer, subscription, checkout) into Find.

Before any change of who holds Pro, check the person is the payer: they write from the address on Creem's receipt, or quote its order number.

## Charged, but no Pro

| Situation | Where it shows | What to do |
|---|---|---|
| Paid minutes ago, the app still says Free | The purchase is pending | Open the purchase → **Check with Creem**. The app also finishes it by itself when it comes to the front. |
| Paid, Pro never started (no email account connected, the app closed) | Overview → Paid, not redeemed | Within 30 days, opening the app with an email account starts it. Or **Give it to an email** on the purchase. |
| Paid, more than 30 days ago, never started | Needs a look → Paid for, nobody has it | **Give it to an email** on the purchase (Creem is asked first). |
| Refunded or disputed, but Creem still charges every month | Needs a look → Charged, no Pro | **Read again from Creem** on the account. Still billing: cancel it in Creem, or once a payment has gone through since, **Restore Pro after a refund or dispute**. |
| A goodwill refund of this month, and they keep Pro | — | Refund in Creem, then **Give Pro until a date** (the period's end). When the next renewal is paid, the subscription shows under Charged, no Pro: **Restore** it. |
| A dispute the merchant won | Charged, no Pro (once renewed) | **Restore** when Creem's last payment is paid; until then, **Give Pro until a date**. |
| Ended here by mistake | Charged, no Pro (ended here) | **Undo End Pro** on the subscription. |

## Pro on the wrong account or address

| Situation | What to do |
|---|---|
| Pro started on one Mac; restoring on another Mac with a code doesn't find it (wrong mailbox connected first, a typo, no address) | Needs a look → Can't be restored, or find the account by its claimed address. **Set the address**, then the customer restores Pro with a code to it. |
| Their address already has its own account (they signed in there before) | On the account holding Pro: **Move** the subscription to that address. Renewals, receipts and Manage subscription go with it. |
| They want another address on a proven account | **Change the address** on the account. Every Mac is signed out; they sign in again with a code to the new address. |
| Pro given here (a grant) belongs to someone else | **Move** the grant to their address. |

A move refuses when the same Creem customer pays on another account too, or when the destination already pays through another Creem customer: settle the duplicate in Creem first.

## Charged twice

Needs a look → **Billed twice**. Check the payers in Creem (one address across accounts is a lead, not proof). Refund and cancel the extra subscription in Creem, then **Read again from Creem** on its account. A cancelled duplicate no longer blocks Manage subscription on the account that kept Pro.

## Everything else

- **Cancel for them, change their card, receipts:** Creem's dashboard; or the customer's own Settings → My Account → Manage subscription.
- **Renewal failed:** Creem retries the card; Pro holds 7 days past the period's end. Nothing to do here.
- **AI paused at the $50 guard:** **Lift this period's AI limit**. The app resumes after it restarts or the period ends.
- **A lost or stolen Mac:** **Sign out everywhere**; they sign in again with a code on their other Macs.
- **Creem was down:** nothing; webhooks are redelivered and the app asks again. The overview shows when the last Creem event was processed; failed deliveries are in Creem's dashboard, under webhooks, and can be resent from there.
- **They ask to be forgotten:** not built yet (plan 349, out of scope). Cancel in Creem and delete the customer there; on the admin, **Sign out everywhere** and note the request; then ask for the deletion to be built or done by hand in D1.

## What the customer's app does after a repair

- Pro given, moved, restored: at the app's next entitlement check (when it comes to the front, at most hourly; Check again in My Account).
- Pro ended: AI requests are refused at once; the app follows within the hour.
- An address changed on a proven account: every Mac asks for a code at its next request.
