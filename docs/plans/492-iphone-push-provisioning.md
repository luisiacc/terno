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
