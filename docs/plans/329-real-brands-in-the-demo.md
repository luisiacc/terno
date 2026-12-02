# Plan 329: real app brands in the written demo mailbox

## Request

> can we have actual avatars for the contacts of people, i think that would make it look bette,r also maybe some from another brand like stripe or other apps

The owner chose, from three options (2026-12-01): "lets do 1 and 3". Option 3 was to use real brands such as Stripe in the demo mailbox. Plan 328 is option 1, photos from Contacts.

## What exists

- **The written mailbox (plan 292)** has 41 fictional brands in `world.json`, each on a `.example` domain, with their bulk mail in `bulk/<brand>.json`. `rules.ts` requires every address outside webmail, and every link, to be on `.example` (`inertDomain`, the link-host check), so the demo reaches no real host.
- **Website icons (plan 22)** are fetched per registrable domain when `senderIcons` is on. A `.example` domain has none, so in the demo every brand shows initials.
- **The site's pictures** (`apps/site/shots/demo-shots.ts`) set `senderIcons: false`.

## Design

### 1. Which brands become real

Only app and service brands, whose mail in the demo is routine notifications: no banks, card issuers, insurers, telecoms, utilities, airlines or rail. Fake account mail from those would read like phishing. Newsletters stay fictional too, because their text is the corpus's own writing.

| id | was | becomes | domain | sender |
|---|---|---|---|---|
| `coderiver` | Branch Ferries (code host) | GitHub | github.com | notifications@github.com |
| `cairn` | Rafter Board (project tool) | Linear | linear.app | notifications@linear.app |
| `vellum` | Ternfold Proofs (proofing) | Figma | figma.com | no-reply@figma.com |
| `agendo` | Minute Latch (bookings) | Calendly | calendly.com | notifications@calendly.com |
| `kerbside` | Side Street Rides | Uber | uber.com | noreply@uber.com |
| `forkful` | Sidecar Suppers | DoorDash | doordash.com | no-reply@doordash.com |
| `nightjar-stays` | Nightjar Stays | Airbnb | airbnb.com | automated@airbnb.com |
| `stride-log` | Stride Log | Strava | strava.com | no-reply@strava.com |
| `lockstep` | Pin & Latch | 1Password | 1password.com | hello@1password.com |
| `stripe` (new) | | Stripe | stripe.com | notifications@stripe.com |

- **Stripe is new:** payout and paid-invoice notices on Acme Studio, about weekly. Its bulk file follows the others' shape (schedule, templates with slots), English only.
- **Each brand's name, domain, sender and links** change everywhere they appear: `world.json`, its `bulk/` file, any thread that mentions it, `demo.json`'s rule ("GitHub → Dev" from notifications@github.com), and the seeds.
- **The templates' HTML** keeps its own simple layout: no brand's real logo or artwork is copied in. Only the sender's website icon, which the app fetches itself, shows the brand.

### 2. What the rules allow

- `rules.ts` gets `REAL_BRANDS`, the closed list of the ten domains above. A brand's sender and links may be on its own listed domain, and nowhere else. People, orgs and every other brand stay on `.example` or webmail.
- **A link on a real domain** goes only to a generic path (`/`, `/settings`, `/notifications`, `/dashboard`), never one with an id or token. It is a link people may press, and must not look like an account action on a real service.
- **Nothing on a real domain loads by itself:** a real-domain `src` (image, CSS) is refused. The template mail carries no remote content.

### 3. The demo and its pictures

- A demo profile already seeded keeps its mailbox. The pictures need a fresh one: `pnpm dev:demo-ai --fresh`, prepared on real models once (a few minutes, a few dollars).
- `demo-shots.ts` turns `senderIcons` on, so the real brands show their icons. With plan 328 it also turns `contactPhotos` on with the demo's faces.
- Its account check reads the written mailbox's own world, so the new domains need no change there.

## Tests

- `corpus.test.ts`:
  - The ten real domains appear only as their brands' senders and links.
  - No other address or link host is real.
  - A real-domain link has a generic path, and no real-domain `src` exists.
  - The `demo.json` rule names GitHub.
- `rules.ts` unit tests: `REAL_BRANDS` passes for its brand and fails for a person, an org or another brand.
- `load.test.ts`: the mailbox still builds deterministically, and Stripe's notices land on Acme Studio.

## Out of scope

- Real banks, airlines and other account-holding services (above).
- The generated mailbox (plan 289), which keeps its own brands.

## Revisions after the Codex review

1. **The loader's own check after expansion** (`builtProblems` → `foreignLinks`) applies the same policy. Each built message keeps its brand, and the expansion test accepts an allowed URL and refuses a bad path or query.
2. **Exceptions are by brand id, not by domain:** `REAL_BRANDS: Record<brandId, { name, domain, sender }>`. Only that brand may use that sender, name and host. Every other brand, org and person keeps the fictional-name and `.example` checks, the demo's own account addresses stay inert, and a one-off participant can't claim a listed sender. Tested.
3. **Real URLs are only plain links:** HTML anchors' `href` and validated plain-text links. Each must be `https`, on the exact host, with a path from the allow-list, and no credentials, port, query or fragment. A real host in `src`, `srcset`, CSS `url()` or any resource attribute is refused. Text and HTML are checked after expansion.
4. **What the loader makes itself stays on `.example`:** unsubscribe `mailto:` addresses, `List-Unsubscribe`, and the Message-ID domain. Asserted on the built dataset.
5. **1Password stays fictional** (Pin & Latch). Its mail is security alerts that tell you to change your password, and from a real service that reads as phishing. GitHub's run notices are rewritten as informational mail ("3 checks passed on the release branch") with a link to `/notifications`. Wherever a link becomes a generic page, the link's words change with it. Nine brands become real.
6. **The AI rule demo** follows Uber: `demo.json`'s `ruleRequest`, the walkthrough in `docs/AI-DEMO.md`, and the corpus test's sender check now use `uber.com`. The preparation checks the rule's preview: ride receipts in, offers and ratings out.
7. **A profile records its corpus revision.** Seeding stores the revision that `readCorpusSources` computes (`demo.corpusRevision`), and `demo-shots` refuses a written demo whose revision isn't the current one, saying to run `--fresh`.
8. **Network.** `senderIcons` is on by default, so a written-demo launch now fetches nine real sites' icons, as the generated mailbox's real banks already do (`banks.ts`). This is the setting working as designed, and the demo is a dev build. The fetcher's existing guards (redirects, sizes) apply. The pictures set it explicitly.
9. **One picture must show brands.** `ai-what-matters` shows people. The brand icons are verified in the Inbox's rows instead: `demo-shots` asserts that a visible GitHub or Stripe avatar has a decoded icon before taking any picture whose crop holds one, and none of the current pictures needs one. The site's inbox pictures come from `shots.ts`, which doesn't use the written mailbox, so it is out of scope.
10. **Waiting for images:** the capture waits until every avatar image in the crop has loaded, up to 15 s, and fails if any is left showing initials.
11. **The pictures turn on the demo's faces only after checking that the demo source is active** (plan 328's capability). An integration test fails if a capture starts the native helper or causes a Contacts prompt.
