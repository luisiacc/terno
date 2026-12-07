# Plan 346: a provider's limit on Terno's key, in Sentry

## The request

> ok i need sentry reports whwnever we get a 429 error of quote exaushted in the pro plan for ou anthropic, openai or jev keys, lets do that, ignore those errors if it happens with their api key, i guess we can do this in our server only

## What exists

The Pro server's relay (plan 298, `apps/cloud/src/relay`) is the only path that uses Terno's own Anthropic, OpenAI and JEV keys. A person's own key goes from the app straight to the provider and never reaches the server, so "ignore it with their key" needs no code: the server only ever sees ours. A provider's error answer was passed back to the app untouched and noted `upstream_failed` in Workers Logs (plan 303 kept it out of Sentry: it isn't our bug). Nothing told us when our key ran out.

## Design

- **What's reported:** a provider answering the relay with **429** (a rate limit, or OpenAI's spent quota, `insufficient_quota`) or **402** (Anthropic's documented `billing_error`). Both mean our key is capped, which only we can fix. Every other provider error (400, 5xx, 529 overloaded) stays a log note.
- **What a report holds** (`reportProviderLimit`, `src/report.ts`), an allowlist as plan 303's: the provider, the status, the provider's documented code (`src/relay/provider-error.ts`: Anthropic's `rate_limit_error`, `billing_error` and its spend cap's `details.error_code` `enforced_spend_limit_reached`; OpenAI's `insufficient_quota`, `rate_limit_exceeded`; anything else, JEV's included, is `unknown`, never the message, which can name the org), the model (one the relay's price list allows), the route, the Worker's request id, and the providers' documented rate-limit headers by exact name, each kept only in its own shape (counts, OpenAI's durations, Anthropic's RFC 3339 instants; `Retry-After` as seconds, from a delay or an HTTP date). Title `ProviderLimit: openai 429 insufficient_quota`; grouped by provider, status and code; tags `upstream`, `status`, `code`, `model` for alerts.
- **How often:** once a minute per provider, status and code, per isolate (best effort), claimed only by a report that goes out. A spent quota fails every Pro request at once; Sentry grouping counts issues, this keeps the event volume down.
- **The app's answer is unchanged:** the error body streams to the app as it came (with `retry-after`); the report reads a teed copy's first 16 KB within 2 seconds, after the answer has gone. The report goes from `waitUntil` and can't fail the request. Plan 303's sender is shared (`send`): DSN on a `*.sentry.io` host only, no redirects, 3-second deadline, Sentry's rate limit.

## Tests

`apps/cloud/test/report.test.ts`, on the real Worker with a fake ingest: OpenAI's `insufficient_quota` 429 is reported once with its tags and limit headers, the app gets the body and `retry-after` as sent, and nothing of the message, request, other headers or keys is in the report; three Anthropic 429s send one report; JEV's 402 with a non-JSON body is reported as `unknown`; 400, 500 and 529 send nothing; the code parser and event builder drop messages and other headers.

## Out of scope

Alert rules in Sentry (its own settings: an alert on `where:provider` is the natural one); the app's own key errors (never reach the server); a cross-isolate throttle.

## Revisions after the Codex review

Six points, all taken, each with a test that fails without it (`test/report.test.ts`).

1. **Only documented codes and header shapes.** A bare-identifier filter let a provider's own identifier through (the test canary passed it), and grew the throttle's map without bound. Codes are now a fixed set, headers are named exactly and parsed by field; the canary in `error.code` and in a reset header is dropped.
2. **The app's answer streams untouched.** Reading the body as text made the app wait for the whole error body and re-encoded non-UTF-8 bytes. The body is teed: the app's copy passes through, the report reads a bounded copy. Test: a non-UTF-8 402 arrives byte for byte.
3. **Anthropic's spend cap is its own report.** It's a `rate_limit_error` whose `details.error_code` is `enforced_spend_limit_reached`; the nested code is read first, so an ordinary rate limit can't suppress the first spend-cap report for a minute.
4. **Sentry's pause doesn't use up the minute.** The minute is claimed after the DSN and Sentry's rate-limit checks, just before sending.
5. **`Retry-After` as an HTTP date** is kept, as seconds, and `retry-after-ms` too.
6. **JEV's JSON 429** (a message, no code) is tested: the app gets its body, Sentry gets `unknown` without the message.

