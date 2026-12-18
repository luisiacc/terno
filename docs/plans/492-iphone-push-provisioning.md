# Plan 492 — Provision iPhone push

## Request

> can you take care of the apple push provisioning and google pubsub credentials?

## What exists

Plans 373, 490 and 491 cover internal TestFlight, account decisions and new mail. The staging Worker can take Apple and Google credentials through the deploy script. The owner installs through TestFlight. There is no registered development iPhone. An unsigned archive would lose the push entitlement. Automatic signing of an archive requires a development device on this team, even with an App Store profile installed.

## Design

Enable push for the existing explicit App ID. Keep topic-specific APNs signing keys separate for sandbox and TestFlight. Use only the sandbox key on staging. Create the App Store Connect profile named Terno App Store Push with this team's existing distribution identity. Use it for the app target's Release configuration only in the TestFlight script after Expo generates the project. Restore the generated project after the archive. Use the same profile and manual signing at export. Require production push in the archive. Ordinary builds, Pods and Debug keep their signing settings. Keep the App Store Connect API key for upload only.

Use dedicated Google relay and push service accounts in the Gmail OAuth project. Limit IAM to creating watch resources, setting the topic publisher, attaching subscriptions, deleting those resources and acting as the push identity. Keep credentials outside git. Verify with a synthetic Pub/Sub event and remove test resources.

## Tests, performance and scope

Test signing configuration, identity choice and entitlement checks, local Release archive and export without upload. Verify the signed app, profile and APNs keys. Check the real staging callback through authenticated Google delivery. No app runtime work. No production deployment, real mail, user notifications, device registration or TestFlight upload.

## Revisions after the Codex review

Select an installed App Store profile by application, team, capability, expiry and matching distribution certificate before prebuild. Use its UUID and certificate for archive and manual export. Probe that exact identity. Set the four signing settings only on Terno Release and restore the file in a finally block. Keep the generated development entitlement for everyday builds and require production on distribution artifacts. Add an explicit --export-only command that takes no API key and keeps the signed IPA for inspection. Verify the actual signed callback reaches a synthetic phone record, beyond the HTTP response.

## Provisioning and operations

On 2026-12-17, enabled Push Notifications on the existing dev.terno.mobile App ID. Apple lists two keys limited to this topic, one sandbox and one production. Both passed local signature verification. Keep these keys separate from the App Store Connect API key and outside the checkout. Sandbox is configured on staging. TestFlight uses Apple's production environment. Its provider key is stored privately on the release Mac, with no production Worker change.

The App Store Connect profile Terno App Store Push expires 2027-12-11. Renew it with the correct Apple Distribution certificate and the same name in Apple's developer portal. Install the profile in Xcode on the release Mac. The script uses the current Xcode profile directory and chooses the matching unexpired profile with the latest expiry. The matching private identity must be in the keychain. A development build on a physical iPhone still needs development provisioning.

To verify a local package from a clean checkout, run `pnpm --filter @terno/mobile testflight --export-only`. It signs the archive and IPA, checks the profile and production push entitlement on both, and keeps the output for inspection. Omitting the flag runs the existing internal TestFlight upload and requires App Store Connect credentials. Do not use the upload command to test provisioning.

The staging Google project is the one issuing Terno's Gmail OAuth client. The Pub/Sub service agent can mint tokens for the dedicated push identity. The relay has two custom roles with six Pub/Sub permissions in total, and can act as that push identity. Ordinary Pub/Sub topics do not supply resource names to Google IAM conditions. A prefix condition denied the publisher policy update on the first staging run. The roles therefore apply project-wide. There were no pre-existing topics or subscriptions. Revisit isolation before putting other workloads into this project. These credentials grant no mailbox access.

For another staging deploy on the release Mac, use a subshell to scope the staging configuration to that command.

```sh
( . "$HOME/.config/terno/push/staging/env.sh" && pnpm --filter @terno/cloud deploy:staging )
```

On staging version e3bf8bbc-cc06-490e-b3db-946f5b43579e a synthetic paired account received the signed decision at the reserved staging sink in 1381 ms. The relay created an actual Google topic, set the Gmail publisher, and configured the subscription with the staging callback as its exact OIDC audience. A synthetic publish through Google reached the matching paired phone's pending hints in 3010 ms including polling and the command overhead. The peer acknowledged the hint, decrypted the decision and withdrew its destination. The test removed Google resources, grants and sessions. A separate service account check created and deleted a disposable topic and subscription. This verified credentials and callback routing. No live Gmail watch, actual APNs delivery, production deployment or TestFlight upload was tested.

## Revisions after code review

The Codex review found that an export-only build could skip the guard against a key under the generated iOS directory. The guard now covers both modes. Child processes receive a copy of the environment without App Store key variables. The parsed CLI option drives both the export plist and the arguments so a local export does not request upload or include authentication flags. Tests cover malformed options, the cleaned environment, the protected path, certificate and profile mismatches, restoration on failure, and both destinations.

## Signed export verification

Xcode 27.2 archived Terno in Release for generic iOS with the installed profile and no development device. The first post-archive check failed because codesign printed a human-readable summary. Request XML explicitly and reject empty output. Reused the successful archive to exercise the corrected signature check and local export steps. Xcode logged an unavailable App Store Connect configuration lookup with no account, then successfully exported the IPA locally. Both signatures, embedded profile identifiers, team, bundle and production push entitlements passed. The generated project was restored. All 19 focused tests passed, along with lint and the mobile typecheck.
