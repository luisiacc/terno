# Plan 374: a stable release submits itself to the Microsoft Store

## The request

> "lets make sure we hae a release command and docs that when we make astable release, it does it for the store as
> well, so we don't have to run that command each time" … "and yes lets automate step 3"

Step 3 was the manual part of a Store update: in Partner Center, start an update, swap the two `.msix` packages, and
submit for certification.

## What exists

- Plan 368: `store.yml` (workflow_dispatch, main only, environment `release`) resolves a published stable release,
  checks out its commit, builds both unsigned MSIX packages on Windows (`release.mjs build-store`) and keeps them as
  the `store-packages` artifact. Since `eeb0c492b`, `store-on-release.yml` starts it when a stable release is
  published, so building needs nothing run by hand.
- Terno Mail is product `9NCTJ9CCJTF8` in Partner Center. Its first submission is made by hand (the API can't create
  the first one: "you must first create one submission for the app in Partner Center, including answering the age
  ratings questionnaire"; a new API submission "is a copy of your last published submission").

## Design

### The Microsoft Store submission API

Documented at learn.microsoft.com/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services:

1. Token: `POST https://login.microsoftonline.com/<tenant>/oauth2/token`, form body `grant_type=client_credentials`,
   `client_id`, `client_secret`, `resource=https://manage.devcenter.microsoft.com`. 60 minutes.
2. `GET /v1.0/my/applications/9NCTJ9CCJTF8`: `pendingApplicationSubmission` names an in-progress submission.
3. `POST …/submissions`: a new submission, a copy of the last published one (listings, pricing, ratings, notes all
   carried over), with `fileUploadUrl` (an Azure blob SAS URL).
4. `PUT …/submissions/{id}`: the same JSON with `applicationPackages` changed: every existing package
   `fileStatus: "PendingDelete"`, plus `{ fileName, fileStatus: "PendingUpload", minimumDirectXVersion: "None",
   minimumSystemRam: "None" }` for `Terno-<v>-win-x64.msix` and `Terno-<v>-win-arm64.msix`.
5. Upload a ZIP holding the two files at its root to `fileUploadUrl` (Azure Put Blob: `PUT`, `x-ms-blob-type:
   BlockBlob`, `x-ms-version: 2021-08-06`, which takes a single blob up to 5000 MiB; ours is about 300 MB).
6. `POST …/submissions/{id}/commit`, then `GET …/submissions/{id}/status` until it leaves `CommitStarted`:
   `PreProcessing`, `Certification` and later states are success; `CommitFailed`, `PreProcessingFailed` (and any
   `*Failed`) are failure, with `statusDetails.errors` printed.

### Where it runs

A second job in `store.yml`, `submit`, after `store` (the build):

- `ubuntu-latest`, `environment: release`, `permissions: contents: read`.
- Checks out **main** (no `ref`): main's `store-submit.mjs` decides, never the release's code, as plan 368's
  resolve step does. The build job never sees the Store key.
- Downloads the `store-packages` artifact and checks that it holds exactly the two expected files for the version.
- Runs `node apps/desktop/scripts/store-submit.mjs <version> <dir>` with `STORE_TENANT_ID`, `STORE_CLIENT_ID`,
  `STORE_CLIENT_SECRET` from the `release` environment, read only by that step.
- **Not set up yet** (all three empty): a notice ("upload the packages by hand, RELEASING.md") and success, so the
  build works before the setup. **Partly set**: failure, naming the missing one.
- `workflow_dispatch` gains `submit` (boolean; revised: default false, see below): the release passes true; a
  rebuild by hand submits only with `--submit`.

### A pending submission

If Partner Center already has an in-progress submission (the maintainer's draft, or an earlier run that failed after
creating one), the script refuses: it names the submission and says to finish or delete it in Partner Center, then run
`pnpm release:store v<x.y.z>` again. It never deletes one: it could be the maintainer's work.

### Secrets and setup (the owner, once)

1. Partner Center → Account settings → User management → Microsoft Entra applications: add (or create) an
   application, role **Manager**. The account's directory (luisluisiacc.onmicrosoft.com) must be associated first.
2. On the application: Tenant ID and Client ID (not secret), **Add new key** → the key (shown once).
3. `gh secret set STORE_TENANT_ID|STORE_CLIENT_ID|STORE_CLIENT_SECRET --env release --repo luisiacc/terno`.

### Privacy and safety

Only the packages and Microsoft's own submission JSON travel, to Microsoft. The key is in GitHub's `release`
environment only, passed to one step's environment, never logged (the script prints ids, statuses and error codes,
never the token or SAS URL). The SAS URL is a credential too: never printed.

## Tests

- `store-submit.test.ts` with a fake `fetch`:
  - the full sequence (token, app, create, update, upload, commit, status) and each request's method, URL and body;
    the update marks old packages PendingDelete and adds the two new ones, everything else unchanged
  - a pending submission refuses before creating anything
  - `CommitFailed` / `PreProcessingFailed` fail with the errors' codes and details
  - a token failure names the Entra setup step, and never prints the secret
  - the ZIP has both files at its root (read back with the plan 368 zip reader)
  - neither the token nor the SAS URL appears in anything printed
- `release-ci.test.ts`: `store.yml`'s submit job runs after the build, checks out main without `ref`, is the only job
  with `STORE_*`, and the build job has none; `pnpm release:store` passes `submit`.

## Perf

None: CI only. The upload is one ~300 MB PUT.

## Out of scope

- Release notes ("What's new") per release: the copy keeps the last ones. A follow-up can fill them from CHANGELOG.
- Publishing timing: the copy keeps the last submission's choice (publish on certification, or hold).
- An in-app "update available" through the Store (the Windows.Services.Store API).

## Revisions after the Codex review

Codex (gpt-6.2-astra, read-only) read the plan, the workflows and the first draft of `store-submit.mjs`, and raised 12
points. What changed:

1. **Only a commit main has is built.** `resolveStoreRelease` now also asks GitHub's compare (`main...<sha>`: behind
   or identical) and refuses a tag pushed beside main, before the build's secrets. The submit job adds a job-level
   `github.ref == 'refs/heads/main'` guard to its step's. A second environment for the Store key: not done, `release`
   already deploys from main only.
2. **The artifact is data.** It's downloaded outside the checkout; the folder must hold exactly the two files, each a
   whole MSIX (`msixProblems`) whose `AppxManifest.xml` Identity says store.json's name and publisher, `x.y.z.0` and
   its own architecture. `store-manifest.mjs` gained `zipEntries`, `zipRead` (stored or deflated, ZIP64 extra fields)
   and `msixIdentity`; checked on the real 1.1.4 packages.
3. **No response text in the log.** An error prints the operation, the HTTP status, Microsoft's error code (`code`,
   `error`, `AADSTS…`, only when it's a plain token) and request ids; never a body, a status's `details`, or what
   `JSON.parse` would quote. Every call refuses redirects. Tests plant canaries (key, token, upload URL, the notes'
   password) in every failure and check none is printed.
4. **The first published submission is a prerequisite**: no `lastPublishedApplicationSubmission` → refused, saying
   the first goes through Partner Center. RELEASING.md puts the setup after it.
5. **The PUT body**: kept as Microsoft's own copy round-tripped (as their StoreBroker does), less `id`,
   `fileUploadUrl`, `status`, `statusDetails`; a hand-picked list of fields would drop whatever Microsoft adds. Our
   product is Free, so the pricing question doesn't arise; if Microsoft refuses the body, the run stops before the
   commit with its error code and the draft to delete.
6. **The upload is in 4 MiB blocks** (Put Block, Put Block List) instead of one Put Blob: every storage version takes
   them, so the upload URL's signed version (Microsoft's examples show `sv=2014-02-14`, 64 MiB per Put Blob) never
   matters, and no `x-ms-version` is sent.
7. **The ZIP is made before anything is created** in Partner Center, so nothing local fails after a draft exists.
   It stays our 40-line stored ZIP (in memory, ~310 MB on a 7 GB runner); over 4 GB is refused. The test reads it
   back with `unzip` (names, `-t`, bytes), and the real 1.1.4 packages' ZIP passes `unzip -t`.
8. **Pending submissions.** Never deleted. One carrying this version and past its commit counts as done. Otherwise
   the message says: in certification, let it finish; a draft an earlier run left, delete it in Partner Center and
   run again; and RELEASING.md says not to finish an API-made draft by hand (Microsoft's warning). Resuming a CI
   draft through the API: not done (deleting and running again is one step, and rare).
9. **Ambiguous calls.** Reads and blocks are tried again on 408/429/5xx (three times, Retry-After, at most a
   minute); a create never is, and its failure says to look for a draft. A failed commit reads the status first: if
   Microsoft took it, the run goes on. Calls time out after two minutes; the token is renewed five minutes before it
   ends.
10. **Duplicates and downgrades.** The last published submission's x64/arm64 packages decide: the same version →
    nothing sent; a newer one → refused. Only x64 and arm64 packages are marked for deletion; any other stays.
11. **Statuses are explicit.** Taken: PreProcessing, Certification, Release, Publishing, Published,
    PendingPublication (which says it waits for Publish now). Ended: Canceled and every `…Failed`. Polling stops
    after 20 minutes saying Partner Center shows the end. Each outcome goes to the job's summary.
12. **Dispatch says what it wants.** `submit` defaults to false; the release relay passes `submit=true`;
    `pnpm release:store v<x.y.z>` builds only and `--submit` submits, anything else is refused, and the dispatch
    always sends `submit=` true or false. Concurrency is per version (`store-<version>`), so another version's start
    never replaces a waiting run; `queue: max` (Codex's suggestion) isn't a key GitHub documents for us to rely on.

## One release run (owner, 2026-12-10)

> "lets make it so all of that happens in the github release in github actions"

The owner chose to fold the Store build into the release run. release.yml gains a `store` job (stable releases only,
`inputs.version == ''`; a nightly skips it): the same checks as its other build jobs (main's tip, the build secrets
by name), `release.mjs build-store`, and the packages kept 90 days as `store-packages`. The draft now needs it: a
stable release's draft waits for the Store's packages as for every other build, and a nightly's needs it skipped.
The MSIX files aren't draft assets: nobody downloads an unsigned MSIX from GitHub.

store.yml, which publishing starts, gains a `find` job (main's checkout, no secret, `actions: read`): it checks the
release and asks GitHub for the newest successful release run of the tag's commit that still keeps `store-packages`
(`storePackagesRun`, `release-ci.mjs store-find`; checked against v1.1.4's real run, which has none). Its build job
runs only when no run keeps them (releases before v1.1.5, or an artifact past 90 days) or the start is build-only; the
submit job downloads from the release run, or this run when it built them. Publishing to submitted is now minutes,
not a 20-minute build.

## The Codex code review

Codex (read-only) reviewed `584ef289f..1515d6493` against Microsoft's and GitHub's docs and found 10 defects. All are
fixed, each with a test that fails without the fix:

1. **A downgrade through a race** (P1): v1.2.4 published between the check and the create, the copy would carry
   v1.2.4 and the PUT would delete it. The new copy is checked again before the PUT; a newer version, or packages that
   aren't the ones checked, stop the run with the untouched draft to delete.
2. **Credentials in exception text**: fetch's own errors can quote the address (the upload's holds its signature).
   Every call's network failure is now a fixed message naming the operation; the upload address is parsed by `URL` and
   never quoted; a token that isn't base64url pieces is refused unquoted.
3. **A build-only start evicting a waiting submission**: concurrency is per version and kind
   (`store-<v>-submit` / `store-<v>-build`).
4. **Re-uploading an identity already published**: the plan is per architecture (`storePlan`); one already at this
   version stays, and only the missing one is deleted, added and uploaded.
5. **The Store's fourth field**: releases compare by x.y.z only.
6. **A damaged MSIX passing**: `zipDamage` reads every file in each package and checks its CRC-32 and size (under a
   second per real 1.1.4 package).
7. **Block retries ignoring Retry-After**: one `retryDelay` (seconds or an HTTP date, at most a minute) for reads and
   blocks.
8. **ZIP footer and extra field bounds**: a footer counts only when its directory ends exactly where the footer (or
   ZIP64 record) begins, so a signature in a comment is passed over; ZIP64 values are read inside their own field,
   and a length past the end makes "not a zip", never a RangeError.
9. **The block test**: the fake Azure keeps blocks by id and puts the blob back together from the list; both
   packages are read back from it byte for byte.
10. **The runbook**: what to do when an earlier submission turned a release away (nothing retries: run it with
    `--submit` once the earlier one is published), and a held submission's **Publish now**.
