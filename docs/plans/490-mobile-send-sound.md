# 490 · Send sound on mobile

> we need the swoosh sound when sending on mobile

## What exists

Plan 170's sent.wav marks a successful Send on the desktop. Mobile has haptics at those points in the composer and scheduled menu (plan 449), and foreground UI sounds (plan 437).

## Design

Bundle the same WAV in terno-feedback for iOS and import it for Android. Play once for sent, held for Undo, or successful Send now. Respect the phone's Sounds switch and the synced sendSound preference. Mention sending in the phone's Sounds note in both languages.

## Tests and performance

Test both player paths, mute and outcome selection. Reuse the existing on-demand player and cleanup. No prewarming, network or waiting on audio.

## Out of scope

No new controls or sounds for scheduling, Undo, failures or background delivery.

## Revisions after the Codex review

Check the latest committed preference when the result arrives. Select explicit outcomes, since scheduling also closes the composer. The composer's Send now already goes through Send. Only the scheduled menu needs a separate success call. Use platform-specific exports, verify packaging, and release interrupted one-shot players on iOS.

## Codex code review and verification

The preference now lives above navigation so Send now sees a mute even after its row disappears. A menu integration test covers that race, success and refusal. iOS drops a one-shot player when play returns false. A temporary Swift harness with a player that refuses playback reproduced the retained player before the fix and confirmed release afterwards.

78 focused tests passed, as did lint, mobile and i18n type checks, and Swift type checking. The built iOS resource bundle and Android Expo export each contained an exact copy of the desktop WAV. Playback on hardware and the settings note's appearance remain unverified.
