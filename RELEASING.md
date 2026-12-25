# Releasing Terno

`pnpm release` starts the release on GitHub and returns straight away (`pnpm release:mac` is the same command). Two builds run side by side: a Mac at GitHub builds, signs and notarizes Terno for macOS (one app for Apple silicon and one for Intel, plan 359), and a Linux machine builds the `.deb` and `.rpm` packages for x64 and arm64, installs the x64 one and smoke-tests it. When both pass, a third job leaves one **draft** release with every file on the Releases page. Nothing reaches users until you review the draft and publish it. (Plans 126 and 189; the workflow is `.github/workflows/release.yml`.)

## One-time setup

The keys live in the repository's **`release` environment** (Settings → Environments → release). It is already created and only runs from `main`. Only the two build jobs read them (the Linux job only the Google clients); pull requests and forks never see them, and GitHub hides them in logs. The job that creates the draft holds no secret and is the only one allowed to write to the repository.

Run these from the repo root with the `gh` CLI. Each `gh secret set` without `<` asks you to paste the value, so it stays out of your shell history.

### 1. Signing certificate (Developer ID Application)

In Keychain Access → My Certificates, right-click **Developer ID Application: Luisiacc LLC (…)** → Export… → save as `cert.p12` with a password. Then:

```sh
base64 -i cert.p12 | gh secret set MAC_CERT_P12 --env release
gh secret set MAC_CERT_PASSWORD --env release   # the export password
rm cert.p12
```

### 2. Notarization key (App Store Connect API)

[App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) → Users and Access → Integrations → Team Keys → **+**, access **Developer**. Download the `.p8` (Apple lets you download it only once). Then:

```sh
gh secret set APPLE_API_KEY_P8 --env release < AuthKey_XXXXXXXXXX.p8
gh secret set APPLE_API_KEY_ID --env release    # the Key ID column
gh secret set APPLE_API_ISSUER --env release    # the Issuer ID above the table
```

Keep the `.p8` in your password manager, then delete it.

### 3. Google sign-in clients

These are the same values as in your `.env`. This copies them without printing anything:

```sh
for n in TERNO_GOOGLE_DESKTOP_ID TERNO_GOOGLE_DESKTOP_SECRET; do
  v="$(grep -E "^$n=" .env | head -1 | cut -d= -f2- | sed -E 's/^["'\'']|["'\'']$//g')"
  [ -n "$v" ] && printf '%s' "$v" | gh secret set "$n" --env release && echo "✓ $n"
done
```

There is one client, Terno Desktop (since 2026-11-20, for Google's verification): development builds use it too, so there are no `_DEV_` secrets. The web client (`TERNO_GOOGLE_WEB_ID`) belongs to the web build only and isn't needed here.

Outlook's sign-in (plan 259) needs the Microsoft Entra app registrations' client IDs: "Terno" for releases and "Terno Dev" for development builds. They are public IDs, with no secret, kept with the others:

```sh
for n in TERNO_MICROSOFT_CLIENT_ID TERNO_MICROSOFT_DEV_CLIENT_ID; do
  v="$(grep -E "^$n=" .env | head -1 | cut -d= -f2- | sed -E 's/^["'\'']|["'\'']$//g')"
  [ -n "$v" ] && printf '%s' "$v" | gh secret set "$n" --env release && echo "✓ $n"
done
```

### 4. Sentry source maps (optional)

With this set, each release's source maps go to Sentry, so error reports show readable stack traces. Without it, they're kept for 90 days as the workflow run's `source-maps-…` artifact.

Create an organization auth token at sentry.io → Settings → Auth Tokens, then:

```sh
gh secret set SENTRY_AUTH_TOKEN --env release
```

### 5. Windows signing (Azure Artifact Signing, plan 365)

Windows releases stay off until this is set up: the `windows` jobs are skipped and the draft is macOS and Linux, exactly as before. Unsigned installers would show SmartScreen's "Windows protected your PC" and couldn't update themselves, so Windows ships signed or not at all. Azure Artifact Signing (formerly Trusted Signing) is the cheapest route: the Basic plan is about $10 a month, with no hardware token.

1. In the [Azure portal](https://portal.azure.com), with a pay-as-you-go subscription: register the **Microsoft.CodeSigning** resource provider (Subscription → Resource providers), then create an **Artifact Signing account** (Basic). Note its **name** and its **endpoint** (the region's, for example `https://eus.codesigning.azure.net/`).
2. In the account, **Identity validation** → New → **Public** → **Organization**, as Luisiacc LLC, with the documents it asks for. Microsoft checks it by hand; it can take several days. Check its eligibility rules first (where the organization is registered and how long it has existed).
3. Once validated: **Certificate profiles** → New → **Public Trust**, on that identity. Note the profile's **name**. The certificate's subject names the organization as validated: its CN (`Luisiacc LLC`) is the **publisher** every update is checked against.
4. In Microsoft Entra ID → App registrations → New (for example `terno-signing`, single tenant). Note its **Application (client) ID** and the **Directory (tenant) ID**; under Certificates & secrets, add a client secret and copy its value. On the Artifact Signing account → Access control (IAM) → Add role assignment → **Artifact Signing Certificate Profile Signer** → that app.
5. Store them and turn Windows on:

```sh
gh secret set AZURE_SIGN_ENDPOINT --env release    # https://<region>.codesigning.azure.net/
gh secret set AZURE_SIGN_ACCOUNT --env release     # the account's name
gh secret set AZURE_SIGN_PROFILE --env release     # the certificate profile's name
gh secret set AZURE_SIGN_PUBLISHER --env release   # Luisiacc LLC (the certificate's CN)
gh secret set AZURE_TENANT_ID --env release
gh secret set AZURE_CLIENT_ID --env release
gh secret set AZURE_CLIENT_SECRET --env release
gh variable set TERNO_RELEASE_WINDOWS --body 1
```

The next release builds both installers on GitHub's Windows runner, signs them, installs the x64 one and smoke-tests it, installs the arm64 one on a Windows on Arm runner and smoke-tests that too, and only then drafts. `gh variable delete TERNO_RELEASE_WINDOWS` turns Windows off again. The client secret expires (up to two years): set a new one before it does.

### Check

```sh
gh secret list --env release
```

You need these eight: `MAC_CERT_P12`, `MAC_CERT_PASSWORD`, `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `TERNO_GOOGLE_DESKTOP_ID`, `TERNO_GOOGLE_DESKTOP_SECRET` and `TERNO_MICROSOFT_CLIENT_ID` (`TERNO_MICROSOFT_DEV_CLIENT_ID` is optional). Each build's first step checks the ones it uses by name and stops if one is missing. Linux needs nothing more: its packages aren’t signed. Windows, once it’s on, needs the seven `AZURE_*` secrets of step 5 too.

## Making a release

1. Bump `version` in `apps/desktop/package.json`, commit, and `git push`. GitHub builds the commit, so it must be on `main` there.
2. `pnpm release`. It prints the run's link. `gh run watch` follows it, or close the terminal: it runs without you (about 15 to 25 minutes, mostly notarization). GitHub emails you if it fails.
3. Open the draft on the [Releases page](https://github.com/luisiacc/terno/releases), check the notes and the eleven files, and **Publish**. Copies of Terno on macOS see it on their next update check.
   - macOS: for Apple silicon `Terno-<v>-arm64-mac.zip`, its `.blockmap` and `Terno-<v>-arm64.dmg`; for Intel `Terno-<v>-x64-mac.zip`, its `.blockmap` and `Terno-<v>-x64.dmg`; and one `latest-mac.yml` listing both zips (each Mac's copy updates from its own). The site's Mac button offers both DMGs (`/download/mac` and `/download/mac-intel`).
   - Linux: `Terno-<v>-linux-amd64.deb`, `Terno-<v>-linux-x86_64.rpm`, `Terno-<v>-linux-arm64.deb` and `Terno-<v>-linux-aarch64.rpm`.
   - Windows, once it's on (five more files): `Terno-<v>-win-x64-setup.exe` and `Terno-<v>-win-arm64-setup.exe`, their `.blockmap`s, and one `latest.yml` (`nightly.yml` for a nightly) listing both. Each copy updates from its own architecture's installer.

**Windows users** run the installer for their PC (x64, or arm64 for Windows on Arm): it installs for them alone, with no administrator prompt, into `%LOCALAPPDATA%\Programs\Terno`, and starts Terno. Their mail lives in `%LOCALAPPDATA%\Terno`, which uninstalling keeps. Terno updates itself like on the Mac. Closing the window leaves it running in the system tray; Quit is in the tray icon's menu and in File.

**Linux users** install with `sudo apt install ./Terno-<v>-linux-amd64.deb` (Debian, Ubuntu) or `sudo dnf install ./Terno-<v>-linux-x86_64.rpm` (Fedora), and update by installing the next one: Terno can't update itself on Linux yet, and Settings says so. There's no AppImage on purpose: it can't keep Chromium's sandbox on, which Terno needs for mail (plan 189).


**On this Mac instead:** `pnpm release --local` builds macOS here (both architectures; the Intel app's checks run under Rosetta, `softwareupdate --install-rosetta`) and drafts it, without Linux. It uses your keychain and `.env`, and notarizes only when `APPLE_API_KEY` (the path to the `.p8`), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` are set.

## Nightly

The releases above are the **stable** channel. The **nightly** channel builds itself (plan 257):

- **Every night** (08:17 UTC, with a 12:17 UTC second slot: plan 553), `.github/workflows/nightly.yml` starts the same release run for `main`'s tip, unless `main` hasn't changed since the last nightly, a release run is already queued or running, or (on a schedule) a nightly was published less than 12 hours ago. Nothing to push or bump.
- It's versioned `<next>-nightly.<YYYYMMDDHHmm>`, for example `0.1.6-nightly.202611250817`: above the last stable release (or the one in review) and below the next one. Linux packages record it as `0.1.6~nightly.202611250817`.
- It **publishes itself** as a prerelease, never marked "Latest". Stable copies and the site's download links only ever see stable releases. The newest 10 nightlies are kept; older ones, and nightly drafts a cancelled run left, are deleted with their tags.
- **To use it:** in Terno, Settings → About → Updates → Channel → **Nightly**. That copy then takes each new nightly. Switching back to Stable doesn't downgrade: Terno waits for the next stable release that's newer than the nightly it runs.
- **A nightly now:** `pnpm release:nightly`. Like `pnpm release`, it needs a clean tree that is GitHub's `main` tip (push first). It picks the number, starts the build and prints the run's link, or says why there's nothing to build: `main` is already the newest nightly, or a release run is going. It publishes itself when both builds pass. Without this Mac: "Run workflow" on the Nightly workflow in the Actions tab.
- GitHub's schedules are best effort: a night can be late or skipped. If the 08:17 UTC run was dropped or finished with a failure before 12:17 UTC (or skipped because `main` was quiet and a commit landed before 12:17), the 12:17 UTC slot builds it (plan 553); if the 08:17 run is still queued or running at 12:17, the 12:17 slot skips so it never displaces it. A failed nightly emails you like any failed run. If `main` moved while a nightly was starting, that run stops with "main moved", and the next eligible run builds the newer tip.

Nightlies come only from the workflow or `pnpm release:nightly`, which decide the same way: `pnpm release` refuses a nightly version, and the release run refuses a nightly whose number isn't the one they would pick. A stable release that's built but still waiting for your review counts as taken, so nightlies after it are numbered for the next version and switching back to Stable never installs older code. Nightlies never go to the Microsoft Store.

## Microsoft Store (plan 368)

Terno for Windows reaches people through the Microsoft Store, which signs each package for free after certification (no Azure signing). The packages are one unsigned MSIX per architecture, `Terno-<v>-win-x64.msix` and `Terno-<v>-win-arm64.msix`, built from the same app as the NSIS installer. The Store's copy never updates itself: the Store updates it, and Settings → About says so.

**Once:**

1. Register at [storedeveloper.microsoft.com](https://storedeveloper.microsoft.com) as the company (Luisiacc LLC). Registration is free.
2. In [Partner Center](https://partner.microsoft.com/dashboard/apps-and-games/overview): **New product → MSIX or PWA app**, reserve the name. "Terno" was taken, so the product is **Terno Mail** (Store ID `9NCTJ9CCJTF8`, reserved 2026-12-10); `store.json`'s `displayName` is that name, which the package's manifest must carry.
3. Terno → Product management → **Product identity**: copy `Package/Identity/Name`, `Package/Identity/Publisher` and `Package/Properties/PublisherDisplayName` into `apps/desktop/store.json` (`identityName`, `publisher`, `publisherDisplayName`), and commit it. These aren't secrets. Until they're there, the Store build refuses.
4. The first submission's pages: Pricing (Free, the markets), Properties (category Productivity; privacy policy `https://terno.app/privacy/`; "This product … accesses, collects or transmits personal information": yes; support `https://terno.app`), Age ratings (the IARC questionnaire: an email client with no user-to-user content of its own), Store listings (description, at least one 1366×768 or larger screenshot, the logos it asks for). Terno Pro is bought on terno.app, outside the Store: Store policy 10.8.1 allows a desktop app's own payment for content consumed in the app; say so in **Notes for certification** ("Terno Pro, an optional AI subscription, is purchased through Stripe on terno.app; the app works fully without it"). Terno shows nothing without a mail account, so **Notes for certification** also gives the testers a throwaway mailbox made for them (never your own), with its sign-in. The package declares the restricted capability `runFullTrust` (every packaged desktop app does): when Partner Center asks why, "Terno is a desktop (Win32) app packaged as MSIX".
5. Give the Store product ID (Partner Center → Product identity → **Store ID**, 12 characters) to the site (plan 367), which links its web installer.

**Each stable release: nothing to run.** The release run (`pnpm release`) builds the Store's two packages beside the macOS and Linux builds (release.yml's **store** job, `release.mjs build-store`: x64 and arm64, the identity from `store.json`) and keeps them for 90 days as its `store-packages` artifact; the draft waits for them as for every other build (a nightly skips them). Publishing the draft on GitHub then starts the **Microsoft Store** workflow on its own (`.github/workflows/store-on-release.yml` starts `store.yml` on main with `submit`; a nightly or any prerelease never does). It checks that the release is published, stable and cut from main, and takes the release run's packages; only when no run keeps them (a release before v1.1.5, or one published after 90 days) does it build that tag's commit again. Then its **submit** job (plan 374, main's `store-submit.mjs`) checks both packages inside (identity, version, architecture) and sends them to Partner Center through the Store submission API: a new submission copied from the last published one (listings, notes, pricing and the publish choice carry over), the old x64 and arm64 packages replaced, committed. The job ends when Microsoft has taken it; certification takes from hours to a few days, Partner Center → Terno Mail follows it, and the Store then updates every copy on its own. (Releases before v1.1.5 don't have the trigger: their tag has no `store-on-release.yml`.)

When the submit job stops, its log says why and what to do; it never deletes a submission:
- **A submission in progress**: an earlier release still in certification. Nothing retries on its own: when it's published (if the submission holds publishing, press **Publish now** on it in Partner Center first), run `pnpm release:store v1.2.3 --submit` for the release that was turned away. A draft an earlier run left: delete it in Partner Center (Terno Mail → the submission → Delete), then the same command. Don't finish an API-made draft by hand: Microsoft warns that editing one in Partner Center can stop the API from changing or committing it.
- **CommitFailed** or another failure: Partner Center shows Microsoft's reasons on the submission; fix the cause, delete the draft, run it again.
- **Published, but held**: the submissions copy the first one's publish choice. If it holds publishing, each certified release waits for **Publish now** on its submission in Partner Center.
- **The Store already has this version**: nothing is sent (an architecture it lacks is added alone). **A newer one**: refused, the Store never goes back. **The Store changed while it ran** (another release published meanwhile): nothing was sent; delete the new draft and run it again.
- **Not set up** (no `STORE_*` values): a notice, and the packages wait in the artifact for the hand way below.

By hand (a failed submission, or a release from before the trigger):

```bash
pnpm release:store v1.2.3 --submit   # submit: the release run's packages, or new ones when it kept none
pnpm release:store v1.2.3            # build again only: a new store-packages artifact, nothing submitted
```

By hand, from the artifact: download it from the run's page (Actions → Microsoft Store), or `gh run download <run id> --repo luisiacc/terno --name store-packages`, then in Partner Center: Terno Mail → **Update** (Actualizar) → Packages → remove the old two, drop in both new `.msix` files → **Enviar a la Store**.

**Setting up the submission (once, after the first submission is published: the API copies the last published one and can't make the first).** Partner Center → Account settings → User management → **Microsoft Entra applications**: add (or create) an application with the **Manager** role (the account's Entra directory must be associated first, under Tenants). On the application, note the **Tenant ID** and **Client ID**, then **Add new key** (shown once). Put all three in GitHub's `release` environment:

```bash
gh secret set STORE_TENANT_ID --env release --repo luisiacc/terno
gh secret set STORE_CLIENT_ID --env release --repo luisiacc/terno
gh secret set STORE_CLIENT_SECRET --env release --repo luisiacc/terno   # paste the key; it never goes in a file or the chat
```

The key reaches only the submit step, which prints ids, statuses and Microsoft's error codes, never a response's text (the submission's notes hold the test mailbox's sign-in).

**Done 2026-12-11.** The application is **Terno Store Submit** (client ID `32191e9d-a314-4e06-a5a1-65252a4f0f24`) in the tenant luisiaccllcterno.onmicrosoft.com (`8a6fe3d4-bf06-4f0e-b66b-7e9589de9878`). That tenant was made for this in Partner Center (Account settings → Tenants → Create, then Associate) and is linked to the Windows developer account that owns Terno Mail, which the personal Microsoft account owns. Don't use luisluisiacc.onmicrosoft.com: its Entra sign-in opens a different Partner Center account (the AI Cloud Partner Program one behind the Outlook app's publisher verification, where Windows isn't registered), and Microsoft doesn't let a tenant with a program enrollment join another account. The app was made with `az ad app create` and `az ad sp create`, then added in Partner Center (User management → Microsoft Entra applications) with the Manager role. Its key, `github-release-store-submit`, **expires 2028-12-12**. To renew it before then, signed in to that tenant (`az login --tenant luisiaccllcterno.onmicrosoft.com --allow-no-subscriptions`, as its admin), pipe a new key straight into GitHub so nobody sees it:

```bash
az ad app credential reset --id 32191e9d-a314-4e06-a5a1-65252a4f0f24 --append \
  --display-name github-release-store-submit --years 2 --query password -o tsv \
  | tr -d '\r\n' | gh secret set STORE_CLIENT_SECRET --env release --repo luisiacc/terno
```

Then remove the old key (Entra → App registrations → Terno Store Submit → Certificates & secrets).

Locally, for looking or sideloading in a VM: `TERNO_STORE_TEST_IDENTITY=1 TERNO_MINGW=/tmp/mingw-bin pnpm dist:win:store` writes `apps/desktop/release/store-<arch>/` (on a Mac it stops there; on Windows it also packs with the SDK's makeappx, or `TERNO_MAKEAPPX`). A test-identity package is never uploaded.

## When it fails

The run's log says which step failed and why:

- **"the secret … is missing or empty"**: set it (above).
- **"holds no Developer ID Application identity"**: the `.p12` has the wrong certificate, or the certificate without its private key. Export it again from My Certificates (the row with a disclosure triangle).
- **"isn't notarized"**: check the three `APPLE_API_*` secrets, and that the key wasn't revoked.
- **The Linux smoke test failed**: the run's log has Playwright's report. `docs/DEVELOPMENT.md` → Linux runs the same test in Docker.
- **Windows signing failed** (`AZURE_*`, or a transient Azure error such as 429 or 5xx): nothing was drafted; check the secrets and the role assignment (step 5 above), then start the release again. **"isn't validly signed" / "is signed by …"**: the certificate profile's CN isn't `AZURE_SIGN_PUBLISHER`.
- **A Windows smoke test failed**: the run's log has Playwright's report; `docs/DEVELOPMENT.md` → Windows says how to package and install the same build by hand.
- **"isn't fused as a shipped build" or "Nothing debugs the app" failed** (plan 283): what was built could be started with a debugger, so it isn't kept. The message names each Electron fuse that's wrong; `apps/desktop/scripts/fuses.mjs` holds the table.
- **"a nightly of this commit is …"** or **"doesn't sort above the published …"**: a stable release went into review, or a newer nightly came out, while this nightly was building. Nothing was published; the next night numbers it right.
- **"couldn't publish v…-nightly…"**: the nightly's draft was removed, and the next night builds again.
- **"v… already exists"**: a release with that version is already on the Releases page. If it's a draft you don't want, delete it there (or `gh release delete v1.4.0`); otherwise bump the version.

A failed run leaves no release behind: the draft is made only when both builds pass, and if uploading fails halfway, the script deletes its unfinished draft. So you can fix the problem and run `pnpm release` again.

To replace a key, run its `gh secret set` again.
