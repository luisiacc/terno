# Plan 303: the Pro server's errors in Sentry

## The request

> do we have sentry set up on the server so we can receive any errors

There wasn't: an unexpected error answered 500 and left one line in Workers Logs (route, status, request id, `internal_error`), with no alert; the relay's background work (`sweep`, Creem's re-read) swallowed its errors. The owner chose the same `terno` Sentry project as the app (plan 78), told apart by a tag.

## Design

- **What's reported:** only what's our bug. A handler's throw that isn't a `Refusal` (today's `internal_error`), and a failure of background work started with `waitUntil` (the relay's sweep and Creem re-read). Refusals, Creem being down (`creem_failed`), a provider's error (`upstream_failed`) and a mail provider's refusal (`mail_failed`) are expected and stay log notes.
- **What a report holds,** built from `@terno/core`'s `normalizeError` (plan 78: the class, a short code or HTTP status, app-relative frames, never the message, which can quote a provider's text): the route's pattern, the request id, the HTTP status answered, where it happened (`request` or the background job's name), the environment, and the deploy's version as the release (`cloud@<version id>`, from Cloudflare's version metadata). Never a body, header, address, token, key, account or install id. `user.id` is the fixed `cloud`. Tags: `proc: cloud`, `environment`, `route`. Fingerprint: class, route, and the innermost app frame, so one bug is one issue.
- **How it's sent:** `@terno/core`'s envelope sender (`createReporter`, no Sentry SDK), with the Worker's `fetch`, from `waitUntil` so no answer waits on Sentry. One reporter per isolate keeps Sentry's rate-limit deadline. Nothing else is sent.
- **Where it goes:** `SENTRY_DSN`, the project's public DSN. The staging deploy sets it from `scripts/release-env.mjs`'s DSN (the app's release DSN, `TERNO_SENTRY_DSN` overriding, empty turning reports off). Dev and tests have none unless a test gives one (a fake ingest).
- Sentry's server-side scrubbing and the IP and geo rules set for plan 78 apply to these too.

## Tests

On the real Worker (Miniflare) with a fake ingest at the DSN's host: a handler's unexpected throw sends one envelope with the tags, release and frames, and nothing from the request (a canary in the body, a header and the error's message never appears); a `Refusal` sends nothing; a failing background job sends one with its job's name; with no DSN nothing is sent and the request still answers.

## Out of scope

Alerts and their thresholds (Sentry's own settings); performance tracing; the app's reports (plan 78).

## Revisions after the Codex review

Eight points, all taken.

1. **Only our bugs.** A request whose client hung up mid-way (`req.signal.aborted`) is noted `client_gone`, not reported. A provider dropping its answer after the headers (the relay's `res.text()` rejecting) is answered `502 upstream`, noted `upstream_failed`, charged its maximum, and not reported. A D1 failure is reported: a transient outage and a query bug look alike, and Sentry groups repeats.
2. **The relay's stream settlement** runs after the answer too: a failure there is reported once, at the shared `finish()`, as `settle`, with the response's status; the stream fails as before. Failures of the Worker's start-up and runtime limits stay Cloudflare's telemetry.
3. **An allowlist, not a parser.** The class name only from a fixed set (else `Error`), an HTTP status only, frames only from the Worker's bundle file (`index.js`; `worker.mjs` in tests), and the Worker's own request id (never the relay's client-chosen `Idempotency-Key`). No `user`.
4. **The ingest only.** HTTPS to a `*.sentry.io` host, `redirect: "manual"` (a 3xx is a failure, never followed).
5. **A 3-second send deadline,** the report built and sent inside one boundary that can't throw, from `waitUntil`; only the rate-limit deadline lives across requests (per isolate, best effort).
6. **A Worker transport over core's ingest primitives.** `parseDsn`, `serializeEnvelope` and `rateLimitUntil` move to `@terno/core/diag/ingest` (no imports; `envelope.ts` re-exports them for the app), and `normalizeError` gets its own export; `serializeEnvelope` takes any event with an id. The server owns its event and its fetch.
7. **The wire format.** A 32-hex event id shared by the envelope and the event, epoch seconds, frames outermost first, `X-Sentry-Auth` with the DSN's public key. Grouping: class, route, where, and the innermost of our function names (Wrangler doesn't minify, so names are stable across deploys while line numbers move). Source maps aren't uploaded: unminified names and bundle lines are enough for now.
8. **Deploy wiring.** `deploy:staging` sets `SENTRY_DSN` on every deploy: `TERNO_SENTRY_DSN` if set (empty turns reports off, deployed as `off`), else the project's DSN from `scripts/release-env.mjs`. The event's environment is `ENVIRONMENT`; its release `cloud@<version id>` (`cloud@dev` without version metadata).

Tests (`test/report.test.ts`, a fake ingest at `*.ingest.sentry.io`): an unexpected throw (a missing table) sends one report with the route, request id, status, environment and release, and nothing from the request, its headers or the error's message; a refusal sends nothing; the relay's sweep failing after a 200 is reported as `sweep`; a redirect from the ingest isn't followed; no DSN, a non-Sentry host or `off` send nothing; the event builder keeps only the bundle's frames, outermost first, a known class and an HTTP status. A D1 failure has no frames of ours (it comes from inside the binding). Not testable in Miniflare: a client hanging up, a provider dropping its body.

## Live (2026-11-28)

Staging deployed with `SENTRY_DSN` (version a240e18f). One synthetic event, built and serialized by the server's own `buildEvent` and core's `serializeEnvelope`, posted to the `terno` project's ingest: 200, and Sentry's API shows event `512faa77…` with environment `staging`, release `cloud@a240e18f-…`, tags `proc: cloud`, `route`, `where`, its one bundle frame, no message, no user, no IP or geo. Its issue ("Error" on `GET /synthetic-check`) can be resolved in Sentry.
