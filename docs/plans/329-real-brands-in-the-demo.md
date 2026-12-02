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

## What was built

- **`REAL_BRANDS`** (`rules.ts`), by brand id: GitHub (`coderiver`), Linear (`cairn`), Figma (`vellum`), Calendly (`agendo`), Uber (`kerbside`), DoorDash (`forkful`), Airbnb (`nightjar-stays`), Strava (`stride-log`) and Stripe (`stripe`, new). A listed brand must be exactly its name, host and sender, and its sender's name may name no other company. Everyone else keeps the old checks; the demo's own account addresses are now checked to be webmail or `.example` too, and "Strava" joined the real names a fictional brand may not use. No person, one-off participant, account owner, mailing list or spam sender may carry a real company's name, and a list's address is on `.example`. A person's mail may mention a listed brand by name without a warning (Calendly links, an Airbnb review), but never link to one.
- **The link policy** (`textLinkProblems`, `htmlLinkProblems`, `linkProblems`): `.example` anywhere; a listed host only in its own brand's mail, `https`, the exact host, no credentials, port, query or fragment (an empty `?` too), and a path from `REAL_LINK_PATHS`. A plain-text link is the run the reader makes clickable (its `URL_RE`), a trailing `.` or `?` included; its host is read as a browser reads it, after any credentials. HTML is read with character references and CSS escapes decoded: only an anchor's `href` and URLs in the text are links, a `mailto:` there is an address, any other scheme is refused; any other attribute, a `<style>` or `<script>` block, or a protocol-relative URL that names a listed host is a resource and refused. An address written in text or a `mailto:` is webmail, `.example` or RFC 2606's `example.com`. `validateBulk` checks templates and issues with it, the spam and people's mail with no brand.
- **After expansion** (`builtProblems`): each machine message keeps its brand (`Context.brandOf`), and the same policy runs on what it became; an address off webmail and `.example` is refused unless it is the message's own brand's sender; the Message-ID's host, the List-Id and the unsubscribe address must be `.example` (or a webmail sender's own host), and an unsubscribe is a `mailto:` only. `transportDomain` puts a real brand's generated headers on `<label>.example` (`github.example`, `strava.example`).
- **The templates**: every link on a real host goes to `/`, `/settings` or `/notifications` (`/dashboard` stays allowed but unused: Stripe's and Strava's ask a signed-out reader to sign in), and its words say so ("Open Uber", "Open Stripe", "Open notifications", "Notification settings", "Email settings"); ids, codes and the invented company addresses in the footers are gone; GitHub's "Reply to this email directly" went (its sender is a real address), its run notices became "All checks passed", and its dependency alerts were dropped; offers have no codes to type ("with nothing to enter"); Uber's subjects are "Your Tuesday trip with Uber", "20% off your next ride" and "How was your ride with Efe?", so the rule demo has three kinds from one sender. A PR preview link moved to Acme's own `preview.acme.example`. People's mail names Calendly and Airbnb where it named Minute Latch and Nightjar Stays.
- **Stripe** (`bulk/stripe.json`): payouts to Acme Studio's bank account and invoices Acme's clients paid (Holloway, Tandem, Pennywort, Brightwell, Kestrel), on working days at 0.8 to 1.3 a week: 116 messages over two years, each invoice number (`ACME-` and six digits) paid once. Amounts now print with their thousands grouped (`£22,162.40`), for every brand (Banco Altiplano's and Timbre de Bolsillo's pesos too).
- **The demo**: `demo.json`'s rule is "GitHub → Dev" from notifications@github.com; the rule request is "archive ride receipts from uber.com" with a `ruleCheck` (include "trip with Uber", exclude "your next ride" and "How was your ride", and `count`, the mailbox's 34 receipts, which the corpus test holds to the data), which the preparation's rule step applies to the preview before it saves (`rulePreviewProblem`: its rows and its full count): a rule that misses fails the step and runs again on the next launch.
- **The revision**: `readDemoCorpus` hands the seed `readCorpusSources`'s revision and `seedDemo` stores it as `demo.corpusRevision`; `app.bootstrap` says it (`demoCorpus`) to a demo's own window, never to an agent. `demo-shots` asks the window it is connected to and refuses another revision or none (`corpusRevisionProblem`), saying to run `--fresh`.
- **The pictures**: `demo-shots` sets `senderIcons: true`, and before each capture waits up to 15 s until every avatar image in the frame has loaded and no avatar of a listed domain shows initials; every avatar now carries `data-domain` for that, with or without an icon layer. No picture was retaken (not this plan's work).
- The mailbox: 7,118 messages, 3,763 of them machine mail from 42 brands.

## Code review

Codex reviewed the branch against plan 329 and AGENTS.md: twelve points. Fixed, each with a test that fails without the fix:

1. **A plain-text link was checked by a prefix of its host.** `https://demo.example@github.com/settings` passed in a person's mail (its "host" read as `demo.example`), and a trailing `?` was dropped as punctuation though the reader makes it part of the link. The link is now the reader's own run (`mail-body.tsx`'s `URL_RE`), and its host is read after any credentials; a backslash is refused.
2. **HTML was read without decoding.** `src="https://github&#46;com/…"` and a CSS-escaped host in `url()` passed, and `href="https:///github.com/"` threw. Character references and CSS escapes are decoded first, and a link with no host is refused. The expansion test puts the URL in the text and in the HTML separately, so each check holds alone.
3. **A `mailto:` to a real company passed.** An anchor is http(s) or `mailto:` only, and an address in a `mailto:` or written in the text is webmail, `.example` or `example.com`.
4. **The rule check read only the preview's six newest rows.** A rule taking everything from uber.com but the rating requests passed while matching an older offer. `ruleCheck.count` holds the preview's full count to the mailbox's receipts.
5. **demo-shots read the revision from a folder named beside the window,** which could be another copy. The window's own backend says it (`app.bootstrap`'s `demoCorpus`); `--profile` is gone.
6. **Stripe's "Open the Dashboard" led a signed-out reader to a sign-in page.** It is "Open Stripe" to `https://stripe.com/`; Strava's link moved to its homepage too.
7. **A real company's name could be a person's, a one-off participant's, the owner's, a list's or a spam sender's.** Each is refused now.
9. **An avatar without an icon layer had no domain,** so the picture's wait couldn't see a real brand on initials there. The domain is on every avatar.
11. **Two Stripe invoices shared a number** (four random digits). Six digits, and the corpus test holds each paid once.

Not changed:

- **8** (human Message-IDs on webmail hosts such as `mail.gmail.com`): plan 292 made webmail inert, as real mail from those senders carries them; revision 4 is about what the loader makes for a brand, which is on `.example`.
- **10** (DoorDash's consumer service isn't offered in the UK, where Luis lives): the brand is the owner's choice in this plan, so it is raised with the owner rather than changed here.
- **12** (plan 328's Contacts photos in the pictures): that is plan 328's work, built separately.

