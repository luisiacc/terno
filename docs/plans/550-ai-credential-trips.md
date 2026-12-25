# 550: An AI credential in two trips

**Request (verbatim):** "Trim what costs money or makes users wait."

## What was wasted

Before an app's AI request can start it needs a one-hour credential (`POST /v1/ai/credential`, plan 298 revision 4). The route decided Pro with `proFor`, which is the entitlement's rule: a Creem row last read over 10 minutes ago is read from Creem again first, waited for up to 3 s. So with a stale row the person's request waited on:

1. the session,
2. the account's subscriptions,
3. the catalog (to know the products that are ours),
4. Creem,
5. the re-read's write,
6. the subscriptions again,
7. the delete-and-insert batch.

The relay request that follows then decides Pro again, on the rows as stored, and reads a stale row from Creem after its answer.

## Design

- `proNow`, the relay's rule, moves from `relay/index.ts` to `pro.ts`, unchanged. The relay and the credential both use it: Pro on the rows as stored, and Creem asked (`proFor`) only on the way to refusing.
- `aiCredential` reads the session and its account's subscriptions in one D1 batch, as `shareSession` does, and still slides the session (one more write, at most once a day, as before).
- The insert is unchanged: only `WHERE EXISTS` the live session, so a sign-out during the request leaves no credential.
- Nothing is read from Creem afterwards here: the relay does it after the answer to the request the credential was asked for.
- `proFor` and `/v1/entitlement` are as they were. A signed entitlement is good offline for up to two weeks past its period, so it still asks Creem before it's made (plan 298, "A slow Creem waits at most 3 s").

## Why this gives no access the relay doesn't already accept

- **A credential opens one door.** `ai_credentials` is read in one place, the relay's `access`. It gives no entitlement, session, sync or portal.
- **That door checks Pro itself, on every request**, with the same function, the same rows and the same `sandboxTaken` policy. An account the rows call not Pro is refused by both, after the same question to Creem.
- **Only one refusal becomes an answer.** The stored rows say Pro, they are over 10 minutes old, and Creem would now say otherwise (its webhook hasn't arrived). Before, the credential route asked Creem and refused; now it issues, and the relay serves on the stored rows until the re-read it starts after its first answer is written. That is what the relay already does for the same account holding a credential issued earlier in the hour. From then on every request is refused, whatever is left of the credential's hour, and no new one is issued.
- **Creem being down changes nothing:** `proFor` fell back to the same stored rows.
- **Refunds and disputes** arrive by webhook and are stored in the row (`revoked`), which `choosePro` never counts and no re-read undoes. A stale revoked row isn't even asked about.
- **The monthly guard** is reserved per request in the relay, by account and period, never by credential. It is untouched.
- **A renewal Creem hasn't told us of** is counted as the relay already counts it for a credential issued earlier: while the old period's grace lasts, the first request goes on the old period, and the next on the new one.
- **A session that ended** has no row in the batch, so no subscriptions either; one that ends between the two trips gets nothing from the insert; one that ends later ends its credential, which the relay joins to its session.

## Before and after

Counted in the real Worker under Miniflare, with fixture accounts and a fake Creem (`startWorker({ countTrips: true })` wraps the D1 binding; a statement run on its own is a trip, so is a batch).

| Per credential | D1 trips before | after | Creem calls waited for before | after |
|---|---|---|---|---|
| Creem row fresh | 3 | 2 | 0 | 0 |
| Creem row stale | 6 | 2 | 1 (up to 3 s) | 0 |

Reproduce: `cd apps/cloud && pnpm exec vitest run --config vitest.config.ts test/ai-credential.test.ts`. Against the old `src`, its first test prints the "before" counts.

## Tests

`apps/cloud/test/ai-credential.test.ts`: the counts above; a hung Creem doesn't delay a stale Pro row's credential; the session still slides; a refunded or disputed account is refused, rows stale or not; a refund only Creem knows of is refused by the relay as soon as its re-read is written, inside the credential's hour; a renewal the rows haven't heard of still gets a credential; a session ended in between gets none. On the old code the counts, the hung Creem and the refund only Creem knows of fail (it asked Creem first); the others hold the rules this change must keep.

`relay.test.ts`'s "refuses once the account isn't Pro" relied on the credential route asking Creem. The rows now hear of the cancellation from the entitlement's re-read first; what happens before they do is the new test above. `sign-in.test.ts`'s sign-out race landed inside a Creem call the route no longer makes for a Pro row; its row is now a renewal not heard of, so it still covers that path.

## Left out

- The delete of expired credentials stays in the insert's batch: it adds no trip.
- The app asking for a credential ahead of the first request.

## Revisions after the Codex review

It found no account, session or install that gets AI access beyond the argument above. Fixed: the sign-out race test in `sign-in.test.ts` (it failed: see Tests), the renewal test also checks the token and the new period (it could have passed on a cached date), `relay.test.ts` checks the refusal's status, and two claims in this plan (how a renewal is counted, which tests fail on the old code).

Follow-up Codex review fixes:

- **Paid tier upgrade on a stale row at the old limit (`apps/cloud/src/relay/index.ts`, `apps/cloud/test/catalog.test.ts`):** When a stale Pro row hits `ai_guard` or reservation-level `too_large` and `proFor` discovers a Creem upgrade in the same billing period with a strictly higher effective guard (`guardOf(renewed) > guardOf(pro)`), the relay now allows its existing one-time reservation retry instead of refusing and pausing AI until the period ends (and skips the redundant post-response `resyncStale` when `proFor` already ran). Validation-level `too_large` before reservation still refuses immediately without contacting Creem.
- **Direct expired/revoked session coverage (`apps/cloud/test/ai-credential.test.ts`):** Added direct `/v1/ai/credential` tests for already-expired and already-revoked sessions verifying `401 unauthorized` and unchanged credential counts.

Left, as rare:

- A refund stored while the credential request's own body is being read (it is `{}`) is missed by the rows read before it: a credential is issued that the relay refuses. The same was possible between the old read and the insert.
