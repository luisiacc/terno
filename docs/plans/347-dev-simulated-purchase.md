# Plan 345: Dev Stuff, and a simulated Pro purchase

Status: built.

## Request

> now, i want a local flow to locally test the payment flow, lets make it simulate a succesfull payment, have a way to do this in the app menu from the OS, only available in local mode, have a new menu item called 'Dev stuff' and add this one to it too [Help → Show Setup Again]
>
> i want a way to trigger a succesfull payment, it should take me to the settings menu in my account and simulate a click in it, then after a few seconds simulate a succesfull payment
>
> yes only available in dev mode

## What exists

- **The menu (`apps/desktop/src/menu.ts`):** a local build (`local`, Dev mode's `isDev`) adds Help → Show Setup Again (plan 297), which sends `setup.show` to the window.
- **Pro's server:** a plain `pnpm dev` has none, so Pro isn't sold. `--withserver` points it at staging, whose checkout is Creem's test mode in a browser.
- **The e2e tests' stand-in for Terno's server** (`packages/backend/src/test/fake-cloud.ts`):
  - a loopback HTTP server with its own signing key;
  - it holds installs, checkouts, `pay()`, the start (plan 344), codes, the entitlement, the portal, the plans and AI credentials;
  - it has no relay.
- **Pro's flow (plan 344):** Get Pro opens the checkout in the browser. When the window comes back, the purchase is asked about; paid, Pro starts with Terno AI on, and the welcome shows.

## Design

### The menu

On a local build only (the same `local` that gates Show Setup Again today), the menu bar gets **Dev Stuff** before Window/Help, holding:

- **Simulate a Pro Purchase**: sends `dev.simulatePurchase` to the window in front.
- **Show Setup Again**: moved here from Help.

Release and test builds have neither.

### The local Pro server (`packages/backend/src/cloud/stand-in.ts`)

- **Where it lives.** The e2e tests' fake moves to `cloud/stand-in.ts` as `startStandIn`; `test/fake-cloud.ts` re-exports it, so the tests are unchanged. A dev run's stand-in records no requests, so no headers are held.
- **A relay**, so Terno AI works under the simulated Pro:
  - `<RELAY_PATHS[upstream]><RELAY_ENDPOINTS[upstream]>` only, by POST, with a live credential it issued (Anthropic's in `x-api-key`, the others' as a Bearer token);
  - sent to the provider's fixed address with Dev mode's own key (`.env`), redirects never followed, the answer streamed back;
  - no key for that provider: 503.
- **When it runs.** A dev run (main's own `isDev`, never a packaged app, never a test build: the init message's `proStandIn`) that has no Pro server set (no `--withserver`) and isn't the demo starts it at launch, on 127.0.0.1 with a key made for the run, and it is that run's Pro server. A plain dev run therefore sells Pro, as a release does.
  - Pro's server is never swapped while the app runs (Codex critique #3 and #5).
  - It closes with the backend.
- **The opener.** The stand-in's checkout and portal (`http://127.0.0.1/simulated-…`) open nothing.
- **Kept apart (Codex critique #4).** A plain dev run uses the real profile (`~/Library/Application Support/Terno`, the installed app's). The stand-in's purchase record and credentials are kept under their own names (`cloud:stand-in`), so a dev run never replaces the real Pro there.

### The backend

- **`dev.standIn`** says whether this run's Pro server is its stand-in.
- **`dev.simulatePayment`** pays this Mac's newest checkout still being paid, at the stand-in, then asks about it as the window's return would (`claimStatus`). Pro starts by plan 344's path: Terno AI on, the welcome due.
- Both answer only the window. An agent can't call either, and `simulatePayment` is refused unless the stand-in is the Pro server.

### The window (`apps/web/src/lib/dev-purchase.ts`)

On `dev.simulatePurchase`, one at a time:

1. Check that the stand-in is the Pro server and Pro isn't on yet.
2. Turn off Dev mode's own Pro AI, if it's on: it hides Get Pro.
3. Open Settings → My Account.
4. Click the real Get Pro button.
5. Wait for the checkout to show.
6. After 3 seconds, `dev.simulatePayment`.

Anything that stops it is said in a snack: a real Pro server, Pro already on (restart Terno to simulate again: the stand-in's key is per run), Get Pro not offered, or the payment refused.

## Tests

- **menu.test.ts:** a local build has Dev Stuff with both items and Help no longer has Show Setup Again; other builds have neither.
- **stand-in:** the relay passes a request with the issued credential to the upstream with the dev key (a local fake upstream), refuses one without it, and answers 503 without a key.
- **Backend (plan.test.ts):** both RPCs are refused without `devTools`. With it: Pro is offered from the stand-in, Get Pro opens nothing, the payment starts Pro with Terno AI on and its welcome due, and a second simulation reuses the stand-in.
- **Renderer:** the simulation opens My Account, clicks Get Pro, and pays after the delay (fake timers); a failure is said.

## Perf

Nothing runs until the menu item is used; the stand-in lives until the app quits.

## Out of scope

- A simulated failed or refunded payment (later items in Dev Stuff).
- The web build (no OS menu).

## Revisions after the Codex review

Plan 345's first design swapped Pro's server when the menu item was used. Codex found:

- **#3 and #5:** swapping means resetting cached state safely: the record, the entitlement, credentials, the AI service's clients and requests in flight.
- **#4:** a plain dev run on the real profile would overwrite the real purchase.

Changes:

- The stand-in is now the dev run's Pro server from launch, so nothing is swapped.
- **#4:** its record and credentials have their own names.
- **#1:** loopback is already allowed for Pro's server and AI; the relay sends to fixed addresses and never follows redirects.
- **#2:** the stand-in's own checkout URL, which opens nothing.
- **#6:** the command goes through the menu, the preload's list, the window's types and its dispatcher.
- **#7:** the gate is main's hardened `isDev` and never a test build.
- **#9:** Dev mode's Pro AI is turned off first; a second run after Pro says to restart; the demo has no stand-in.
- **#10:** the payment is this Mac's newest pending checkout, after Get Pro made it; one simulation at a time.

Not taken:

- **#8:** the stand-in still ships in the backend bundle, inert. Every import is plain (no lazy loading), and a release never starts it (`proStandIn` is false in a packaged app).
- **#4's `ai.afterPro` setting:** a simulated Pro still marks it on the dev profile. That only matters when Pro ends there.

## What the Codex code review changed

Fixed, each with a test that fails without it:

- **#2 A bad request.** The stand-in answers a request that breaks a route with a 500 and reads a non-object body as empty. It refuses anything over 8 MB. An unhandled rejection would otherwise end the mail engine.
- **#3 Broken streams.**
  - A provider's stream broken midway ends that answer only.
  - The app hanging up cancels the provider's request.
  - Closing the stand-in cancels every request still out, so quitting never waits on one.
- **#6 `ai.afterPro`.** A simulated Pro no longer marks the profile's own AI provider as waiting for the user's word.
- **#8 Purchase proofs.** The stand-in's are kept under their own names too (`cloud:stand-in:claim:<id>`).
- **#7 Quitting during startup.** A shutdown while the stand-in starts closes it, and nothing more opens. No test: the desktop backend's startup isn't unit-tested.

Not taken:

- **#1 Guessing a stand-in sign-in code** to reach the relay. It needs another process on the same Mac, which can read the `.env` keys anyway.
- **#4 Paying the checkout Get Pro just made rather than the newest pending one.** They're the same one here.
- **#5 Credentials outliving a sign-out on the stand-in.** They last at most an hour.

## The dev demo (`./run.sh demo`), 2026-12-07

> i'm using `./run.sh demo` and i can't do the example of the activation there becaus it says it uses a real serer ,which is wrong because its the demo

- **The stand-in runs in a dev demo too.** It's local, so the demo still reaches no server. A packaged demo has none, as before.
- **The offer.** It now says when it's the stand-in's (`offer.standIn`). The one offer rule sells in a demo only then, so a demo pointed at a real server still sells nothing.
  - Only My Account offers it there: the sidebar box stays out of demos, so their recordings don't change.
- **No owner in a demo.** A demo mailbox never has an owner, so the simulated Pro is started for the demo's first account (`standInOwner`). "Starting Pro…" doesn't ask for an account there.
- **The wording.** It was wrong: with no stand-in, the run has no local Pro server, not a real one. It now says how to get one.
