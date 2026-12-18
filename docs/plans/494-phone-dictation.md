# 494 · Phone dictation in drafts

> on the phone, when on draft mode and clicking the microphone, we need a better experience, it just says 'escuchando' we need to sow a nice soundwave bars tehre like aps like codex and claude do.
>
> also for the quality of the audio and the transcription, i know claude does something that improves it, see waht we can do to improve the accuracy of it

## What exists

Plan 462 §3 keeps speech in memory on the phone. Both recognizers already send levels up to 15 times a second. Each changed level redraws the composer for a small change to the mic's border. Equal samples disappear, so a quiet room cannot advance a history. The status says Listening even during permission and finalization.

The phone passes formatting defaults (es-MX and en-US) ahead of the phone's region. iOS minimizes system audio processing with measurement mode. It already asks for dictation and punctuation. Android takes the first free-form candidate. Neither knows how a recipient's name is spelled.

## Design

- Give the space between the active mic and Done to a short history of rounded, centered bars in the accent. Show actual samples, newest on the right. Silence settles to dots. Keep Listening as one accessible status and as visible text when motion is reduced or levels have yet to arrive. Keep both ways to stop, the keyboard bar's geometry and the existing ghost and save behavior. Distinguish starting and finishing.
- Give samples their own subscription outside the composer's snapshot. One bounded strip, driven directly by native events, with no per-sample React renders or independent loop. Dispose with the session.
- For availability and start, use the phone's regional tag when it matches Terno's language, otherwise the catalog default. Keep same-language installed model fallback. Use the normal recording mode on iOS to allow the system's microphone processing. Ask Android 13+ for quality formatting with punctuation, keeping a raw fallback.
- Give on-device recognition a small bounded vocabulary of valid To recipient display names at the tap, on every phrase. Exclude addresses, hidden recipients, body and subject. Never rewrite the user's words after recognition. Keep both platforms strictly on device. No new permissions, files, provider or network access.

## Tests and performance

Cover level ordering and repeated silence, stale sessions, cleanup, render counts, accessible controls, motion settings, locale selection, vocabulary limits and native configuration. Typecheck and lint, build the touched native code and inspect the bar in light and dark with synthetic audio levels. Real-device accuracy requires paired trials with the same speech in quiet and noisy rooms.

## Out of scope

Desktop, cloud speech, model downloads, automatic AI rewrites, a second audio capture path and changes to the draft editor.

## Revisions after the Codex review

- Start the pending state at the tap. Guard repeated starts and settle Send during permission or startup. Android waits for readiness or evidence of speech. Give the native 2.5 second final deadline room before falling back to ghost text. Test delayed formatted results, Stop and stale callbacks.
- The iOS SDK excludes duckOthers from record. Use default recording without that option. Both platforms can prioritize the device region inside the existing native language selection and keep the catalog region as fallback.
- Take only short, deduplicated names from valid To addresses. Reuse them through replacement requests, never during Android's capability check. Ask for both formatted and raw results, taking the first nonblank one.
- Keep the localized status available throughout listening. A single path carries the bars. Missing or stalled Android levels fall back to text with one cancellable deadline. Verify render counts, cleanup, Spanish and reduced motion. A physical phone is needed to compare word and name errors, punctuation and final latency.

## As built

The mic and Done keep their positions. Forty round bars show recent input, fading toward the past. Each native event advances the history. One Reanimated path interpolates the heights on the UI thread over 60 ms. Equal silence settles to dots. With Reduce Motion, before the first sample or after 800 ms without one, the bar reads Listening. Starting and Finishing have their own English and Spanish messages.

The phone passes up to twelve short, distinct To display names to the on-device recognizer at the tap. No address, Cc, Bcc, subject, body or address book goes with them. There is no recording, cloud service or automatic rewrite. The platform can ignore optional hints and formatting.

## Codex code review and verification

The read-only review found seven cases, addressed in 40e06df69.

1. Stop during an iOS pause can drain two requests. Send waits for the native end, with a fallback of 5.25 seconds to cover both 2.5 second deadlines and event delivery. A fake clock delivers separate finals at 2.4 and 4.8 seconds.
2. The Android permission dialog pauses the host. An Activity stop cancels the request, while a pause alone preserves the answer. Tests cover grant, denial, cancellation and the iOS inactive transition.
3. A synchronous cancel can reach native before the queued start. Both platforms remember the cancelled session number. A late start for that session cannot open the mic or cancel a newer run. The pending-start test checks which session was cancelled.
4. An explicit empty Android partial retracts the last words. A missing result has no such meaning. The first nonblank formatted or raw candidate still wins.
5. iOS considers other preferred regions before the catalog region only when the current language matches. An English phone with secondary Spanish uses the Spanish catalog region first when Spanish is requested.
6. Empty Android results cannot signal readiness. The recognizer's ready callback, sound or actual words can.
7. The first level can arrive before startup resolves. Hold one recent sample for the wave to collect on mount. Never carry it over to the next session.

Checks completed on this checkout:

- 98 tests in nine focused files passed. A 500-sample burst sent no state updates to the composer. Typecheck and lint passed, including a mobile typecheck after the review fixes.
- The iOS simulator Release speech target and Android Release Kotlin module compiled. Temporary Swift and Kotlin harnesses exercised the locale choices, formatted and raw results, blank retractions and readiness with synthetic inputs. The mismatched-region and blank-result cases failed before the fixes.
- Inspected the React Native bar on an iOS 26.1 simulator using synthetic levels, with Spanish in light and dark and at a large accessibility text size. The accessibility tree held one Listening status between the two stop controls. Done brought back the tools. The desktop UI rating suite has no phone screens.
- The separate repository translation scan still fails on the website copy. Its 208 findings exactly match the scan of the two website catalogs from a5f8081ca.
- Physical microphone capture, system permission dialogs, recognition accuracy and finalization latency on real phones remain unmeasured. Compare the same English and Spanish phrases in quiet and noisy conditions, counting word and name errors separately from punctuation.
